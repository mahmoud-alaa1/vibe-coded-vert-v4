-- 035: (1) adding a supplier invoice is blocked when the unit's balance is already below its minimum (safety_limit), for everyone including the manager.
--      (2) the accountant can edit a PENDING invoice (supplier, unit, date, amount, description) before approving it; every edit is logged.
alter table public.supplier_invoices add column if not exists edited_by uuid references public.profiles(id);
alter table public.supplier_invoices add column if not exists edited_at timestamptz;

create table if not exists public.supplier_invoice_edits (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.supplier_invoices(id) on delete cascade,
  edited_by uuid references public.profiles(id),
  edited_by_name text,
  edited_at timestamptz not null default now(),
  old_values jsonb not null,
  new_values jsonb not null
);
alter table public.supplier_invoice_edits enable row level security;
drop policy if exists supplier_invoice_edits_select on public.supplier_invoice_edits;
create policy supplier_invoice_edits_select on public.supplier_invoice_edits for select to authenticated using (public.my_role() in ('manager','accountant'));

-- The register stays read-only, except for the one edit path below (edit_supplier_invoice sets a transaction-local flag).
create or replace function public.invoice_register_readonly() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and current_setting('vert.invoice_edit', true) = '1' then return new; end if;
  raise exception 'invoice register is read-only' using errcode = '42501';
end $$;

create or replace function public.unit_below_limit(p_unit uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select (coalesce(sum(l.amount) filter (where l.kind = 'deposit'), 0) - coalesce(sum(l.amount) filter (where l.kind = 'expense'), 0)) < u.safety_limit
                   from public.units u left join public.ledger l on l.unit_id = u.id where u.id = p_unit group by u.safety_limit), false)
$$;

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
  if public.unit_below_limit(p_unit) then raise exception 'unit_below_limit: balance is below the unit minimum, invoices are blocked' using errcode = 'P0001'; end if;
  select full_name into v_name from public.profiles where id = auth.uid();
  insert into public.supplier_invoices (supplier_id, unit_id, unit_code, invoice_date, added_by, added_by_name, added_by_role, description, kind, amount, invoice_path, status)
  values (p_supplier, p_unit, v_code, coalesce(p_date, (now() at time zone 'Africa/Cairo')::date), auth.uid(), v_name, v_role, nullif(btrim(p_description), ''), 'credit', p_amount, p_invoice, 'pending')
  returning id into v_id;
  return v_id;
end $$;
grant execute on function public.add_supplier_invoice(uuid, uuid, date, text, text, numeric, text) to authenticated;

-- Accountant: fix a pending invoice before approving. Photo, status and who added it never change. Moving it to another unit re-checks that unit's limit.
create or replace function public.edit_supplier_invoice(p_id uuid, p_supplier uuid, p_unit uuid, p_date date, p_description text, p_amount numeric)
returns void language plpgsql security definer set search_path = public as $$
declare i public.supplier_invoices; v_code text; v_name text; v_cat text; v_sup text;
begin
  if coalesce(public.my_role(), '') <> 'accountant' then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into i from public.supplier_invoices where id = p_id for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if i.status <> 'pending' then raise exception 'already reviewed' using errcode = '22023'; end if;
  if not exists (select 1 from public.suppliers where id = p_supplier and active) then raise exception 'bad supplier' using errcode = '22023'; end if;
  select code into v_code from public.units where id = p_unit;
  if v_code is null then raise exception 'bad unit' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if p_date is null then raise exception 'bad date' using errcode = '22023'; end if;
  if p_unit is distinct from i.unit_id and public.unit_below_limit(p_unit) then raise exception 'unit_below_limit: balance is below the unit minimum, invoices are blocked' using errcode = 'P0001'; end if;
  select full_name into v_name from public.profiles where id = auth.uid();
  insert into public.supplier_invoice_edits (invoice_id, edited_by, edited_by_name, old_values, new_values)
  values (p_id, auth.uid(), v_name,
    jsonb_build_object('supplier_id', i.supplier_id, 'unit_id', i.unit_id, 'unit_code', i.unit_code, 'invoice_date', i.invoice_date, 'description', i.description, 'amount', i.amount),
    jsonb_build_object('supplier_id', p_supplier, 'unit_id', p_unit, 'unit_code', v_code, 'invoice_date', p_date, 'description', nullif(btrim(p_description), ''), 'amount', p_amount));
  update public.supplier_invoices set supplier_id = p_supplier, unit_id = p_unit, unit_code = v_code, invoice_date = p_date,
    description = nullif(btrim(p_description), ''), amount = p_amount, edited_by = auth.uid(), edited_at = now() where id = p_id;
  select category, name into v_cat, v_sup from public.suppliers where id = p_supplier;
  perform set_config('vert.invoice_edit', '1', true);
  update public.invoice_register set supplier_id = p_supplier, supplier_name = v_sup, category = coalesce(v_cat, 'غير ذلك'), unit_id = p_unit, unit_code = v_code,
    invoice_date = p_date, description = nullif(btrim(p_description), ''), amount = p_amount where source = 'supplier_invoice' and source_id = p_id;
  perform set_config('vert.invoice_edit', '', true);
end $$;
grant execute on function public.edit_supplier_invoice(uuid, uuid, uuid, date, text, numeric) to authenticated;

-- Delete a team member. History rows keep their saved names; only the link to the deleted profile is cleared (set null).
-- Every foreign key to profiles that had no delete rule (except a client's deposit requests) now clears on delete.
do $$
declare r record;
begin
  for r in
    select c.conname, c.conrelid::regclass as tbl, a.attname as col
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = 'public.profiles'::regclass and c.confdeltype = 'a' and array_length(c.conkey, 1) = 1
      and not (c.conrelid = 'public.deposit_requests'::regclass and a.attname = 'client_id')
  loop
    execute format('alter table %s alter column %I drop not null', r.tbl, r.col);
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
    execute format('alter table %s add constraint %I foreign key (%I) references public.profiles(id) on delete set null', r.tbl, r.conname, r.col);
  end loop;
end $$;

create or replace function public.manager_delete_user(p_id uuid)
returns void language plpgsql security definer set search_path = public, auth as $$
declare v_role text;
begin
  if not public.is_manager() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_id = auth.uid() then raise exception 'cannot delete yourself' using errcode = 'P0001'; end if;
  select role into v_role from public.profiles where id = p_id;
  if v_role is null then raise exception 'not found' using errcode = 'P0002'; end if;
  if v_role = 'client' then raise exception 'clients cannot be deleted here' using errcode = 'P0001'; end if;
  delete from auth.users where id = p_id;
end $$;
grant execute on function public.manager_delete_user(uuid) to authenticated;
