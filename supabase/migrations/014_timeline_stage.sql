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
