-- 032: supplier invoice flow. Additive; no existing row is deleted.
-- * Invoices are registered by the manager, project manager (engineer) or supervisor, always with a unit.
-- * The accountant approves or rejects each invoice. Approved = we owe the supplier. 'Paid' (accountant) deducts it from what we owe and records the expense on the unit's account (unit balance drops only then).
-- * No more deferred/negative supplier accounts: balance = what we owe (positive) = old credit invoices + approved unpaid new invoices - settlement payments.

-- Storage: a supervisor can upload and read his own supplier-invoice photos. Patches the current function definitions (keeps the 029/030 changes).
do $$
declare d_read text; d_write text;
begin
  d_read := pg_get_functiondef('public.storage_can_read(text)'::regprocedure);
  d_write := pg_get_functiondef('public.storage_can_write(text)'::regprocedure);
  d_read := regexp_replace(d_read, $a$(= 'supplier-invoices' then [^\n]*?)\(public\.my_role\(\) = 'engineer'$a$, $b$\1(public.my_role() in ('engineer','supervisor')$b$);
  d_write := regexp_replace(d_write, $a$(= 'supplier-invoices' then public\.my_role\(\) in \('manager','accountant','engineer')\)$a$, $b$\1,'supervisor')$b$);
  execute d_read;
  execute d_write;
end $$;

-- Review / payment columns. Existing invoices keep the old rules (flow_v2 = false): no backfill, no reclassification.
alter table public.supplier_invoices add column if not exists status text not null default 'approved' check (status in ('pending','approved','rejected'));
alter table public.supplier_invoices add column if not exists reviewed_by uuid references public.profiles(id);
alter table public.supplier_invoices add column if not exists reviewed_at timestamptz;
alter table public.supplier_invoices add column if not exists paid boolean not null default false;
alter table public.supplier_invoices add column if not exists paid_at timestamptz;
alter table public.supplier_invoices add column if not exists paid_by uuid references public.profiles(id);
alter table public.supplier_invoices add column if not exists ledger_id uuid references public.ledger(id) on delete set null;
alter table public.supplier_invoices add column if not exists flow_v2 boolean not null default false; -- existing rows stay false (old rules, no backfill)
alter table public.supplier_invoices alter column flow_v2 set default true;
alter table public.supplier_invoices alter column status set default 'pending';

-- Who can read suppliers and own invoices (supervisor added).
drop policy if exists suppliers_select on public.suppliers;
create policy suppliers_select on public.suppliers for select to authenticated using (public.my_role() in ('manager','accountant','engineer','supervisor'));
drop policy if exists supplier_invoices_select on public.supplier_invoices;
create policy supplier_invoices_select on public.supplier_invoices for select to authenticated
  using (public.my_role() in ('manager','accountant') or (public.my_role() in ('engineer','supervisor') and added_by = auth.uid()));

-- Register an invoice: manager, project manager or supervisor (on his assigned unit). Always needs a unit. Starts as pending; the accountant reviews it.
create or replace function public.add_supplier_invoice(p_supplier uuid, p_unit uuid, p_date date, p_description text, p_kind text, p_amount numeric, p_invoice text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_role text := public.my_role(); v_name text; v_code text;
begin
  if coalesce(v_role, '') not in ('manager','engineer','supervisor') then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.suppliers where id = p_supplier and active) then raise exception 'bad supplier' using errcode = '22023'; end if;
  if p_unit is null then raise exception 'unit required' using errcode = '22023'; end if;
  select code into v_code from public.units where id = p_unit;
  if v_code is null then raise exception 'bad unit' using errcode = '22023'; end if;
  if v_role in ('engineer','supervisor') and not exists (select 1 from public.unit_engineers e where e.unit_id = p_unit and e.engineer_id = auth.uid()) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if p_invoice is null or p_invoice not like 'supplier-invoices/' || p_supplier::text || '/' || auth.uid()::text || '/%' then raise exception 'bad invoice path' using errcode = '22023'; end if;
  select full_name into v_name from public.profiles where id = auth.uid();
  insert into public.supplier_invoices (supplier_id, unit_id, unit_code, invoice_date, added_by, added_by_name, added_by_role, description, kind, amount, invoice_path, status)
  values (p_supplier, p_unit, v_code, coalesce(p_date, (now() at time zone 'Africa/Cairo')::date), auth.uid(), v_name, v_role, nullif(btrim(p_description), ''), 'credit', p_amount, p_invoice, 'pending')
  returning id into v_id;
  return v_id;
end $$;
grant execute on function public.add_supplier_invoice(uuid, uuid, date, text, text, numeric, text) to authenticated;

-- Accountant: approve or reject a pending invoice.
create or replace function public.review_supplier_invoice(p_id uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare i public.supplier_invoices;
begin
  if coalesce(public.my_role(), '') <> 'accountant' then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into i from public.supplier_invoices where id = p_id for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if i.status <> 'pending' then raise exception 'already reviewed' using errcode = '22023'; end if;
  update public.supplier_invoices set status = case when p_approve then 'approved' else 'rejected' end, reviewed_by = auth.uid(), reviewed_at = now() where id = p_id;
end $$;
grant execute on function public.review_supplier_invoice(uuid, boolean) to authenticated;

-- Accountant: mark an approved invoice as paid. Deducts it from what we owe the supplier and records the expense on the unit's account.
create or replace function public.mark_supplier_invoice_paid(p_id uuid, p_method text default 'cash')
returns void language plpgsql security definer set search_path = public as $$
declare i public.supplier_invoices; v_ledger uuid; v_sup text;
begin
  if coalesce(public.my_role(), '') <> 'accountant' then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_method not in ('cash','bank') then raise exception 'bad method' using errcode = '22023'; end if;
  select * into i from public.supplier_invoices where id = p_id for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if not i.flow_v2 then raise exception 'old invoice: settled through supplier payments' using errcode = '22023'; end if;
  if i.status <> 'approved' then raise exception 'invoice not approved' using errcode = '22023'; end if;
  if i.paid then raise exception 'already paid' using errcode = '22023'; end if;
  select name into v_sup from public.suppliers where id = i.supplier_id;
  insert into public.ledger (unit_id, entry_date, kind, amount, method, reference, description, attachment_path, created_by)
  values (i.unit_id, (now() at time zone 'Africa/Cairo')::date, 'expense', i.amount, p_method, left('Invoice: ' || coalesce(v_sup, ''), 200), left(coalesce(i.description, ''), 500), i.invoice_path, auth.uid())
  returning id into v_ledger;
  update public.supplier_invoices set paid = true, paid_at = now(), paid_by = auth.uid(), ledger_id = v_ledger where id = p_id;
end $$;
grant execute on function public.mark_supplier_invoice_paid(uuid, text) to authenticated;

-- Supplier account = approved unpaid invoices (what we owe) minus settlement payments. Old cash invoices were never owed: they count as paid.
drop function if exists public.supplier_balances();
create or replace function public.supplier_balances()
returns table (supplier_id uuid, balance numeric, credit_total numeric, cash_total numeric, paid_total numeric, invoices int)
language sql stable security definer set search_path = public as $$
  select s.id,
         coalesce((select sum(i.amount) from public.supplier_invoices i where i.supplier_id = s.id and i.kind = 'credit' and (not i.flow_v2 or (i.status = 'approved' and not i.paid))), 0)
           - coalesce((select sum(p.amount) from public.supplier_payments p where p.supplier_id = s.id), 0),
         coalesce((select sum(i.amount) from public.supplier_invoices i where i.supplier_id = s.id and i.kind = 'credit' and (not i.flow_v2 or i.status = 'approved')), 0),
         coalesce((select sum(i.amount) from public.supplier_invoices i where i.supplier_id = s.id and i.kind = 'cash'), 0),
         coalesce((select sum(i.amount) from public.supplier_invoices i where i.supplier_id = s.id and i.flow_v2 and i.paid), 0)
           + coalesce((select sum(p.amount) from public.supplier_payments p where p.supplier_id = s.id), 0),
         (select count(*)::int from public.supplier_invoices i where i.supplier_id = s.id)
  from public.suppliers s
  where public.my_role() in ('manager','accountant')
$$;
grant execute on function public.supplier_balances() to authenticated;
