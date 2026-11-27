-- PATCH 001 (database only, standalone): deposit review role check for deactivated users.
-- Problem: public.my_role() returns NULL for an inactive profile, so `my_role() not in ('manager','accountant')` is NULL (not true) and the check did not stop the call.
-- Fix: coalesce(my_role(), '') so a NULL role is refused. Nothing else in the function changes. No tables, data or policies are touched. Safe to re-run (create or replace).
-- Apply on the live database only with the owner's go-ahead: run this file in the Supabase SQL editor (or the management API). Rollback: patches/001_ROLLBACK.sql restores the previous body.
-- Also included later in migration 023 (same body), so applying this patch first is harmless.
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
