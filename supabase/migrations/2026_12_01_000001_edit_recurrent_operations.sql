-- Editable recurrent operations (amount, account and next charge date).
--
-- Editing does not overwrite the recurrent operation: the current version is closed
-- (is_active = false, end_date = today) and a new one starts on the chosen date. The old
-- version keeps describing the past, so the forecast still recognises the operations it
-- already registered, and the new one describes the future.

-- 1. Last day a version applies (null = still in force).
alter table public.recurrent_operations
  add column if not exists end_date date;

-- 2. last_run_date now also covers the first occurrence, which the app registers itself when
--    the recurrent operation is created. Existing rows: that first occurrence is already registered.
update public.recurrent_operations
set last_run_date = start_date
where last_run_date is null or last_run_date < start_date;

create or replace function public.recurrent_operations_default_last_run()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Created from the app together with its first operation: that day is already registered.
  if new.last_run_date is null then
    new.last_run_date := new.start_date;
  end if;
  return new;
end;
$$;

drop trigger if exists recurrent_operations_default_last_run on public.recurrent_operations;
create trigger recurrent_operations_default_last_run
  before insert on public.recurrent_operations
  for each row execute function public.recurrent_operations_default_last_run();

-- 3. Processor: start_date itself may now be due (when it was not registered on creation);
--    last_run_date is what prevents registering a day twice. Ended versions never run.
create or replace function public.process_recurrent_operations(p_run_date date default current_date)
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
      and start_date <= p_run_date
      and (end_date is null or end_date >= p_run_date)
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

    -- Each operation in its own sub-transaction: one failure does not block the rest.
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

revoke all on function public.process_recurrent_operations(date) from public, anon, authenticated;

-- 4. Edit: close the current version and start a new one on p_next_date.
--    Security invoker: RLS decides which recurrent operations and accounts the user may use.
create or replace function public.update_recurrent_operation(
  p_id uuid,
  p_amount numeric,
  p_source_id bigint,
  p_destination_source_id bigint,
  p_next_date date
) returns public.recurrent_operations
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_old public.recurrent_operations%rowtype;
  v_new public.recurrent_operations%rowtype;
begin
  select * into v_old from public.recurrent_operations where id = p_id for update;
  if not found then
    raise exception 'No se encontró la operación recurrente.';
  end if;
  if v_old.end_date is not null then
    raise exception 'Esta operación recurrente ya fue sustituida por otra versión.';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'La cantidad debe ser mayor que cero.';
  end if;
  -- The nightly job has already run today, so the earliest date it can still register is tomorrow.
  if p_next_date is null or p_next_date <= current_date then
    raise exception 'La próxima fecha debe ser posterior a hoy.';
  end if;
  if v_old.type = 'transfer' and (p_destination_source_id is null or p_destination_source_id = p_source_id) then
    raise exception 'Elige una cuenta de destino diferente.';
  end if;

  update public.recurrent_operations
  set is_active = false, end_date = current_date
  where id = p_id;

  insert into public.recurrent_operations (
    user_id, type, amount, source_id, destination_source_id, category, subcategory,
    description, frequency, start_date, is_active, last_run_date
  ) values (
    v_old.user_id, v_old.type, p_amount, p_source_id,
    case when v_old.type = 'transfer' then p_destination_source_id else null end,
    v_old.category, v_old.subcategory, v_old.description, v_old.frequency,
    -- p_next_date is not registered yet: last_run_date the day before lets the job register it.
    p_next_date, v_old.is_active, p_next_date - 1
  )
  returning * into v_new;

  return v_new;
end;
$$;

revoke all on function public.update_recurrent_operation(uuid, numeric, bigint, bigint, date) from public, anon;
grant execute on function public.update_recurrent_operation(uuid, numeric, bigint, bigint, date) to authenticated;

-- 5. The household dashboard also needs end_date (the return type changes, so it is recreated).
drop function if exists public.get_household_recurrent_operations();
create function public.get_household_recurrent_operations()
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
  last_run_date date,
  end_date date
)
language sql
stable
security definer
set search_path = public
as $$
  select r.type, r.amount, r.source_id, r.destination_source_id, r.category, r.subcategory,
         r.frequency, r.start_date, r.is_active, r.last_run_date, r.end_date
  from public.recurrent_operations r
  join public.sources s on s.id = r.source_id
  where auth.uid() is not null
    and s.owner is not null
    and s.owner <> auth.uid()
$$;

revoke all on function public.get_household_recurrent_operations() from public, anon;
grant execute on function public.get_household_recurrent_operations() to authenticated;
