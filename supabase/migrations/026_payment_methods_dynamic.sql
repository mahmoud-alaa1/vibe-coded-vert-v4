-- 026: payment methods the accountant/manager can add, each with an on/off switch that can only be on while the data is complete. Additive in behaviour:
-- the two existing methods (bank, instapay) and every row and deposit request keep their data. Only the 'bank/instapay only' CHECKs on the method column are relaxed
-- so new methods can exist, and new columns kind / label / created_at are added.
-- * kind: 'bank' (bank name + account name + account number), 'instapay' (account name + number) or 'other' (own label + account name + number).
-- * A trigger switches a method OFF automatically whenever its data is incomplete (including when an edit empties a field). It cannot be on until the data is complete and saved.
-- * Clients always see bank and instapay (as before, "unavailable" when off). A custom method is shown to clients only while it is on, and its details only while it is on.
alter table public.payment_settings add column if not exists kind text;
alter table public.payment_settings add column if not exists label text;
alter table public.payment_settings add column if not exists created_at timestamptz not null default now();

do $$ declare r record; begin
  for r in select c.conname, c.conrelid::regclass as t from pg_constraint c
           where c.contype = 'c' and c.conrelid in ('public.payment_settings'::regclass, 'public.deposit_requests'::regclass)
             and pg_get_constraintdef(c.oid) like '%method%' and pg_get_constraintdef(c.oid) like '%instapay%' and pg_get_constraintdef(c.oid) not like '%enabled%'
  loop execute format('alter table %s drop constraint %I', r.t, r.conname); end loop;
end $$;

create or replace function public.payment_method_complete(k text, l text, b text, a text, n text)
returns boolean language sql immutable as $$
  select length(btrim(coalesce(n, ''))) > 0 and length(btrim(coalesce(a, ''))) > 0
     and (k is distinct from 'bank' or length(btrim(coalesce(b, ''))) > 0)
     and (k is distinct from 'other' or length(btrim(coalesce(l, ''))) > 0)
$$;

create or replace function public.payment_settings_guard() returns trigger language plpgsql as $$
begin
  new.kind := coalesce(new.kind, case when new.method in ('bank', 'instapay') then new.method else 'other' end);
  if new.kind not in ('bank', 'instapay', 'other') then raise exception 'bad kind' using errcode = '22023'; end if;
  if new.enabled and not public.payment_method_complete(new.kind, new.label, new.bank_name, new.account_name, new.account_number) then
    new.enabled := false;
  end if;
  return new;
end $$;
drop trigger if exists payment_settings_guard on public.payment_settings;
create trigger payment_settings_guard before insert or update on public.payment_settings for each row execute function public.payment_settings_guard();

-- Add a new method (always created OFF).
create or replace function public.add_payment_method(p_kind text, p_label text)
returns text language plpgsql security definer set search_path = public as $$
declare v_key text;
begin
  if public.my_role() not in ('manager', 'accountant') then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_kind not in ('bank', 'instapay', 'other') then raise exception 'bad kind' using errcode = '22023'; end if;
  if p_kind = 'other' and length(btrim(coalesce(p_label, ''))) = 0 then raise exception 'label required' using errcode = '22023'; end if;
  v_key := 'pm_' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
  insert into public.payment_settings (method, kind, label, enabled) values (v_key, p_kind, nullif(btrim(p_label), ''), false);
  return v_key;
end $$;

-- Delete a method you added (not the built-in bank / instapay, and not one that already has deposit requests).
create or replace function public.delete_payment_method(p_method text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.my_role() not in ('manager', 'accountant') then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_method in ('bank', 'instapay') then raise exception 'built-in method' using errcode = '22023'; end if;
  if exists (select 1 from public.deposit_requests where method = p_method) then raise exception 'method has deposit requests' using errcode = '22023'; end if;
  delete from public.payment_settings where method = p_method;
end $$;

drop function if exists public.payment_methods();
create or replace function public.payment_methods()
returns table (method text, enabled boolean, bank_name text, account_name text, account_number text, kind text, label text)
language sql stable security definer set search_path = public as $$
  select s.method, s.enabled,
         case when s.enabled or public.my_role() in ('manager', 'accountant') then s.bank_name end,
         case when s.enabled or public.my_role() in ('manager', 'accountant') then s.account_name end,
         case when s.enabled or public.my_role() in ('manager', 'accountant') then s.account_number end,
         coalesce(s.kind, case when s.method in ('bank', 'instapay') then s.method else 'other' end), s.label
  from public.payment_settings s
  where public.my_role() in ('manager', 'accountant') or (public.my_role() = 'client' and (s.enabled or s.method in ('bank', 'instapay')))
  order by case s.method when 'bank' then 0 when 'instapay' then 1 else 2 end, s.created_at, s.method
$$;
revoke all on function public.add_payment_method(text, text), public.delete_payment_method(text) from public, anon;
grant execute on function public.payment_methods(), public.add_payment_method(text, text), public.delete_payment_method(text) to authenticated;
