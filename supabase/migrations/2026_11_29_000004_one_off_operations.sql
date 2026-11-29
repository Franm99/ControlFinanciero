-- One-off operations ("gasto puntual": trips, car repairs...) are excluded from the forecast.

alter table public.operations
  add column if not exists is_one_off boolean not null default false;

-- add_operation gets an optional p_is_one_off. The old signature is dropped (an extra
-- overload with a defaulted parameter would make every existing call ambiguous). Body,
-- security and grants are otherwise unchanged on purpose.
drop function if exists public.add_operation(public.operation_type, numeric, integer, integer, text, text, date, text, uuid);

create function public.add_operation(
  p_type public.operation_type,
  p_amount numeric,
  p_source_id integer,
  p_destination_source_id integer default null,
  p_category_id text default 'desconocido',
  p_subcategory_id text default null,
  p_date date default current_date,
  p_description text default null,
  p_created_by uuid default null,
  p_is_one_off boolean default false
) returns integer
language plpgsql
security definer
as $$
declare
  v_op_id integer;
begin
  insert into public.operations (
    type, amount, source_id, destination_source_id, category, subcategory,
    date, description, created_by, is_one_off
  )
  values (
    p_type, p_amount, p_source_id, p_destination_source_id, p_category_id, p_subcategory_id,
    p_date, p_description, coalesce(p_created_by, auth.uid()), coalesce(p_is_one_off, false)
  )
  returning id into v_op_id;

  if p_type = 'expense' then
    update public.sources set balance = balance - p_amount where id = p_source_id;
  elsif p_type = 'income' then
    update public.sources set balance = balance + p_amount where id = p_source_id;
  elsif p_type = 'transfer' then
    update public.sources set balance = balance - p_amount where id = p_source_id;
    update public.sources set balance = balance + p_amount where id = p_destination_source_id;
  end if;

  return v_op_id;
end;
$$;

grant execute on function public.add_operation(public.operation_type, numeric, integer, integer, text, text, date, text, uuid, boolean)
  to anon, authenticated, service_role;

-- update_operation: also accepts "is_one_off" (kept as is when missing).
create or replace function public.update_operation(operation_id integer, operation_data jsonb)
returns public.operations
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_operation public.operations%rowtype;
  updated_operation public.operations%rowtype;
  new_amount numeric;
  new_date date;
  new_category text;
  new_source_id bigint;
  new_destination_id bigint;
begin
  if auth.uid() is null then
    raise exception 'Authentication required'
      using errcode = '42501';
  end if;

  select *
  into old_operation
  from public.operations
  where id = operation_id
  for update;

  if not found then
    raise exception 'Operation not found'
      using errcode = 'P0002';
  end if;

  if old_operation.created_by <> auth.uid() then
    raise exception 'You can only update your own operations'
      using errcode = '42501';
  end if;

  new_amount := (operation_data ->> 'amount')::numeric;
  new_date := left(operation_data ->> 'date', 10)::date;
  new_category := operation_data ->> 'category';
  new_source_id := coalesce(nullif(operation_data ->> 'source_id', '')::bigint, old_operation.source_id);
  new_destination_id := case
    when old_operation.type = 'transfer'
      then coalesce(nullif(operation_data ->> 'destination_source_id', '')::bigint, old_operation.destination_source_id)
    else null
  end;

  if new_amount is null or new_amount <= 0 then
    raise exception 'Amount must be greater than zero'
      using errcode = '22023';
  end if;

  if new_date is null then
    raise exception 'Date is required'
      using errcode = '22023';
  end if;

  if old_operation.type <> 'transfer' and new_category is null then
    raise exception 'Category is required'
      using errcode = '22023';
  end if;

  -- The source must be common or owned by the current user.
  if not exists (
    select 1 from public.sources s
    where s.id = new_source_id
      and (s.owner is null or s.owner = auth.uid())
  ) then
    raise exception 'Source not found or not allowed'
      using errcode = '42501';
  end if;

  if old_operation.type = 'transfer' then
    if new_destination_id is null
       or not exists (select 1 from public.sources s where s.id = new_destination_id) then
      raise exception 'Destination source not found'
        using errcode = '22023';
    end if;

    if new_destination_id = new_source_id then
      raise exception 'Source and destination must be different'
        using errcode = '22023';
    end if;
  end if;

  -- Reverse the previous balance effect (on the old sources).
  if old_operation.type = 'income' then
    update public.sources
    set balance = balance - old_operation.amount
    where id = old_operation.source_id;

  elsif old_operation.type = 'expense' then
    update public.sources
    set balance = balance + old_operation.amount
    where id = old_operation.source_id;

  else
    update public.sources
    set balance = balance + old_operation.amount
    where id = old_operation.source_id;

    update public.sources
    set balance = balance - old_operation.amount
    where id = old_operation.destination_source_id;
  end if;

  update public.operations
  set
    amount = new_amount,
    date = new_date,
    source_id = new_source_id,
    destination_source_id = new_destination_id,
    category = case
      when type = 'transfer' then category
      else new_category
    end,
    subcategory = case
      when type = 'transfer' then subcategory
      else operation_data ->> 'subcategory'
    end,
    is_one_off = coalesce((operation_data ->> 'is_one_off')::boolean, is_one_off),
    description = operation_data ->> 'description'
  where id = operation_id
  returning * into updated_operation;

  -- Apply the new balance effect (on the new sources).
  if updated_operation.type = 'income' then
    update public.sources
    set balance = balance + updated_operation.amount
    where id = updated_operation.source_id;

  elsif updated_operation.type = 'expense' then
    update public.sources
    set balance = balance - updated_operation.amount
    where id = updated_operation.source_id;

  else
    update public.sources
    set balance = balance - updated_operation.amount
    where id = updated_operation.source_id;

    update public.sources
    set balance = balance + updated_operation.amount
    where id = updated_operation.destination_source_id;
  end if;

  return updated_operation;
end;
$$;
