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
