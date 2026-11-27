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
