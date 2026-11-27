-- Only the manager can change anyone's e-mail (engineers, clients, accountants, managers).
-- Layer 1 (already true): authenticated users can only UPDATE full_name and phone on profiles (column grant in 002).
-- Layer 2 (this file): a trigger refuses any e-mail change unless the caller is a manager, or the change comes from
-- the server side (service role / Edge Function admin-users, where auth.uid() is null). Additive: no rows change.
create or replace function public.profiles_email_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email is distinct from old.email and auth.uid() is not null and not public.is_manager() then
    raise exception 'only the manager can change an e-mail' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists profiles_email_guard on public.profiles;
create trigger profiles_email_guard before update of email on public.profiles
  for each row execute function public.profiles_email_guard();
