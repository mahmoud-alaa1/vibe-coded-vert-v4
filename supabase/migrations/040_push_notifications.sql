-- 040: phone push notifications (Web Push, free). The app stores each device's push address; database triggers decide WHO gets pushed
-- (same people as the bell) and call the 'push-send' Edge Function through pg_net. Additive only. Nothing here changes existing data.
do $$ begin create extension if not exists pg_net with schema extensions; exception when others then raise notice 'pg_net not available here: pushes are skipped'; end $$;

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, public;
grant select, insert, delete on public.push_subscriptions to authenticated;
create policy ps_select on public.push_subscriptions for select to authenticated using (user_id = auth.uid());
create policy ps_insert on public.push_subscriptions for insert to authenticated with check (user_id = auth.uid());
create policy ps_delete on public.push_subscriptions for delete to authenticated using (user_id = auth.uid());

-- Where to send and the shared secret the function checks. Nobody can read it through the API (RLS on, no policy, no grants).
create table if not exists public.push_config (id int primary key default 1 check (id = 1), url text, secret text);
alter table public.push_config enable row level security;
revoke all on public.push_config from anon, authenticated, public;

-- Send one push to a set of people. Never raises: a push problem must never block saving a message or report.
create or replace function public.push_notify(p_users uuid[], p_title text, p_body text, p_url text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare c record;
begin
  if p_users is null or cardinality(p_users) = 0 then return; end if;
  select * into c from public.push_config where id = 1;
  if c.url is null or c.secret is null then return; end if;
  perform net.http_post(url := c.url, headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', c.secret),
    body := jsonb_build_object('users', to_jsonb(p_users), 'title', p_title, 'body', left(coalesce(p_body, ''), 140), 'url', p_url));
exception when others then null;
end $$;
revoke execute on function public.push_notify(uuid[], text, text, text) from public, anon, authenticated;

-- The people of a unit: the manager(s), the project managers / supervisors assigned to it, optionally its client; never the actor.
create or replace function public.push_unit_audience(p_unit uuid, p_client boolean, p_actor uuid) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct x.id), '{}') from (
    select p.id from public.profiles p where p.active and p.role = 'manager'
    union select e.engineer_id from public.unit_engineers e join public.profiles p on p.id = e.engineer_id where p.active and p.role in ('engineer','supervisor') and e.unit_id = p_unit
    union select u.client_id from public.units u where p_client and u.id = p_unit and u.client_id is not null
  ) x where x.id is distinct from p_actor
$$;
revoke execute on function public.push_unit_audience(uuid, boolean, uuid) from public, anon, authenticated;

create or replace function public.push_roles(p_roles text[], p_actor uuid) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(p.id), '{}') from public.profiles p where p.active and p.role = any(p_roles) and p.id is distinct from p_actor
$$;
revoke execute on function public.push_roles(text[], uuid) from public, anon, authenticated;

create or replace function public.push_unit_name(p_unit uuid) returns text language sql stable security definer set search_path = public as $$ select name from public.units where id = p_unit $$;
revoke execute on function public.push_unit_name(uuid) from public, anon, authenticated;
create or replace function public.push_is_client(p_user uuid) returns boolean language sql stable security definer set search_path = public as $$ select exists (select 1 from public.profiles where id = p_user and role = 'client') $$;
revoke execute on function public.push_is_client(uuid) from public, anon, authenticated;

-- One trigger function per event kind. Each is wrapped so that any error is swallowed.
create or replace function public.tg_push_chat() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.push_notify(public.push_roles(array['manager','engineer','accountant','tech_engineer','supervisor'], new.author_id),
    'دردشة الفريق', coalesce(new.author_name, '') || ': ' || case when new.attachment_kind = 'image' then '📷 صورة' when new.attachment_kind = 'audio' then '🎤 رسالة صوتية' else new.body end, '#/chat');
  return new;
exception when others then return new;
end $$;
drop trigger if exists push_chat on public.chat_messages;
create trigger push_chat after insert on public.chat_messages for each row execute function public.tg_push_chat();

create or replace function public.tg_push_report() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.push_notify(public.push_unit_audience(new.unit_id, true, new.author_id), public.push_unit_name(new.unit_id), 'تقرير جديد: ' || coalesce(new.author_name, ''), '#/unit/' || new.unit_id || '/reports');
  return new;
exception when others then return new;
end $$;
drop trigger if exists push_report on public.reports;
create trigger push_report after insert on public.reports for each row execute function public.tg_push_report();

create or replace function public.tg_push_report_comment() returns trigger language plpgsql security definer set search_path = public as $$
declare v_unit uuid;
begin
  select unit_id into v_unit from public.reports where id = new.report_id;
  perform public.push_notify(public.push_unit_audience(v_unit, true, new.user_id), public.push_unit_name(v_unit), 'تعليق جديد من ' || coalesce(new.author_name, 'مستخدم') || ' على تقرير', '#/unit/' || v_unit || '/reports');
  return new;
exception when others then return new;
end $$;
drop trigger if exists push_report_comment on public.report_comments;
create trigger push_report_comment after insert on public.report_comments for each row execute function public.tg_push_report_comment();

create or replace function public.tg_push_media_comment() returns trigger language plpgsql security definer set search_path = public as $$
declare v_unit uuid; v_what text;
begin
  select coalesce(p.unit_id, r.unit_id), case when new.plan_id is not null then 'مخطط' else 'تصور ثلاثي الأبعاد' end into v_unit, v_what
    from (select 1) d left join public.plans p on p.id = new.plan_id left join public.renders r on r.id = new.render_id;
  perform public.push_notify(public.push_unit_audience(v_unit, true, new.user_id), public.push_unit_name(v_unit), 'تعليق جديد من ' || coalesce(new.author_name, 'مستخدم') || ' على ' || v_what,
    '#/unit/' || v_unit || case when new.plan_id is not null then '/plans' else '/renders' end);
  return new;
exception when others then return new;
end $$;
drop trigger if exists push_media_comment on public.media_comments;
create trigger push_media_comment after insert on public.media_comments for each row execute function public.tg_push_media_comment();

-- A client's like / dislike: manager, project manager, supervisor of the unit (not the client himself, not other clients).
create or replace function public.tg_push_report_reaction() returns trigger language plpgsql security definer set search_path = public as $$
declare v_unit uuid;
begin
  if not public.push_is_client(new.user_id) then return new; end if;
  select unit_id into v_unit from public.reports where id = new.report_id;
  perform public.push_notify(public.push_unit_audience(v_unit, false, new.user_id), public.push_unit_name(v_unit), (select full_name from public.profiles where id = new.user_id) || (case when new.value = 'like' then ' عمل 👍 على تقرير' else ' عمل 👎 على تقرير' end), '#/unit/' || v_unit || '/reports');
  return new;
exception when others then return new;
end $$;
drop trigger if exists push_report_reaction on public.report_reactions;
create trigger push_report_reaction after insert or update of value on public.report_reactions for each row execute function public.tg_push_report_reaction();

create or replace function public.tg_push_media_reaction() returns trigger language plpgsql security definer set search_path = public as $$
declare v_unit uuid;
begin
  if not public.push_is_client(new.user_id) then return new; end if;
  select coalesce(p.unit_id, r.unit_id) into v_unit from (select 1) d left join public.plans p on p.id = new.plan_id left join public.renders r on r.id = new.render_id;
  perform public.push_notify(public.push_unit_audience(v_unit, false, new.user_id), public.push_unit_name(v_unit), (select full_name from public.profiles where id = new.user_id) || (case when new.value = 'like' then ' عمل 👍 على ' else ' عمل 👎 على ' end) || (case when new.plan_id is not null then 'مخطط' else 'تصور ثلاثي الأبعاد' end),
    '#/unit/' || v_unit || case when new.plan_id is not null then '/plans' else '/renders' end);
  return new;
exception when others then return new;
end $$;
drop trigger if exists push_media_reaction on public.media_reactions;
create trigger push_media_reaction after insert or update of value on public.media_reactions for each row execute function public.tg_push_media_reaction();

create or replace function public.tg_push_plan() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.push_notify(public.push_unit_audience(new.unit_id, true, auth.uid()), public.push_unit_name(new.unit_id), (case when tg_table_name = 'plans' then 'مخطط جديد: ' else 'تصور ثلاثي الأبعاد جديد: ' end) || coalesce(new.title, ''), '#/unit/' || new.unit_id || (case when tg_table_name = 'plans' then '/plans' else '/renders' end));
  return new;
exception when others then return new;
end $$;
drop trigger if exists push_plan on public.plans;
create trigger push_plan after insert on public.plans for each row execute function public.tg_push_plan();
drop trigger if exists push_render on public.renders;
create trigger push_render after insert on public.renders for each row execute function public.tg_push_plan();

create or replace function public.tg_push_deposit_request() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public.push_notify(public.push_roles(array['manager','accountant'], new.client_id), public.push_unit_name(new.unit_id), coalesce(new.client_name, 'عميل') || ' بعت طلب إيداع ' || new.amount::text || ' ج.م', '#/unit/' || new.unit_id || '/account');
  elsif new.status = 'rejected' and old.status is distinct from 'rejected' then
    perform public.push_notify(array[new.client_id], public.push_unit_name(new.unit_id), 'طلب الإيداع اترفض' || coalesce(': ' || new.review_note, ''), '#/unit/' || new.unit_id || '/account');
  end if;
  return new;
exception when others then return new;
end $$;
drop trigger if exists push_deposit_request on public.deposit_requests;
create trigger push_deposit_request after insert or update of status on public.deposit_requests for each row execute function public.tg_push_deposit_request();

create or replace function public.tg_push_ledger() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'deposit' then
    perform public.push_notify(public.push_unit_audience(new.unit_id, true, new.created_by), public.push_unit_name(new.unit_id), 'تم تسجيل إيداع ' || new.amount::text || ' ج.م', '#/unit/' || new.unit_id || '/account');
  end if;
  return new;
exception when others then return new;
end $$;
drop trigger if exists push_ledger on public.ledger;
create trigger push_ledger after insert on public.ledger for each row execute function public.tg_push_ledger();

create or replace function public.tg_push_purchase() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public.push_notify(public.push_roles(array['manager','accountant'], new.engineer_id), public.push_unit_name(new.unit_id), coalesce(new.engineer_name, 'مهندس') || ' بعت طلب شراء: ' || coalesce(new.item_name, ''), '#/purchases');
  elsif new.status in ('approved','rejected') and old.status is distinct from new.status then
    perform public.push_notify(array[new.engineer_id], public.push_unit_name(new.unit_id), 'طلب الشراء (' || coalesce(new.item_name, '') || ') ' || case when new.status = 'approved' then 'تمت الموافقة عليه' else 'اترفض' end, '#/purchases');
  end if;
  return new;
exception when others then return new;
end $$;
drop trigger if exists push_purchase on public.purchase_requests;
create trigger push_purchase after insert or update of status on public.purchase_requests for each row execute function public.tg_push_purchase();

create or replace function public.tg_push_support() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.push_notify(public.push_roles(array['manager'], new.user_id), 'رسالة دعم جديدة', left(new.message, 100), '#/support');
  return new;
exception when others then return new;
end $$;
drop trigger if exists push_support on public.support_messages;
create trigger push_support after insert on public.support_messages for each row execute function public.tg_push_support();

-- Save this device for the signed-in user. If the same device was registered by someone else before (shared phone), it moves to the new user.
create or replace function public.register_push(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not allowed' using errcode = '42501'; end if;
  if length(coalesce(p_endpoint, '')) < 20 or length(p_endpoint) > 1000 or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then raise exception 'bad subscription' using errcode = '22023'; end if;
  delete from public.push_subscriptions where endpoint = p_endpoint;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (auth.uid(), p_endpoint, p_p256dh, p_auth);
end $$;
revoke execute on function public.register_push(text, text, text) from public, anon;
grant execute on function public.register_push(text, text, text) to authenticated;
