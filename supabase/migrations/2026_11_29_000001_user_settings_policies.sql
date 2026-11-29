-- user_settings had RLS enabled but no policies, so the app could never read
-- or save the default source (it silently fell back to the first source).

-- Each user can read only their own settings.
create policy "user_settings_select_own" on public.user_settings
  for select to authenticated
  using (user_id = (select auth.uid()));

-- Each user can create only their own settings, pointing at a common source or one of their own.
create policy "user_settings_insert_own" on public.user_settings
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.sources s
      where s.id = default_source_id
        and (s.owner is null or s.owner = (select auth.uid()))
    )
  );

-- Same rules when updating.
create policy "user_settings_update_own" on public.user_settings
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.sources s
      where s.id = default_source_id
        and (s.owner is null or s.owner = (select auth.uid()))
    )
  );

-- Anonymous visitors have no business with this table.
revoke all on table public.user_settings from anon;
