-- Household-wide dashboard data.
-- The operations history stays limited by RLS (common accounts + the user's own personal
-- accounts). These two functions return, for the dashboard charts only, the operations and
-- recurrent operations of the OTHER members' personal accounts, without description,
-- author or identifiers. Together with what RLS already returns, the client gets every
-- account of the household, so both members see the same totals and forecast.

create or replace function public.get_household_operations()
returns table (
  type public.operation_type,
  amount numeric,
  source_id bigint,
  destination_source_id bigint,
  category text,
  subcategory text,
  date date,
  is_one_off boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select o.type, o.amount, o.source_id, o.destination_source_id, o.category, o.subcategory, o.date, o.is_one_off
  from public.operations o
  join public.sources s on s.id = o.source_id
  where auth.uid() is not null
    and s.owner is not null
    and s.owner <> auth.uid()
$$;

create or replace function public.get_household_recurrent_operations()
returns table (
  type public.operation_type,
  amount numeric,
  source_id bigint,
  destination_source_id bigint,
  category text,
  subcategory text,
  frequency text,
  start_date date,
  is_active boolean,
  last_run_date date
)
language sql
stable
security definer
set search_path = public
as $$
  select r.type, r.amount, r.source_id, r.destination_source_id, r.category, r.subcategory,
         r.frequency, r.start_date, r.is_active, r.last_run_date
  from public.recurrent_operations r
  join public.sources s on s.id = r.source_id
  where auth.uid() is not null
    and s.owner is not null
    and s.owner <> auth.uid()
$$;

revoke all on function public.get_household_operations() from public, anon;
revoke all on function public.get_household_recurrent_operations() from public, anon;
grant execute on function public.get_household_operations() to authenticated;
grant execute on function public.get_household_recurrent_operations() to authenticated;
