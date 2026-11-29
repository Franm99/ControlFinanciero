-- Recurrent operations without subcategory (e.g. transfers, or "Sin subcategoría")
-- failed to insert because the column was NOT NULL, while operations allow it.
alter table public.recurrent_operations
  alter column subcategory drop not null;
