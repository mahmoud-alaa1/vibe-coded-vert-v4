-- 027: (a) craftsman trades list (manager extends it in Settings); (b) the manager can create purchase requests. Additive.
create table if not exists public.craftsman_trades (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 60),
  sort int not null default 100,
  created_at timestamptz not null default now()
);
create unique index if not exists craftsman_trades_name_uq on public.craftsman_trades (lower(btrim(name)));
alter table public.craftsman_trades enable row level security;
revoke all on public.craftsman_trades from anon;
revoke insert, update, delete on public.craftsman_trades from authenticated;
grant select on public.craftsman_trades to authenticated;
create policy craftsman_trades_select on public.craftsman_trades for select to authenticated using (public.my_role() in ('manager','engineer'));
insert into public.craftsman_trades (name, sort) values
  ('حداد', 1), ('سباك', 2), ('نجار', 3), ('كهربائي', 4), ('نقاش', 5), ('مبلط', 6), ('محارجي', 7), ('جبسي', 8), ('ألوميتال', 9), ('غير ذلك', 10)
on conflict do nothing;

create or replace function public.manager_add_craftsman_trade(p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_manager() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_name is null or length(btrim(p_name)) = 0 then raise exception 'name required' using errcode = '22023'; end if;
  insert into public.craftsman_trades (name, sort) values (btrim(p_name), 1000) returning id into v_id;
  return v_id;
end $$;
create or replace function public.manager_delete_craftsman_trade(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_manager() then raise exception 'not allowed' using errcode = '42501'; end if;
  delete from public.craftsman_trades where id = p_id;
end $$;
revoke all on function public.manager_add_craftsman_trade(text), public.manager_delete_craftsman_trade(uuid) from public, anon;
grant execute on function public.manager_add_craftsman_trade(text), public.manager_delete_craftsman_trade(uuid) to authenticated;

-- (b) Purchase requests by the manager. Same rules as an engineer, except he needs no unit assignment.
create or replace function public.submit_purchase_request(p_unit uuid, p_item uuid, p_description text, p_amount numeric, p_invoice text, p_supplier uuid default null, p_supplier_name text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_name text; v_item text; v_sup text;
begin
  if not (public.is_manager()
          or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = p_unit and e.engineer_id = auth.uid()))) then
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

-- Storage: the manager may also upload purchase invoices (own folder). Everything else as in 022.
create or replace function public.storage_can_write(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case
    when (storage.foldername(p_name))[1] = 'chat' then public.my_role() in ('manager','engineer','accountant') and (storage.foldername(p_name))[2] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'purchases' then (storage.foldername(p_name))[3] = auth.uid()::text and (public.is_manager() or public.my_role() = 'engineer'
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[2])::uuid and e.engineer_id = auth.uid()))
    when (storage.foldername(p_name))[1] = 'supplier-invoices' then public.my_role() in ('manager','accountant','engineer') and (storage.foldername(p_name))[3] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'deposits' then public.my_role() = 'client' and public.can_see_unit(((storage.foldername(p_name))[2])::uuid)
    when (storage.foldername(p_name))[1] = 'avatars' then public.is_manager() or (storage.foldername(p_name))[2] = auth.uid()::text
    when (storage.foldername(p_name))[1] = 'unitphotos' then public.is_manager()
    when (storage.foldername(p_name))[2] = 'ledger' then public.my_role() in ('manager','accountant')
    when (storage.foldername(p_name))[2] in ('plans', 'renders', 'reports') then public.is_manager() or (public.my_role() = 'engineer'
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[1])::uuid and e.engineer_id = auth.uid()))
    else false end
$$;
