-- 034: project manager, technical-office engineer and supervisor can READ a unit's account (balance, deposits, expenses, ledger),
-- on the units each already sees. Writes stay manager/accountant only (ledger_insert and the deposit review function are unchanged).
create or replace function public.can_see_finance(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active and (
      p.role in ('manager','accountant')
      or (p.role = 'client' and exists (select 1 from public.units x where x.id = u and x.client_id = p.id))
      or (p.role in ('engineer','tech_engineer','supervisor') and public.can_see_unit(u))
    )
  )
$$;
