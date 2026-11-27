-- 025: craftsmen (الصنايعية). Additive only.
-- * The manager keeps a list of craftsmen: code, name, phone, trade (blacksmith, plumber, carpenter, ...).
-- * The manager assigns each craftsman to units. A craftsman with no units is "available"; otherwise "working" with the number of units.
-- * Manager and engineers can read the list (and the real assigned-units count); only the manager changes anything. Accountants and clients see nothing.
-- * Engineers can already view every unit (migration 011), so they see each craftsman's units too (read-only).
create table if not exists public.craftsmen (
  id uuid primary key default gen_random_uuid(),
  code text not null check (length(btrim(code)) between 1 and 30),
  name text not null check (length(btrim(name)) between 1 and 120),
  phone text,
  trade text not null check (length(btrim(trade)) between 1 and 60),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists craftsmen_code_ci_uq on public.craftsmen (lower(btrim(code)));
create table if not exists public.craftsman_units (
  craftsman_id uuid not null references public.craftsmen(id) on delete cascade,
  unit_id uuid not null references public.units(id) on delete cascade,
  assigned_by uuid references public.profiles(id),
  assigned_at timestamptz not null default now(),
  primary key (craftsman_id, unit_id)
);
create index if not exists craftsman_units_unit_idx on public.craftsman_units(unit_id);

alter table public.craftsmen enable row level security;
alter table public.craftsman_units enable row level security;
revoke all on public.craftsmen, public.craftsman_units from anon;
revoke insert, update, delete on public.craftsmen, public.craftsman_units from authenticated;
grant select on public.craftsmen, public.craftsman_units to authenticated;
create policy craftsmen_select on public.craftsmen for select to authenticated using (public.my_role() in ('manager','engineer'));
create policy craftsman_units_select on public.craftsman_units for select to authenticated
  using (public.is_manager() or (public.my_role() = 'engineer' and public.can_see_unit(unit_id)));

create or replace function public.manager_save_craftsman(p_id uuid, p_code text, p_name text, p_phone text, p_trade text, p_active boolean default true)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_manager() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_code is null or length(btrim(p_code)) = 0 or p_name is null or length(btrim(p_name)) = 0 or p_trade is null or length(btrim(p_trade)) = 0 then
    raise exception 'code, name and trade required' using errcode = '22023';
  end if;
  if p_id is null then
    insert into public.craftsmen (code, name, phone, trade, active) values (btrim(p_code), btrim(p_name), nullif(btrim(p_phone), ''), btrim(p_trade), coalesce(p_active, true)) returning id into v_id;
  else
    update public.craftsmen set code = btrim(p_code), name = btrim(p_name), phone = nullif(btrim(p_phone), ''), trade = btrim(p_trade), active = coalesce(p_active, true) where id = p_id returning id into v_id;
    if v_id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end $$;

-- Replaces the craftsman's whole set of units (unknown unit ids are ignored).
create or replace function public.manager_set_craftsman_units(p_id uuid, p_units uuid[])
returns integer language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
  if not public.is_manager() then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.craftsmen where id = p_id) then raise exception 'not found' using errcode = 'P0002'; end if;
  delete from public.craftsman_units where craftsman_id = p_id and not (unit_id = any(coalesce(p_units, '{}')));
  insert into public.craftsman_units (craftsman_id, unit_id, assigned_by)
    select p_id, u.id, auth.uid() from public.units u where u.id = any(coalesce(p_units, '{}')) on conflict do nothing;
  select count(*) into v_n from public.craftsman_units where craftsman_id = p_id;
  return v_n;
end $$;

create or replace function public.manager_delete_craftsman(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_manager() then raise exception 'not allowed' using errcode = '42501'; end if;
  delete from public.craftsmen where id = p_id;
end $$;

-- Real number of units each craftsman is assigned to (manager and engineers only).
create or replace function public.craftsmen_unit_counts()
returns table (craftsman_id uuid, units bigint) language plpgsql stable security definer set search_path = public as $$
begin
  if public.my_role() not in ('manager','engineer') then return; end if;
  return query select c.craftsman_id, count(*) from public.craftsman_units c group by c.craftsman_id;
end $$;

revoke all on function public.manager_save_craftsman(uuid, text, text, text, text, boolean), public.manager_set_craftsman_units(uuid, uuid[]), public.manager_delete_craftsman(uuid), public.craftsmen_unit_counts() from public, anon;
grant execute on function public.manager_save_craftsman(uuid, text, text, text, text, boolean), public.manager_set_craftsman_units(uuid, uuid[]), public.manager_delete_craftsman(uuid), public.craftsmen_unit_counts() to authenticated;
