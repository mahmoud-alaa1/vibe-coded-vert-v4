-- VERT full database schema = all migrations 001..030 in order. Structure, RLS policies, storage policies and functions only. No data, no secrets.
-- Fresh project: paste this whole file in the Supabase SQL editor. Existing project: run only the migrations you have not applied (each is safe to re-run).

-- ===== 001_schema.sql =====
-- VERT schema. Runs on Supabase (auth.users, storage.* exist) and on the local test stub.
create extension if not exists pgcrypto;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text not null default '',
  phone text,
  role text not null check (role in ('manager','engineer','accountant','client')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.units (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  address text,
  client_id uuid references public.profiles(id) on delete set null,
  safety_limit numeric not null default 0 check (safety_limit >= 0),
  status text not null default 'active' check (status in ('active','paused','done')),
  created_at timestamptz not null default now()
);

create table public.unit_engineers (
  unit_id uuid not null references public.units(id) on delete cascade,
  engineer_id uuid not null references public.profiles(id) on delete cascade,
  primary key (unit_id, engineer_id)
);

create table public.timeline_items (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  title text not null,
  start_date date,
  end_date date,
  progress int not null default 0 check (progress between 0 and 100),
  status text not null default 'pending' check (status in ('pending','active','done')),
  sort int not null default 0
);

create table public.ledger (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  entry_date date not null default current_date,
  kind text not null check (kind in ('deposit','expense')),
  amount numeric not null check (amount > 0),
  method text not null check (method in ('cash','bank')),
  reference text,
  description text,
  attachment_path text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  report_date date not null default current_date,
  work_item text not null check (work_item in ('plumbing','plaster','electric','paint','other')),
  is_new_work boolean not null default false,
  description text not null,
  photos text[] not null default '{}',
  author_id uuid default auth.uid(),
  author_name text,
  created_at timestamptz not null default now()
);

create table public.report_reactions (
  report_id uuid not null references public.reports(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  value text not null check (value in ('like','dislike')),
  primary key (report_id, user_id)
);

create table public.report_comments (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.reports(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  author_name text,
  author_role text,
  body text not null check (length(btrim(body)) > 0 and length(body) <= 1000),
  created_at timestamptz not null default now()
);

create table public.plans (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  title text not null,
  file_path text,
  created_at timestamptz not null default now()
);

create table public.renders (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  title text not null,
  image_path text,
  created_at timestamptz not null default now()
);

create index on public.unit_engineers(engineer_id);
create index on public.units(client_id);
create index on public.ledger(unit_id);
create index on public.reports(unit_id);
create index on public.timeline_items(unit_id);
create index on public.report_comments(report_id);

-- ===== helper functions (security definer so RLS does not recurse) =====
create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() and active
$$;

create or replace function public.is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'manager' from public.profiles where id = auth.uid() and active), false)
$$;

create or replace function public.can_see_unit(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active and (
      p.role in ('manager','accountant')
      or (p.role = 'client' and exists (select 1 from public.units x where x.id = u and x.client_id = p.id))
      or (p.role = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = u and e.engineer_id = p.id))
    )
  )
$$;

create or replace function public.can_see_finance(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active and (
      p.role in ('manager','accountant')
      or (p.role = 'client' and exists (select 1 from public.units x where x.id = u and x.client_id = p.id))
    )
  )
$$;

create or replace function public.can_see_report(r uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_see_unit((select unit_id from public.reports where id = r))
$$;

-- ===== unit overview RPC: engineers get only the stop flag, never the amounts =====
create or replace function public.unit_overview(p_unit uuid default null)
returns table (
  id uuid, name text, address text, status text, safety_limit numeric,
  client_id uuid, client_name text, client_email text,
  progress int, deposits numeric, expenses numeric, balance numeric, stopped boolean,
  engineers jsonb
)
language sql stable security definer set search_path = public as $$
  select u.id, u.name, u.address, u.status,
    case when public.can_see_finance(u.id) then u.safety_limit end,
    u.client_id,
    case when public.my_role() in ('manager','accountant','client') then c.full_name end,
    case when public.my_role() in ('manager','accountant') then c.email end,
    coalesce((select round(avg(t.progress))::int from public.timeline_items t where t.unit_id = u.id), 0),
    case when public.can_see_finance(u.id) then f.dep end,
    case when public.can_see_finance(u.id) then f.exp end,
    case when public.can_see_finance(u.id) then f.dep - f.exp end,
    (f.dep - f.exp) < u.safety_limit,
    case when public.my_role() = 'manager' then
      coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.full_name))
                from public.unit_engineers ue join public.profiles e on e.id = ue.engineer_id
                where ue.unit_id = u.id), '[]'::jsonb) end
  from public.units u
  left join public.profiles c on c.id = u.client_id
  cross join lateral (
    select coalesce(sum(l.amount) filter (where l.kind = 'deposit'), 0) as dep,
           coalesce(sum(l.amount) filter (where l.kind = 'expense'), 0) as exp
    from public.ledger l where l.unit_id = u.id) f
  where public.can_see_unit(u.id) and (p_unit is null or u.id = p_unit)
  order by u.name
$$;

-- ===== triggers =====
create or replace function public.tg_report_before() returns trigger
language plpgsql security definer set search_path = public as $$
declare dep numeric; ex numeric; lim numeric;
begin
  new.author_id := auth.uid();
  select full_name into new.author_name from public.profiles where id = auth.uid();
  if new.is_new_work then
    select coalesce(sum(amount) filter (where kind='deposit'),0), coalesce(sum(amount) filter (where kind='expense'),0)
      into dep, ex from public.ledger where unit_id = new.unit_id;
    select safety_limit into lim from public.units where id = new.unit_id;
    if dep - ex < lim then
      raise exception 'financial_stop: balance below safety limit, new work is blocked' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
create trigger report_before before insert on public.reports for each row execute function public.tg_report_before();

create or replace function public.tg_comment_before() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.user_id := auth.uid();
  select full_name, role into new.author_name, new.author_role from public.profiles where id = auth.uid();
  return new;
end $$;
create trigger comment_before before insert on public.report_comments for each row execute function public.tg_comment_before();

create or replace function public.tg_ledger_before() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then new.created_by := auth.uid(); end if;
  return new;
end $$;
create trigger ledger_before before insert on public.ledger for each row execute function public.tg_ledger_before();

-- ===== manager-only profile update (role is never writable by the profile owner) =====
create or replace function public.manager_update_profile(p_id uuid, p_full_name text, p_phone text, p_role text, p_active boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_manager() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_id = auth.uid() and (p_role <> 'manager' or not p_active) then
    raise exception 'cannot demote or disable yourself' using errcode = 'P0001';
  end if;
  update public.profiles set full_name = p_full_name, phone = p_phone, role = p_role, active = p_active where id = p_id;
end $$;

create or replace function public.manager_set_engineers(p_unit uuid, p_engineers uuid[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_manager() then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.unit_engineers where unit_id = p_unit;
  insert into public.unit_engineers(unit_id, engineer_id)
    select p_unit, e from unnest(p_engineers) e
    where exists (select 1 from public.profiles where id = e and role = 'engineer');
end $$;

-- ===== 002_policies.sql =====
alter table public.profiles enable row level security;
alter table public.units enable row level security;
alter table public.unit_engineers enable row level security;
alter table public.timeline_items enable row level security;
alter table public.ledger enable row level security;
alter table public.reports enable row level security;
alter table public.report_reactions enable row level security;
alter table public.report_comments enable row level security;
alter table public.plans enable row level security;
alter table public.renders enable row level security;

-- default: nothing for anon, tight grants for authenticated
revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon;
grant usage on schema public to authenticated;
grant execute on all functions in schema public to authenticated;


grant select on public.profiles to authenticated;
grant update (full_name, phone) on public.profiles to authenticated;
grant select, insert, update, delete on public.units, public.unit_engineers, public.timeline_items,
  public.plans, public.renders to authenticated;
grant select, insert, update, delete on public.ledger to authenticated;
grant select, insert, update, delete on public.reports to authenticated;
grant select, insert, update, delete on public.report_reactions to authenticated;
grant select, insert, delete on public.report_comments to authenticated;

-- profiles
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_manager());
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- units & children
create policy units_select on public.units for select to authenticated using (public.can_see_unit(id));
create policy units_write on public.units for all to authenticated using (public.is_manager()) with check (public.is_manager());

create policy ue_select on public.unit_engineers for select to authenticated
  using (public.is_manager() or engineer_id = auth.uid());
create policy ue_write on public.unit_engineers for all to authenticated using (public.is_manager()) with check (public.is_manager());

create policy tl_select on public.timeline_items for select to authenticated using (public.can_see_unit(unit_id));
create policy tl_write on public.timeline_items for all to authenticated using (public.is_manager()) with check (public.is_manager());

create policy plans_select on public.plans for select to authenticated using (public.can_see_unit(unit_id));
create policy plans_write on public.plans for all to authenticated using (public.is_manager()) with check (public.is_manager());
create policy renders_select on public.renders for select to authenticated using (public.can_see_unit(unit_id));
create policy renders_write on public.renders for all to authenticated using (public.is_manager()) with check (public.is_manager());

-- ledger: manager and accountant add; engineers never read it
create policy ledger_select on public.ledger for select to authenticated using (public.can_see_finance(unit_id));
create policy ledger_insert on public.ledger for insert to authenticated
  with check (public.my_role() in ('manager','accountant'));
create policy ledger_update on public.ledger for update to authenticated using (public.is_manager()) with check (public.is_manager());
create policy ledger_delete on public.ledger for delete to authenticated using (public.is_manager());

-- reports
create policy reports_select on public.reports for select to authenticated using (public.can_see_unit(unit_id));
create policy reports_insert on public.reports for insert to authenticated
  with check (public.my_role() = 'manager'
    or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = reports.unit_id and e.engineer_id = auth.uid())));
create policy reports_update on public.reports for update to authenticated
  using (public.is_manager() or author_id = auth.uid()) with check (public.is_manager() or author_id = auth.uid());
create policy reports_delete on public.reports for delete to authenticated
  using (public.is_manager() or author_id = auth.uid());

-- reactions & comments
create policy rr_select on public.report_reactions for select to authenticated using (public.can_see_report(report_id));
create policy rr_insert on public.report_reactions for insert to authenticated
  with check (user_id = auth.uid() and public.can_see_report(report_id));
create policy rr_update on public.report_reactions for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and public.can_see_report(report_id));
create policy rr_delete on public.report_reactions for delete to authenticated using (user_id = auth.uid());

create policy rc_select on public.report_comments for select to authenticated using (public.can_see_report(report_id));
create policy rc_insert on public.report_comments for insert to authenticated
  with check (user_id = auth.uid() and public.can_see_report(report_id));
create policy rc_delete on public.report_comments for delete to authenticated
  using (user_id = auth.uid() or public.is_manager());

-- ===== 003_storage.sql =====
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

-- ===== 004_ping.sql =====
-- Public health check used by the daily keep-alive job (Supabase Free projects pause after ~7 days without activity).
create or replace function public.ping() returns text language sql stable security definer set search_path = public as $$ select 'ok'::text $$;
revoke all on function public.ping() from public;
grant execute on function public.ping() to anon, authenticated;

-- ===== 005_unit_code.sql =====
-- Unit code: a short code set by the manager (e.g. A-101), unique, shown everywhere.
alter table public.units add column if not exists code text;
update public.units set code = 'U-' || lpad(n::text, 3, '0')
  from (select id, row_number() over (order by created_at) n from public.units where code is null) x
  where public.units.id = x.id;
alter table public.units alter column code set not null;
alter table public.units add constraint units_code_not_blank check (length(btrim(code)) > 0);
create unique index if not exists units_code_unique on public.units (lower(btrim(code)));

drop function if exists public.unit_overview(uuid);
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
    case when public.my_role() = 'manager' then
      coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.full_name))
                from public.unit_engineers ue join public.profiles e on e.id = ue.engineer_id
                where ue.unit_id = u.id), '[]'::jsonb) end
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

-- ===== 006_work_items.sql =====
-- Work items (بنود): named items per unit, added by the engineer (or manager).
-- The accountant picks one when recording an expense ("this money was spent on item X").
create table if not exists public.work_items (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  title text not null check (length(btrim(title)) > 0),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create unique index if not exists work_items_unit_title_unique on public.work_items (unit_id, lower(btrim(title)));
alter table public.work_items enable row level security;
revoke all on public.work_items from anon;
grant select, insert, update, delete on public.work_items to authenticated;

create policy work_items_select on public.work_items for select to authenticated using (public.can_see_unit(unit_id));
create policy work_items_insert on public.work_items for insert to authenticated
  with check (public.my_role() = 'manager'
    or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = work_items.unit_id and e.engineer_id = auth.uid())));
create policy work_items_update on public.work_items for update to authenticated using (public.is_manager()) with check (public.is_manager());
create policy work_items_delete on public.work_items for delete to authenticated using (public.is_manager());

-- A new item is new work, so the financial stop blocks it (same rule as a new-work report).
create or replace function public.tg_work_item_before() returns trigger
language plpgsql security definer set search_path = public as $$
declare dep numeric; ex numeric; lim numeric;
begin
  select coalesce(sum(amount) filter (where kind='deposit'),0), coalesce(sum(amount) filter (where kind='expense'),0)
    into dep, ex from public.ledger where unit_id = new.unit_id;
  select safety_limit into lim from public.units where id = new.unit_id;
  if dep - ex < lim then
    raise exception 'financial_stop: balance below safety limit, new work is blocked' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger work_item_before before insert on public.work_items for each row execute function public.tg_work_item_before();

-- Link expenses and reports to an item (optional in the database; the app asks the accountant to choose).
alter table public.ledger add column if not exists work_item_id uuid references public.work_items(id) on delete set null;
alter table public.reports add column if not exists work_item_id uuid references public.work_items(id) on delete set null;

create or replace function public.tg_check_item_unit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.work_item_id is not null and not exists (select 1 from public.work_items w where w.id = new.work_item_id and w.unit_id = new.unit_id) then
    raise exception 'work item does not belong to this unit' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger ledger_item_unit before insert or update on public.ledger for each row execute function public.tg_check_item_unit();
create trigger reports_item_unit before insert or update on public.reports for each row execute function public.tg_check_item_unit();

-- ===== 007_media_feedback.sql =====
-- 1) Engineers can add plans and 3D renders for their assigned units (they could already add reports).
alter table public.plans add column if not exists created_by uuid default auth.uid();
alter table public.renders add column if not exists created_by uuid default auth.uid();

drop policy if exists plans_write on public.plans;
drop policy if exists renders_write on public.renders;
create policy plans_insert on public.plans for insert to authenticated
  with check (public.my_role() = 'manager'
    or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = plans.unit_id and e.engineer_id = auth.uid())));
create policy plans_update on public.plans for update to authenticated using (public.is_manager()) with check (public.is_manager());
create policy plans_delete on public.plans for delete to authenticated using (public.is_manager() or (created_by = auth.uid() and public.can_see_unit(unit_id)));
create policy renders_insert on public.renders for insert to authenticated
  with check (public.my_role() = 'manager'
    or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = renders.unit_id and e.engineer_id = auth.uid())));
create policy renders_update on public.renders for update to authenticated using (public.is_manager()) with check (public.is_manager());
create policy renders_delete on public.renders for delete to authenticated using (public.is_manager() or (created_by = auth.uid() and public.can_see_unit(unit_id)));

create or replace function public.storage_can_write(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case
    when (storage.foldername(p_name))[2] = 'ledger' then public.my_role() in ('manager','accountant')
    when (storage.foldername(p_name))[2] in ('plans', 'renders', 'reports') then public.is_manager() or (public.my_role() = 'engineer'
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[1])::uuid and e.engineer_id = auth.uid()))
    else false end
$$;

-- 2) Like / dislike and comments on plans and 3D renders (reports already had them).
create or replace function public.can_see_media(p_plan uuid, p_render uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_see_unit(coalesce((select unit_id from public.plans where id = p_plan), (select unit_id from public.renders where id = p_render)))
$$;
grant execute on function public.can_see_media(uuid, uuid) to authenticated;
revoke execute on function public.can_see_media(uuid, uuid) from public, anon;

create table public.media_reactions (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid references public.plans(id) on delete cascade,
  render_id uuid references public.renders(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  value text not null check (value in ('like','dislike')),
  created_at timestamptz not null default now(),
  check (num_nonnulls(plan_id, render_id) = 1)
);
create unique index media_reactions_plan_user on public.media_reactions (plan_id, user_id) where plan_id is not null;
create unique index media_reactions_render_user on public.media_reactions (render_id, user_id) where render_id is not null;

create table public.media_comments (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid references public.plans(id) on delete cascade,
  render_id uuid references public.renders(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  author_name text,
  author_role text,
  body text not null check (length(btrim(body)) > 0 and length(body) <= 1000),
  created_at timestamptz not null default now(),
  check (num_nonnulls(plan_id, render_id) = 1)
);
create trigger media_comment_before before insert on public.media_comments for each row execute function public.tg_comment_before();

alter table public.media_reactions enable row level security;
alter table public.media_comments enable row level security;
revoke all on public.media_reactions, public.media_comments from anon, public;
grant select, insert, update, delete on public.media_reactions to authenticated;
grant select, insert, delete on public.media_comments to authenticated;

create policy mr_select on public.media_reactions for select to authenticated using (public.can_see_media(plan_id, render_id));
create policy mr_insert on public.media_reactions for insert to authenticated with check (user_id = auth.uid() and public.can_see_media(plan_id, render_id));
create policy mr_update on public.media_reactions for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid() and public.can_see_media(plan_id, render_id));
create policy mr_delete on public.media_reactions for delete to authenticated using (user_id = auth.uid());
create policy mc_select on public.media_comments for select to authenticated using (public.can_see_media(plan_id, render_id));
create policy mc_insert on public.media_comments for insert to authenticated with check (user_id = auth.uid() and public.can_see_media(plan_id, render_id));
create policy mc_delete on public.media_comments for delete to authenticated using (user_id = auth.uid() or public.is_manager());

-- 3) Engineers can edit the timeline of their assigned units (manager keeps full access).
drop policy if exists tl_write on public.timeline_items;
create policy tl_insert on public.timeline_items for insert to authenticated
  with check (public.my_role() = 'manager'
    or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = timeline_items.unit_id and e.engineer_id = auth.uid())));
create policy tl_update on public.timeline_items for update to authenticated
  using (public.my_role() = 'manager'
    or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = timeline_items.unit_id and e.engineer_id = auth.uid())))
  with check (public.my_role() = 'manager'
    or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = timeline_items.unit_id and e.engineer_id = auth.uid())));
create policy tl_delete on public.timeline_items for delete to authenticated
  using (public.my_role() = 'manager'
    or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = timeline_items.unit_id and e.engineer_id = auth.uid())));

-- ===== 008_reports_timeline_items.sql =====
-- 008: reports and expenses link to the unit's timeline items (the fixed items). Additive only.
-- The older work_items table and the work_item_id columns stay untouched (history); the app no longer uses them for new records.
alter table public.reports add column if not exists timeline_item_id uuid references public.timeline_items(id) on delete set null;
alter table public.reports add column if not exists place text;
alter table public.ledger add column if not exists timeline_item_id uuid references public.timeline_items(id) on delete set null;

create or replace function public.tg_check_timeline_item_unit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.timeline_item_id is not null and not exists (select 1 from public.timeline_items t where t.id = new.timeline_item_id and t.unit_id = new.unit_id) then
    raise exception 'timeline item does not belong to this unit' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists ledger_tl_item_unit on public.ledger;
create trigger ledger_tl_item_unit before insert or update on public.ledger for each row execute function public.tg_check_timeline_item_unit();
drop trigger if exists reports_tl_item_unit on public.reports;
create trigger reports_tl_item_unit before insert or update on public.reports for each row execute function public.tg_check_timeline_item_unit();

-- Report date is automatic (today in Cairo). A report on an item that has not started yet counts as new work (financial stop applies).
create or replace function public.tg_report_before() returns trigger
language plpgsql security definer set search_path = public as $$
declare dep numeric; ex numeric; lim numeric; st text;
begin
  new.author_id := auth.uid();
  select full_name into new.author_name from public.profiles where id = auth.uid();
  new.report_date := (now() at time zone 'Africa/Cairo')::date;
  if new.timeline_item_id is not null then
    select status into st from public.timeline_items where id = new.timeline_item_id;
    if st = 'pending' then new.is_new_work := true; end if;
  end if;
  if new.is_new_work then
    select coalesce(sum(amount) filter (where kind='deposit'),0), coalesce(sum(amount) filter (where kind='expense'),0)
      into dep, ex from public.ledger where unit_id = new.unit_id;
    select safety_limit into lim from public.units where id = new.unit_id;
    if dep - ex < lim then
      raise exception 'financial_stop: balance below safety limit, new work is blocked' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;

-- ===== 009_support_messages.sql =====
-- 009: simple technical-support inbox. Any signed-in user sends a message; the manager reads all, others read their own. Additive only.
create table if not exists public.support_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  message text not null check (length(btrim(message)) between 1 and 2000),
  status text not null default 'open' check (status in ('open','done')),
  created_at timestamptz not null default now()
);
alter table public.support_messages enable row level security;
revoke all on public.support_messages from anon;
grant select, insert, update, delete on public.support_messages to authenticated;
create policy support_select on public.support_messages for select to authenticated using (user_id = auth.uid() or public.is_manager());
create policy support_insert on public.support_messages for insert to authenticated with check (user_id = auth.uid());
create policy support_update on public.support_messages for update to authenticated using (public.is_manager()) with check (public.is_manager());
create policy support_delete on public.support_messages for delete to authenticated using (public.is_manager());

-- ===== 010_timeline_duration.sql =====
-- 010: timeline items have a duration in working days. The database computes the end date (Fridays are skipped)
-- and the status from progress and start date. Additive only; older items without a duration are untouched.
alter table public.timeline_items add column if not exists duration_days int check (duration_days is null or duration_days between 1 and 3650);

create or replace function public.add_workdays(p_start date, p_days int) returns date
language plpgsql immutable as $$
declare d date := p_start; n int := 0;
begin
  -- The start day counts as day 1 unless it is a Friday. Friday (dow 5) is never counted.
  loop
    if extract(dow from d) <> 5 then n := n + 1; end if;
    exit when n >= p_days;
    d := d + 1;
  end loop;
  return d;
end $$;

create or replace function public.tg_timeline_duration() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.duration_days is not null then
    if new.start_date is null then raise exception 'start date is required when a duration is set' using errcode = '23514'; end if;
    new.end_date := public.add_workdays(new.start_date, new.duration_days);
    if new.progress >= 100 then new.status := 'done';
    elsif new.start_date > (now() at time zone 'Africa/Cairo')::date then new.status := 'pending';
    else new.status := 'active'; end if;
  end if;
  return new;
end $$;
drop trigger if exists timeline_duration on public.timeline_items;
create trigger timeline_duration before insert or update on public.timeline_items for each row execute function public.tg_timeline_duration();

-- ===== 011_staff_chat_engineer_view.sql =====
-- 011: (1) every engineer can SEE all units (read only), but acts (reports, plans, renders, timeline, likes, comments) only on his own units.
--      (2) staff chat for manager, engineers and accountants, optionally tagged with a unit. Additive only: no data is changed.

-- Engineers see every unit. Money is untouched: can_see_finance does not include engineers.
create or replace function public.can_see_unit(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active and (
      p.role in ('manager','accountant','engineer')
      or (p.role = 'client' and exists (select 1 from public.units x where x.id = u and x.client_id = p.id))
    )
  )
$$;

-- True when the caller is an engineer NOT assigned to the unit (he may look, not act).
create or replace function public.is_foreign_engineer(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p.role = 'engineer' from public.profiles p where p.id = auth.uid() and p.active), false)
     and not exists (select 1 from public.unit_engineers e where e.unit_id = u and e.engineer_id = auth.uid())
$$;
grant execute on function public.is_foreign_engineer(uuid) to authenticated;
revoke execute on function public.is_foreign_engineer(uuid) from public, anon;

-- Restrictive policies: a foreign engineer cannot like or comment on another unit's reports, plans or renders.
create policy rr_no_foreign_ins on public.report_reactions as restrictive for insert to authenticated
  with check (not public.is_foreign_engineer((select unit_id from public.reports where id = report_id)));
create policy rr_no_foreign_upd on public.report_reactions as restrictive for update to authenticated
  using (not public.is_foreign_engineer((select unit_id from public.reports where id = report_id)));
create policy rc_no_foreign_ins on public.report_comments as restrictive for insert to authenticated
  with check (not public.is_foreign_engineer((select unit_id from public.reports where id = report_id)));
create policy mr_no_foreign_ins on public.media_reactions as restrictive for insert to authenticated
  with check (not public.is_foreign_engineer(coalesce((select unit_id from public.plans where id = plan_id), (select unit_id from public.renders where id = render_id))));
create policy mr_no_foreign_upd on public.media_reactions as restrictive for update to authenticated
  using (not public.is_foreign_engineer(coalesce((select unit_id from public.plans where id = plan_id), (select unit_id from public.renders where id = render_id))));
create policy mc_no_foreign_ins on public.media_comments as restrictive for insert to authenticated
  with check (not public.is_foreign_engineer(coalesce((select unit_id from public.plans where id = plan_id), (select unit_id from public.renders where id = render_id))));

-- unit_overview: an engineer now gets, per unit, only his own entry in "engineers" (so the app can tell which units are his).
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
    case when public.my_role() in ('manager','engineer') then
      coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.full_name))
                from public.unit_engineers ue join public.profiles e on e.id = ue.engineer_id
                where ue.unit_id = u.id and (public.my_role() = 'manager' or ue.engineer_id = auth.uid())), '[]'::jsonb) end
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

-- Staff chat (manager, engineers, accountants). Clients are not part of it. A message may be tagged with a unit.
create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  author_name text,
  author_role text,
  unit_id uuid references public.units(id) on delete set null,
  body text not null check (length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists chat_messages_created_idx on public.chat_messages (created_at desc);
alter table public.chat_messages enable row level security;
revoke all on public.chat_messages from anon;
grant select, insert, delete on public.chat_messages to authenticated;
create policy chat_select on public.chat_messages for select to authenticated using (public.my_role() in ('manager','engineer','accountant'));
create policy chat_insert on public.chat_messages for insert to authenticated with check (author_id = auth.uid() and public.my_role() in ('manager','engineer','accountant'));
create policy chat_delete on public.chat_messages for delete to authenticated using (public.is_manager() or author_id = auth.uid());

create or replace function public.tg_chat_before() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.author_id := auth.uid();
  select full_name, role into new.author_name, new.author_role from public.profiles where id = auth.uid();
  return new;
end $$;
drop trigger if exists chat_before on public.chat_messages;
create trigger chat_before before insert on public.chat_messages for each row execute function public.tg_chat_before();

-- ===== 012_chat_mentions_unread.sql =====
-- 012: chat mentions (@unit code, @person) and unread tracking. Additive only: no data is changed or removed.
alter table public.chat_messages add column if not exists mentions jsonb not null default '[]'::jsonb;

-- Names of the people who can be mentioned (manager, engineers, accountants). Profiles are private, so this is a narrow, staff-only list.
create or replace function public.chat_members() returns table (id uuid, full_name text, role text)
language sql stable security definer set search_path = public as $$
  select p.id, p.full_name, p.role from public.profiles p
  where p.active and p.role in ('manager','engineer','accountant')
    and public.my_role() in ('manager','engineer','accountant')
  order by p.full_name
$$;
grant execute on function public.chat_members() to authenticated;
revoke execute on function public.chat_members() from public, anon;

-- When each person last opened the chat (drives the unread badge).
create table if not exists public.chat_reads (
  user_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
  last_read_at timestamptz not null default now()
);
alter table public.chat_reads enable row level security;
revoke all on public.chat_reads from anon;
grant select, insert, update on public.chat_reads to authenticated;
create policy chat_reads_select on public.chat_reads for select to authenticated using (user_id = auth.uid());
create policy chat_reads_insert on public.chat_reads for insert to authenticated with check (user_id = auth.uid() and public.my_role() in ('manager','engineer','accountant'));
create policy chat_reads_update on public.chat_reads for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ===== 013_chat_replies_receipts_media.sql =====
-- 013: chat replies, read receipts ("seen by"), images and voice notes. Additive only: no data is changed or removed.
alter table public.chat_messages add column if not exists reply_to uuid references public.chat_messages(id) on delete set null;
alter table public.chat_messages add column if not exists attachment_path text;
alter table public.chat_messages add column if not exists attachment_kind text check (attachment_kind in ('image','audio'));
alter table public.chat_messages add column if not exists attachment_secs int check (attachment_secs is null or attachment_secs between 0 and 600);

-- A message may be only an image or a voice note (empty text), otherwise text is required.
alter table public.chat_messages drop constraint if exists chat_messages_body_check;
alter table public.chat_messages add constraint chat_messages_body_check check (
  length(body) <= 2000 and (length(btrim(body)) >= 1 or (attachment_path is not null and attachment_kind is not null)));

-- Read receipts: staff can see when each colleague last opened the chat (a message is "seen" by everyone whose marker is newer).
drop policy if exists chat_reads_select on public.chat_reads;
create policy chat_reads_select on public.chat_reads for select to authenticated using (public.my_role() in ('manager','engineer','accountant'));

-- Chat files live in the same private bucket under chat/<author id>/<file>. Staff read them, the author writes and deletes his own.
create or replace function public.storage_can_read(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case
    when (storage.foldername(p_name))[1] = 'chat' then public.my_role() in ('manager','engineer','accountant')
    when (storage.foldername(p_name))[2] = 'ledger' then public.can_see_finance(((storage.foldername(p_name))[1])::uuid)
    when (storage.foldername(p_name))[2] in ('plans','renders','reports') then public.can_see_unit(((storage.foldername(p_name))[1])::uuid)
    else false end
$$;
create or replace function public.storage_can_write(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case
    when (storage.foldername(p_name))[1] = 'chat' then public.my_role() in ('manager','engineer','accountant') and (storage.foldername(p_name))[2] = auth.uid()::text
    when (storage.foldername(p_name))[2] = 'ledger' then public.my_role() in ('manager','accountant')
    when (storage.foldername(p_name))[2] in ('plans', 'renders', 'reports') then public.is_manager() or (public.my_role() = 'engineer'
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[1])::uuid and e.engineer_id = auth.uid()))
    else false end
$$;
create policy vert_chat_delete on storage.objects for delete to authenticated
  using (bucket_id = 'vert-files' and (storage.foldername(name))[1] = 'chat' and (storage.foldername(name))[2] = auth.uid()::text);

-- ===== 014_timeline_stage.sql =====
-- 014: execution state ("حالة التنفيذ") for timeline items: waiting for design, ready to start, started.
-- Additive. A stage is only used before the percentage starts (progress stays 0 while a stage is set).
-- stage null = the item uses the percentage as before. Existing rows are untouched.
alter table public.timeline_items add column if not exists stage text check (stage in ('waiting_design','ready','started'));

create or replace function public.tg_timeline_duration() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.duration_days is not null then
    if new.start_date is null then raise exception 'start date is required when a duration is set' using errcode = '23514'; end if;
    new.end_date := public.add_workdays(new.start_date, new.duration_days);
    if new.progress >= 100 then new.status := 'done';
    elsif new.start_date > (now() at time zone 'Africa/Cairo')::date then new.status := 'pending';
    else new.status := 'active'; end if;
  end if;
  -- A stage overrides the date-based status: waiting for design and ready are "not started" (pending), started is "in progress".
  if new.stage is not null then
    new.progress := 0;
    new.status := case when new.stage = 'started' then 'active' else 'pending' end;
  end if;
  return new;
end $$;

-- ===== 015_notifications.sql =====
-- 015: in-app notifications (bell). Nothing is stored per notification: the list is computed from existing tables
-- by a SECURITY INVOKER function, so row-level security decides what each person can see (an engineer never gets amounts).
-- Only one tiny table is added: when each person last opened the bell (for the unread badge). Additive only.
create table if not exists public.notif_reads (
  user_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
  seen_at timestamptz not null default now()
);
alter table public.notif_reads enable row level security;
revoke all on public.notif_reads from anon;
grant select, insert, update on public.notif_reads to authenticated;
create policy notif_reads_select on public.notif_reads for select to authenticated using (user_id = auth.uid());
create policy notif_reads_insert on public.notif_reads for insert to authenticated with check (user_id = auth.uid());
create policy notif_reads_update on public.notif_reads for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create or replace function public.my_notifications(p_limit int default 50)
returns table (kind text, unit_id uuid, unit_name text, actor_name text, label text, amount numeric, at timestamptz)
language sql stable security invoker set search_path = public as $$
  with me as (select auth.uid() as id, public.my_role() as role),
  mine as ( -- units this person is "on": engineers only their own, everyone else whatever RLS lets them see
    select u.id, u.name from public.units u, me
    where me.role <> 'engineer' or exists (select 1 from public.unit_engineers ue where ue.unit_id = u.id and ue.engineer_id = me.id)
  ),
  ev as (
    select 'report_added'::text k, r.unit_id, r.author_name actor, r.work_item::text lbl, null::numeric amt, r.created_at at
      from public.reports r where r.author_id is distinct from auth.uid() and r.unit_id in (select id from mine) and r.created_at > now() - interval '30 days'
    union all
    select 'report_comment', r.unit_id, c.author_name, null, null, c.created_at
      from public.report_comments c join public.reports r on r.id = c.report_id
      where c.user_id is distinct from auth.uid() and r.unit_id in (select id from mine) and c.created_at > now() - interval '30 days'
    union all
    select 'plan_added', p.unit_id, null, p.title, null, p.created_at from public.plans p
      where p.unit_id in (select id from mine) and p.created_at > now() - interval '30 days'
    union all
    select 'render_added', p.unit_id, null, p.title, null, p.created_at from public.renders p
      where p.unit_id in (select id from mine) and p.created_at > now() - interval '30 days'
    union all
    select 'deposit_added', l.unit_id, null, l.description, l.amount, l.created_at from public.ledger l
      where l.kind = 'deposit' and l.created_by is distinct from auth.uid() and l.unit_id in (select id from mine) and l.created_at > now() - interval '30 days'
    union all -- standing alerts: dated by the last money movement (or the end date), so they are "unread" only once
    select case when o.stopped then 'low_balance' else 'near_limit' end, o.id, null, null, o.balance,
      coalesce((select max(l.created_at) from public.ledger l where l.unit_id = o.id), now())
      from public.unit_overview() o
      where o.id in (select id from mine) and (o.stopped or (o.safety_limit is not null and o.balance is not null and o.safety_limit > 0 and o.balance < o.safety_limit * 1.2))
        and (o.stopped is true or o.safety_limit is not null)
    union all
    select 'item_overdue', t.unit_id, null, t.title, null, (t.end_date + 1)::timestamptz
      from public.timeline_items t, me
      where me.role in ('manager','engineer') and t.unit_id in (select id from mine) and t.end_date is not null and t.end_date < (now() at time zone 'Africa/Cairo')::date and t.progress < 100 and t.status <> 'done'
    union all
    select 'support_message', null, (select full_name from public.profiles where id = s.user_id), left(s.message, 80), null, s.created_at
      from public.support_messages s, me where me.role = 'manager' and s.status = 'open'
  )
  select ev.k, ev.unit_id, (select name from public.units where id = ev.unit_id), ev.actor, ev.lbl, ev.amt, ev.at
  from ev order by ev.at desc limit least(greatest(p_limit, 1), 100)
$$;
grant execute on function public.my_notifications(int) to authenticated;

-- ===== 016_photos.sql =====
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

-- ===== 017_status_merge.sql =====
-- 017: one "الحالة" field on timeline items with 8 choices:
--   waiting_design, waiting_payments, ready, started (stored in `stage`), then 25 / 50 / 75 / 100 (stored in `progress`).
-- Additive: only widens the allowed `stage` values (adds waiting_payments). No rows change. The trigger from 014 already
-- treats every stage except 'started' as "not started" (pending), so waiting_payments blocks nothing new and the financial stop still applies.
alter table public.timeline_items drop constraint if exists timeline_items_stage_check;
alter table public.timeline_items add constraint timeline_items_stage_check
  check (stage is null or stage in ('waiting_design','waiting_payments','ready','started'));

-- ===== 018_deposit_requests.sql =====
-- 018: client deposit requests (bank account / InstaPay) with proof of transfer, reviewed by the accountant. Additive only.
-- * payment_settings: where the client should transfer (account / InstaPay number) and an on/off switch per method. Accountant and manager edit it.
-- * deposit_requests: the client's claim + proof photo. It does NOT change the balance. Only an accountant/manager approving it writes a normal ledger deposit.
-- * Clients never write these tables directly: they call submit_deposit_request(); staff call review_deposit_request().
-- * A method that is switched off shows no number to the client (payment_methods() hides it) and cannot be used.
create table if not exists public.payment_settings (
  method text primary key check (method in ('bank','instapay')),
  enabled boolean not null default false,
  bank_name text,
  account_name text,
  account_number text,
  updated_at timestamptz not null default now(),
  constraint payment_enabled_needs_number check (not enabled or length(btrim(coalesce(account_number, ''))) > 0)
);
insert into public.payment_settings (method) values ('bank'), ('instapay') on conflict do nothing;
alter table public.payment_settings enable row level security;
revoke all on public.payment_settings from anon;
grant select, insert, update on public.payment_settings to authenticated;
create policy payment_settings_staff_select on public.payment_settings for select to authenticated using (public.my_role() in ('manager','accountant'));
create policy payment_settings_staff_write on public.payment_settings for update to authenticated using (public.my_role() in ('manager','accountant')) with check (public.my_role() in ('manager','accountant'));
create policy payment_settings_staff_insert on public.payment_settings for insert to authenticated with check (public.my_role() in ('manager','accountant'));

create table if not exists public.deposit_requests (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  client_id uuid not null references public.profiles(id),
  client_name text,
  method text not null check (method in ('bank','instapay')),
  amount numeric not null check (amount > 0),
  reference text,
  proof_path text not null,
  status text not null default 'pending' check (status in ('pending','confirmed','rejected')),
  review_note text,
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  ledger_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists deposit_requests_unit_idx on public.deposit_requests(unit_id, created_at desc);
alter table public.deposit_requests enable row level security;
revoke all on public.deposit_requests from anon;
revoke insert, update, delete on public.deposit_requests from authenticated;
grant select on public.deposit_requests to authenticated;
create policy deposit_requests_select on public.deposit_requests for select to authenticated
  using (public.my_role() in ('manager','accountant') or (public.my_role() = 'client' and client_id = auth.uid()));

-- What the client may see: the number only for a method that is switched on. Staff always see everything.
create or replace function public.payment_methods()
returns table (method text, enabled boolean, bank_name text, account_name text, account_number text)
language sql stable security definer set search_path = public as $$
  select s.method, s.enabled,
         case when s.enabled or public.my_role() in ('manager','accountant') then s.bank_name end,
         case when s.enabled or public.my_role() in ('manager','accountant') then s.account_name end,
         case when s.enabled or public.my_role() in ('manager','accountant') then s.account_number end
  from public.payment_settings s
  where public.my_role() in ('client','manager','accountant')
  order by s.method
$$;
grant execute on function public.payment_methods() to authenticated;

create or replace function public.submit_deposit_request(p_unit uuid, p_method text, p_amount numeric, p_reference text, p_proof text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_name text;
begin
  if public.my_role() is distinct from 'client' or not exists (select 1 from public.units u where u.id = p_unit and u.client_id = auth.uid()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if not exists (select 1 from public.payment_settings s where s.method = p_method and s.enabled) then
    raise exception 'method unavailable' using errcode = '22023';
  end if;
  if p_proof is null or p_proof not like 'deposits/' || p_unit::text || '/%' then raise exception 'bad proof path' using errcode = '22023'; end if;
  select full_name into v_name from public.profiles where id = auth.uid();
  insert into public.deposit_requests (unit_id, client_id, client_name, method, amount, reference, proof_path)
  values (p_unit, auth.uid(), v_name, p_method, p_amount, nullif(btrim(p_reference), ''), p_proof) returning id into v_id;
  return v_id;
end $$;
grant execute on function public.submit_deposit_request(uuid, text, numeric, text, text) to authenticated;

-- Approve (writes a normal deposit in the ledger, optionally with the amount that really arrived) or reject with a note.
create or replace function public.review_deposit_request(p_id uuid, p_approve boolean, p_note text default null, p_amount numeric default null)
returns void language plpgsql security definer set search_path = public as $$
declare d public.deposit_requests; v_ledger uuid; v_amt numeric;
begin
  if public.my_role() not in ('manager','accountant') then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into d from public.deposit_requests where id = p_id for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if d.status <> 'pending' then raise exception 'already reviewed' using errcode = '22023'; end if;
  if p_approve then
    v_amt := coalesce(p_amount, d.amount);
    if v_amt <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
    insert into public.ledger (unit_id, entry_date, kind, amount, method, reference, description, attachment_path, created_by)
    values (d.unit_id, (now() at time zone 'Africa/Cairo')::date, 'deposit', v_amt, 'bank',
            coalesce(d.reference, case d.method when 'instapay' then 'InstaPay' else 'Bank transfer' end),
            case d.method when 'instapay' then 'InstaPay (client request)' else 'Bank transfer (client request)' end, d.proof_path, auth.uid())
    returning id into v_ledger;
    update public.deposit_requests set status = 'confirmed', reviewed_by = auth.uid(), reviewed_at = now(), review_note = nullif(btrim(p_note), ''), ledger_id = v_ledger, amount = v_amt where id = p_id;
  else
    update public.deposit_requests set status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now(), review_note = nullif(btrim(p_note), '') where id = p_id;
  end if;
end $$;
grant execute on function public.review_deposit_request(uuid, boolean, text, numeric) to authenticated;

-- Storage: proofs live in deposits/<unit id>/<file>. Read: staff and that unit's client. Write: that unit's client. All earlier folders are kept as before.
create or replace function public.storage_can_read(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case
    when (storage.foldername(p_name))[1] = 'chat' then public.my_role() in ('manager','engineer','accountant')
    when (storage.foldername(p_name))[1] = 'deposits' then public.can_see_finance(((storage.foldername(p_name))[2])::uuid)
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
    when (storage.foldername(p_name))[1] = 'deposits' then public.my_role() = 'client' and public.can_see_unit(((storage.foldername(p_name))[2])::uuid)
    when (storage.foldername(p_name))[1] = 'avatars' then public.is_manager() or (storage.foldername(p_name))[2] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'unitphotos' then public.is_manager()
    when (storage.foldername(p_name))[2] = 'ledger' then public.my_role() in ('manager','accountant')
    when (storage.foldername(p_name))[2] in ('plans', 'renders', 'reports') then public.is_manager() or (public.my_role() = 'engineer'
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[1])::uuid and e.engineer_id = auth.uid()))
    else false end
$$;

-- Notifications (replaces the 015 function): adds deposit_request (staff) and deposit_rejected (client).
create or replace function public.my_notifications(p_limit int default 50)
returns table (kind text, unit_id uuid, unit_name text, actor_name text, label text, amount numeric, at timestamptz)
language sql stable security invoker set search_path = public as $$
  with me as (select auth.uid() as id, public.my_role() as role),
  mine as ( -- units this person is "on": engineers only their own, everyone else whatever RLS lets them see
    select u.id, u.name from public.units u, me
    where me.role <> 'engineer' or exists (select 1 from public.unit_engineers ue where ue.unit_id = u.id and ue.engineer_id = me.id)
  ),
  ev as (
    select 'report_added'::text k, r.unit_id, r.author_name actor, r.work_item::text lbl, null::numeric amt, r.created_at at
      from public.reports r where r.author_id is distinct from auth.uid() and r.unit_id in (select id from mine) and r.created_at > now() - interval '30 days'
    union all
    select 'report_comment', r.unit_id, c.author_name, null, null, c.created_at
      from public.report_comments c join public.reports r on r.id = c.report_id
      where c.user_id is distinct from auth.uid() and r.unit_id in (select id from mine) and c.created_at > now() - interval '30 days'
    union all
    select 'plan_added', p.unit_id, null, p.title, null, p.created_at from public.plans p
      where p.unit_id in (select id from mine) and p.created_at > now() - interval '30 days'
    union all
    select 'render_added', p.unit_id, null, p.title, null, p.created_at from public.renders p
      where p.unit_id in (select id from mine) and p.created_at > now() - interval '30 days'
    union all
    select 'deposit_added', l.unit_id, null, l.description, l.amount, l.created_at from public.ledger l
      where l.kind = 'deposit' and l.created_by is distinct from auth.uid() and l.unit_id in (select id from mine) and l.created_at > now() - interval '30 days'
    union all -- a client sent a deposit request: staff who handle money see it until it is reviewed
    select 'deposit_request', d.unit_id, d.client_name, null, d.amount, d.created_at
      from public.deposit_requests d, me
      where d.status = 'pending' and me.role in ('manager','accountant') and d.unit_id in (select id from mine)
    union all -- the client hears back when a request was rejected (an approved one shows up as "deposit_added")
    select 'deposit_rejected', d.unit_id, null, d.review_note, d.amount, d.reviewed_at
      from public.deposit_requests d, me
      where d.status = 'rejected' and d.client_id = me.id and d.reviewed_at > now() - interval '30 days'
    union all -- standing alerts: dated by the last money movement (or the end date), so they are "unread" only once
    select case when o.stopped then 'low_balance' else 'near_limit' end, o.id, null, null, o.balance,
      coalesce((select max(l.created_at) from public.ledger l where l.unit_id = o.id), now())
      from public.unit_overview() o
      where o.id in (select id from mine) and (o.stopped or (o.safety_limit is not null and o.balance is not null and o.safety_limit > 0 and o.balance < o.safety_limit * 1.2))
        and (o.stopped is true or o.safety_limit is not null)
    union all
    select 'item_overdue', t.unit_id, null, t.title, null, (t.end_date + 1)::timestamptz
      from public.timeline_items t, me
      where me.role in ('manager','engineer') and t.unit_id in (select id from mine) and t.end_date is not null and t.end_date < (now() at time zone 'Africa/Cairo')::date and t.progress < 100 and t.status <> 'done'
    union all
    select 'support_message', null, (select full_name from public.profiles where id = s.user_id), left(s.message, 80), null, s.created_at
      from public.support_messages s, me where me.role = 'manager' and s.status = 'open'
  )
  select ev.k, ev.unit_id, (select name from public.units where id = ev.unit_id), ev.actor, ev.lbl, ev.amt, ev.at
  from ev order by ev.at desc limit least(greatest(p_limit, 1), 100)
$$;
grant execute on function public.my_notifications(int) to authenticated;

-- ===== 019_email_manager_only.sql =====
-- Only the manager can change anyone's e-mail (engineers, clients, accountants, managers).
-- Layer 1 (already true): authenticated users can only UPDATE full_name and phone on profiles (column grant in 002).
-- Layer 2 (this file): a trigger refuses any e-mail change unless the caller is a manager, or the change comes from
-- the server side (service role / Edge Function admin-users, where auth.uid() is null). Additive: no rows change.
create or replace function public.profiles_email_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email is distinct from old.email and auth.uid() is not null and not public.is_manager() then
    raise exception 'only the manager can change an e-mail' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists profiles_email_guard on public.profiles;
create trigger profiles_email_guard before update of email on public.profiles
  for each row execute function public.profiles_email_guard();

-- ===== 020_realtime.sql =====
-- Realtime: let Supabase broadcast row changes (RLS still decides who hears what). Additive and idempotent.
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['chat_messages','chat_reads','reports','report_comments','report_reactions','plans','renders','ledger','timeline_items','deposit_requests','support_messages','work_items','units']
    loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- ===== 021_purchase_requests.sql =====
-- 021: engineer purchase / disbursement requests (طلب شراء / طلب صرف). Additive only.
-- * An engineer assigned to a unit picks a timeline item, describes what is needed, enters the invoice amount and attaches the invoice photo.
-- * Reviewed by the accountant or the manager. Approving it writes a normal EXPENSE in the ledger (so the unit balance drops) and tells the engineer. Rejecting needs no ledger change.
-- * Engineers never write the table directly: they call submit_purchase_request(); staff call review_purchase_request(). Engineers see only their own requests.
-- * Invoice photos live in purchases/<unit id>/<engineer id>/<file>; only that engineer, the manager and accountants can read them (clients cannot).
create table if not exists public.purchase_requests (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  item_id uuid references public.timeline_items(id) on delete set null,
  item_name text not null,
  engineer_id uuid not null references public.profiles(id),
  engineer_name text,
  description text not null check (length(btrim(description)) between 1 and 2000),
  amount numeric not null check (amount > 0),
  invoice_path text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  review_note text,
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  ledger_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists purchase_requests_unit_idx on public.purchase_requests(unit_id, created_at desc);
alter table public.purchase_requests enable row level security;
revoke all on public.purchase_requests from anon;
revoke insert, update, delete on public.purchase_requests from authenticated;
grant select on public.purchase_requests to authenticated;
create policy purchase_requests_select on public.purchase_requests for select to authenticated
  using (public.my_role() in ('manager','accountant') or (public.my_role() = 'engineer' and engineer_id = auth.uid()));

create or replace function public.submit_purchase_request(p_unit uuid, p_item uuid, p_description text, p_amount numeric, p_invoice text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_name text; v_item text;
begin
  if public.my_role() is distinct from 'engineer' or not exists (select 1 from public.unit_engineers e where e.unit_id = p_unit and e.engineer_id = auth.uid()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select title into v_item from public.timeline_items where id = p_item and unit_id = p_unit;
  if v_item is null then raise exception 'bad item' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if p_description is null or length(btrim(p_description)) = 0 then raise exception 'description required' using errcode = '22023'; end if;
  if p_invoice is null or p_invoice not like 'purchases/' || p_unit::text || '/' || auth.uid()::text || '/%' then raise exception 'bad invoice path' using errcode = '22023'; end if;
  select full_name into v_name from public.profiles where id = auth.uid();
  insert into public.purchase_requests (unit_id, item_id, item_name, engineer_id, engineer_name, description, amount, invoice_path)
  values (p_unit, p_item, v_item, auth.uid(), v_name, btrim(p_description), p_amount, p_invoice) returning id into v_id;
  return v_id;
end $$;
grant execute on function public.submit_purchase_request(uuid, uuid, text, numeric, text) to authenticated;

create or replace function public.review_purchase_request(p_id uuid, p_approve boolean, p_note text default null, p_amount numeric default null)
returns void language plpgsql security definer set search_path = public as $$
declare d public.purchase_requests; v_ledger uuid; v_amt numeric;
begin
  if coalesce(public.my_role(), '') not in ('manager','accountant') then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into d from public.purchase_requests where id = p_id for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if d.status <> 'pending' then raise exception 'already reviewed' using errcode = '22023'; end if;
  if p_approve then
    v_amt := coalesce(p_amount, d.amount);
    if v_amt <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
    insert into public.ledger (unit_id, entry_date, kind, amount, method, reference, description, created_by)
    values (d.unit_id, (now() at time zone 'Africa/Cairo')::date, 'expense', v_amt, 'cash', d.engineer_name,
            left('طلب شراء (' || d.item_name || '): ' || d.description, 300), auth.uid())
    returning id into v_ledger;
    update public.purchase_requests set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now(), review_note = nullif(btrim(p_note), ''), ledger_id = v_ledger, amount = v_amt where id = p_id;
  else
    update public.purchase_requests set status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now(), review_note = nullif(btrim(p_note), '') where id = p_id;
  end if;
end $$;
grant execute on function public.review_purchase_request(uuid, boolean, text, numeric) to authenticated;

-- Storage: invoices live in purchases/<unit id>/<engineer id>/<file>. Read: that engineer, manager, accountant. Write: that engineer, if assigned to the unit. Everything else is kept as before.
create or replace function public.storage_can_read(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case
    when (storage.foldername(p_name))[1] = 'chat' then public.my_role() in ('manager','engineer','accountant')
    when (storage.foldername(p_name))[1] = 'purchases' then public.my_role() in ('manager','accountant') or (public.my_role() = 'engineer' and (storage.foldername(p_name))[3] = auth.uid()::text)
    when (storage.foldername(p_name))[1] = 'deposits' then public.can_see_finance(((storage.foldername(p_name))[2])::uuid)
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
    when (storage.foldername(p_name))[1] = 'purchases' then public.my_role() = 'engineer' and (storage.foldername(p_name))[3] = auth.uid()::text
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[2])::uuid and e.engineer_id = auth.uid())
    when (storage.foldername(p_name))[1] = 'deposits' then public.my_role() = 'client' and public.can_see_unit(((storage.foldername(p_name))[2])::uuid)
    when (storage.foldername(p_name))[1] = 'avatars' then public.is_manager() or (storage.foldername(p_name))[2] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'unitphotos' then public.is_manager()
    when (storage.foldername(p_name))[2] = 'ledger' then public.my_role() in ('manager','accountant')
    when (storage.foldername(p_name))[2] in ('plans', 'renders', 'reports') then public.is_manager() or (public.my_role() = 'engineer'
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[1])::uuid and e.engineer_id = auth.uid()))
    else false end
$$;

-- Notifications (replaces the 018 function): adds purchase_request (staff) and purchase_approved / purchase_rejected (the engineer).
create or replace function public.my_notifications(p_limit int default 50)
returns table (kind text, unit_id uuid, unit_name text, actor_name text, label text, amount numeric, at timestamptz)
language sql stable security invoker set search_path = public as $$
  with me as (select auth.uid() as id, public.my_role() as role),
  mine as ( -- units this person is "on": engineers only their own, everyone else whatever RLS lets them see
    select u.id, u.name from public.units u, me
    where me.role <> 'engineer' or exists (select 1 from public.unit_engineers ue where ue.unit_id = u.id and ue.engineer_id = me.id)
  ),
  ev as (
    select 'report_added'::text k, r.unit_id, r.author_name actor, r.work_item::text lbl, null::numeric amt, r.created_at at
      from public.reports r where r.author_id is distinct from auth.uid() and r.unit_id in (select id from mine) and r.created_at > now() - interval '30 days'
    union all
    select 'report_comment', r.unit_id, c.author_name, null, null, c.created_at
      from public.report_comments c join public.reports r on r.id = c.report_id
      where c.user_id is distinct from auth.uid() and r.unit_id in (select id from mine) and c.created_at > now() - interval '30 days'
    union all
    select 'plan_added', p.unit_id, null, p.title, null, p.created_at from public.plans p
      where p.unit_id in (select id from mine) and p.created_at > now() - interval '30 days'
    union all
    select 'render_added', p.unit_id, null, p.title, null, p.created_at from public.renders p
      where p.unit_id in (select id from mine) and p.created_at > now() - interval '30 days'
    union all
    select 'deposit_added', l.unit_id, null, l.description, l.amount, l.created_at from public.ledger l
      where l.kind = 'deposit' and l.created_by is distinct from auth.uid() and l.unit_id in (select id from mine) and l.created_at > now() - interval '30 days'
    union all -- a client sent a deposit request: staff who handle money see it until it is reviewed
    select 'deposit_request', d.unit_id, d.client_name, null, d.amount, d.created_at
      from public.deposit_requests d, me
      where d.status = 'pending' and me.role in ('manager','accountant') and d.unit_id in (select id from mine)
    union all -- the client hears back when a request was rejected (an approved one shows up as "deposit_added")
    select 'deposit_rejected', d.unit_id, null, d.review_note, d.amount, d.reviewed_at
      from public.deposit_requests d, me
      where d.status = 'rejected' and d.client_id = me.id and d.reviewed_at > now() - interval '30 days'
    union all -- an engineer sent a purchase / disbursement request: staff who handle money see it until it is reviewed
    select 'purchase_request', p.unit_id, p.engineer_name, p.item_name, null::numeric, p.created_at
      from public.purchase_requests p, me
      where p.status = 'pending' and me.role in ('manager','accountant') and p.unit_id in (select id from mine)
    union all -- the engineer hears back (no amount is shown to engineers here)
    select case when p.status = 'approved' then 'purchase_approved' else 'purchase_rejected' end, p.unit_id, null, p.item_name, null::numeric, p.reviewed_at
      from public.purchase_requests p, me
      where p.status in ('approved','rejected') and p.engineer_id = me.id and p.reviewed_at > now() - interval '30 days'
    union all -- standing alerts: dated by the last money movement (or the end date), so they are "unread" only once
    select case when o.stopped then 'low_balance' else 'near_limit' end, o.id, null, null, o.balance,
      coalesce((select max(l.created_at) from public.ledger l where l.unit_id = o.id), now())
      from public.unit_overview() o
      where o.id in (select id from mine) and (o.stopped or (o.safety_limit is not null and o.balance is not null and o.safety_limit > 0 and o.balance < o.safety_limit * 1.2))
        and (o.stopped is true or o.safety_limit is not null)
    union all
    select 'item_overdue', t.unit_id, null, t.title, null, (t.end_date + 1)::timestamptz
      from public.timeline_items t, me
      where me.role in ('manager','engineer') and t.unit_id in (select id from mine) and t.end_date is not null and t.end_date < (now() at time zone 'Africa/Cairo')::date and t.progress < 100 and t.status <> 'done'
    union all
    select 'support_message', null, (select full_name from public.profiles where id = s.user_id), left(s.message, 80), null, s.created_at
      from public.support_messages s, me where me.role = 'manager' and s.status = 'open'
  )
  select ev.k, ev.unit_id, (select name from public.units where id = ev.unit_id), ev.actor, ev.lbl, ev.amt, ev.at
  from ev order by ev.at desc limit least(greatest(p_limit, 1), 100)
$$;
grant execute on function public.my_notifications(int) to authenticated;

-- Realtime for the new table (only if the publication exists).
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'purchase_requests') then
    alter publication supabase_realtime add table public.purchase_requests;
  end if;
end $$;

-- ===== 022_suppliers.sql =====
-- 022: suppliers list (الموردين) + supplier invoices + supplier on purchase requests. Additive only (replaces the 021 submit function and storage helpers).
-- * The manager registers suppliers (code, name, phone, category such as wood / plumbing / electrical, branch address).
-- * Engineers, accountants (and the manager) log every invoice drawn from a supplier: date, who, unit code, optional description, cash or credit, amount typed by hand, invoice photo.
-- * Supplier account: cash invoice = 0, credit (آجل) invoice = negative (we owe the supplier). Units and clients are NOT affected; nothing is written to the ledger.
-- * Engineers see the supplier list and only their own invoices; staff see everything. Clients see nothing. No balances are shown to engineers.
-- * A purchase request now names a registered supplier or a free-text "other supplier".
create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (length(btrim(code)) between 1 and 30),
  name text not null check (length(btrim(name)) between 1 and 120),
  phone text,
  category text,
  branch_address text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.suppliers enable row level security;
revoke all on public.suppliers from anon;
revoke insert, update, delete on public.suppliers from authenticated;
grant select on public.suppliers to authenticated;
create policy suppliers_select on public.suppliers for select to authenticated using (public.my_role() in ('manager','accountant','engineer'));

create table if not exists public.supplier_invoices (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  unit_id uuid references public.units(id) on delete set null,
  unit_code text,
  invoice_date date not null default ((now() at time zone 'Africa/Cairo')::date),
  added_by uuid not null references public.profiles(id),
  added_by_name text,
  added_by_role text,
  description text,
  kind text not null check (kind in ('cash','credit')),
  amount numeric not null check (amount > 0),
  invoice_path text not null,
  created_at timestamptz not null default now()
);
create index if not exists supplier_invoices_idx on public.supplier_invoices(supplier_id, invoice_date desc, created_at desc);
alter table public.supplier_invoices enable row level security;
revoke all on public.supplier_invoices from anon;
revoke insert, update, delete on public.supplier_invoices from authenticated;
grant select on public.supplier_invoices to authenticated;
create policy supplier_invoices_select on public.supplier_invoices for select to authenticated
  using (public.my_role() in ('manager','accountant') or (public.my_role() = 'engineer' and added_by = auth.uid()));

create or replace function public.manager_save_supplier(p_id uuid, p_code text, p_name text, p_phone text, p_category text, p_branch text, p_active boolean default true)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_manager() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_code is null or length(btrim(p_code)) = 0 or p_name is null or length(btrim(p_name)) = 0 then raise exception 'code and name required' using errcode = '22023'; end if;
  if p_id is null then
    insert into public.suppliers (code, name, phone, category, branch_address, active)
    values (btrim(p_code), btrim(p_name), nullif(btrim(p_phone), ''), nullif(btrim(p_category), ''), nullif(btrim(p_branch), ''), coalesce(p_active, true)) returning id into v_id;
  else
    update public.suppliers set code = btrim(p_code), name = btrim(p_name), phone = nullif(btrim(p_phone), ''), category = nullif(btrim(p_category), ''),
      branch_address = nullif(btrim(p_branch), ''), active = coalesce(p_active, true) where id = p_id returning id into v_id;
    if v_id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end $$;
grant execute on function public.manager_save_supplier(uuid, text, text, text, text, text, boolean) to authenticated;

create or replace function public.add_supplier_invoice(p_supplier uuid, p_unit uuid, p_date date, p_description text, p_kind text, p_amount numeric, p_invoice text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_role text := public.my_role(); v_name text; v_code text;
begin
  if coalesce(v_role, '') not in ('manager','accountant','engineer') then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.suppliers where id = p_supplier and active) then raise exception 'bad supplier' using errcode = '22023'; end if;
  select code into v_code from public.units where id = p_unit;
  if v_code is null then raise exception 'bad unit' using errcode = '22023'; end if;
  if v_role = 'engineer' and not exists (select 1 from public.unit_engineers e where e.unit_id = p_unit and e.engineer_id = auth.uid()) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_kind not in ('cash','credit') then raise exception 'bad kind' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if p_invoice is null or p_invoice not like 'supplier-invoices/' || p_supplier::text || '/' || auth.uid()::text || '/%' then raise exception 'bad invoice path' using errcode = '22023'; end if;
  select full_name into v_name from public.profiles where id = auth.uid();
  insert into public.supplier_invoices (supplier_id, unit_id, unit_code, invoice_date, added_by, added_by_name, added_by_role, description, kind, amount, invoice_path)
  values (p_supplier, p_unit, v_code, coalesce(p_date, (now() at time zone 'Africa/Cairo')::date), auth.uid(), v_name, v_role, nullif(btrim(p_description), ''), p_kind, p_amount, p_invoice)
  returning id into v_id;
  return v_id;
end $$;
grant execute on function public.add_supplier_invoice(uuid, uuid, date, text, text, numeric, text) to authenticated;

-- Supplier account: cash = 0, credit = negative. Staff only (engineers never see balances).
create or replace function public.supplier_balances()
returns table (supplier_id uuid, balance numeric, credit_total numeric, cash_total numeric, invoices int)
language sql stable security definer set search_path = public as $$
  select s.id,
         -coalesce(sum(i.amount) filter (where i.kind = 'credit'), 0),
         coalesce(sum(i.amount) filter (where i.kind = 'credit'), 0),
         coalesce(sum(i.amount) filter (where i.kind = 'cash'), 0),
         count(i.id)::int
  from public.suppliers s left join public.supplier_invoices i on i.supplier_id = s.id
  where public.my_role() in ('manager','accountant')
  group by s.id
$$;
grant execute on function public.supplier_balances() to authenticated;

-- Purchase requests: pick a registered supplier or type "other supplier".
alter table public.purchase_requests add column if not exists supplier_id uuid references public.suppliers(id) on delete set null;
alter table public.purchase_requests add column if not exists supplier_name text;
drop function if exists public.submit_purchase_request(uuid, uuid, text, numeric, text);
create or replace function public.submit_purchase_request(p_unit uuid, p_item uuid, p_description text, p_amount numeric, p_invoice text, p_supplier uuid default null, p_supplier_name text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_name text; v_item text; v_sup text;
begin
  if public.my_role() is distinct from 'engineer' or not exists (select 1 from public.unit_engineers e where e.unit_id = p_unit and e.engineer_id = auth.uid()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select title into v_item from public.timeline_items where id = p_item and unit_id = p_unit;
  if v_item is null then raise exception 'bad item' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if p_description is null or length(btrim(p_description)) = 0 then raise exception 'description required' using errcode = '22023'; end if;
  if p_invoice is null or p_invoice not like 'purchases/' || p_unit::text || '/' || auth.uid()::text || '/%' then raise exception 'bad invoice path' using errcode = '22023'; end if;
  if p_supplier is not null then
    select name into v_sup from public.suppliers where id = p_supplier and active;
    if v_sup is null then raise exception 'bad supplier' using errcode = '22023'; end if;
  else
    v_sup := nullif(btrim(p_supplier_name), '');
    if v_sup is null then raise exception 'supplier required' using errcode = '22023'; end if;
  end if;
  select full_name into v_name from public.profiles where id = auth.uid();
  insert into public.purchase_requests (unit_id, item_id, item_name, engineer_id, engineer_name, description, amount, invoice_path, supplier_id, supplier_name)
  values (p_unit, p_item, v_item, auth.uid(), v_name, btrim(p_description), p_amount, p_invoice, p_supplier, left(v_sup, 120)) returning id into v_id;
  return v_id;
end $$;
grant execute on function public.submit_purchase_request(uuid, uuid, text, numeric, text, uuid, text) to authenticated;

-- Storage: supplier invoices live in supplier-invoices/<supplier id>/<uploader id>/<file>. Read: uploader, manager, accountant. Write: uploader (manager, accountant or engineer). Everything else as in 021.
create or replace function public.storage_can_read(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case
    when (storage.foldername(p_name))[1] = 'chat' then public.my_role() in ('manager','engineer','accountant')
    when (storage.foldername(p_name))[1] = 'purchases' then public.my_role() in ('manager','accountant') or (public.my_role() = 'engineer' and (storage.foldername(p_name))[3] = auth.uid()::text)
    when (storage.foldername(p_name))[1] = 'supplier-invoices' then public.my_role() in ('manager','accountant') or (public.my_role() = 'engineer' and (storage.foldername(p_name))[3] = auth.uid()::text)
    when (storage.foldername(p_name))[1] = 'deposits' then public.can_see_finance(((storage.foldername(p_name))[2])::uuid)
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
    when (storage.foldername(p_name))[1] = 'purchases' then public.my_role() = 'engineer' and (storage.foldername(p_name))[3] = auth.uid()::text
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[2])::uuid and e.engineer_id = auth.uid())
    when (storage.foldername(p_name))[1] = 'supplier-invoices' then public.my_role() in ('manager','accountant','engineer') and (storage.foldername(p_name))[3] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'deposits' then public.my_role() = 'client' and public.can_see_unit(((storage.foldername(p_name))[2])::uuid)
    when (storage.foldername(p_name))[1] = 'avatars' then public.is_manager() or (storage.foldername(p_name))[2] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'unitphotos' then public.is_manager()
    when (storage.foldername(p_name))[2] = 'ledger' then public.my_role() in ('manager','accountant')
    when (storage.foldername(p_name))[2] in ('plans', 'renders', 'reports') then public.is_manager() or (public.my_role() = 'engineer'
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[1])::uuid and e.engineer_id = auth.uid()))
    else false end
$$;

do $$ declare t text; begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['suppliers','supplier_invoices'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- ===== 023_supplier_categories_payments.sql =====
-- 023: supplier categories (ready list, manager adds more from Settings), unique supplier codes (case-insensitive), supplier payments (سداد), and the inactive-user role-check fix for deposit reviews. Additive / replaces functions only.
create table if not exists public.supplier_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 60),
  sort int not null default 100,
  created_at timestamptz not null default now()
);
create unique index if not exists supplier_categories_name_uq on public.supplier_categories (lower(btrim(name)));
alter table public.supplier_categories enable row level security;
revoke all on public.supplier_categories from anon;
revoke insert, update, delete on public.supplier_categories from authenticated;
grant select on public.supplier_categories to authenticated;
create policy supplier_categories_select on public.supplier_categories for select to authenticated using (public.my_role() in ('manager','accountant','engineer'));
insert into public.supplier_categories (name, sort) values
  ('أدوات سباكة', 1), ('أدوات كهرباء', 2), ('أدوات صحية', 3), ('سيراميك', 4), ('رخام', 5), ('دهانات', 6), ('أجهزة منزلية', 7), ('أثاث', 8),
  ('أخشاب', 9), ('ديكورات', 10), ('تشوينات', 11), ('حدايد وبويات', 12), ('عدد', 13), ('سجاد وستائر', 14), ('زجاج ومرايات', 15), ('غير ذلك', 16)
on conflict do nothing;

create or replace function public.manager_add_supplier_category(p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_manager() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_name is null or length(btrim(p_name)) = 0 then raise exception 'name required' using errcode = '22023'; end if;
  insert into public.supplier_categories (name, sort) values (btrim(p_name), 1000) returning id into v_id;
  return v_id;
end $$;
grant execute on function public.manager_add_supplier_category(text) to authenticated;
-- Removing a category never changes existing suppliers (they keep the text they were saved with).
create or replace function public.manager_delete_supplier_category(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_manager() then raise exception 'not allowed' using errcode = '42501'; end if;
  delete from public.supplier_categories where id = p_id;
end $$;
grant execute on function public.manager_delete_supplier_category(uuid) to authenticated;

-- A supplier code can never repeat (also ignoring case and spaces); the category must come from the list.
create unique index if not exists suppliers_code_ci_uq on public.suppliers (lower(btrim(code)));
create or replace function public.manager_save_supplier(p_id uuid, p_code text, p_name text, p_phone text, p_category text, p_branch text, p_active boolean default true)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_cat text := nullif(btrim(p_category), '');
begin
  if not public.is_manager() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_code is null or length(btrim(p_code)) = 0 or p_name is null or length(btrim(p_name)) = 0 then raise exception 'code and name required' using errcode = '22023'; end if;
  if v_cat is not null and not exists (select 1 from public.supplier_categories where lower(btrim(name)) = lower(v_cat))
     and not (p_id is not null and exists (select 1 from public.suppliers where id = p_id and category = v_cat)) then
    raise exception 'unknown category' using errcode = '22023';
  end if;
  if p_id is null then
    insert into public.suppliers (code, name, phone, category, branch_address, active)
    values (btrim(p_code), btrim(p_name), nullif(btrim(p_phone), ''), v_cat, nullif(btrim(p_branch), ''), coalesce(p_active, true)) returning id into v_id;
  else
    update public.suppliers set code = btrim(p_code), name = btrim(p_name), phone = nullif(btrim(p_phone), ''), category = v_cat,
      branch_address = nullif(btrim(p_branch), ''), active = coalesce(p_active, true) where id = p_id returning id into v_id;
    if v_id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end $$;

-- Payments to a supplier (سداد): dated, recorded by the accountant or the manager on the supplier's page. They raise the supplier account back toward zero. Units and clients are not affected.
create table if not exists public.supplier_payments (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  payment_date date not null default ((now() at time zone 'Africa/Cairo')::date),
  amount numeric not null check (amount > 0),
  method text not null default 'cash' check (method in ('cash','bank','instapay')),
  note text,
  paid_by uuid not null references public.profiles(id),
  paid_by_name text,
  created_at timestamptz not null default now()
);
create index if not exists supplier_payments_idx on public.supplier_payments(supplier_id, payment_date desc, created_at desc);
alter table public.supplier_payments enable row level security;
revoke all on public.supplier_payments from anon;
revoke insert, update, delete on public.supplier_payments from authenticated;
grant select on public.supplier_payments to authenticated;
create policy supplier_payments_select on public.supplier_payments for select to authenticated using (public.my_role() in ('manager','accountant'));

create or replace function public.add_supplier_payment(p_supplier uuid, p_date date, p_amount numeric, p_method text, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_name text;
begin
  if coalesce(public.my_role(), '') not in ('manager','accountant') then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.suppliers where id = p_supplier) then raise exception 'bad supplier' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if p_method not in ('cash','bank','instapay') then raise exception 'bad method' using errcode = '22023'; end if;
  select full_name into v_name from public.profiles where id = auth.uid();
  insert into public.supplier_payments (supplier_id, payment_date, amount, method, note, paid_by, paid_by_name)
  values (p_supplier, coalesce(p_date, (now() at time zone 'Africa/Cairo')::date), p_amount, p_method, nullif(btrim(p_note), ''), auth.uid(), v_name) returning id into v_id;
  return v_id;
end $$;
grant execute on function public.add_supplier_payment(uuid, date, numeric, text, text) to authenticated;

-- Supplier account = payments - credit invoices (cash invoices count as zero). Negative = we owe the supplier. Staff only.
drop function if exists public.supplier_balances();
create or replace function public.supplier_balances()
returns table (supplier_id uuid, balance numeric, credit_total numeric, cash_total numeric, paid_total numeric, invoices int)
language sql stable security definer set search_path = public as $$
  select s.id,
         coalesce((select sum(p.amount) from public.supplier_payments p where p.supplier_id = s.id), 0)
           - coalesce((select sum(i.amount) from public.supplier_invoices i where i.supplier_id = s.id and i.kind = 'credit'), 0),
         coalesce((select sum(i.amount) from public.supplier_invoices i where i.supplier_id = s.id and i.kind = 'credit'), 0),
         coalesce((select sum(i.amount) from public.supplier_invoices i where i.supplier_id = s.id and i.kind = 'cash'), 0),
         coalesce((select sum(p.amount) from public.supplier_payments p where p.supplier_id = s.id), 0),
         (select count(*)::int from public.supplier_invoices i where i.supplier_id = s.id)
  from public.suppliers s
  where public.my_role() in ('manager','accountant')
$$;
grant execute on function public.supplier_balances() to authenticated;

-- Fix: an inactive user (my_role() = null) must not pass the role check of the deposit review.
create or replace function public.review_deposit_request(p_id uuid, p_approve boolean, p_note text default null, p_amount numeric default null)
returns void language plpgsql security definer set search_path = public as $$
declare d public.deposit_requests; v_ledger uuid; v_amt numeric;
begin
  if coalesce(public.my_role(), '') not in ('manager','accountant') then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into d from public.deposit_requests where id = p_id for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if d.status <> 'pending' then raise exception 'already reviewed' using errcode = '22023'; end if;
  if p_approve then
    v_amt := coalesce(p_amount, d.amount);
    if v_amt <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
    insert into public.ledger (unit_id, entry_date, kind, amount, method, reference, description, attachment_path, created_by)
    values (d.unit_id, (now() at time zone 'Africa/Cairo')::date, 'deposit', v_amt, 'bank',
            coalesce(d.reference, case d.method when 'instapay' then 'InstaPay' else 'Bank transfer' end),
            case d.method when 'instapay' then 'InstaPay (client request)' else 'Bank transfer (client request)' end, d.proof_path, auth.uid())
    returning id into v_ledger;
    update public.deposit_requests set status = 'confirmed', reviewed_by = auth.uid(), reviewed_at = now(), review_note = nullif(btrim(p_note), ''), ledger_id = v_ledger, amount = v_amt where id = p_id;
  else
    update public.deposit_requests set status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now(), review_note = nullif(btrim(p_note), '') where id = p_id;
  end if;
end $$;
grant execute on function public.review_deposit_request(uuid, boolean, text, numeric) to authenticated;

do $$ declare t text; begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['supplier_categories','supplier_payments'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- ===== 024_invoice_register.sql =====
-- 024: invoice register (سجل الفواتير). Additive only.
-- Every invoice an engineer or accountant (or the manager) uploads gets an automatic, unique, unchangeable code (INV-000001, INV-000002, ...).
-- Three sources feed it, each through a trigger so nobody can skip or choose a code:
--   purchase_requests (engineer's purchase / disbursement request invoice)  -> type 'purchase'
--   supplier_invoices (invoice drawn from a supplier, cash or credit)       -> type 'purchase'
--   supplier_payments (payment to a supplier, سداد)                         -> type 'payment'
-- The register is append-only: no role can update or delete rows (database trigger + no privileges). The code survives even if the source row is later removed.
-- Staff (manager, accountant) read everything; an engineer reads only the rows they created; clients read nothing.
create sequence if not exists public.invoice_code_seq;
create table if not exists public.invoice_register (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  kind text not null check (kind in ('purchase','payment')),
  source text not null check (source in ('purchase_request','supplier_invoice','supplier_payment')),
  source_id uuid not null,
  category text,
  supplier_id uuid,
  supplier_name text,
  unit_id uuid,
  unit_code text,
  person_id uuid,
  person_name text,
  person_role text,
  amount numeric,
  pay_type text,
  description text,
  invoice_date date,
  invoice_path text,
  created_at timestamptz not null default now(),
  unique (source, source_id)
);
create index if not exists invoice_register_date_idx on public.invoice_register(invoice_date desc, created_at desc);
alter table public.invoice_register enable row level security;
revoke all on public.invoice_register from anon;
revoke insert, update, delete, truncate on public.invoice_register from authenticated;
grant select on public.invoice_register to authenticated;
create policy invoice_register_select on public.invoice_register for select to authenticated
  using (public.my_role() in ('manager','accountant') or (public.my_role() = 'engineer' and person_id = auth.uid()));

create or replace function public.invoice_register_readonly() returns trigger language plpgsql as $$
begin raise exception 'invoice register is read-only' using errcode = '42501'; end $$;
drop trigger if exists invoice_register_no_change on public.invoice_register;
create trigger invoice_register_no_change before update or delete on public.invoice_register for each row execute function public.invoice_register_readonly();

create or replace function public.register_invoice() returns trigger language plpgsql security definer set search_path = public as $$
declare v_code text := 'INV-' || lpad(nextval('public.invoice_code_seq')::text, 6, '0'); v_cat text; v_unit text; v_role text; v_sup text;
begin
  if tg_table_name = 'purchase_requests' then
    select category into v_cat from public.suppliers where id = new.supplier_id;
    select code into v_unit from public.units where id = new.unit_id;
    select role into v_role from public.profiles where id = new.engineer_id;
    insert into public.invoice_register (code, kind, source, source_id, category, supplier_id, supplier_name, unit_id, unit_code, person_id, person_name, person_role, amount, pay_type, description, invoice_date, invoice_path)
    values (v_code, 'purchase', 'purchase_request', new.id, coalesce(v_cat, 'غير ذلك'), new.supplier_id, new.supplier_name, new.unit_id, v_unit, new.engineer_id, new.engineer_name, v_role, new.amount, null,
            left(new.item_name || ': ' || new.description, 500), (new.created_at at time zone 'Africa/Cairo')::date, new.invoice_path)
    on conflict (source, source_id) do nothing;
  elsif tg_table_name = 'supplier_invoices' then
    select category, name into v_cat, v_sup from public.suppliers where id = new.supplier_id;
    insert into public.invoice_register (code, kind, source, source_id, category, supplier_id, supplier_name, unit_id, unit_code, person_id, person_name, person_role, amount, pay_type, description, invoice_date, invoice_path)
    values (v_code, 'purchase', 'supplier_invoice', new.id, coalesce(v_cat, 'غير ذلك'), new.supplier_id, v_sup, new.unit_id, new.unit_code, new.added_by, new.added_by_name, new.added_by_role, new.amount, new.kind, new.description, new.invoice_date, new.invoice_path)
    on conflict (source, source_id) do nothing;
  else
    select category, name into v_cat, v_sup from public.suppliers where id = new.supplier_id;
    select role into v_role from public.profiles where id = new.paid_by;
    insert into public.invoice_register (code, kind, source, source_id, category, supplier_id, supplier_name, unit_id, unit_code, person_id, person_name, person_role, amount, pay_type, description, invoice_date, invoice_path)
    values (v_code, 'payment', 'supplier_payment', new.id, coalesce(v_cat, 'غير ذلك'), new.supplier_id, v_sup, null, null, new.paid_by, new.paid_by_name, v_role, new.amount, new.method, new.note, new.payment_date, null)
    on conflict (source, source_id) do nothing;
  end if;
  return null;
end $$;
drop trigger if exists purchase_requests_register on public.purchase_requests;
create trigger purchase_requests_register after insert on public.purchase_requests for each row execute function public.register_invoice();
drop trigger if exists supplier_invoices_register on public.supplier_invoices;
create trigger supplier_invoices_register after insert on public.supplier_invoices for each row execute function public.register_invoice();
drop trigger if exists supplier_payments_register on public.supplier_payments;
create trigger supplier_payments_register after insert on public.supplier_payments for each row execute function public.register_invoice();

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'invoice_register') then
    alter publication supabase_realtime add table public.invoice_register;
  end if;
end $$;

-- ===== 025_craftsmen.sql =====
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

-- ===== 026_payment_methods_dynamic.sql =====
-- 026: payment methods the accountant/manager can add, each with an on/off switch that can only be on while the data is complete. Additive in behaviour:
-- the two existing methods (bank, instapay) and every row and deposit request keep their data. Only the 'bank/instapay only' CHECKs on the method column are relaxed
-- so new methods can exist, and new columns kind / label / created_at are added.
-- * kind: 'bank' (bank name + account name + account number), 'instapay' (account name + number) or 'other' (own label + account name + number).
-- * A trigger switches a method OFF automatically whenever its data is incomplete (including when an edit empties a field). It cannot be on until the data is complete and saved.
-- * Clients always see bank and instapay (as before, "unavailable" when off). A custom method is shown to clients only while it is on, and its details only while it is on.
alter table public.payment_settings add column if not exists kind text;
alter table public.payment_settings add column if not exists label text;
alter table public.payment_settings add column if not exists created_at timestamptz not null default now();

do $$ declare r record; begin
  for r in select c.conname, c.conrelid::regclass as t from pg_constraint c
           where c.contype = 'c' and c.conrelid in ('public.payment_settings'::regclass, 'public.deposit_requests'::regclass)
             and pg_get_constraintdef(c.oid) like '%method%' and pg_get_constraintdef(c.oid) like '%instapay%' and pg_get_constraintdef(c.oid) not like '%enabled%'
  loop execute format('alter table %s drop constraint %I', r.t, r.conname); end loop;
end $$;

create or replace function public.payment_method_complete(k text, l text, b text, a text, n text)
returns boolean language sql immutable as $$
  select length(btrim(coalesce(n, ''))) > 0 and length(btrim(coalesce(a, ''))) > 0
     and (k is distinct from 'bank' or length(btrim(coalesce(b, ''))) > 0)
     and (k is distinct from 'other' or length(btrim(coalesce(l, ''))) > 0)
$$;

create or replace function public.payment_settings_guard() returns trigger language plpgsql as $$
begin
  new.kind := coalesce(new.kind, case when new.method in ('bank', 'instapay') then new.method else 'other' end);
  if new.kind not in ('bank', 'instapay', 'other') then raise exception 'bad kind' using errcode = '22023'; end if;
  if new.enabled and not public.payment_method_complete(new.kind, new.label, new.bank_name, new.account_name, new.account_number) then
    new.enabled := false;
  end if;
  return new;
end $$;
drop trigger if exists payment_settings_guard on public.payment_settings;
create trigger payment_settings_guard before insert or update on public.payment_settings for each row execute function public.payment_settings_guard();

-- Add a new method (always created OFF).
create or replace function public.add_payment_method(p_kind text, p_label text)
returns text language plpgsql security definer set search_path = public as $$
declare v_key text;
begin
  if public.my_role() not in ('manager', 'accountant') then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_kind not in ('bank', 'instapay', 'other') then raise exception 'bad kind' using errcode = '22023'; end if;
  if p_kind = 'other' and length(btrim(coalesce(p_label, ''))) = 0 then raise exception 'label required' using errcode = '22023'; end if;
  v_key := 'pm_' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
  insert into public.payment_settings (method, kind, label, enabled) values (v_key, p_kind, nullif(btrim(p_label), ''), false);
  return v_key;
end $$;

-- Delete a method you added (not the built-in bank / instapay, and not one that already has deposit requests).
create or replace function public.delete_payment_method(p_method text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.my_role() not in ('manager', 'accountant') then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_method in ('bank', 'instapay') then raise exception 'built-in method' using errcode = '22023'; end if;
  if exists (select 1 from public.deposit_requests where method = p_method) then raise exception 'method has deposit requests' using errcode = '22023'; end if;
  delete from public.payment_settings where method = p_method;
end $$;

drop function if exists public.payment_methods();
create or replace function public.payment_methods()
returns table (method text, enabled boolean, bank_name text, account_name text, account_number text, kind text, label text)
language sql stable security definer set search_path = public as $$
  select s.method, s.enabled,
         case when s.enabled or public.my_role() in ('manager', 'accountant') then s.bank_name end,
         case when s.enabled or public.my_role() in ('manager', 'accountant') then s.account_name end,
         case when s.enabled or public.my_role() in ('manager', 'accountant') then s.account_number end,
         coalesce(s.kind, case when s.method in ('bank', 'instapay') then s.method else 'other' end), s.label
  from public.payment_settings s
  where public.my_role() in ('manager', 'accountant') or (public.my_role() = 'client' and (s.enabled or s.method in ('bank', 'instapay')))
  order by case s.method when 'bank' then 0 when 'instapay' then 1 else 2 end, s.created_at, s.method
$$;
revoke all on function public.add_payment_method(text, text), public.delete_payment_method(text) from public, anon;
grant execute on function public.payment_methods(), public.add_payment_method(text, text), public.delete_payment_method(text) to authenticated;

-- ===== 027_trades_manager_purchase.sql =====
-- 027: (a) craftsman trades list (manager extends it in Settings); (b) the manager can create purchase requests. Additive.
create table if not exists public.craftsman_trades (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 60),
  sort int not null default 100,
  created_at timestamptz not null default now()
);
create unique index if not exists craftsman_trades_name_uq on public.craftsman_trades (lower(btrim(name)));
alter table public.craftsman_trades enable row level security;
revoke all on public.craftsman_trades from anon;
revoke insert, update, delete on public.craftsman_trades from authenticated;
grant select on public.craftsman_trades to authenticated;
create policy craftsman_trades_select on public.craftsman_trades for select to authenticated using (public.my_role() in ('manager','engineer'));
insert into public.craftsman_trades (name, sort) values
  ('حداد', 1), ('سباك', 2), ('نجار', 3), ('كهربائي', 4), ('نقاش', 5), ('مبلط', 6), ('محارجي', 7), ('جبسي', 8), ('ألوميتال', 9), ('غير ذلك', 10)
on conflict do nothing;

create or replace function public.manager_add_craftsman_trade(p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_manager() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_name is null or length(btrim(p_name)) = 0 then raise exception 'name required' using errcode = '22023'; end if;
  insert into public.craftsman_trades (name, sort) values (btrim(p_name), 1000) returning id into v_id;
  return v_id;
end $$;
create or replace function public.manager_delete_craftsman_trade(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_manager() then raise exception 'not allowed' using errcode = '42501'; end if;
  delete from public.craftsman_trades where id = p_id;
end $$;
revoke all on function public.manager_add_craftsman_trade(text), public.manager_delete_craftsman_trade(uuid) from public, anon;
grant execute on function public.manager_add_craftsman_trade(text), public.manager_delete_craftsman_trade(uuid) to authenticated;

-- (b) Purchase requests by the manager. Same rules as an engineer, except he needs no unit assignment.
create or replace function public.submit_purchase_request(p_unit uuid, p_item uuid, p_description text, p_amount numeric, p_invoice text, p_supplier uuid default null, p_supplier_name text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_name text; v_item text; v_sup text;
begin
  if not (public.is_manager()
          or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = p_unit and e.engineer_id = auth.uid()))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select title into v_item from public.timeline_items where id = p_item and unit_id = p_unit;
  if v_item is null then raise exception 'bad item' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if p_description is null or length(btrim(p_description)) = 0 then raise exception 'description required' using errcode = '22023'; end if;
  if p_invoice is null or p_invoice not like 'purchases/' || p_unit::text || '/' || auth.uid()::text || '/%' then raise exception 'bad invoice path' using errcode = '22023'; end if;
  if p_supplier is not null then
    select name into v_sup from public.suppliers where id = p_supplier and active;
    if v_sup is null then raise exception 'bad supplier' using errcode = '22023'; end if;
  else
    v_sup := nullif(btrim(p_supplier_name), '');
    if v_sup is null then raise exception 'supplier required' using errcode = '22023'; end if;
  end if;
  select full_name into v_name from public.profiles where id = auth.uid();
  insert into public.purchase_requests (unit_id, item_id, item_name, engineer_id, engineer_name, description, amount, invoice_path, supplier_id, supplier_name)
  values (p_unit, p_item, v_item, auth.uid(), v_name, btrim(p_description), p_amount, p_invoice, p_supplier, left(v_sup, 120)) returning id into v_id;
  return v_id;
end $$;
grant execute on function public.submit_purchase_request(uuid, uuid, text, numeric, text, uuid, text) to authenticated;

-- Storage: the manager may also upload purchase invoices (own folder). Everything else as in 022.
create or replace function public.storage_can_write(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case
    when (storage.foldername(p_name))[1] = 'chat' then public.my_role() in ('manager','engineer','accountant') and (storage.foldername(p_name))[2] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'purchases' then (storage.foldername(p_name))[3] = auth.uid()::text and (public.is_manager() or public.my_role() = 'engineer'
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[2])::uuid and e.engineer_id = auth.uid()))
    when (storage.foldername(p_name))[1] = 'supplier-invoices' then public.my_role() in ('manager','accountant','engineer') and (storage.foldername(p_name))[3] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'deposits' then public.my_role() = 'client' and public.can_see_unit(((storage.foldername(p_name))[2])::uuid)
    when (storage.foldername(p_name))[1] = 'avatars' then public.is_manager() or (storage.foldername(p_name))[2] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'unitphotos' then public.is_manager()
    when (storage.foldername(p_name))[2] = 'ledger' then public.my_role() in ('manager','accountant')
    when (storage.foldername(p_name))[2] in ('plans', 'renders', 'reports') then public.is_manager() or (public.my_role() = 'engineer'
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[1])::uuid and e.engineer_id = auth.uid()))
    else false end
$$;

-- ===== 028_roles.sql =====
-- 028: roles. The "engineer" role is now shown as Project manager (مدير مشروع): same database value, so existing engineer users simply become project managers.
-- New roles: tech_engineer (مهندس مكتب فني: plans and 3D tours only) and supervisor (مشرف: purchase requests + daily reports on his assigned units).
-- Project manager extras: replies to comments on any report, assigns craftsmen to his units. Pause/resume of a unit is the MANAGER's only.
-- Additive: no existing row changes.

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('manager','engineer','accountant','client','tech_engineer','supervisor'));

-- Visibility: the technical-office engineer sees every unit (like an engineer, no finance); a supervisor sees only the units he is assigned to.
create or replace function public.can_see_unit(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active and (
      p.role in ('manager','accountant','engineer','tech_engineer')
      or (p.role = 'client' and exists (select 1 from public.units x where x.id = u and x.client_id = p.id))
      or (p.role = 'supervisor' and exists (select 1 from public.unit_engineers e where e.unit_id = u and e.engineer_id = p.id))
    )
  )
$$;

-- Plans and 3D tours: tech_engineer on any unit.
drop policy if exists plans_insert on public.plans;
create policy plans_insert on public.plans for insert to authenticated
  with check (public.my_role() in ('manager','tech_engineer')
    or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = plans.unit_id and e.engineer_id = auth.uid())));
drop policy if exists renders_insert on public.renders;
create policy renders_insert on public.renders for insert to authenticated
  with check (public.my_role() in ('manager','tech_engineer')
    or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = renders.unit_id and e.engineer_id = auth.uid())));

-- Daily reports: supervisor on his assigned units.
drop policy if exists reports_insert on public.reports;
create policy reports_insert on public.reports for insert to authenticated
  with check (public.my_role() = 'manager'
    or (public.my_role() in ('engineer','supervisor') and exists (select 1 from public.unit_engineers e where e.unit_id = reports.unit_id and e.engineer_id = auth.uid())));

-- Purchase requests / register / invoice photos: a supervisor sees his own only.
drop policy if exists purchase_requests_select on public.purchase_requests;
create policy purchase_requests_select on public.purchase_requests for select to authenticated
  using (public.my_role() in ('manager','accountant') or (public.my_role() in ('engineer','supervisor') and engineer_id = auth.uid()));
drop policy if exists invoice_register_select on public.invoice_register;
create policy invoice_register_select on public.invoice_register for select to authenticated
  using (public.my_role() in ('manager','accountant') or (public.my_role() in ('engineer','supervisor') and person_id = auth.uid()));

create or replace function public.storage_can_read(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case
    when (storage.foldername(p_name))[1] = 'chat' then public.my_role() in ('manager','engineer','accountant')
    when (storage.foldername(p_name))[1] = 'purchases' then public.my_role() in ('manager','accountant') or (public.my_role() in ('engineer','supervisor') and (storage.foldername(p_name))[3] = auth.uid()::text)
    when (storage.foldername(p_name))[1] = 'supplier-invoices' then public.my_role() in ('manager','accountant') or (public.my_role() = 'engineer' and (storage.foldername(p_name))[3] = auth.uid()::text)
    when (storage.foldername(p_name))[1] = 'deposits' then public.can_see_finance(((storage.foldername(p_name))[2])::uuid)
    when (storage.foldername(p_name))[1] = 'avatars' then auth.uid() is not null
    when (storage.foldername(p_name))[1] = 'unitphotos' then public.can_see_unit(((storage.foldername(p_name))[2])::uuid)
    when (storage.foldername(p_name))[2] = 'ledger' then public.can_see_finance(((storage.foldername(p_name))[1])::uuid)
    when (storage.foldername(p_name))[2] in ('plans','renders','reports') then public.can_see_unit(((storage.foldername(p_name))[1])::uuid)
    else false end
$$;

-- ===== (d) engineer: any engineer replies to comments on any report (the "foreign engineer" block stays for reactions) =====
drop policy if exists rc_no_foreign_ins on public.report_comments;

-- Engineer assigns craftsmen to a unit he is on; the manager can assign to any unit.
create or replace function public.assign_craftsman_to_unit(p_craftsman uuid, p_unit uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_manager() or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = p_unit and e.engineer_id = auth.uid()))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.craftsmen where id = p_craftsman) then raise exception 'not found' using errcode = 'P0002'; end if;
  if p_on then
    insert into public.craftsman_units (craftsman_id, unit_id, assigned_by) values (p_craftsman, p_unit, auth.uid()) on conflict do nothing;
  else
    delete from public.craftsman_units where craftsman_id = p_craftsman and unit_id = p_unit;
  end if;
end $$;
revoke all on function public.assign_craftsman_to_unit(uuid, uuid, boolean) from public, anon;
grant execute on function public.assign_craftsman_to_unit(uuid, uuid, boolean) to authenticated;

-- Temporary pause of a unit (on/off button in the timeline): manager only.
alter table public.units add column if not exists paused boolean not null default false;
alter table public.units add column if not exists paused_at timestamptz;
alter table public.units add column if not exists paused_by uuid references public.profiles(id);
create or replace function public.set_unit_paused(p_unit uuid, p_paused boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_manager() then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.units set paused = coalesce(p_paused, false), paused_at = case when p_paused then now() end, paused_by = case when p_paused then auth.uid() end where id = p_unit;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
end $$;
revoke all on function public.set_unit_paused(uuid, boolean) from public, anon;
grant execute on function public.set_unit_paused(uuid, boolean) to authenticated;

-- The manager can assign a supervisor to units just like a project manager.
create or replace function public.manager_set_engineers(p_unit uuid, p_engineers uuid[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_manager() then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.unit_engineers where unit_id = p_unit;
  insert into public.unit_engineers(unit_id, engineer_id)
    select p_unit, e from unnest(p_engineers) e
    where exists (select 1 from public.profiles where id = e and role in ('engineer','supervisor'));
end $$;


-- Purchase requests: project manager and supervisor on assigned units, manager anywhere.
create or replace function public.submit_purchase_request(p_unit uuid, p_item uuid, p_description text, p_amount numeric, p_invoice text, p_supplier uuid default null, p_supplier_name text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_name text; v_item text; v_sup text;
begin
  if not (public.is_manager()
          or (public.my_role() in ('engineer','supervisor') and exists (select 1 from public.unit_engineers e where e.unit_id = p_unit and e.engineer_id = auth.uid()))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select title into v_item from public.timeline_items where id = p_item and unit_id = p_unit;
  if v_item is null then raise exception 'bad item' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if p_description is null or length(btrim(p_description)) = 0 then raise exception 'description required' using errcode = '22023'; end if;
  if p_invoice is null or p_invoice not like 'purchases/' || p_unit::text || '/' || auth.uid()::text || '/%' then raise exception 'bad invoice path' using errcode = '22023'; end if;
  if p_supplier is not null then
    select name into v_sup from public.suppliers where id = p_supplier and active;
    if v_sup is null then raise exception 'bad supplier' using errcode = '22023'; end if;
  else
    v_sup := nullif(btrim(p_supplier_name), '');
    if v_sup is null then raise exception 'supplier required' using errcode = '22023'; end if;
  end if;
  select full_name into v_name from public.profiles where id = auth.uid();
  insert into public.purchase_requests (unit_id, item_id, item_name, engineer_id, engineer_name, description, amount, invoice_path, supplier_id, supplier_name)
  values (p_unit, p_item, v_item, auth.uid(), v_name, btrim(p_description), p_amount, p_invoice, p_supplier, left(v_sup, 120)) returning id into v_id;
  return v_id;
end $$;
grant execute on function public.submit_purchase_request(uuid, uuid, text, numeric, text, uuid, text) to authenticated;

-- Storage uploads: purchases (manager, project manager, supervisor in own folder), plans/3D (manager, tech engineer, assigned project manager), reports (manager, assigned project manager or supervisor).
create or replace function public.storage_can_write(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case
    when (storage.foldername(p_name))[1] = 'chat' then public.my_role() in ('manager','engineer','accountant') and (storage.foldername(p_name))[2] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'purchases' then (storage.foldername(p_name))[3] = auth.uid()::text and (public.is_manager() or public.my_role() in ('engineer','supervisor')
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[2])::uuid and e.engineer_id = auth.uid()))
    when (storage.foldername(p_name))[1] = 'supplier-invoices' then public.my_role() in ('manager','accountant','engineer') and (storage.foldername(p_name))[3] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'deposits' then public.my_role() = 'client' and public.can_see_unit(((storage.foldername(p_name))[2])::uuid)
    when (storage.foldername(p_name))[1] = 'avatars' then public.is_manager() or (storage.foldername(p_name))[2] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'unitphotos' then public.is_manager()
    when (storage.foldername(p_name))[2] = 'ledger' then public.my_role() in ('manager','accountant')
    when (storage.foldername(p_name))[2] in ('plans', 'renders') then public.is_manager() or public.my_role() = 'tech_engineer' or (public.my_role() = 'engineer'
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[1])::uuid and e.engineer_id = auth.uid()))
    when (storage.foldername(p_name))[2] = 'reports' then public.is_manager() or (public.my_role() in ('engineer','supervisor')
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[1])::uuid and e.engineer_id = auth.uid()))
    else false end
$$;

-- Notifications: a supervisor only hears about his assigned units (like an engineer).
create or replace function public.my_notifications(p_limit int default 50)
returns table (kind text, unit_id uuid, unit_name text, actor_name text, label text, amount numeric, at timestamptz)
language sql stable security invoker set search_path = public as $$
  with me as (select auth.uid() as id, public.my_role() as role),
  mine as ( -- units this person is "on": engineers only their own, everyone else whatever RLS lets them see
    select u.id, u.name from public.units u, me
    where me.role not in ('engineer','supervisor') or exists (select 1 from public.unit_engineers ue where ue.unit_id = u.id and ue.engineer_id = me.id)
  ),
  ev as (
    select 'report_added'::text k, r.unit_id, r.author_name actor, r.work_item::text lbl, null::numeric amt, r.created_at at
      from public.reports r where r.author_id is distinct from auth.uid() and r.unit_id in (select id from mine) and r.created_at > now() - interval '30 days'
    union all
    select 'report_comment', r.unit_id, c.author_name, null, null, c.created_at
      from public.report_comments c join public.reports r on r.id = c.report_id
      where c.user_id is distinct from auth.uid() and r.unit_id in (select id from mine) and c.created_at > now() - interval '30 days'
    union all
    select 'plan_added', p.unit_id, null, p.title, null, p.created_at from public.plans p
      where p.unit_id in (select id from mine) and p.created_at > now() - interval '30 days'
    union all
    select 'render_added', p.unit_id, null, p.title, null, p.created_at from public.renders p
      where p.unit_id in (select id from mine) and p.created_at > now() - interval '30 days'
    union all
    select 'deposit_added', l.unit_id, null, l.description, l.amount, l.created_at from public.ledger l
      where l.kind = 'deposit' and l.created_by is distinct from auth.uid() and l.unit_id in (select id from mine) and l.created_at > now() - interval '30 days'
    union all -- a client sent a deposit request: staff who handle money see it until it is reviewed
    select 'deposit_request', d.unit_id, d.client_name, null, d.amount, d.created_at
      from public.deposit_requests d, me
      where d.status = 'pending' and me.role in ('manager','accountant') and d.unit_id in (select id from mine)
    union all -- the client hears back when a request was rejected (an approved one shows up as "deposit_added")
    select 'deposit_rejected', d.unit_id, null, d.review_note, d.amount, d.reviewed_at
      from public.deposit_requests d, me
      where d.status = 'rejected' and d.client_id = me.id and d.reviewed_at > now() - interval '30 days'
    union all -- an engineer sent a purchase / disbursement request: staff who handle money see it until it is reviewed
    select 'purchase_request', p.unit_id, p.engineer_name, p.item_name, null::numeric, p.created_at
      from public.purchase_requests p, me
      where p.status = 'pending' and me.role in ('manager','accountant') and p.unit_id in (select id from mine)
    union all -- the engineer hears back (no amount is shown to engineers here)
    select case when p.status = 'approved' then 'purchase_approved' else 'purchase_rejected' end, p.unit_id, null, p.item_name, null::numeric, p.reviewed_at
      from public.purchase_requests p, me
      where p.status in ('approved','rejected') and p.engineer_id = me.id and p.reviewed_at > now() - interval '30 days'
    union all -- standing alerts: dated by the last money movement (or the end date), so they are "unread" only once
    select case when o.stopped then 'low_balance' else 'near_limit' end, o.id, null, null, o.balance,
      coalesce((select max(l.created_at) from public.ledger l where l.unit_id = o.id), now())
      from public.unit_overview() o
      where o.id in (select id from mine) and (o.stopped or (o.safety_limit is not null and o.balance is not null and o.safety_limit > 0 and o.balance < o.safety_limit * 1.2))
        and (o.stopped is true or o.safety_limit is not null)
    union all
    select 'item_overdue', t.unit_id, null, t.title, null, (t.end_date + 1)::timestamptz
      from public.timeline_items t, me
      where me.role in ('manager','engineer') and t.unit_id in (select id from mine) and t.end_date is not null and t.end_date < (now() at time zone 'Africa/Cairo')::date and t.progress < 100 and t.status <> 'done'
    union all
    select 'support_message', null, (select full_name from public.profiles where id = s.user_id), left(s.message, 80), null, s.created_at
      from public.support_messages s, me where me.role = 'manager' and s.status = 'open'
  )
  select ev.k, ev.unit_id, (select name from public.units where id = ev.unit_id), ev.actor, ev.lbl, ev.amt, ev.at
  from ev order by ev.at desc limit least(greatest(p_limit, 1), 100)
$$;
grant execute on function public.my_notifications(int) to authenticated;

-- ===== 029_chat_all_staff.sql =====
-- 029: the team chat now also includes the supervisor and the technical-office engineer (same access as a project manager).
-- Additive: only policies / functions are replaced; no row is changed.

drop policy if exists chat_select on public.chat_messages;
create policy chat_select on public.chat_messages for select to authenticated
  using (public.my_role() in ('manager','engineer','accountant','tech_engineer','supervisor'));
drop policy if exists chat_insert on public.chat_messages;
create policy chat_insert on public.chat_messages for insert to authenticated
  with check (author_id = auth.uid() and public.my_role() in ('manager','engineer','accountant','tech_engineer','supervisor'));

drop policy if exists chat_reads_select on public.chat_reads;
create policy chat_reads_select on public.chat_reads for select to authenticated
  using (public.my_role() in ('manager','engineer','accountant','tech_engineer','supervisor'));
drop policy if exists chat_reads_insert on public.chat_reads;
create policy chat_reads_insert on public.chat_reads for insert to authenticated
  with check (user_id = auth.uid() and public.my_role() in ('manager','engineer','accountant','tech_engineer','supervisor'));

create or replace function public.chat_members() returns table (id uuid, full_name text, role text)
language sql stable security definer set search_path = public as $$
  select p.id, p.full_name, p.role from public.profiles p
  where p.active and p.role in ('manager','engineer','accountant','tech_engineer','supervisor')
    and public.my_role() in ('manager','engineer','accountant','tech_engineer','supervisor')
  order by p.full_name
$$;
grant execute on function public.chat_members() to authenticated;
revoke execute on function public.chat_members() from public, anon;

-- Photos of the chat members are visible to every chat member.
create or replace function public.profile_avatars() returns table (id uuid, avatar_path text)
language sql stable security definer set search_path = public as $$
  select p.id, p.avatar_path from public.profiles p
  where p.avatar_path is not null and (
    public.my_role() in ('manager','accountant')
    or p.id = auth.uid()
    or (public.my_role() in ('engineer','tech_engineer','supervisor') and p.role in ('manager','engineer','accountant','tech_engineer','supervisor'))
    or (public.my_role() = 'client' and (p.role = 'manager' or exists (
          select 1 from public.unit_engineers ue join public.units u on u.id = ue.unit_id
          where ue.engineer_id = p.id and u.client_id = auth.uid()))))
$$;
grant execute on function public.profile_avatars() to authenticated;

-- Chat pictures / voice notes: readable by every chat member, writable in their own folder.
do $$
declare d_read text; d_write text;
begin
  d_read := replace(pg_get_functiondef('public.storage_can_read(text)'::regprocedure), $a$my_role() in ('manager','engineer','accountant')$a$, $b$my_role() in ('manager','engineer','accountant','tech_engineer','supervisor')$b$);
  d_write := replace(pg_get_functiondef('public.storage_can_write(text)'::regprocedure), $a$= 'chat' then public.my_role() in ('manager','engineer','accountant')$a$, $b$= 'chat' then public.my_role() in ('manager','engineer','accountant','tech_engineer','supervisor')$b$);
  execute d_read; execute d_write;
end $$;

-- ===== 030_home_cards_comments_media.sql =====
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

