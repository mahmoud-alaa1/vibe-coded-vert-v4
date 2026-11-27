-- 030: (1) home unit cards show the project manager(s) to everyone who can see the unit, (2) project managers can set the photo of their units,
-- (3) plans accept PDF or DWG files only, (4) comments (reports, plans, 3D) can carry a photo or a voice note and a client cannot delete comments.
-- Additive: only columns, constraints (not validated against old rows), policies and functions. No row is changed.

-- (1) unit_overview: "engineers" lists every assigned person (id, name, role) for anyone who can see the unit.
create or replace function public.unit_overview(p_unit uuid default null)
returns table (
  id uuid, code text, name text, address text, status text, safety_limit numeric,
  client_id uuid, client_name text, client_email text,
  progress int, deposits numeric, expenses numeric, balance numeric, stopped boolean,
  engineers jsonb
)
language sql stable security definer set search_path = public as $$
  select u.id, u.code, u.name, u.address, u.status,
    case when public.can_see_finance(u.id) then u.safety_limit end,
    u.client_id,
    case when public.my_role() in ('manager','accountant','client') then c.full_name end,
    case when public.my_role() in ('manager','accountant') then c.email end,
    coalesce((select round(avg(t.progress))::int from public.timeline_items t where t.unit_id = u.id), 0),
    case when public.can_see_finance(u.id) then f.dep end,
    case when public.can_see_finance(u.id) then f.exp end,
    case when public.can_see_finance(u.id) then f.dep - f.exp end,
    (f.dep - f.exp) < u.safety_limit,
    coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.full_name, 'role', e.role) order by e.full_name)
              from public.unit_engineers ue join public.profiles e on e.id = ue.engineer_id
              where ue.unit_id = u.id), '[]'::jsonb)
  from public.units u
  left join public.profiles c on c.id = u.client_id
  cross join lateral (
    select coalesce(sum(l.amount) filter (where l.kind = 'deposit'), 0) as dep,
           coalesce(sum(l.amount) filter (where l.kind = 'expense'), 0) as exp
    from public.ledger l where l.unit_id = u.id) f
  where public.can_see_unit(u.id) and (p_unit is null or u.id = p_unit)
  order by u.code
$$;
grant execute on function public.unit_overview(uuid) to authenticated;

-- (2) Unit photo: the manager, or a project manager assigned to the unit.
create or replace function public.can_set_unit_photo(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_manager() or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = u and e.engineer_id = auth.uid()))
$$;
grant execute on function public.can_set_unit_photo(uuid) to authenticated;
create or replace function public.set_unit_photo(p_unit uuid, p_path text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_set_unit_photo(p_unit) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_path is not null and p_path not like 'unitphotos/' || p_unit::text || '/%' then raise exception 'bad path' using errcode = '22023'; end if;
  update public.units set photo_path = p_path where id = p_unit;
end $$;
grant execute on function public.set_unit_photo(uuid, text) to authenticated;
revoke execute on function public.set_unit_photo(uuid, text) from public, anon;
drop policy if exists vert_photo_delete on storage.objects;
create policy vert_photo_delete on storage.objects for delete to authenticated
  using (bucket_id = 'vert-files' and (
    (storage.foldername(name))[1] = 'unitphotos' and public.can_set_unit_photo(((storage.foldername(name))[2])::uuid)
    or (storage.foldername(name))[1] = 'avatars' and (public.is_manager() or (storage.foldername(name))[2] = auth.uid()::text)));

-- (3) Plans: PDF or DWG only (new rows; old rows are left as they are).
alter table public.plans drop constraint if exists plans_file_type;
alter table public.plans add constraint plans_file_type check (file_path is null or lower(file_path) ~ '\.(pdf|dwg)$') not valid;

-- (4) Comments with a photo or a voice note.
alter table public.report_comments add column if not exists attachment_path text;
alter table public.report_comments add column if not exists attachment_kind text check (attachment_kind in ('image','audio'));
alter table public.report_comments add column if not exists attachment_secs int check (attachment_secs is null or attachment_secs between 0 and 600);
alter table public.media_comments add column if not exists attachment_path text;
alter table public.media_comments add column if not exists attachment_kind text check (attachment_kind in ('image','audio'));
alter table public.media_comments add column if not exists attachment_secs int check (attachment_secs is null or attachment_secs between 0 and 600);
do $$
declare r record;
begin
  for r in select c.conrelid::regclass as tbl, c.conname from pg_constraint c
    where c.conrelid in ('public.report_comments'::regclass, 'public.media_comments'::regclass) and c.contype = 'c' and pg_get_constraintdef(c.oid) like '%btrim(body)%'
  loop execute format('alter table %s drop constraint %I', r.tbl, r.conname); end loop;
end $$;
alter table public.report_comments drop constraint if exists report_comments_text_or_media;
alter table public.report_comments add constraint report_comments_text_or_media check (length(body) <= 1000 and (length(btrim(body)) > 0 or (attachment_path is not null and attachment_kind is not null)));
alter table public.media_comments drop constraint if exists media_comments_text_or_media;
alter table public.media_comments add constraint media_comments_text_or_media check (length(body) <= 1000 and (length(btrim(body)) > 0 or (attachment_path is not null and attachment_kind is not null)));

-- A client cannot delete comments (his own either). Everyone else: own comment, manager: any.
drop policy if exists rc_delete on public.report_comments;
create policy rc_delete on public.report_comments for delete to authenticated
  using ((user_id = auth.uid() and public.my_role() <> 'client') or public.is_manager());
drop policy if exists mc_delete on public.media_comments;
create policy mc_delete on public.media_comments for delete to authenticated
  using ((user_id = auth.uid() and public.my_role() <> 'client') or public.is_manager());

-- Storage: unit photos (manager / assigned project manager), plans only .pdf/.dwg, comment files in <unit>/comments/<author>/.
do $$
declare d_read text; d_write text; n_read text; n_write text;
begin
  d_read := pg_get_functiondef('public.storage_can_read(text)'::regprocedure);
  d_write := pg_get_functiondef('public.storage_can_write(text)'::regprocedure);
  n_read := replace(d_read, $a$[2] in ('plans','renders','reports')$a$, $b$[2] in ('plans','renders','reports','comments')$b$);
  n_write := replace(d_write, $a$when (storage.foldername(p_name))[1] = 'unitphotos' then public.is_manager()$a$, $b$when (storage.foldername(p_name))[1] = 'unitphotos' then public.can_set_unit_photo(((storage.foldername(p_name))[2])::uuid)$b$);
  n_write := replace(n_write, $a$when (storage.foldername(p_name))[2] in ('plans', 'renders') then$a$, $b$when (storage.foldername(p_name))[2] = 'plans' and lower(p_name) !~ '\.(pdf|dwg)$' then false
    when (storage.foldername(p_name))[2] = 'comments' then (storage.foldername(p_name))[3] = auth.uid()::text and public.can_see_unit(((storage.foldername(p_name))[1])::uuid)
    when (storage.foldername(p_name))[2] in ('plans', 'renders') then$b$);
  if n_read = d_read or n_write = d_write or n_write not like '%can_set_unit_photo%' or n_write not like '%''comments''%' then raise exception 'storage function patterns not found'; end if;
  execute n_read; execute n_write;
end $$;
