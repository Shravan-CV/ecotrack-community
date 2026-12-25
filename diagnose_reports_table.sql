-- EcoTrack diagnostic: inspect the actual reports table without changing any data.
-- Run this in Supabase Dashboard > SQL Editor > New query.
-- Share the results grid (do not include user emails or private report descriptions).

-- 1) Actual columns and data types
select
  ordinal_position,
  column_name,
  data_type,
  udt_name,
  is_nullable,
  column_default
from information_schema.columns
where table_schema = 'public'
  and table_name = 'reports'
order by ordinal_position;

-- 2) Primary key and other table constraints
select
  conname as constraint_name,
  pg_get_constraintdef(oid) as constraint_definition
from pg_constraint
where conrelid = 'public.reports'::regclass
order by conname;

-- 3) Count of rows currently stored in reports
select count(*) as total_reports
from public.reports;

-- 4) Show only safe identifier and ownership fields for up to 5 rows.
-- No title, location, description, photo URL, or email is returned.
select
  to_jsonb(r) -> 'id' as id_value,
  to_jsonb(r) -> 'report_id' as report_id_value,
  to_jsonb(r) -> 'report_uuid' as report_uuid_value,
  to_jsonb(r) -> 'uuid' as uuid_value,
  to_jsonb(r) ->> 'user_id' as user_id_value,
  to_jsonb(r) ->> 'created_at' as created_at_value
from public.reports r
order by r.created_at desc
limit 5;
