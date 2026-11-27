-- 024: invoice register (سجل الفواتير). Additive only.
-- Every invoice an engineer or accountant (or the manager) uploads gets an automatic, unique, unchangeable code (INV-000001, INV-000002, ...).
-- Three sources feed it, each through a trigger so nobody can skip or choose a code:
--   purchase_requests (engineer's purchase / disbursement request invoice)  -> type 'purchase'
--   supplier_invoices (invoice drawn from a supplier, cash or credit)       -> type 'purchase'
--   supplier_payments (payment to a supplier, سداد)                         -> type 'payment'
-- The register is append-only: no role can update or delete rows (database trigger + no privileges). The code survives even if the source row is later removed.
-- Staff (manager, accountant) read everything; an engineer reads only the rows they created; clients read nothing.
create sequence if not exists public.invoice_code_seq;
create table if not exists public.invoice_register (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  kind text not null check (kind in ('purchase','payment')),
  source text not null check (source in ('purchase_request','supplier_invoice','supplier_payment')),
  source_id uuid not null,
  category text,
  supplier_id uuid,
  supplier_name text,
  unit_id uuid,
  unit_code text,
  person_id uuid,
  person_name text,
  person_role text,
  amount numeric,
  pay_type text,
  description text,
  invoice_date date,
  invoice_path text,
  created_at timestamptz not null default now(),
  unique (source, source_id)
);
create index if not exists invoice_register_date_idx on public.invoice_register(invoice_date desc, created_at desc);
alter table public.invoice_register enable row level security;
revoke all on public.invoice_register from anon;
revoke insert, update, delete, truncate on public.invoice_register from authenticated;
grant select on public.invoice_register to authenticated;
create policy invoice_register_select on public.invoice_register for select to authenticated
  using (public.my_role() in ('manager','accountant') or (public.my_role() = 'engineer' and person_id = auth.uid()));

create or replace function public.invoice_register_readonly() returns trigger language plpgsql as $$
begin raise exception 'invoice register is read-only' using errcode = '42501'; end $$;
drop trigger if exists invoice_register_no_change on public.invoice_register;
create trigger invoice_register_no_change before update or delete on public.invoice_register for each row execute function public.invoice_register_readonly();

create or replace function public.register_invoice() returns trigger language plpgsql security definer set search_path = public as $$
declare v_code text := 'INV-' || lpad(nextval('public.invoice_code_seq')::text, 6, '0'); v_cat text; v_unit text; v_role text; v_sup text;
begin
  if tg_table_name = 'purchase_requests' then
    select category into v_cat from public.suppliers where id = new.supplier_id;
    select code into v_unit from public.units where id = new.unit_id;
    select role into v_role from public.profiles where id = new.engineer_id;
    insert into public.invoice_register (code, kind, source, source_id, category, supplier_id, supplier_name, unit_id, unit_code, person_id, person_name, person_role, amount, pay_type, description, invoice_date, invoice_path)
    values (v_code, 'purchase', 'purchase_request', new.id, coalesce(v_cat, 'غير ذلك'), new.supplier_id, new.supplier_name, new.unit_id, v_unit, new.engineer_id, new.engineer_name, v_role, new.amount, null,
            left(new.item_name || ': ' || new.description, 500), (new.created_at at time zone 'Africa/Cairo')::date, new.invoice_path)
    on conflict (source, source_id) do nothing;
  elsif tg_table_name = 'supplier_invoices' then
    select category, name into v_cat, v_sup from public.suppliers where id = new.supplier_id;
    insert into public.invoice_register (code, kind, source, source_id, category, supplier_id, supplier_name, unit_id, unit_code, person_id, person_name, person_role, amount, pay_type, description, invoice_date, invoice_path)
    values (v_code, 'purchase', 'supplier_invoice', new.id, coalesce(v_cat, 'غير ذلك'), new.supplier_id, v_sup, new.unit_id, new.unit_code, new.added_by, new.added_by_name, new.added_by_role, new.amount, new.kind, new.description, new.invoice_date, new.invoice_path)
    on conflict (source, source_id) do nothing;
  else
    select category, name into v_cat, v_sup from public.suppliers where id = new.supplier_id;
    select role into v_role from public.profiles where id = new.paid_by;
    insert into public.invoice_register (code, kind, source, source_id, category, supplier_id, supplier_name, unit_id, unit_code, person_id, person_name, person_role, amount, pay_type, description, invoice_date, invoice_path)
    values (v_code, 'payment', 'supplier_payment', new.id, coalesce(v_cat, 'غير ذلك'), new.supplier_id, v_sup, null, null, new.paid_by, new.paid_by_name, v_role, new.amount, new.method, new.note, new.payment_date, null)
    on conflict (source, source_id) do nothing;
  end if;
  return null;
end $$;
drop trigger if exists purchase_requests_register on public.purchase_requests;
create trigger purchase_requests_register after insert on public.purchase_requests for each row execute function public.register_invoice();
drop trigger if exists supplier_invoices_register on public.supplier_invoices;
create trigger supplier_invoices_register after insert on public.supplier_invoices for each row execute function public.register_invoice();
drop trigger if exists supplier_payments_register on public.supplier_payments;
create trigger supplier_payments_register after insert on public.supplier_payments for each row execute function public.register_invoice();

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'invoice_register') then
    alter publication supabase_realtime add table public.invoice_register;
  end if;
end $$;
