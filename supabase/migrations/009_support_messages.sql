-- 009: simple technical-support inbox. Any signed-in user sends a message; the manager reads all, others read their own. Additive only.
create table if not exists public.support_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  message text not null check (length(btrim(message)) between 1 and 2000),
  status text not null default 'open' check (status in ('open','done')),
  created_at timestamptz not null default now()
);
alter table public.support_messages enable row level security;
revoke all on public.support_messages from anon;
grant select, insert, update, delete on public.support_messages to authenticated;
create policy support_select on public.support_messages for select to authenticated using (user_id = auth.uid() or public.is_manager());
create policy support_insert on public.support_messages for insert to authenticated with check (user_id = auth.uid());
create policy support_update on public.support_messages for update to authenticated using (public.is_manager()) with check (public.is_manager());
create policy support_delete on public.support_messages for delete to authenticated using (public.is_manager());
