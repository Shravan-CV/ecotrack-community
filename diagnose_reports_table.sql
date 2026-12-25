-- EcoTrack diagnostic: inspect the reports table without changing any data.
-- Run this once in Supabase Dashboard > SQL Editor > New query.
-- Returns table columns/types, primary-key constraints, RLS state and policies,
-- total report count, and up to 5 report identifier values only.
-- It does NOT return titles, locations, descriptions, photo URLs, or emails.

with column_info as (
  select coalesce(
    jsonb_agg(jsonb_build_object(
      'column', column_name,
      'type', data_type,
      'udt', udt_name,
      'nullable', is_nullable,
      'default', column_default
    ) order by ordinal_position),
    '[]'::jsonb
  ) as data
  from information_schema.columns
  where table_schema='public' and table_name='reports'
),
constraint_info as (
  select coalesce(
    jsonb_agg(jsonb_build_object(
      'name', conname,
      'definition', pg_get_constraintdef(oid)
    ) order by conname),
    '[]'::jsonb
  ) as data
  from pg_constraint
  where conrelid=to_regclass('public.reports')
),
rls_info as (
  select jsonb_build_object(
    'enabled', coalesce(c.relrowsecurity,false),
    'forced', coalesce(c.relforcerowsecurity,false)
  ) as data
  from (select to_regclass('public.reports')::oid as oid) t
  left join pg_class c on c.oid=t.oid
),
policy_info as (
  select coalesce(
    jsonb_agg(jsonb_build_object(
      'name', policyname,
      'command', cmd,
      'roles', roles,
      'using', qual,
      'with_check', with_check
    ) order by policyname),
    '[]'::jsonb
  ) as data
  from pg_policies
  where schemaname='public' and tablename='reports'
),
report_count as (
  select count(*) as total from public.reports
),
sample_ids as (
  select coalesce(
    jsonb_agg(jsonb_build_object(
      'id', to_jsonb(r)->'id',
      'report_id', to_jsonb(r)->'report_id',
      'report_uuid', to_jsonb(r)->'report_uuid',
      'uuid', to_jsonb(r)->'uuid'
    )),
    '[]'::jsonb
  ) as data
  from (select * from public.reports limit 5) r
)
select jsonb_build_object(
  'columns', column_info.data,
  'constraints', constraint_info.data,
  'row_security', rls_info.data,
  'policies', policy_info.data,
  'total_reports', report_count.total,
  'sample_identifiers', sample_ids.data
) as diagnostic
from column_info, constraint_info, rls_info, policy_info, report_count, sample_ids;
