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
