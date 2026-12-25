-- EcoTrack V2: advanced reporter, verification, assignment and tracking.
-- Run once in Supabase Dashboard > SQL Editor for the EXISTING EcoTrack project.
-- This migration preserves existing reports and is safe to run more than once.

begin;

alter table public.reports
  add column if not exists review_status text not null default 'pending_review',
  add column if not exists assigned_authority_id uuid references public.authorities(id) on delete set null,
  add column if not exists after_photo_url text,
  add column if not exists resolution_note text,
  add column if not exists verified_at timestamptz,
  add column if not exists resolved_at timestamptz,
  add column if not exists observed_at timestamptz;

update public.reports set observed_at=created_at where observed_at is null;
alter table public.reports alter column observed_at set default now();
alter table public.reports alter column observed_at set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid='public.reports'::regclass and conname='reports_review_status_check'
  ) then
    alter table public.reports
      add constraint reports_review_status_check
      check (review_status in ('pending_review','verified','rejected'));
  end if;
end $$;

create index if not exists reports_review_status_idx on public.reports(review_status);
create index if not exists reports_assigned_authority_idx on public.reports(assigned_authority_id);
create index if not exists reports_status_updated_idx on public.reports(status,updated_at desc);

-- Activity history is written by database triggers, not by browser code.
create table if not exists public.report_activity (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.reports(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  event_type text not null,
  message text not null default '',
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists report_activity_report_time_idx
  on public.report_activity(report_id,created_at desc);

-- Conversation thread attached to each report.
create table if not exists public.report_comments (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.reports(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists report_comments_report_time_idx
  on public.report_comments(report_id,created_at asc);

-- Prevent direct client inserts from pre-verifying or pre-resolving reports.
create or replace function public.guard_report_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_ecotrack_owner() then
    new.status := 'pending';
    new.review_status := 'pending_review';
    new.assigned_authority_id := null;
    new.after_photo_url := null;
    new.resolution_note := null;
    new.verified_at := null;
    new.resolved_at := null;
  end if;
  new.updated_at := now();
  return new;
end; $$;

drop trigger if exists reports_guard_insert_v2 on public.reports;
create trigger reports_guard_insert_v2
before insert on public.reports
for each row execute function public.guard_report_insert();

-- Extend the existing report guard: People can edit the descriptive fields
-- on their own report, but cannot approve, assign, resolve or alter ownership.
create or replace function public.guard_report_update()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_ecotrack_owner() then
    if old.user_id <> (select auth.uid()) then
      raise exception 'You may only edit your own reports';
    end if;
    if new.user_id is distinct from old.user_id or new.id is distinct from old.id then
      raise exception 'Report ownership and ID cannot be changed';
    end if;
    if new.status is distinct from old.status
       or new.review_status is distinct from old.review_status
       or new.assigned_authority_id is distinct from old.assigned_authority_id
       or new.after_photo_url is distinct from old.after_photo_url
       or new.resolution_note is distinct from old.resolution_note
       or new.verified_at is distinct from old.verified_at
       or new.resolved_at is distinct from old.resolved_at then
      raise exception 'Only an Owner can verify, assign or resolve a report';
    end if;
    if new.title is distinct from old.title
       or new.category is distinct from old.category
       or new.severity is distinct from old.severity
       or new.location_text is distinct from old.location_text
       or new.latitude is distinct from old.latitude
       or new.longitude is distinct from old.longitude
       or new.description is distinct from old.description
       or new.photo_url is distinct from old.photo_url then
      new.review_status := 'pending_review';
      new.verified_at := null;
    end if;
  end if;
  new.updated_at = now();
  return new;
end; $$;

create or replace function public.log_report_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_event text;
  v_message text;
  v_details jsonb := '{}'::jsonb;
begin
  if tg_op='INSERT' then
    insert into public.report_activity(report_id,actor_id,event_type,message,details)
    values(new.id,new.user_id,'submitted','Report submitted and awaiting review',
      jsonb_build_object('status',new.status,'review_status',new.review_status));
    return new;
  end if;

  if new.review_status is distinct from old.review_status then
    v_event := 'review_changed';
    v_message := case new.review_status
      when 'verified' then 'Report verified by an Owner'
      when 'rejected' then 'Report marked as requiring correction'
      when 'pending_review' then case when old.review_status='verified' then 'Report details changed; verification is required again' else 'Report is awaiting verification' end
      else 'Report review status updated' end;
  elsif new.assigned_authority_id is distinct from old.assigned_authority_id then
    v_event := 'assignment_changed';
    v_message := case when new.assigned_authority_id is null
      then 'Report unassigned from the authority'
      else 'Report assigned to a responsible authority' end;
  elsif new.status is distinct from old.status then
    v_event := 'status_changed';
    v_message := 'Cleanup status changed to ' || replace(new.status,'_',' ');
  elsif new.after_photo_url is distinct from old.after_photo_url
     or new.resolution_note is distinct from old.resolution_note then
    v_event := 'resolution_updated';
    v_message := 'Resolution evidence or notes updated';
  else
    v_event := 'report_updated';
    v_message := 'Report details updated';
  end if;

  v_details := jsonb_build_object(
    'old_status',old.status,'new_status',new.status,
    'old_review_status',old.review_status,'new_review_status',new.review_status,
    'old_assigned_authority_id',old.assigned_authority_id,
    'new_assigned_authority_id',new.assigned_authority_id,
    'has_after_photo',new.after_photo_url is not null
  );
  insert into public.report_activity(report_id,actor_id,event_type,message,details)
  values(new.id,(select auth.uid()),v_event,v_message,v_details);
  return new;
end; $$;

drop trigger if exists reports_activity_log on public.reports;
create trigger reports_activity_log
after insert or update on public.reports
for each row execute function public.log_report_activity();

create or replace function public.log_report_comment_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.report_activity(report_id,actor_id,event_type,message,details)
  values(new.report_id,new.author_id,'comment_added','A comment was added',
    jsonb_build_object('comment_id',new.id));
  return new;
end; $$;

drop trigger if exists report_comments_activity_log on public.report_comments;
create trigger report_comments_activity_log
after insert on public.report_comments
for each row execute function public.log_report_comment_activity();

alter table public.report_activity enable row level security;
alter table public.report_comments enable row level security;

drop policy if exists "report activity read own or owner" on public.report_activity;
create policy "report activity read own or owner"
on public.report_activity for select to authenticated
using (
  exists (
    select 1 from public.reports r
    where r.id=report_activity.report_id
      and (r.user_id=(select auth.uid()) or public.is_ecotrack_owner())
  )
);

drop policy if exists "report comments read own or owner" on public.report_comments;
create policy "report comments read own or owner"
on public.report_comments for select to authenticated
using (
  exists (
    select 1 from public.reports r
    where r.id=report_comments.report_id
      and (r.user_id=(select auth.uid()) or public.is_ecotrack_owner())
  )
);

drop policy if exists "report comments insert own or owner" on public.report_comments;
create policy "report comments insert own or owner"
on public.report_comments for insert to authenticated
with check (
  author_id=(select auth.uid())
  and exists (
    select 1 from public.reports r
    where r.id=report_comments.report_id
      and (r.user_id=(select auth.uid()) or public.is_ecotrack_owner())
  )
);

revoke all on public.report_activity from anon,authenticated;
grant select on public.report_activity to authenticated;
revoke all on public.report_comments from anon,authenticated;
grant select,insert on public.report_comments to authenticated;

commit;
