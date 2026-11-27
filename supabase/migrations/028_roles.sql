-- 028: roles. The "engineer" role is now shown as Project manager (مدير مشروع): same database value, so existing engineer users simply become project managers.
-- New roles: tech_engineer (مهندس مكتب فني: plans and 3D tours only) and supervisor (مشرف: purchase requests + daily reports on his assigned units).
-- Project manager extras: replies to comments on any report, assigns craftsmen to his units. Pause/resume of a unit is the MANAGER's only.
-- Additive: no existing row changes.

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('manager','engineer','accountant','client','tech_engineer','supervisor'));

-- Visibility: the technical-office engineer sees every unit (like an engineer, no finance); a supervisor sees only the units he is assigned to.
create or replace function public.can_see_unit(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active and (
      p.role in ('manager','accountant','engineer','tech_engineer')
      or (p.role = 'client' and exists (select 1 from public.units x where x.id = u and x.client_id = p.id))
      or (p.role = 'supervisor' and exists (select 1 from public.unit_engineers e where e.unit_id = u and e.engineer_id = p.id))
    )
  )
$$;

-- Plans and 3D tours: tech_engineer on any unit.
drop policy if exists plans_insert on public.plans;
create policy plans_insert on public.plans for insert to authenticated
  with check (public.my_role() in ('manager','tech_engineer')
    or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = plans.unit_id and e.engineer_id = auth.uid())));
drop policy if exists renders_insert on public.renders;
create policy renders_insert on public.renders for insert to authenticated
  with check (public.my_role() in ('manager','tech_engineer')
    or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = renders.unit_id and e.engineer_id = auth.uid())));

-- Daily reports: supervisor on his assigned units.
drop policy if exists reports_insert on public.reports;
create policy reports_insert on public.reports for insert to authenticated
  with check (public.my_role() = 'manager'
    or (public.my_role() in ('engineer','supervisor') and exists (select 1 from public.unit_engineers e where e.unit_id = reports.unit_id and e.engineer_id = auth.uid())));

-- Purchase requests / register / invoice photos: a supervisor sees his own only.
drop policy if exists purchase_requests_select on public.purchase_requests;
create policy purchase_requests_select on public.purchase_requests for select to authenticated
  using (public.my_role() in ('manager','accountant') or (public.my_role() in ('engineer','supervisor') and engineer_id = auth.uid()));
drop policy if exists invoice_register_select on public.invoice_register;
create policy invoice_register_select on public.invoice_register for select to authenticated
  using (public.my_role() in ('manager','accountant') or (public.my_role() in ('engineer','supervisor') and person_id = auth.uid()));

create or replace function public.storage_can_read(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case
    when (storage.foldername(p_name))[1] = 'chat' then public.my_role() in ('manager','engineer','accountant')
    when (storage.foldername(p_name))[1] = 'purchases' then public.my_role() in ('manager','accountant') or (public.my_role() in ('engineer','supervisor') and (storage.foldername(p_name))[3] = auth.uid()::text)
    when (storage.foldername(p_name))[1] = 'supplier-invoices' then public.my_role() in ('manager','accountant') or (public.my_role() = 'engineer' and (storage.foldername(p_name))[3] = auth.uid()::text)
    when (storage.foldername(p_name))[1] = 'deposits' then public.can_see_finance(((storage.foldername(p_name))[2])::uuid)
    when (storage.foldername(p_name))[1] = 'avatars' then auth.uid() is not null
    when (storage.foldername(p_name))[1] = 'unitphotos' then public.can_see_unit(((storage.foldername(p_name))[2])::uuid)
    when (storage.foldername(p_name))[2] = 'ledger' then public.can_see_finance(((storage.foldername(p_name))[1])::uuid)
    when (storage.foldername(p_name))[2] in ('plans','renders','reports') then public.can_see_unit(((storage.foldername(p_name))[1])::uuid)
    else false end
$$;

-- ===== (d) engineer: any engineer replies to comments on any report (the "foreign engineer" block stays for reactions) =====
drop policy if exists rc_no_foreign_ins on public.report_comments;

-- Engineer assigns craftsmen to a unit he is on; the manager can assign to any unit.
create or replace function public.assign_craftsman_to_unit(p_craftsman uuid, p_unit uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_manager() or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = p_unit and e.engineer_id = auth.uid()))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.craftsmen where id = p_craftsman) then raise exception 'not found' using errcode = 'P0002'; end if;
  if p_on then
    insert into public.craftsman_units (craftsman_id, unit_id, assigned_by) values (p_craftsman, p_unit, auth.uid()) on conflict do nothing;
  else
    delete from public.craftsman_units where craftsman_id = p_craftsman and unit_id = p_unit;
  end if;
end $$;
revoke all on function public.assign_craftsman_to_unit(uuid, uuid, boolean) from public, anon;
grant execute on function public.assign_craftsman_to_unit(uuid, uuid, boolean) to authenticated;

-- Temporary pause of a unit (on/off button in the timeline): manager only.
alter table public.units add column if not exists paused boolean not null default false;
alter table public.units add column if not exists paused_at timestamptz;
alter table public.units add column if not exists paused_by uuid references public.profiles(id);
create or replace function public.set_unit_paused(p_unit uuid, p_paused boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_manager() then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.units set paused = coalesce(p_paused, false), paused_at = case when p_paused then now() end, paused_by = case when p_paused then auth.uid() end where id = p_unit;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
end $$;
revoke all on function public.set_unit_paused(uuid, boolean) from public, anon;
grant execute on function public.set_unit_paused(uuid, boolean) to authenticated;

-- The manager can assign a supervisor to units just like a project manager.
create or replace function public.manager_set_engineers(p_unit uuid, p_engineers uuid[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_manager() then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.unit_engineers where unit_id = p_unit;
  insert into public.unit_engineers(unit_id, engineer_id)
    select p_unit, e from unnest(p_engineers) e
    where exists (select 1 from public.profiles where id = e and role in ('engineer','supervisor'));
end $$;


-- Purchase requests: project manager and supervisor on assigned units, manager anywhere.
create or replace function public.submit_purchase_request(p_unit uuid, p_item uuid, p_description text, p_amount numeric, p_invoice text, p_supplier uuid default null, p_supplier_name text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_name text; v_item text; v_sup text;
begin
  if not (public.is_manager()
          or (public.my_role() in ('engineer','supervisor') and exists (select 1 from public.unit_engineers e where e.unit_id = p_unit and e.engineer_id = auth.uid()))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select title into v_item from public.timeline_items where id = p_item and unit_id = p_unit;
  if v_item is null then raise exception 'bad item' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if p_description is null or length(btrim(p_description)) = 0 then raise exception 'description required' using errcode = '22023'; end if;
  if p_invoice is null or p_invoice not like 'purchases/' || p_unit::text || '/' || auth.uid()::text || '/%' then raise exception 'bad invoice path' using errcode = '22023'; end if;
  if p_supplier is not null then
    select name into v_sup from public.suppliers where id = p_supplier and active;
    if v_sup is null then raise exception 'bad supplier' using errcode = '22023'; end if;
  else
    v_sup := nullif(btrim(p_supplier_name), '');
    if v_sup is null then raise exception 'supplier required' using errcode = '22023'; end if;
  end if;
  select full_name into v_name from public.profiles where id = auth.uid();
  insert into public.purchase_requests (unit_id, item_id, item_name, engineer_id, engineer_name, description, amount, invoice_path, supplier_id, supplier_name)
  values (p_unit, p_item, v_item, auth.uid(), v_name, btrim(p_description), p_amount, p_invoice, p_supplier, left(v_sup, 120)) returning id into v_id;
  return v_id;
end $$;
grant execute on function public.submit_purchase_request(uuid, uuid, text, numeric, text, uuid, text) to authenticated;

-- Storage uploads: purchases (manager, project manager, supervisor in own folder), plans/3D (manager, tech engineer, assigned project manager), reports (manager, assigned project manager or supervisor).
create or replace function public.storage_can_write(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case
    when (storage.foldername(p_name))[1] = 'chat' then public.my_role() in ('manager','engineer','accountant') and (storage.foldername(p_name))[2] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'purchases' then (storage.foldername(p_name))[3] = auth.uid()::text and (public.is_manager() or public.my_role() in ('engineer','supervisor')
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[2])::uuid and e.engineer_id = auth.uid()))
    when (storage.foldername(p_name))[1] = 'supplier-invoices' then public.my_role() in ('manager','accountant','engineer') and (storage.foldername(p_name))[3] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'deposits' then public.my_role() = 'client' and public.can_see_unit(((storage.foldername(p_name))[2])::uuid)
    when (storage.foldername(p_name))[1] = 'avatars' then public.is_manager() or (storage.foldername(p_name))[2] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'unitphotos' then public.is_manager()
    when (storage.foldername(p_name))[2] = 'ledger' then public.my_role() in ('manager','accountant')
    when (storage.foldername(p_name))[2] in ('plans', 'renders') then public.is_manager() or public.my_role() = 'tech_engineer' or (public.my_role() = 'engineer'
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[1])::uuid and e.engineer_id = auth.uid()))
    when (storage.foldername(p_name))[2] = 'reports' then public.is_manager() or (public.my_role() in ('engineer','supervisor')
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[1])::uuid and e.engineer_id = auth.uid()))
    else false end
$$;

-- Notifications: a supervisor only hears about his assigned units (like an engineer).
create or replace function public.my_notifications(p_limit int default 50)
returns table (kind text, unit_id uuid, unit_name text, actor_name text, label text, amount numeric, at timestamptz)
language sql stable security invoker set search_path = public as $$
  with me as (select auth.uid() as id, public.my_role() as role),
  mine as ( -- units this person is "on": engineers only their own, everyone else whatever RLS lets them see
    select u.id, u.name from public.units u, me
    where me.role not in ('engineer','supervisor') or exists (select 1 from public.unit_engineers ue where ue.unit_id = u.id and ue.engineer_id = me.id)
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
