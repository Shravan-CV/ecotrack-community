-- EcoTrack permanent Owner invitations migration
-- Run once in Supabase Dashboard > SQL Editor after opening the EcoTrack project.
-- Existing unused invitations are preserved and made non-expiring. Their old raw code
-- cannot be reconstructed because the previous version stored only SHA-256 hashes.
-- Still-valid unused legacy invitations become permanent; already-expired ones stay expired.
-- Delete any old code you no longer have, then generate a replacement in the Owner dashboard.

begin;

alter table public.owner_invites add column if not exists code text;
alter table public.owner_invites alter column expires_at drop not null;
update public.owner_invites set expires_at = null where used_at is null and expires_at > now();

create unique index if not exists owner_invites_code_unique_idx
  on public.owner_invites(code) where code is not null;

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

create or replace function public.delete_owner_invite(p_invite_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_ecotrack_owner() then raise exception 'Owner access required'; end if;
  delete from public.owner_invites where id=p_invite_id;
  return found;
end; $$;

alter table public.owner_invites enable row level security;
drop policy if exists "owner invites owner read" on public.owner_invites;
create policy "owner invites owner read" on public.owner_invites
  for select to authenticated using (public.is_ecotrack_owner());

revoke all on table public.owner_invites from anon,authenticated;
grant select on public.owner_invites to authenticated;

revoke all on function public.create_owner_invite() from public,anon;
grant execute on function public.create_owner_invite() to authenticated;
revoke all on function public.redeem_owner_invite(text) from public,anon;
grant execute on function public.redeem_owner_invite(text) to authenticated;
revoke all on function public.delete_owner_invite(uuid) from public,anon;
grant execute on function public.delete_owner_invite(uuid) to authenticated;

commit;
