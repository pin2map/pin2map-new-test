begin;

create table public.sync_projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id),
  cursor bigint not null default 0
);

create table public.sync_objects (
  project_id uuid not null references public.sync_projects(id),
  collection text not null,
  object_id text not null,
  is_order boolean not null default false,
  version bigint not null,
  value jsonb,
  primary key (project_id, collection, object_id, is_order)
);

create table public.sync_batches (
  project_id uuid not null references public.sync_projects(id),
  cursor bigint not null,
  batch_id uuid not null,
  operations jsonb not null,
  primary key (project_id, cursor),
  unique (project_id, batch_id)
);

alter table public.sync_projects enable row level security;
alter table public.sync_objects enable row level security;
alter table public.sync_batches enable row level security;

revoke all on public.sync_projects, public.sync_objects, public.sync_batches from public, anon, authenticated;
grant select on public.sync_projects, public.sync_objects, public.sync_batches to authenticated;
grant insert (id) on public.sync_projects to authenticated;

create policy sync_project_read on public.sync_projects for select to authenticated
  using (owner_id = (select auth.uid()));
create policy sync_project_create on public.sync_projects for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy sync_object_read on public.sync_objects for select to authenticated
  using (exists (select 1 from public.sync_projects p where p.id = project_id));
create policy sync_batch_read on public.sync_batches for select to authenticated
  using (exists (select 1 from public.sync_projects p where p.id = project_id));

-- Serialize writes per project so the feed cursor is ordered by commit.
create function public.apply_sync_batch(p_project uuid, p_batch uuid, p_operations jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  head bigint;
  receipt public.sync_batches;
  op jsonb;
  kind text;
  collection_name text;
  record_id text;
  order_entry boolean;
  expected bigint;
  actual bigint;
  next_value jsonb;
begin
  select p.cursor into head from public.sync_projects p
    where p.id = p_project and p.owner_id = auth.uid() for update;
  if not found then
    raise exception using errcode = '42501', message = 'Project access denied';
  end if;

  select * into receipt from public.sync_batches where project_id = p_project and batch_id = p_batch;
  if found then
    if receipt.operations is distinct from p_operations then
      raise exception using errcode = '22023', message = 'Batch ID already used for different operations';
    end if;
    return receipt.cursor;
  end if;

  if p_batch is null or jsonb_typeof(p_operations) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Invalid sync batch';
  end if;
  if jsonb_array_length(p_operations) = 0 then
    raise exception using errcode = '22023', message = 'Sync batch must contain operations';
  end if;

  for op in select value from jsonb_array_elements(p_operations) loop
    kind := op->>'type';
    collection_name := op->>'collection';
    if kind is null or kind not in ('upsert', 'delete', 'order') or
       collection_name is null or collection_name not in
       ('layers', 'pins', 'areas', 'rivers', 'favorites', 'routingSets', 'activeRouting') or
       jsonb_typeof(op->'expectedVersion') is distinct from 'number' or
       (op->>'expectedVersion') !~ '^[0-9]+$' then
      raise exception using errcode = '22023', message = 'Invalid sync operation';
    end if;

    order_entry := kind = 'order';
    record_id := case when order_entry then '' else op->>'id' end;
    next_value := case kind when 'order' then op->'ids' when 'upsert' then op->'value' end;
    if (order_entry and (collection_name not in ('layers', 'favorites') or
         jsonb_typeof(next_value) is distinct from 'array')) or
       (not order_entry and (record_id is null or length(record_id) not between 1 and 256)) or
       (collection_name = 'activeRouting' and record_id is distinct from 'active') or
       (kind = 'upsert' and (jsonb_typeof(next_value) is distinct from 'object' or
         (collection_name <> 'activeRouting' and (next_value->>'id') is distinct from record_id))) then
      raise exception using errcode = '22023', message = 'Invalid sync object';
    end if;
    if order_entry and exists (
      select 1 from jsonb_array_elements(next_value) entry
      where jsonb_typeof(entry) <> 'string' or entry = '""'::jsonb
    ) then
      raise exception using errcode = '22023', message = 'Invalid order entry';
    end if;

    expected := (op->>'expectedVersion')::bigint;
    select o.version into actual from public.sync_objects o
      where o.project_id = p_project and o.collection = collection_name and
        o.object_id = record_id and o.is_order = order_entry;
    if coalesce(actual, 0) <> expected then
      raise exception using errcode = 'PT409', message = 'Object version conflict',
        detail = jsonb_build_object('collection', collection_name, 'id', record_id,
          'isOrder', order_entry, 'version', coalesce(actual, 0))::text;
    end if;

    insert into public.sync_objects (project_id, collection, object_id, is_order, version, value)
      values (p_project, collection_name, record_id, order_entry, expected + 1, next_value)
      on conflict (project_id, collection, object_id, is_order)
      do update set version = excluded.version, value = excluded.value;
  end loop;

  -- Validate final references, so a layer and its objects can move together.
  if exists (
    select 1 from public.sync_objects o
    where o.project_id = p_project and o.collection in ('pins', 'areas', 'rivers', 'routingSets')
      and o.value is not null and not exists (
        select 1 from public.sync_objects l
        where l.project_id = p_project and l.collection = 'layers' and not l.is_order
          and l.object_id = o.value->>'layerId' and l.value is not null
      )
  ) then
    raise exception using errcode = '22023', message = 'Object refers to a missing layer';
  end if;

  update public.sync_projects set cursor = head + 1 where id = p_project;
  insert into public.sync_batches (project_id, cursor, batch_id, operations)
    values (p_project, head + 1, p_batch, p_operations);
  return head + 1;
end;
$$;

revoke all on function public.apply_sync_batch(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.apply_sync_batch(uuid, uuid, jsonb) to authenticated;

insert into storage.buckets (id, name, public)
  values ('pin2map-sync-pilot', 'pin2map-sync-pilot', false);

create policy sync_attachment_read on storage.objects for select to authenticated
  using (bucket_id = 'pin2map-sync-pilot' and exists (
    select 1 from public.sync_projects p where p.id::text = split_part(name, '/', 1)
  ));
create policy sync_attachment_create on storage.objects for insert to authenticated
  with check (bucket_id = 'pin2map-sync-pilot' and exists (
    select 1 from public.sync_projects p where p.id::text = split_part(name, '/', 1)
  ));

commit;
