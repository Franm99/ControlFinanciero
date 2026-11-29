-- Fix: recurrent operations never got registered.
-- recurrent_operations.source_id / destination_source_id are bigint, while
-- add_operation() expects integer. Postgres does not cast bigint -> integer
-- implicitly, so every run with a due operation failed and rolled back.

-- 1. Remember the last day each recurrent operation was registered (idempotency).
alter table public.recurrent_operations
  add column if not exists last_run_date date;

-- 2. Replace the processor. The old zero-argument version is dropped so the
--    cron call "select public.process_recurrent_operations();" stays unambiguous.
drop function if exists public.process_recurrent_operations();

create function public.process_recurrent_operations(p_run_date date default current_date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rec public.recurrent_operations%rowtype;
  v_is_due boolean;
  v_last_day int;
  v_start_day int;
  v_created int := 0;
begin
  v_last_day := extract(day from (date_trunc('month', p_run_date) + interval '1 month - 1 day'))::int;

  for v_rec in
    select *
    from public.recurrent_operations
    where is_active
      -- The app already registers the first occurrence on start_date.
      and start_date < p_run_date
      -- Never register the same recurrent operation twice on the same day.
      and (last_run_date is null or last_run_date < p_run_date)
    order by start_date, id
  loop
    v_start_day := extract(day from v_rec.start_date)::int;

    v_is_due := case v_rec.frequency
      when 'weekly' then (p_run_date - v_rec.start_date) % 7 = 0
      -- Day 29-31 on shorter months runs on the last day of the month.
      when 'monthly' then extract(day from p_run_date)::int = least(v_start_day, v_last_day)
      -- 29 Feb on non-leap years runs on 28 Feb.
      when 'yearly' then extract(month from p_run_date) = extract(month from v_rec.start_date)
                     and extract(day from p_run_date)::int = least(v_start_day, v_last_day)
      else false
    end;

    if not v_is_due then
      continue;
    end if;

    -- Each operation in its own sub-transaction: one failure no longer blocks the rest.
    begin
      perform public.add_operation(
        p_type                  := v_rec.type,
        p_amount                := v_rec.amount,
        p_source_id             := v_rec.source_id::integer,
        p_destination_source_id := v_rec.destination_source_id::integer,
        p_category_id           := coalesce(v_rec.category, 'desconocido'),
        p_subcategory_id        := nullif(v_rec.subcategory, ''),
        p_date                  := p_run_date,
        p_description           := coalesce(nullif(v_rec.description, ''), 'Operación recurrente automática'),
        p_created_by            := v_rec.user_id
      );

      update public.recurrent_operations
      set last_run_date = p_run_date
      where id = v_rec.id;

      v_created := v_created + 1;
    exception when others then
      raise warning 'Recurrent operation % (%) failed: %', v_rec.id, v_rec.description, sqlerrm;
    end;
  end loop;

  return v_created;
end;
$$;

-- 3. Only the cron job (postgres) may run it; no longer callable through the public API.
revoke all on function public.process_recurrent_operations(date) from public, anon, authenticated;
