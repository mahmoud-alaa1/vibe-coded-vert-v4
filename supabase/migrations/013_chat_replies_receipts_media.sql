-- 013: chat replies, read receipts ("seen by"), images and voice notes. Additive only: no data is changed or removed.
alter table public.chat_messages add column if not exists reply_to uuid references public.chat_messages(id) on delete set null;
alter table public.chat_messages add column if not exists attachment_path text;
alter table public.chat_messages add column if not exists attachment_kind text check (attachment_kind in ('image','audio'));
alter table public.chat_messages add column if not exists attachment_secs int check (attachment_secs is null or attachment_secs between 0 and 600);

-- A message may be only an image or a voice note (empty text), otherwise text is required.
alter table public.chat_messages drop constraint if exists chat_messages_body_check;
alter table public.chat_messages add constraint chat_messages_body_check check (
  length(body) <= 2000 and (length(btrim(body)) >= 1 or (attachment_path is not null and attachment_kind is not null)));

-- Read receipts: staff can see when each colleague last opened the chat (a message is "seen" by everyone whose marker is newer).
drop policy if exists chat_reads_select on public.chat_reads;
create policy chat_reads_select on public.chat_reads for select to authenticated using (public.my_role() in ('manager','engineer','accountant'));

-- Chat files live in the same private bucket under chat/<author id>/<file>. Staff read them, the author writes and deletes his own.
create or replace function public.storage_can_read(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case
    when (storage.foldername(p_name))[1] = 'chat' then public.my_role() in ('manager','engineer','accountant')
    when (storage.foldername(p_name))[2] = 'ledger' then public.can_see_finance(((storage.foldername(p_name))[1])::uuid)
    when (storage.foldername(p_name))[2] in ('plans','renders','reports') then public.can_see_unit(((storage.foldername(p_name))[1])::uuid)
    else false end
$$;
create or replace function public.storage_can_write(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case
    when (storage.foldername(p_name))[1] = 'chat' then public.my_role() in ('manager','engineer','accountant') and (storage.foldername(p_name))[2] = auth.uid()::text
    when (storage.foldername(p_name))[2] = 'ledger' then public.my_role() in ('manager','accountant')
    when (storage.foldername(p_name))[2] in ('plans', 'renders', 'reports') then public.is_manager() or (public.my_role() = 'engineer'
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[1])::uuid and e.engineer_id = auth.uid()))
    else false end
$$;
create policy vert_chat_delete on storage.objects for delete to authenticated
  using (bucket_id = 'vert-files' and (storage.foldername(name))[1] = 'chat' and (storage.foldername(name))[2] = auth.uid()::text);
