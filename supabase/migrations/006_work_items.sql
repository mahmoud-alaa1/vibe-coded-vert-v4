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
