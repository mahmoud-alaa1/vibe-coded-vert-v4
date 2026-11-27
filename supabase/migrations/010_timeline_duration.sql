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
