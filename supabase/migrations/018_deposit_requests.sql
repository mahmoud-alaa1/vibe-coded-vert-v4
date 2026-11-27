-- 018: client deposit requests (bank account / InstaPay) with proof of transfer, reviewed by the accountant. Additive only.
-- * payment_settings: where the client should transfer (account / InstaPay number) and an on/off switch per method. Accountant and manager edit it.
-- * deposit_requests: the client's claim + proof photo. It does NOT change the balance. Only an accountant/manager approving it writes a normal ledger deposit.
-- * Clients never write these tables directly: they call submit_deposit_request(); staff call review_deposit_request().
-- * A method that is switched off shows no number to the client (payment_methods() hides it) and cannot be used.
create table if not exists public.payment_settings (
  method text primary key check (method in ('bank','instapay')),
  enabled boolean not null default false,
  bank_name text,
  account_name text,
  account_number text,
  updated_at timestamptz not null default now(),
  constraint payment_enabled_needs_number check (not enabled or length(btrim(coalesce(account_number, ''))) > 0)
);
insert into public.payment_settings (method) values ('bank'), ('instapay') on conflict do nothing;
alter table public.payment_settings enable row level security;
revoke all on public.payment_settings from anon;
grant select, insert, update on public.payment_settings to authenticated;
create policy payment_settings_staff_select on public.payment_settings for select to authenticated using (public.my_role() in ('manager','accountant'));
create policy payment_settings_staff_write on public.payment_settings for update to authenticated using (public.my_role() in ('manager','accountant')) with check (public.my_role() in ('manager','accountant'));
create policy payment_settings_staff_insert on public.payment_settings for insert to authenticated with check (public.my_role() in ('manager','accountant'));

create table if not exists public.deposit_requests (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  client_id uuid not null references public.profiles(id),
  client_name text,
  method text not null check (method in ('bank','instapay')),
  amount numeric not null check (amount > 0),
  reference text,
  proof_path text not null,
  status text not null default 'pending' check (status in ('pending','confirmed','rejected')),
  review_note text,
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  ledger_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists deposit_requests_unit_idx on public.deposit_requests(unit_id, created_at desc);
alter table public.deposit_requests enable row level security;
revoke all on public.deposit_requests from anon;
revoke insert, update, delete on public.deposit_requests from authenticated;
grant select on public.deposit_requests to authenticated;
create policy deposit_requests_select on public.deposit_requests for select to authenticated
  using (public.my_role() in ('manager','accountant') or (public.my_role() = 'client' and client_id = auth.uid()));

-- What the client may see: the number only for a method that is switched on. Staff always see everything.
create or replace function public.payment_methods()
returns table (method text, enabled boolean, bank_name text, account_name text, account_number text)
language sql stable security definer set search_path = public as $$
  select s.method, s.enabled,
         case when s.enabled or public.my_role() in ('manager','accountant') then s.bank_name end,
         case when s.enabled or public.my_role() in ('manager','accountant') then s.account_name end,
         case when s.enabled or public.my_role() in ('manager','accountant') then s.account_number end
  from public.payment_settings s
  where public.my_role() in ('client','manager','accountant')
  order by s.method
$$;
grant execute on function public.payment_methods() to authenticated;

create or replace function public.submit_deposit_request(p_unit uuid, p_method text, p_amount numeric, p_reference text, p_proof text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_name text;
begin
  if public.my_role() is distinct from 'client' or not exists (select 1 from public.units u where u.id = p_unit and u.client_id = auth.uid()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if not exists (select 1 from public.payment_settings s where s.method = p_method and s.enabled) then
    raise exception 'method unavailable' using errcode = '22023';
  end if;
  if p_proof is null or p_proof not like 'deposits/' || p_unit::text || '/%' then raise exception 'bad proof path' using errcode = '22023'; end if;
  select full_name into v_name from public.profiles where id = auth.uid();
  insert into public.deposit_requests (unit_id, client_id, client_name, method, amount, reference, proof_path)
  values (p_unit, auth.uid(), v_name, p_method, p_amount, nullif(btrim(p_reference), ''), p_proof) returning id into v_id;
  return v_id;
end $$;
grant execute on function public.submit_deposit_request(uuid, text, numeric, text, text) to authenticated;

-- Approve (writes a normal deposit in the ledger, optionally with the amount that really arrived) or reject with a note.
create or replace function public.review_deposit_request(p_id uuid, p_approve boolean, p_note text default null, p_amount numeric default null)
returns void language plpgsql security definer set search_path = public as $$
declare d public.deposit_requests; v_ledger uuid; v_amt numeric;
begin
  if public.my_role() not in ('manager','accountant') then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into d from public.deposit_requests where id = p_id for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if d.status <> 'pending' then raise exception 'already reviewed' using errcode = '22023'; end if;
  if p_approve then
    v_amt := coalesce(p_amount, d.amount);
    if v_amt <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
    insert into public.ledger (unit_id, entry_date, kind, amount, method, reference, description, attachment_path, created_by)
    values (d.unit_id, (now() at time zone 'Africa/Cairo')::date, 'deposit', v_amt, 'bank',
            coalesce(d.reference, case d.method when 'instapay' then 'InstaPay' else 'Bank transfer' end),
            case d.method when 'instapay' then 'InstaPay (client request)' else 'Bank transfer (client request)' end, d.proof_path, auth.uid())
    returning id into v_ledger;
    update public.deposit_requests set status = 'confirmed', reviewed_by = auth.uid(), reviewed_at = now(), review_note = nullif(btrim(p_note), ''), ledger_id = v_ledger, amount = v_amt where id = p_id;
  else
    update public.deposit_requests set status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now(), review_note = nullif(btrim(p_note), '') where id = p_id;
  end if;
end $$;
grant execute on function public.review_deposit_request(uuid, boolean, text, numeric) to authenticated;

-- Storage: proofs live in deposits/<unit id>/<file>. Read: staff and that unit's client. Write: that unit's client. All earlier folders are kept as before.
create or replace function public.storage_can_read(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case
    when (storage.foldername(p_name))[1] = 'chat' then public.my_role() in ('manager','engineer','accountant')
    when (storage.foldername(p_name))[1] = 'deposits' then public.can_see_finance(((storage.foldername(p_name))[2])::uuid)
    when (storage.foldername(p_name))[1] = 'avatars' then auth.uid() is not null
    when (storage.foldername(p_name))[1] = 'unitphotos' then public.can_see_unit(((storage.foldername(p_name))[2])::uuid)
    when (storage.foldername(p_name))[2] = 'ledger' then public.can_see_finance(((storage.foldername(p_name))[1])::uuid)
    when (storage.foldername(p_name))[2] in ('plans','renders','reports') then public.can_see_unit(((storage.foldername(p_name))[1])::uuid)
    else false end
$$;
create or replace function public.storage_can_write(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case
    when (storage.foldername(p_name))[1] = 'chat' then public.my_role() in ('manager','engineer','accountant') and (storage.foldername(p_name))[2] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'deposits' then public.my_role() = 'client' and public.can_see_unit(((storage.foldername(p_name))[2])::uuid)
    when (storage.foldername(p_name))[1] = 'avatars' then public.is_manager() or (storage.foldername(p_name))[2] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'unitphotos' then public.is_manager()
    when (storage.foldername(p_name))[2] = 'ledger' then public.my_role() in ('manager','accountant')
    when (storage.foldername(p_name))[2] in ('plans', 'renders', 'reports') then public.is_manager() or (public.my_role() = 'engineer'
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[1])::uuid and e.engineer_id = auth.uid()))
    else false end
$$;

-- Notifications (replaces the 015 function): adds deposit_request (staff) and deposit_rejected (client).
create or replace function public.my_notifications(p_limit int default 50)
returns table (kind text, unit_id uuid, unit_name text, actor_name text, label text, amount numeric, at timestamptz)
language sql stable security invoker set search_path = public as $$
  with me as (select auth.uid() as id, public.my_role() as role),
  mine as ( -- units this person is "on": engineers only their own, everyone else whatever RLS lets them see
    select u.id, u.name from public.units u, me
    where me.role <> 'engineer' or exists (select 1 from public.unit_engineers ue where ue.unit_id = u.id and ue.engineer_id = me.id)
  ),
  ev as (
    select 'report_added'::text k, r.unit_id, r.author_name actor, r.work_item::text lbl, null::numeric amt, r.created_at at
      from public.reports r where r.author_id is distinct from auth.uid() and r.unit_id in (select id from mine) and r.created_at > now() - interval '30 days'
    union all
    select 'report_comment', r.unit_id, c.author_name, null, null, c.created_at
      from public.report_comments c join public.reports r on r.id = c.report_id
      where c.user_id is distinct from auth.uid() and r.unit_id in (select id from mine) and c.created_at > now() - interval '30 days'
    union all
    select 'plan_added', p.unit_id, null, p.title, null, p.created_at from public.plans p
      where p.unit_id in (select id from mine) and p.created_at > now() - interval '30 days'
    union all
    select 'render_added', p.unit_id, null, p.title, null, p.created_at from public.renders p
      where p.unit_id in (select id from mine) and p.created_at > now() - interval '30 days'
    union all
    select 'deposit_added', l.unit_id, null, l.description, l.amount, l.created_at from public.ledger l
      where l.kind = 'deposit' and l.created_by is distinct from auth.uid() and l.unit_id in (select id from mine) and l.created_at > now() - interval '30 days'
    union all -- a client sent a deposit request: staff who handle money see it until it is reviewed
    select 'deposit_request', d.unit_id, d.client_name, null, d.amount, d.created_at
      from public.deposit_requests d, me
      where d.status = 'pending' and me.role in ('manager','accountant') and d.unit_id in (select id from mine)
    union all -- the client hears back when a request was rejected (an approved one shows up as "deposit_added")
    select 'deposit_rejected', d.unit_id, null, d.review_note, d.amount, d.reviewed_at
      from public.deposit_requests d, me
      where d.status = 'rejected' and d.client_id = me.id and d.reviewed_at > now() - interval '30 days'
    union all -- standing alerts: dated by the last money movement (or the end date), so they are "unread" only once
    select case when o.stopped then 'low_balance' else 'near_limit' end, o.id, null, null, o.balance,
      coalesce((select max(l.created_at) from public.ledger l where l.unit_id = o.id), now())
      from public.unit_overview() o
      where o.id in (select id from mine) and (o.stopped or (o.safety_limit is not null and o.balance is not null and o.safety_limit > 0 and o.balance < o.safety_limit * 1.2))
        and (o.stopped is true or o.safety_limit is not null)
    union all
    select 'item_overdue', t.unit_id, null, t.title, null, (t.end_date + 1)::timestamptz
      from public.timeline_items t, me
      where me.role in ('manager','engineer') and t.unit_id in (select id from mine) and t.end_date is not null and t.end_date < (now() at time zone 'Africa/Cairo')::date and t.progress < 100 and t.status <> 'done'
    union all
    select 'support_message', null, (select full_name from public.profiles where id = s.user_id), left(s.message, 80), null, s.created_at
      from public.support_messages s, me where me.role = 'manager' and s.status = 'open'
  )
  select ev.k, ev.unit_id, (select name from public.units where id = ev.unit_id), ev.actor, ev.lbl, ev.amt, ev.at
  from ev order by ev.at desc limit least(greatest(p_limit, 1), 100)
$$;
grant execute on function public.my_notifications(int) to authenticated;
