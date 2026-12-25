-- EcoTrack: safe report-table diagnosis (read-only).
-- Run this single query in Supabase SQL Editor and share its one-row result.
-- It returns column names/types, key constraints, total row count, and identifier fields only.
-- It does NOT return report titles, locations, descriptions, photographs, or email addresses.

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
report_count as (
  select count(*) as total from public.reports
),
sample_ids as (
  select coalesce(
    jsonb_agg(jsonb_build_object(
      'id', to_jsonb(r)->'id',
      'report_id', to_jsonb(r)->'report_id',
      'report_uuid', to_jsonb(r)->'report_uuid',
      'uuid', to_jsonb(r)->'uuid',
      'user_id', to_jsonb(r)->'user_id'
    )),
    '[]'::jsonb
  ) as data
  from (select * from public.reports limit 5) r
)
select jsonb_build_object(
  'columns', column_info.data,
  'constraints', constraint_info.data,
  'total_reports', report_count.total,
  'sample_identifiers', sample_ids.data
) as diagnostic
from column_info, constraint_info, report_count, sample_ids;
