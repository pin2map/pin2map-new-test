create index sync_projects_owner_id_idx on public.sync_projects (owner_id);

-- Supabase installs this event-trigger function on some hosted projects.
-- Existing event triggers continue to run under their configured context.
do $$
begin
  if exists (
    select 1 from pg_proc
    where oid = to_regprocedure('public.rls_auto_enable()')
      and prorettype = 'event_trigger'::regtype
  ) then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end
$$;
