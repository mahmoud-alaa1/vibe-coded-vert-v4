-- 042: announcement posts can hold several pictures/clips that rotate by themselves, with a chosen card shape. Additive only.
-- media: [{path, kind}] (kind image|video), up to 10, at most 3 videos. slide_secs: seconds per slide (2-30). aspect: width:height of the media area.
alter table public.announcements add column if not exists media jsonb not null default '[]'::jsonb;
alter table public.announcements add column if not exists slide_secs int not null default 5 check (slide_secs between 2 and 30);
alter table public.announcements add column if not exists aspect text not null default '1:1' check (aspect in ('1:1', '2:1', '3:1', '4:1'));
-- carry over any single-media post made before this migration
update public.announcements set media = jsonb_build_array(jsonb_build_object('path', image_path, 'kind', media_type)) where image_path is not null and media = '[]'::jsonb;

create or replace function public.tg_announcement_check() returns trigger language plpgsql as $$
declare l jsonb; m jsonb; vids int := 0;
begin
  if jsonb_typeof(new.links) is distinct from 'array' or jsonb_array_length(new.links) > 10 then raise exception 'bad links'; end if;
  for l in select * from jsonb_array_elements(new.links) loop
    if jsonb_typeof(l) is distinct from 'object' or coalesce(l->>'url', '') !~* '^https?://[^\s]{3,}$' or length(l->>'url') > 500 or length(coalesce(l->>'label', '')) > 80 then raise exception 'bad link'; end if;
  end loop;
  if jsonb_typeof(new.media) is distinct from 'array' or jsonb_array_length(new.media) > 10 then raise exception 'bad media'; end if;
  for m in select * from jsonb_array_elements(new.media) loop
    if jsonb_typeof(m) is distinct from 'object' or coalesce(m->>'path', '') !~ '^announcements/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,80}$' or coalesce(m->>'kind', '') not in ('image', 'video') then raise exception 'bad media item'; end if;
    if m->>'kind' = 'video' then vids := vids + 1; end if;
  end loop;
  if vids > 3 then raise exception 'too many videos'; end if;
  if tg_op = 'INSERT' then new.created_by := coalesce(new.created_by, auth.uid()); end if;
  new.updated_at := now();
  return new;
end $$;

-- Audience per post: 'all' = team and clients, 'team' = everyone except clients. Independent of the master ON/OFF switch (OFF still hides everything from non-managers).
alter table public.announcements add column if not exists audience text not null default 'all' check (audience in ('all', 'team'));
create or replace function public.announcement_visible(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (
    public.is_manager()
    or (coalesce((select enabled from public.announcement_settings where id), false)
        and exists (select 1 from public.announcements a where a.id = p_id and (a.audience = 'all' or public.my_role() <> 'client'))))
$$;
revoke execute on function public.announcement_visible(uuid) from public, anon;
grant execute on function public.announcement_visible(uuid) to authenticated;
drop policy if exists ann_read on public.announcements;
create policy ann_read on public.announcements for select to authenticated
  using (public.is_manager() or (coalesce((select enabled from public.announcement_settings where id), false) and (audience = 'all' or public.my_role() <> 'client')));
do $$
declare d_read text; n_read text;
begin
  d_read := pg_get_functiondef('public.storage_can_read(text)'::regprocedure);
  n_read := replace(d_read, $a$when (storage.foldername(p_name))[1] = 'announcements' then auth.uid() is not null and (public.is_manager() or coalesce((select enabled from public.announcement_settings where id), false))$a$, $b$when (storage.foldername(p_name))[1] = 'announcements' then public.announcement_visible(((storage.foldername(p_name))[2])::uuid)$b$);
  if n_read = d_read then raise exception 'storage function pattern not found'; end if;
  execute n_read;
end $$;
