-- Private bucket "vert-files". Path layout: <unit_id>/<kind>/<filename>, kind in plans|renders|reports|ledger
insert into storage.buckets (id, name, public) values ('vert-files', 'vert-files', false) on conflict (id) do nothing;

create or replace function public.storage_can_read(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case (storage.foldername(p_name))[2]
    when 'ledger' then public.can_see_finance(((storage.foldername(p_name))[1])::uuid)
    when 'plans' then public.can_see_unit(((storage.foldername(p_name))[1])::uuid)
    when 'renders' then public.can_see_unit(((storage.foldername(p_name))[1])::uuid)
    when 'reports' then public.can_see_unit(((storage.foldername(p_name))[1])::uuid)
    else false end
$$;

create or replace function public.storage_can_write(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case (storage.foldername(p_name))[2]
    when 'ledger' then public.my_role() in ('manager','accountant')
    when 'plans' then public.is_manager()
    when 'renders' then public.is_manager()
    when 'reports' then public.is_manager() or (public.my_role() = 'engineer'
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[1])::uuid and e.engineer_id = auth.uid()))
    else false end
$$;

create policy vert_read on storage.objects for select to authenticated
  using (bucket_id = 'vert-files' and public.storage_can_read(name));
create policy vert_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'vert-files' and public.storage_can_write(name));
create policy vert_delete on storage.objects for delete to authenticated
  using (bucket_id = 'vert-files' and public.is_manager());
