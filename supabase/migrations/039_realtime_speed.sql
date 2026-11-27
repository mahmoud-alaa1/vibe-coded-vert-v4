-- 039: faster live updates. Comments / reactions on plans and 3D renders and the bell's "last opened" row now broadcast over Realtime
-- (before, they only showed up on the 8 second poll). Two small indexes for the notification lookup. Additive and idempotent.
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['media_comments','media_reactions','notif_reads','craftsmen','craftsman_units']
    loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
create index if not exists media_comments_plan_idx on public.media_comments (plan_id) where plan_id is not null;
create index if not exists media_comments_render_idx on public.media_comments (render_id) where render_id is not null;
create index if not exists media_comments_created_idx on public.media_comments (created_at);
create index if not exists report_comments_created_idx on public.report_comments (created_at);
create index if not exists reports_created_idx on public.reports (created_at);
