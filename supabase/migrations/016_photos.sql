-- 016: profile photos (every account) and a photo per unit. Additive only.
-- Files live in the existing private bucket: avatars/<user id>/<file> and unitphotos/<unit id>/<file>.
alter table public.profiles add column if not exists avatar_path text;
alter table public.units add column if not exists photo_path text;

-- Storage rules: keep every earlier branch (chat, ledger, plans, renders, reports) exactly, add the two new folders.
create or replace function public.storage_can_read(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case
    when (storage.foldername(p_name))[1] = 'chat' then public.my_role() in ('manager','engineer','accountant')
    when (storage.foldername(p_name))[1] = 'avatars' then auth.uid() is not null
    when (storage.foldername(p_name))[1] = 'unitphotos' then public.can_see_unit(((storage.foldername(p_name))[2])::uuid)
    when (storage.foldername(p_name))[2] = 'ledger' then public.can_see_finance(((storage.foldername(p_name))[1])::uuid)
    when (storage.foldername(p_name))[2] in ('plans','renders','reports') then public.can_see_unit(((storage.foldername(p_name))[1])::uuid)
    else false end
$$;
create or replace function public.storage_can_write(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case
    when (storage.foldername(p_name))[1] = 'chat' then public.my_role() in ('manager','engineer','accountant') and (storage.foldername(p_name))[2] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'avatars' then public.is_manager() or (storage.foldername(p_name))[2] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'unitphotos' then public.is_manager()
    when (storage.foldername(p_name))[2] = 'ledger' then public.my_role() in ('manager','accountant')
    when (storage.foldername(p_name))[2] in ('plans', 'renders', 'reports') then public.is_manager() or (public.my_role() = 'engineer'
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[1])::uuid and e.engineer_id = auth.uid()))
    else false end
$$;
-- Replacing a photo removes the old file (keeps the free 1 GB lean): owner of an avatar, manager for avatars and unit photos.
create policy vert_photo_delete on storage.objects for delete to authenticated
  using (bucket_id = 'vert-files' and (
    (storage.foldername(name))[1] = 'unitphotos' and public.is_manager()
    or (storage.foldername(name))[1] = 'avatars' and (public.is_manager() or (storage.foldername(name))[2] = auth.uid()::text)));

-- Set or clear an avatar. Only yourself or the manager; the path must sit in that user's own avatar folder.
create or replace function public.set_avatar(p_user uuid, p_path text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (p_user = auth.uid() or public.is_manager()) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_path is not null and p_path not like 'avatars/' || p_user::text || '/%' then raise exception 'bad path' using errcode = '22023'; end if;
  update public.profiles set avatar_path = p_path where id = p_user;
end $$;
grant execute on function public.set_avatar(uuid, text) to authenticated;

-- Who can see whose photo: manager and accountant everyone; an engineer all staff; a client himself, the manager and the engineers of his units.
create or replace function public.profile_avatars() returns table (id uuid, avatar_path text)
language sql stable security definer set search_path = public as $$
  select p.id, p.avatar_path from public.profiles p
  where p.avatar_path is not null and (
    public.my_role() in ('manager','accountant')
    or p.id = auth.uid()
    or (public.my_role() = 'engineer' and p.role in ('manager','engineer','accountant'))
    or (public.my_role() = 'client' and (p.role = 'manager' or exists (
          select 1 from public.unit_engineers ue join public.units u on u.id = ue.unit_id
          where ue.engineer_id = p.id and u.client_id = auth.uid()))))
$$;
grant execute on function public.profile_avatars() to authenticated;
