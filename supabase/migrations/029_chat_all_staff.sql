-- 029: the team chat now also includes the supervisor and the technical-office engineer (same access as a project manager).
-- Additive: only policies / functions are replaced; no row is changed.

drop policy if exists chat_select on public.chat_messages;
create policy chat_select on public.chat_messages for select to authenticated
  using (public.my_role() in ('manager','engineer','accountant','tech_engineer','supervisor'));
drop policy if exists chat_insert on public.chat_messages;
create policy chat_insert on public.chat_messages for insert to authenticated
  with check (author_id = auth.uid() and public.my_role() in ('manager','engineer','accountant','tech_engineer','supervisor'));

drop policy if exists chat_reads_select on public.chat_reads;
create policy chat_reads_select on public.chat_reads for select to authenticated
  using (public.my_role() in ('manager','engineer','accountant','tech_engineer','supervisor'));
drop policy if exists chat_reads_insert on public.chat_reads;
create policy chat_reads_insert on public.chat_reads for insert to authenticated
  with check (user_id = auth.uid() and public.my_role() in ('manager','engineer','accountant','tech_engineer','supervisor'));

create or replace function public.chat_members() returns table (id uuid, full_name text, role text)
language sql stable security definer set search_path = public as $$
  select p.id, p.full_name, p.role from public.profiles p
  where p.active and p.role in ('manager','engineer','accountant','tech_engineer','supervisor')
    and public.my_role() in ('manager','engineer','accountant','tech_engineer','supervisor')
  order by p.full_name
$$;
grant execute on function public.chat_members() to authenticated;
revoke execute on function public.chat_members() from public, anon;

-- Photos of the chat members are visible to every chat member.
create or replace function public.profile_avatars() returns table (id uuid, avatar_path text)
language sql stable security definer set search_path = public as $$
  select p.id, p.avatar_path from public.profiles p
  where p.avatar_path is not null and (
    public.my_role() in ('manager','accountant')
    or p.id = auth.uid()
    or (public.my_role() in ('engineer','tech_engineer','supervisor') and p.role in ('manager','engineer','accountant','tech_engineer','supervisor'))
    or (public.my_role() = 'client' and (p.role = 'manager' or exists (
          select 1 from public.unit_engineers ue join public.units u on u.id = ue.unit_id
          where ue.engineer_id = p.id and u.client_id = auth.uid()))))
$$;
grant execute on function public.profile_avatars() to authenticated;

-- Chat pictures / voice notes: readable by every chat member, writable in their own folder.
do $$
declare d_read text; d_write text;
begin
  d_read := replace(pg_get_functiondef('public.storage_can_read(text)'::regprocedure), $a$my_role() in ('manager','engineer','accountant')$a$, $b$my_role() in ('manager','engineer','accountant','tech_engineer','supervisor')$b$);
  d_write := replace(pg_get_functiondef('public.storage_can_write(text)'::regprocedure), $a$= 'chat' then public.my_role() in ('manager','engineer','accountant')$a$, $b$= 'chat' then public.my_role() in ('manager','engineer','accountant','tech_engineer','supervisor')$b$);
  execute d_read; execute d_write;
end $$;
