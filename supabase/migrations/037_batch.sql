-- 037: units can never be deleted (not even by the manager); the accountant can add invoices and they register as approved at once.
revoke delete on public.units from authenticated;
drop policy if exists units_write on public.units;
create policy units_write_ins on public.units for insert to authenticated with check (public.is_manager());
create policy units_write_upd on public.units for update to authenticated using (public.is_manager()) with check (public.is_manager());

create or replace function public.add_supplier_invoice(p_supplier uuid, p_unit uuid, p_date date, p_description text, p_kind text, p_amount numeric, p_invoice text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_role text := public.my_role(); v_name text; v_code text;
begin
  if coalesce(v_role, '') not in ('manager','engineer','supervisor','accountant') then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.suppliers where id = p_supplier and active) then raise exception 'bad supplier' using errcode = '22023'; end if;
  if p_unit is null then raise exception 'unit required' using errcode = '22023'; end if;
  select code into v_code from public.units where id = p_unit;
  if v_code is null then raise exception 'bad unit' using errcode = '22023'; end if;
  if v_role in ('engineer','supervisor') and not exists (select 1 from public.unit_engineers e where e.unit_id = p_unit and e.engineer_id = auth.uid()) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if p_invoice is null or p_invoice not like 'supplier-invoices/' || p_supplier::text || '/' || auth.uid()::text || '/%' then raise exception 'bad invoice path' using errcode = '22023'; end if;
  if public.unit_below_limit(p_unit) then raise exception 'unit_below_limit: balance is below the unit minimum, invoices are blocked' using errcode = 'P0001'; end if;
  select full_name into v_name from public.profiles where id = auth.uid();
  insert into public.supplier_invoices (supplier_id, unit_id, unit_code, invoice_date, added_by, added_by_name, added_by_role, description, kind, amount, invoice_path, status, reviewed_by, reviewed_at)
  values (p_supplier, p_unit, v_code, coalesce(p_date, (now() at time zone 'Africa/Cairo')::date), auth.uid(), v_name, v_role, nullif(btrim(p_description), ''), 'credit', p_amount, p_invoice, case when v_role = 'accountant' then 'approved' else 'pending' end, case when v_role = 'accountant' then auth.uid() end, case when v_role = 'accountant' then now() end)
  returning id into v_id;
  return v_id;
end $$;
grant execute on function public.add_supplier_invoice(uuid, uuid, date, text, text, numeric, text) to authenticated;

-- Supervisor sees every unit (like a project manager) but still edits only the ones he is assigned to; his view of the money stays on assigned units only.
create or replace function public.can_see_unit(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active and (
      p.role in ('manager','accountant','engineer','tech_engineer','supervisor')
      or (p.role = 'client' and exists (select 1 from public.units x where x.id = u and x.client_id = p.id))
    )
  )
$$;
create or replace function public.can_see_finance(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active and (
      p.role in ('manager','accountant')
      or (p.role = 'client' and exists (select 1 from public.units x where x.id = u and x.client_id = p.id))
      or (p.role in ('engineer','tech_engineer') and public.can_see_unit(u))
      or (p.role = 'supervisor' and exists (select 1 from public.unit_engineers e where e.unit_id = u and e.engineer_id = p.id))
    )
  )
$$;

-- Technical-office engineer: sees all units, adds plans / 3D only on units he is assigned to.
drop policy if exists plans_insert on public.plans;
create policy plans_insert on public.plans for insert to authenticated
  with check (public.my_role() = 'manager'
    or (public.my_role() in ('engineer','tech_engineer') and exists (select 1 from public.unit_engineers e where e.unit_id = plans.unit_id and e.engineer_id = auth.uid())));
drop policy if exists renders_insert on public.renders;
create policy renders_insert on public.renders for insert to authenticated
  with check (public.my_role() = 'manager'
    or (public.my_role() in ('engineer','tech_engineer') and exists (select 1 from public.unit_engineers e where e.unit_id = renders.unit_id and e.engineer_id = auth.uid())));

do $$
declare d text;
begin
  d := pg_get_functiondef('public.storage_can_write(text)'::regprocedure);
  if position($a$or public.my_role() = 'tech_engineer' or (public.my_role() = 'engineer'$a$ in d) = 0 then raise exception 'storage_can_write: expected text not found'; end if;
  d := replace(d, $a$or public.my_role() = 'tech_engineer' or (public.my_role() = 'engineer'$a$, $b$or (public.my_role() in ('engineer','tech_engineer')$b$);
  execute d;
end $$;

-- The manager can assign a technical-office engineer to units too.
create or replace function public.manager_set_engineers(p_unit uuid, p_engineers uuid[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_manager() then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.unit_engineers where unit_id = p_unit;
  insert into public.unit_engineers(unit_id, engineer_id)
    select p_unit, e from unnest(p_engineers) e
    where exists (select 1 from public.profiles where id = e and role in ('engineer','supervisor','tech_engineer'));
end $$;

-- Supervisor can view the craftsmen (who is on which unit, who is free), not change anything.
drop policy if exists craftsmen_select on public.craftsmen;
create policy craftsmen_select on public.craftsmen for select to authenticated using (public.my_role() in ('manager','engineer','supervisor'));
drop policy if exists craftsman_units_select on public.craftsman_units;
create policy craftsman_units_select on public.craftsman_units for select to authenticated
  using (public.is_manager() or (public.my_role() in ('engineer','supervisor') and public.can_see_unit(unit_id)));
create or replace function public.craftsmen_unit_counts()
returns table (craftsman_id uuid, units bigint) language plpgsql stable security definer set search_path = public as $$
begin
  if public.my_role() not in ('manager','engineer','supervisor') then return; end if;
  return query select c.craftsman_id, count(*) from public.craftsman_units c group by c.craftsman_id;
end $$;
