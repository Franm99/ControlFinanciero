-- Transfers between accounts get a fixed, explicit category instead of "desconocido".
-- The app always saves them as MOVIMIENTO · entre cuentas and no longer lets the user pick
-- a category for them; this migration moves the existing ones to the same values.

update public.operations
set category = 'movimiento', subcategory = 'entre cuentas'
where type = 'transfer'
  and (category is distinct from 'movimiento' or subcategory is distinct from 'entre cuentas');

update public.recurrent_operations
set category = 'movimiento', subcategory = 'entre cuentas'
where type = 'transfer'
  and (category is distinct from 'movimiento' or subcategory is distinct from 'entre cuentas');
