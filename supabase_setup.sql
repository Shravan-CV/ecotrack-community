-- EcoTrack 4.0 database setup for Supabase PostgreSQL.
-- Run the entire file in Supabase Dashboard > SQL Editor as project owner.
-- IMPORTANT: never place a service_role/secret key in config.js or browser code.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default 'Community member',
  role text not null default 'people' check (role in ('people','owner')),
  created_at timestamptz not null default now()
);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(title) between 3 and 120),
  category text not null default 'Plastic waste',
  severity text not null default 'low' check (severity in ('low','medium','high')),
  location_text text not null,
  latitude double precision,
  longitude double precision,
  description text not null default '',
  photo_url text,
  status text not null default 'pending' check (status in ('pending','in_progress','cleaned')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint valid_latitude check (latitude is null or latitude between -90 and 90),
  constraint valid_longitude check (longitude is null or longitude between -180 and 180)
);

create table if not exists public.authorities (
  id uuid primary key default gen_random_uuid(),
  department_name text not null,
  department_number text not null default '',
  phone text not null default '',
  email text not null default '',
  website text not null default '',
  areas text not null default '',
  description text not null default '',
  verified boolean not null default false,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id)
);

create table if not exists public.owner_invites (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique,
  code text,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  used_at timestamptz,
  used_by uuid references public.profiles(id)
);

-- Upgrade installations made with the previous 72-hour invitation design.
alter table public.owner_invites add column if not exists code text;
alter table public.owner_invites alter column expires_at drop not null;
-- Make currently valid legacy invitations permanent; do not revive those already expired.
update public.owner_invites set expires_at = null where used_at is null and expires_at > now();
create unique index if not exists owner_invites_code_unique_idx
  on public.owner_invites(code) where code is not null;

create index if not exists reports_created_at_idx on public.reports(created_at desc);
create index if not exists reports_location_idx on public.reports(latitude,longitude);
create index if not exists reports_user_idx on public.reports(user_id);
create index if not exists authorities_name_idx on public.authorities(department_name);

-- New registrations always receive the People role. Browser metadata cannot grant Owner access.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles(id,full_name,role)
  values(new.id,coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'),''),'Community member'),'people')
  on conflict (id) do nothing;
  return new;
end; $$;
drop trigger if exists on_auth_user_created_ecotrack on auth.users;
create trigger on_auth_user_created_ecotrack after insert on auth.users
for each row execute function public.handle_new_user();

create or replace function public.is_ecotrack_owner()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'owner');
$$;

-- Keep updated_at current and prevent People from changing cleanup status or ownership.
create or replace function public.guard_report_update()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_ecotrack_owner() then
    if old.user_id <> (select auth.uid()) then raise exception 'You may only edit your own reports'; end if;
    if new.user_id <> old.user_id then raise exception 'Report ownership cannot be changed'; end if;
    if new.status <> old.status then raise exception 'Only an Owner can change cleanup status'; end if;
  end if;
  new.updated_at = now();
  return new;
end; $$;
drop trigger if exists reports_guard_update on public.reports;
create trigger reports_guard_update before update on public.reports
for each row execute function public.guard_report_update();

-- Generate a cryptographically random, single-use invitation.
-- Codes have no expiry. The raw code is stored only for authorised Owner retrieval;
-- code_hash is still used for verification during redemption.
drop function if exists public.create_owner_invite(integer);
create or replace function public.create_owner_invite()
returns text language plpgsql security definer set search_path = '' as $$
declare v_code text; v_hash text;
begin
  if not public.is_ecotrack_owner() then raise exception 'Owner access required'; end if;
  v_code := 'ET-' || upper(encode(extensions.gen_random_bytes(18),'hex'));
  v_hash := encode(extensions.digest(v_code,'sha256'),'hex');
  insert into public.owner_invites(code_hash,code,created_by,expires_at)
  values(v_hash,v_code,(select auth.uid()),null);
  return v_code;
end; $$;

-- Redeem an invitation after the user has authenticated and verified email.
-- Each invitation can be redeemed once; it remains active indefinitely until used or deleted.
create or replace function public.redeem_owner_invite(p_code text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_hash text; v_invite uuid;
begin
  if (select auth.uid()) is null then raise exception 'Sign in before redeeming an Owner invitation'; end if;
  if p_code is null or length(trim(p_code)) < 20 then raise exception 'Invalid invitation code'; end if;
  v_hash := encode(extensions.digest(upper(trim(p_code)),'sha256'),'hex');
  select id into v_invite from public.owner_invites
   where code_hash=v_hash and used_at is null
     and (expires_at is null or expires_at>now())
   for update;
  if v_invite is null then raise exception 'Invitation code is invalid, deleted, expired or already used'; end if;
  update public.owner_invites set used_at=now(),used_by=(select auth.uid()) where id=v_invite;
  update public.profiles set role='owner' where id=(select auth.uid());
  return true;
end; $$;

-- Only an authenticated Owner can delete an invitation. Deleting the row immediately
-- invalidates its code because redemption can no longer find its hash.
create or replace function public.delete_owner_invite(p_invite_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_ecotrack_owner() then raise exception 'Owner access required'; end if;
  delete from public.owner_invites where id=p_invite_id;
  return found;
end; $$;

create or replace function public.revoke_owner_role(p_user_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  if not public.is_ecotrack_owner() then raise exception 'Owner access required'; end if;
  if p_user_id=(select auth.uid()) then raise exception 'You cannot revoke your own Owner role here'; end if;
  select count(*) into v_count from public.profiles where role='owner';
  if v_count<=1 then raise exception 'The last Owner cannot be removed'; end if;
  update public.profiles set role='people' where id=p_user_id and role='owner';
  return found;
end; $$;

alter table public.profiles enable row level security;
alter table public.reports enable row level security;
alter table public.authorities enable row level security;
alter table public.owner_invites enable row level security;

drop policy if exists "profiles read own or owner" on public.profiles;
drop policy if exists "profiles read community" on public.profiles;
create policy "profiles read community" on public.profiles for select to authenticated
using (true);
-- Only full_name is granted for direct profile updates below; role is changed only by secure RPC.
drop policy if exists "profiles update own" on public.profiles;
create policy "profiles update own" on public.profiles for update to authenticated
using (id=(select auth.uid())) with check (id=(select auth.uid()));
revoke update on public.profiles from authenticated;
grant update(full_name) on public.profiles to authenticated;

drop policy if exists "reports read community" on public.reports;
create policy "reports read community" on public.reports for select to authenticated using (true);
drop policy if exists "reports insert own" on public.reports;
create policy "reports insert own" on public.reports for insert to authenticated with check (user_id=(select auth.uid()));
drop policy if exists "reports update own or owner" on public.reports;
create policy "reports update own or owner" on public.reports for update to authenticated
using (user_id=(select auth.uid()) or public.is_ecotrack_owner())
with check (user_id=(select auth.uid()) or public.is_ecotrack_owner());
drop policy if exists "reports delete own or owner" on public.reports;
create policy "reports delete own or owner" on public.reports for delete to authenticated
using (user_id=(select auth.uid()) or public.is_ecotrack_owner());

drop policy if exists "authorities public read" on public.authorities;
create policy "authorities public read" on public.authorities for select to anon,authenticated using (true);
drop policy if exists "authorities owner insert" on public.authorities;
create policy "authorities owner insert" on public.authorities for insert to authenticated with check (public.is_ecotrack_owner());
drop policy if exists "authorities owner update" on public.authorities;
create policy "authorities owner update" on public.authorities for update to authenticated using (public.is_ecotrack_owner()) with check (public.is_ecotrack_owner());
drop policy if exists "authorities owner delete" on public.authorities;
create policy "authorities owner delete" on public.authorities for delete to authenticated using (public.is_ecotrack_owner());

drop policy if exists "owner invites owner read" on public.owner_invites;
create policy "owner invites owner read" on public.owner_invites for select to authenticated using (public.is_ecotrack_owner());
-- No direct INSERT/UPDATE/DELETE policies: invitation changes must go through secured functions.

-- Storage: public read for report images; authenticated users can upload only under their own UID folder.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('report-photos','report-photos',true,8388608,array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public=true,file_size_limit=8388608,allowed_mime_types=array['image/jpeg','image/png','image/webp'];
drop policy if exists "report photos public read" on storage.objects;
create policy "report photos public read" on storage.objects for select using (bucket_id='report-photos');
drop policy if exists "report photos upload own folder" on storage.objects;
create policy "report photos upload own folder" on storage.objects for insert to authenticated
with check (bucket_id='report-photos' and (storage.foldername(name))[1]=(select auth.uid())::text);
drop policy if exists "report photos delete own folder or owner" on storage.objects;
create policy "report photos delete own folder or owner" on storage.objects for delete to authenticated
using (bucket_id='report-photos' and ((storage.foldername(name))[1]=(select auth.uid())::text or public.is_ecotrack_owner()));

-- Function permissions: invitation mutations are available only through secured RPC functions.
revoke all on function public.create_owner_invite() from public,anon;
grant execute on function public.create_owner_invite() to authenticated;
revoke all on function public.redeem_owner_invite(text) from public,anon;
grant execute on function public.redeem_owner_invite(text) to authenticated;
revoke all on function public.delete_owner_invite(uuid) from public,anon;
grant execute on function public.delete_owner_invite(uuid) to authenticated;
revoke all on function public.revoke_owner_role(uuid) from public,anon;
grant execute on function public.revoke_owner_role(uuid) to authenticated;
revoke all on function public.is_ecotrack_owner() from public,anon;
grant execute on function public.is_ecotrack_owner() to authenticated;

-- Prevent direct client-side edits; Owners must use the permission-checking RPCs.
revoke insert,update,delete on public.owner_invites from anon,authenticated;
grant select on public.owner_invites to authenticated;

revoke all on table public.owner_invites from anon,authenticated;
grant select on public.profiles,public.reports,public.authorities,public.owner_invites to authenticated;
grant select on public.authorities to anon;
grant insert,update,delete on public.reports to authenticated;
grant insert,update,delete on public.authorities to authenticated;

-- FIRST OWNER BOOTSTRAP (run once, manually, after creating and verifying your own account):
-- Replace the email below with the exact email address of the first trusted administrator.
-- update public.profiles p set role='owner'
-- where p.id=(select u.id from auth.users u where lower(u.email)=lower('YOUR-OWNER-EMAIL@example.com'));
-- Then remove the comment markers, run this one statement once, and keep the Owner account secure.
