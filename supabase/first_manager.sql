-- Run ONCE in the Supabase SQL editor after creating the first user in Authentication > Users > Add user
-- (tick "Auto Confirm User"). Replace the email below with that user's email.
insert into public.profiles (id, email, full_name, role)
select id, email, 'المدير', 'manager' from auth.users where email = 'REPLACE_WITH_MANAGER_EMAIL';
