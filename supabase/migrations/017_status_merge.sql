-- 017: one "الحالة" field on timeline items with 8 choices:
--   waiting_design, waiting_payments, ready, started (stored in `stage`), then 25 / 50 / 75 / 100 (stored in `progress`).
-- Additive: only widens the allowed `stage` values (adds waiting_payments). No rows change. The trigger from 014 already
-- treats every stage except 'started' as "not started" (pending), so waiting_payments blocks nothing new and the financial stop still applies.
alter table public.timeline_items drop constraint if exists timeline_items_stage_check;
alter table public.timeline_items add constraint timeline_items_stage_check
  check (stage is null or stage in ('waiting_design','waiting_payments','ready','started'));
