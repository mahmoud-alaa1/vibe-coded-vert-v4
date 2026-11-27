-- 012: chat mentions (@unit code, @person) and unread tracking. Additive only: no data is changed or removed.
alter table public.chat_messages add column if not exists mentions jsonb not null default '[]'::jsonb;

-- Names of the people who can be mentioned (manager, engineers, accountants). Profiles are private, so this is a narrow, staff-only list.
create or replace function public.chat_members() returns table (id uuid, full_name text, role text)
language sql stable security definer set search_path = public as $$
  select p.id, p.full_name, p.role from public.profiles p
  where p.active and p.role in ('manager','engineer','accountant')
    and public.my_role() in ('manager','engineer','accountant')
  order by p.full_name
$$;
grant execute on function public.chat_members() to authenticated;
revoke execute on function public.chat_members() from public, anon;

-- When each person last opened the chat (drives the unread badge).
create table if not exists public.chat_reads (
  user_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
  last_read_at timestamptz not null default now()
);
alter table public.chat_reads enable row level security;
revoke all on public.chat_reads from anon;
grant select, insert, update on public.chat_reads to authenticated;
create policy chat_reads_select on public.chat_reads for select to authenticated using (user_id = auth.uid());
create policy chat_reads_insert on public.chat_reads for insert to authenticated with check (user_id = auth.uid() and public.my_role() in ('manager','engineer','accountant'));
create policy chat_reads_update on public.chat_reads for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
