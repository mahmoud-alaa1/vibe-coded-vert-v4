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
