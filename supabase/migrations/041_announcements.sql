-- 041: announcements card (الإعلانات). Additive only.
-- * The manager writes posts (image or short muted video, title, description, links). The post date is automatic: the time of the manager's last update.
-- * A master ON/OFF switch (announcement_settings.enabled) shows or hides the card for every other user. The manager always sees the posts in the manager tab.
-- * Everyone signed in can read the posts only while the switch is ON; only the manager writes. Images live in vert-files under announcements/<post id>/.
create table if not exists public.announcement_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into public.announcement_settings (id, enabled) values (true, true) on conflict (id) do nothing;
create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(btrim(title)) between 1 and 150),
  description text check (description is null or length(description) <= 4000),
  image_path text,
  media_type text not null default 'image' check (media_type in ('image', 'video')),
  links jsonb not null default '[]'::jsonb,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists announcements_updated_idx on public.announcements (updated_at desc);

create or replace function public.tg_announcement_check() returns trigger language plpgsql as $$
declare l jsonb;
begin
  if jsonb_typeof(new.links) is distinct from 'array' or jsonb_array_length(new.links) > 10 then raise exception 'bad links'; end if;
  for l in select * from jsonb_array_elements(new.links) loop
    if jsonb_typeof(l) is distinct from 'object' or coalesce(l->>'url', '') !~* '^https?://[^\s]{3,}$' or length(l->>'url') > 500 or length(coalesce(l->>'label', '')) > 80 then raise exception 'bad link'; end if;
  end loop;
  if tg_op = 'INSERT' then new.created_by := coalesce(new.created_by, auth.uid()); end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists announcement_check on public.announcements;
create trigger announcement_check before insert or update on public.announcements for each row execute function public.tg_announcement_check();

create or replace function public.tg_announcement_settings_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists announcement_settings_touch on public.announcement_settings;
create trigger announcement_settings_touch before update on public.announcement_settings for each row execute function public.tg_announcement_settings_touch();

alter table public.announcement_settings enable row level security;
alter table public.announcements enable row level security;
drop policy if exists ann_settings_read on public.announcement_settings;
create policy ann_settings_read on public.announcement_settings for select to authenticated using (true);
drop policy if exists ann_settings_write on public.announcement_settings;
create policy ann_settings_write on public.announcement_settings for update to authenticated using (public.is_manager()) with check (public.is_manager());
drop policy if exists ann_read on public.announcements;
create policy ann_read on public.announcements for select to authenticated
  using (public.is_manager() or coalesce((select enabled from public.announcement_settings where id), false));
drop policy if exists ann_insert on public.announcements;
create policy ann_insert on public.announcements for insert to authenticated with check (public.is_manager());
drop policy if exists ann_update on public.announcements;
create policy ann_update on public.announcements for update to authenticated using (public.is_manager()) with check (public.is_manager());
drop policy if exists ann_delete on public.announcements;
create policy ann_delete on public.announcements for delete to authenticated using (public.is_manager());
grant select, insert, update, delete on public.announcements to authenticated;
grant select, update on public.announcement_settings to authenticated;

do $$
declare d_read text; d_write text; n_read text; n_write text;
begin
  d_read := pg_get_functiondef('public.storage_can_read(text)'::regprocedure);
  d_write := pg_get_functiondef('public.storage_can_write(text)'::regprocedure);
  n_read := replace(d_read, $a$when (storage.foldername(p_name))[1] = 'avatars' then$a$, $b$when (storage.foldername(p_name))[1] = 'announcements' then auth.uid() is not null and (public.is_manager() or coalesce((select enabled from public.announcement_settings where id), false))
    when (storage.foldername(p_name))[1] = 'avatars' then$b$);
  n_write := replace(d_write, $a$when (storage.foldername(p_name))[1] = 'unitphotos' then$a$, $b$when (storage.foldername(p_name))[1] = 'announcements' then public.is_manager()
    when (storage.foldername(p_name))[1] = 'unitphotos' then$b$);
  if n_read = d_read or n_write = d_write then raise exception 'storage function patterns not found'; end if;
  execute n_read; execute n_write;
end $$;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'announcements') then
      alter publication supabase_realtime add table public.announcements;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'announcement_settings') then
      alter publication supabase_realtime add table public.announcement_settings;
    end if;
  end if;
end $$;
