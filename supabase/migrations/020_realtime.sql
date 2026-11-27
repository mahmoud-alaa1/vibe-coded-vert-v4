-- Realtime: let Supabase broadcast row changes (RLS still decides who hears what). Additive and idempotent.
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['chat_messages','chat_reads','reports','report_comments','report_reactions','plans','renders','ledger','timeline_items','deposit_requests','support_messages','work_items','units']
    loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
