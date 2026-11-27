-- 031: a report can be written on any timeline item, whether or not the unit is in a financial stop.
-- Only the trigger function changes (the financial_stop block is removed). No data is touched.
create or replace function public.tg_report_before() returns trigger
language plpgsql security definer set search_path = public as $$
declare st text;
begin
  new.author_id := auth.uid();
  select full_name into new.author_name from public.profiles where id = auth.uid();
  new.report_date := (now() at time zone 'Africa/Cairo')::date;
  if new.timeline_item_id is not null then
    select status into st from public.timeline_items where id = new.timeline_item_id;
    if st = 'pending' then new.is_new_work := true; end if;
  end if;
  return new;
end $$;
