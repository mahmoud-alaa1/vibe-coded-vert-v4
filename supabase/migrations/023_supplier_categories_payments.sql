-- 023: supplier categories (ready list, manager adds more from Settings), unique supplier codes (case-insensitive), supplier payments (سداد), and the inactive-user role-check fix for deposit reviews. Additive / replaces functions only.
create table if not exists public.supplier_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 60),
  sort int not null default 100,
  created_at timestamptz not null default now()
);
create unique index if not exists supplier_categories_name_uq on public.supplier_categories (lower(btrim(name)));
alter table public.supplier_categories enable row level security;
revoke all on public.supplier_categories from anon;
revoke insert, update, delete on public.supplier_categories from authenticated;
grant select on public.supplier_categories to authenticated;
create policy supplier_categories_select on public.supplier_categories for select to authenticated using (public.my_role() in ('manager','accountant','engineer'));
insert into public.supplier_categories (name, sort) values
  ('أدوات سباكة', 1), ('أدوات كهرباء', 2), ('أدوات صحية', 3), ('سيراميك', 4), ('رخام', 5), ('دهانات', 6), ('أجهزة منزلية', 7), ('أثاث', 8),
  ('أخشاب', 9), ('ديكورات', 10), ('تشوينات', 11), ('حدايد وبويات', 12), ('عدد', 13), ('سجاد وستائر', 14), ('زجاج ومرايات', 15), ('غير ذلك', 16)
on conflict do nothing;

create or replace function public.manager_add_supplier_category(p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_manager() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_name is null or length(btrim(p_name)) = 0 then raise exception 'name required' using errcode = '22023'; end if;
  insert into public.supplier_categories (name, sort) values (btrim(p_name), 1000) returning id into v_id;
  return v_id;
end $$;
grant execute on function public.manager_add_supplier_category(text) to authenticated;
-- Removing a category never changes existing suppliers (they keep the text they were saved with).
create or replace function public.manager_delete_supplier_category(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_manager() then raise exception 'not allowed' using errcode = '42501'; end if;
  delete from public.supplier_categories where id = p_id;
end $$;
grant execute on function public.manager_delete_supplier_category(uuid) to authenticated;

-- A supplier code can never repeat (also ignoring case and spaces); the category must come from the list.
create unique index if not exists suppliers_code_ci_uq on public.suppliers (lower(btrim(code)));
create or replace function public.manager_save_supplier(p_id uuid, p_code text, p_name text, p_phone text, p_category text, p_branch text, p_active boolean default true)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_cat text := nullif(btrim(p_category), '');
begin
  if not public.is_manager() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_code is null or length(btrim(p_code)) = 0 or p_name is null or length(btrim(p_name)) = 0 then raise exception 'code and name required' using errcode = '22023'; end if;
  if v_cat is not null and not exists (select 1 from public.supplier_categories where lower(btrim(name)) = lower(v_cat))
     and not (p_id is not null and exists (select 1 from public.suppliers where id = p_id and category = v_cat)) then
    raise exception 'unknown category' using errcode = '22023';
  end if;
  if p_id is null then
    insert into public.suppliers (code, name, phone, category, branch_address, active)
    values (btrim(p_code), btrim(p_name), nullif(btrim(p_phone), ''), v_cat, nullif(btrim(p_branch), ''), coalesce(p_active, true)) returning id into v_id;
  else
    update public.suppliers set code = btrim(p_code), name = btrim(p_name), phone = nullif(btrim(p_phone), ''), category = v_cat,
      branch_address = nullif(btrim(p_branch), ''), active = coalesce(p_active, true) where id = p_id returning id into v_id;
    if v_id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end $$;

-- Payments to a supplier (سداد): dated, recorded by the accountant or the manager on the supplier's page. They raise the supplier account back toward zero. Units and clients are not affected.
create table if not exists public.supplier_payments (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  payment_date date not null default ((now() at time zone 'Africa/Cairo')::date),
  amount numeric not null check (amount > 0),
  method text not null default 'cash' check (method in ('cash','bank','instapay')),
  note text,
  paid_by uuid not null references public.profiles(id),
  paid_by_name text,
  created_at timestamptz not null default now()
);
create index if not exists supplier_payments_idx on public.supplier_payments(supplier_id, payment_date desc, created_at desc);
alter table public.supplier_payments enable row level security;
revoke all on public.supplier_payments from anon;
revoke insert, update, delete on public.supplier_payments from authenticated;
grant select on public.supplier_payments to authenticated;
create policy supplier_payments_select on public.supplier_payments for select to authenticated using (public.my_role() in ('manager','accountant'));

create or replace function public.add_supplier_payment(p_supplier uuid, p_date date, p_amount numeric, p_method text, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_name text;
begin
  if coalesce(public.my_role(), '') not in ('manager','accountant') then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.suppliers where id = p_supplier) then raise exception 'bad supplier' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if p_method not in ('cash','bank','instapay') then raise exception 'bad method' using errcode = '22023'; end if;
  select full_name into v_name from public.profiles where id = auth.uid();
  insert into public.supplier_payments (supplier_id, payment_date, amount, method, note, paid_by, paid_by_name)
  values (p_supplier, coalesce(p_date, (now() at time zone 'Africa/Cairo')::date), p_amount, p_method, nullif(btrim(p_note), ''), auth.uid(), v_name) returning id into v_id;
  return v_id;
end $$;
grant execute on function public.add_supplier_payment(uuid, date, numeric, text, text) to authenticated;

-- Supplier account = payments - credit invoices (cash invoices count as zero). Negative = we owe the supplier. Staff only.
drop function if exists public.supplier_balances();
create or replace function public.supplier_balances()
returns table (supplier_id uuid, balance numeric, credit_total numeric, cash_total numeric, paid_total numeric, invoices int)
language sql stable security definer set search_path = public as $$
  select s.id,
         coalesce((select sum(p.amount) from public.supplier_payments p where p.supplier_id = s.id), 0)
           - coalesce((select sum(i.amount) from public.supplier_invoices i where i.supplier_id = s.id and i.kind = 'credit'), 0),
         coalesce((select sum(i.amount) from public.supplier_invoices i where i.supplier_id = s.id and i.kind = 'credit'), 0),
         coalesce((select sum(i.amount) from public.supplier_invoices i where i.supplier_id = s.id and i.kind = 'cash'), 0),
         coalesce((select sum(p.amount) from public.supplier_payments p where p.supplier_id = s.id), 0),
         (select count(*)::int from public.supplier_invoices i where i.supplier_id = s.id)
  from public.suppliers s
  where public.my_role() in ('manager','accountant')
$$;
grant execute on function public.supplier_balances() to authenticated;

-- Fix: an inactive user (my_role() = null) must not pass the role check of the deposit review.
create or replace function public.review_deposit_request(p_id uuid, p_approve boolean, p_note text default null, p_amount numeric default null)
returns void language plpgsql security definer set search_path = public as $$
declare d public.deposit_requests; v_ledger uuid; v_amt numeric;
begin
  if coalesce(public.my_role(), '') not in ('manager','accountant') then raise exception 'not allowed' using errcode = '42501'; end if;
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

do $$ declare t text; begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['supplier_categories','supplier_payments'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
