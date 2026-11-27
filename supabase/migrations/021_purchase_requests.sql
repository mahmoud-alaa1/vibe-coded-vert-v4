-- 021: engineer purchase / disbursement requests (طلب شراء / طلب صرف). Additive only.
-- * An engineer assigned to a unit picks a timeline item, describes what is needed, enters the invoice amount and attaches the invoice photo.
-- * Reviewed by the accountant or the manager. Approving it writes a normal EXPENSE in the ledger (so the unit balance drops) and tells the engineer. Rejecting needs no ledger change.
-- * Engineers never write the table directly: they call submit_purchase_request(); staff call review_purchase_request(). Engineers see only their own requests.
-- * Invoice photos live in purchases/<unit id>/<engineer id>/<file>; only that engineer, the manager and accountants can read them (clients cannot).
create table if not exists public.purchase_requests (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  item_id uuid references public.timeline_items(id) on delete set null,
  item_name text not null,
  engineer_id uuid not null references public.profiles(id),
  engineer_name text,
  description text not null check (length(btrim(description)) between 1 and 2000),
  amount numeric not null check (amount > 0),
  invoice_path text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  review_note text,
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  ledger_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists purchase_requests_unit_idx on public.purchase_requests(unit_id, created_at desc);
alter table public.purchase_requests enable row level security;
revoke all on public.purchase_requests from anon;
revoke insert, update, delete on public.purchase_requests from authenticated;
grant select on public.purchase_requests to authenticated;
create policy purchase_requests_select on public.purchase_requests for select to authenticated
  using (public.my_role() in ('manager','accountant') or (public.my_role() = 'engineer' and engineer_id = auth.uid()));

create or replace function public.submit_purchase_request(p_unit uuid, p_item uuid, p_description text, p_amount numeric, p_invoice text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_name text; v_item text;
begin
  if public.my_role() is distinct from 'engineer' or not exists (select 1 from public.unit_engineers e where e.unit_id = p_unit and e.engineer_id = auth.uid()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select title into v_item from public.timeline_items where id = p_item and unit_id = p_unit;
  if v_item is null then raise exception 'bad item' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if p_description is null or length(btrim(p_description)) = 0 then raise exception 'description required' using errcode = '22023'; end if;
  if p_invoice is null or p_invoice not like 'purchases/' || p_unit::text || '/' || auth.uid()::text || '/%' then raise exception 'bad invoice path' using errcode = '22023'; end if;
  select full_name into v_name from public.profiles where id = auth.uid();
  insert into public.purchase_requests (unit_id, item_id, item_name, engineer_id, engineer_name, description, amount, invoice_path)
  values (p_unit, p_item, v_item, auth.uid(), v_name, btrim(p_description), p_amount, p_invoice) returning id into v_id;
  return v_id;
end $$;
grant execute on function public.submit_purchase_request(uuid, uuid, text, numeric, text) to authenticated;

create or replace function public.review_purchase_request(p_id uuid, p_approve boolean, p_note text default null, p_amount numeric default null)
returns void language plpgsql security definer set search_path = public as $$
declare d public.purchase_requests; v_ledger uuid; v_amt numeric;
begin
  if coalesce(public.my_role(), '') not in ('manager','accountant') then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into d from public.purchase_requests where id = p_id for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if d.status <> 'pending' then raise exception 'already reviewed' using errcode = '22023'; end if;
  if p_approve then
    v_amt := coalesce(p_amount, d.amount);
    if v_amt <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
    insert into public.ledger (unit_id, entry_date, kind, amount, method, reference, description, created_by)
    values (d.unit_id, (now() at time zone 'Africa/Cairo')::date, 'expense', v_amt, 'cash', d.engineer_name,
            left('طلب شراء (' || d.item_name || '): ' || d.description, 300), auth.uid())
    returning id into v_ledger;
    update public.purchase_requests set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now(), review_note = nullif(btrim(p_note), ''), ledger_id = v_ledger, amount = v_amt where id = p_id;
  else
    update public.purchase_requests set status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now(), review_note = nullif(btrim(p_note), '') where id = p_id;
  end if;
end $$;
grant execute on function public.review_purchase_request(uuid, boolean, text, numeric) to authenticated;

-- Storage: invoices live in purchases/<unit id>/<engineer id>/<file>. Read: that engineer, manager, accountant. Write: that engineer, if assigned to the unit. Everything else is kept as before.
create or replace function public.storage_can_read(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case
    when (storage.foldername(p_name))[1] = 'chat' then public.my_role() in ('manager','engineer','accountant')
    when (storage.foldername(p_name))[1] = 'purchases' then public.my_role() in ('manager','accountant') or (public.my_role() = 'engineer' and (storage.foldername(p_name))[3] = auth.uid()::text)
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
    when (storage.foldername(p_name))[1] = 'purchases' then public.my_role() = 'engineer' and (storage.foldername(p_name))[3] = auth.uid()::text
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[2])::uuid and e.engineer_id = auth.uid())
    when (storage.foldername(p_name))[1] = 'deposits' then public.my_role() = 'client' and public.can_see_unit(((storage.foldername(p_name))[2])::uuid)
    when (storage.foldername(p_name))[1] = 'avatars' then public.is_manager() or (storage.foldername(p_name))[2] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'unitphotos' then public.is_manager()
    when (storage.foldername(p_name))[2] = 'ledger' then public.my_role() in ('manager','accountant')
    when (storage.foldername(p_name))[2] in ('plans', 'renders', 'reports') then public.is_manager() or (public.my_role() = 'engineer'
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[1])::uuid and e.engineer_id = auth.uid()))
    else false end
$$;

-- Notifications (replaces the 018 function): adds purchase_request (staff) and purchase_approved / purchase_rejected (the engineer).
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
    union all -- an engineer sent a purchase / disbursement request: staff who handle money see it until it is reviewed
    select 'purchase_request', p.unit_id, p.engineer_name, p.item_name, null::numeric, p.created_at
      from public.purchase_requests p, me
      where p.status = 'pending' and me.role in ('manager','accountant') and p.unit_id in (select id from mine)
    union all -- the engineer hears back (no amount is shown to engineers here)
    select case when p.status = 'approved' then 'purchase_approved' else 'purchase_rejected' end, p.unit_id, null, p.item_name, null::numeric, p.reviewed_at
      from public.purchase_requests p, me
      where p.status in ('approved','rejected') and p.engineer_id = me.id and p.reviewed_at > now() - interval '30 days'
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

-- Realtime for the new table (only if the publication exists).
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'purchase_requests') then
    alter publication supabase_realtime add table public.purchase_requests;
  end if;
end $$;
