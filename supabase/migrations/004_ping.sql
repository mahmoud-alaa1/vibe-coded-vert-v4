-- Public health check used by the daily keep-alive job (Supabase Free projects pause after ~7 days without activity).
create or replace function public.ping() returns text language sql stable security definer set search_path = public as $$ select 'ok'::text $$;
revoke all on function public.ping() from public;
grant execute on function public.ping() to anon, authenticated;
