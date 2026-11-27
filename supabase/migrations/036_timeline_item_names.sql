-- 036: ready list of timeline item names ("البنود") the manager maintains in Settings > بيانات الاختيار.
-- The timeline's item field picks from this list. Existing timeline items are untouched; their current titles are copied into the list.
create table if not exists public.timeline_item_names (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 120),
  sort int not null default 100,
  created_at timestamptz not null default now()
);
create unique index if not exists timeline_item_names_name_uq on public.timeline_item_names (lower(btrim(name)));
alter table public.timeline_item_names enable row level security;
revoke all on public.timeline_item_names from anon;
revoke insert, update, delete on public.timeline_item_names from authenticated;
grant select on public.timeline_item_names to authenticated;
drop policy if exists timeline_item_names_select on public.timeline_item_names;
create policy timeline_item_names_select on public.timeline_item_names for select to authenticated using (public.my_role() in ('manager','engineer','tech_engineer','supervisor','accountant'));

insert into public.timeline_item_names (name, sort)
select btrim(title), 100 + row_number() over (order by btrim(title))::int
from public.timeline_items where btrim(title) <> '' group by btrim(title)
on conflict do nothing;

create or replace function public.manager_add_item_name(p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_manager() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_name is null or length(btrim(p_name)) = 0 then raise exception 'name required' using errcode = '22023'; end if;
  insert into public.timeline_item_names (name, sort) values (btrim(p_name), 1000) returning id into v_id;
  return v_id;
end $$;
create or replace function public.manager_delete_item_name(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_manager() then raise exception 'not allowed' using errcode = '42501'; end if;
  delete from public.timeline_item_names where id = p_id;
end $$;
revoke all on function public.manager_add_item_name(text), public.manager_delete_item_name(uuid) from public, anon;
grant execute on function public.manager_add_item_name(text), public.manager_delete_item_name(uuid) to authenticated;

-- Optional extras on a timeline item: a description and the craftsman responsible. Existing rows stay empty.
alter table public.timeline_items add column if not exists description text check (description is null or length(description) <= 2000);
alter table public.timeline_items add column if not exists craftsman_id uuid references public.craftsmen(id) on delete set null;
