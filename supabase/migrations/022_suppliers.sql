-- 022: suppliers list (الموردين) + supplier invoices + supplier on purchase requests. Additive only (replaces the 021 submit function and storage helpers).
-- * The manager registers suppliers (code, name, phone, category such as wood / plumbing / electrical, branch address).
-- * Engineers, accountants (and the manager) log every invoice drawn from a supplier: date, who, unit code, optional description, cash or credit, amount typed by hand, invoice photo.
-- * Supplier account: cash invoice = 0, credit (آجل) invoice = negative (we owe the supplier). Units and clients are NOT affected; nothing is written to the ledger.
-- * Engineers see the supplier list and only their own invoices; staff see everything. Clients see nothing. No balances are shown to engineers.
-- * A purchase request now names a registered supplier or a free-text "other supplier".
create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (length(btrim(code)) between 1 and 30),
  name text not null check (length(btrim(name)) between 1 and 120),
  phone text,
  category text,
  branch_address text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.suppliers enable row level security;
revoke all on public.suppliers from anon;
revoke insert, update, delete on public.suppliers from authenticated;
grant select on public.suppliers to authenticated;
create policy suppliers_select on public.suppliers for select to authenticated using (public.my_role() in ('manager','accountant','engineer'));

create table if not exists public.supplier_invoices (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  unit_id uuid references public.units(id) on delete set null,
  unit_code text,
  invoice_date date not null default ((now() at time zone 'Africa/Cairo')::date),
  added_by uuid not null references public.profiles(id),
  added_by_name text,
  added_by_role text,
  description text,
  kind text not null check (kind in ('cash','credit')),
  amount numeric not null check (amount > 0),
  invoice_path text not null,
  created_at timestamptz not null default now()
);
create index if not exists supplier_invoices_idx on public.supplier_invoices(supplier_id, invoice_date desc, created_at desc);
alter table public.supplier_invoices enable row level security;
revoke all on public.supplier_invoices from anon;
revoke insert, update, delete on public.supplier_invoices from authenticated;
grant select on public.supplier_invoices to authenticated;
create policy supplier_invoices_select on public.supplier_invoices for select to authenticated
  using (public.my_role() in ('manager','accountant') or (public.my_role() = 'engineer' and added_by = auth.uid()));

create or replace function public.manager_save_supplier(p_id uuid, p_code text, p_name text, p_phone text, p_category text, p_branch text, p_active boolean default true)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_manager() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_code is null or length(btrim(p_code)) = 0 or p_name is null or length(btrim(p_name)) = 0 then raise exception 'code and name required' using errcode = '22023'; end if;
  if p_id is null then
    insert into public.suppliers (code, name, phone, category, branch_address, active)
    values (btrim(p_code), btrim(p_name), nullif(btrim(p_phone), ''), nullif(btrim(p_category), ''), nullif(btrim(p_branch), ''), coalesce(p_active, true)) returning id into v_id;
  else
    update public.suppliers set code = btrim(p_code), name = btrim(p_name), phone = nullif(btrim(p_phone), ''), category = nullif(btrim(p_category), ''),
      branch_address = nullif(btrim(p_branch), ''), active = coalesce(p_active, true) where id = p_id returning id into v_id;
    if v_id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end $$;
grant execute on function public.manager_save_supplier(uuid, text, text, text, text, text, boolean) to authenticated;

create or replace function public.add_supplier_invoice(p_supplier uuid, p_unit uuid, p_date date, p_description text, p_kind text, p_amount numeric, p_invoice text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_role text := public.my_role(); v_name text; v_code text;
begin
  if coalesce(v_role, '') not in ('manager','accountant','engineer') then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.suppliers where id = p_supplier and active) then raise exception 'bad supplier' using errcode = '22023'; end if;
  select code into v_code from public.units where id = p_unit;
  if v_code is null then raise exception 'bad unit' using errcode = '22023'; end if;
  if v_role = 'engineer' and not exists (select 1 from public.unit_engineers e where e.unit_id = p_unit and e.engineer_id = auth.uid()) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_kind not in ('cash','credit') then raise exception 'bad kind' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if p_invoice is null or p_invoice not like 'supplier-invoices/' || p_supplier::text || '/' || auth.uid()::text || '/%' then raise exception 'bad invoice path' using errcode = '22023'; end if;
  select full_name into v_name from public.profiles where id = auth.uid();
  insert into public.supplier_invoices (supplier_id, unit_id, unit_code, invoice_date, added_by, added_by_name, added_by_role, description, kind, amount, invoice_path)
  values (p_supplier, p_unit, v_code, coalesce(p_date, (now() at time zone 'Africa/Cairo')::date), auth.uid(), v_name, v_role, nullif(btrim(p_description), ''), p_kind, p_amount, p_invoice)
  returning id into v_id;
  return v_id;
end $$;
grant execute on function public.add_supplier_invoice(uuid, uuid, date, text, text, numeric, text) to authenticated;

-- Supplier account: cash = 0, credit = negative. Staff only (engineers never see balances).
create or replace function public.supplier_balances()
returns table (supplier_id uuid, balance numeric, credit_total numeric, cash_total numeric, invoices int)
language sql stable security definer set search_path = public as $$
  select s.id,
         -coalesce(sum(i.amount) filter (where i.kind = 'credit'), 0),
         coalesce(sum(i.amount) filter (where i.kind = 'credit'), 0),
         coalesce(sum(i.amount) filter (where i.kind = 'cash'), 0),
         count(i.id)::int
  from public.suppliers s left join public.supplier_invoices i on i.supplier_id = s.id
  where public.my_role() in ('manager','accountant')
  group by s.id
$$;
grant execute on function public.supplier_balances() to authenticated;

-- Purchase requests: pick a registered supplier or type "other supplier".
alter table public.purchase_requests add column if not exists supplier_id uuid references public.suppliers(id) on delete set null;
alter table public.purchase_requests add column if not exists supplier_name text;
drop function if exists public.submit_purchase_request(uuid, uuid, text, numeric, text);
create or replace function public.submit_purchase_request(p_unit uuid, p_item uuid, p_description text, p_amount numeric, p_invoice text, p_supplier uuid default null, p_supplier_name text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_name text; v_item text; v_sup text;
begin
  if public.my_role() is distinct from 'engineer' or not exists (select 1 from public.unit_engineers e where e.unit_id = p_unit and e.engineer_id = auth.uid()) then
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

-- Storage: supplier invoices live in supplier-invoices/<supplier id>/<uploader id>/<file>. Read: uploader, manager, accountant. Write: uploader (manager, accountant or engineer). Everything else as in 021.
create or replace function public.storage_can_read(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case
    when (storage.foldername(p_name))[1] = 'chat' then public.my_role() in ('manager','engineer','accountant')
    when (storage.foldername(p_name))[1] = 'purchases' then public.my_role() in ('manager','accountant') or (public.my_role() = 'engineer' and (storage.foldername(p_name))[3] = auth.uid()::text)
    when (storage.foldername(p_name))[1] = 'supplier-invoices' then public.my_role() in ('manager','accountant') or (public.my_role() = 'engineer' and (storage.foldername(p_name))[3] = auth.uid()::text)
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
    when (storage.foldername(p_name))[1] = 'supplier-invoices' then public.my_role() in ('manager','accountant','engineer') and (storage.foldername(p_name))[3] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'deposits' then public.my_role() = 'client' and public.can_see_unit(((storage.foldername(p_name))[2])::uuid)
    when (storage.foldername(p_name))[1] = 'avatars' then public.is_manager() or (storage.foldername(p_name))[2] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'unitphotos' then public.is_manager()
    when (storage.foldername(p_name))[2] = 'ledger' then public.my_role() in ('manager','accountant')
    when (storage.foldername(p_name))[2] in ('plans', 'renders', 'reports') then public.is_manager() or (public.my_role() = 'engineer'
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[1])::uuid and e.engineer_id = auth.uid()))
    else false end
$$;

do $$ declare t text; begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['suppliers','supplier_invoices'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
