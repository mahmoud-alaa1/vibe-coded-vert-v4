-- 038: (1) a client's like / dislike or comment on a report, plan or 3D render notifies the manager, project manager and supervisor of that unit.
-- (2) report_reactions gets a time (old rows stay without one, so they do not create notifications). Additive only.
alter table public.report_reactions add column if not exists created_at timestamptz;
alter table public.report_reactions alter column created_at set default now();
create or replace function public.tg_report_reaction_time() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' or new.value is distinct from old.value then new.created_at := now(); end if;
  return new;
end $$;
drop trigger if exists report_reaction_time on public.report_reactions;
create trigger report_reaction_time before insert or update on public.report_reactions for each row execute function public.tg_report_reaction_time();

-- name of a user, only when that user is a client (staff cannot read other profiles directly, so the bell needs this)
create or replace function public.client_name(p_id uuid) returns text language sql stable security definer set search_path = public as $$
  select full_name from public.profiles where id = p_id and role = 'client'
$$;
revoke all on function public.client_name(uuid) from public, anon;
grant execute on function public.client_name(uuid) to authenticated;

create or replace function public.my_notifications(p_limit int default 50)
returns table (kind text, unit_id uuid, unit_name text, actor_name text, label text, amount numeric, at timestamptz)
language sql stable security invoker set search_path = public as $$
  with me as (select auth.uid() as id, public.my_role() as role),
  mine as ( -- units this person is "on": engineers only their own, everyone else whatever RLS lets them see
    select u.id, u.name from public.units u, me
    where me.role not in ('engineer','supervisor') or exists (select 1 from public.unit_engineers ue where ue.unit_id = u.id and ue.engineer_id = me.id)
  ),
  ev as (
    select 'report_added'::text k, r.unit_id, r.author_name actor, r.work_item::text lbl, null::numeric amt, r.created_at at
      from public.reports r where r.author_id is distinct from auth.uid() and r.unit_id in (select id from mine) and r.created_at > now() - interval '30 days'
    union all
    select 'report_comment', r.unit_id, c.author_name, null, null, c.created_at
      from public.report_comments c join public.reports r on r.id = c.report_id
      where c.user_id is distinct from auth.uid() and r.unit_id in (select id from mine) and c.created_at > now() - interval '30 days'
    union all
    select 'plan_added', p.unit_id, null, p.title, null, p.created_at from public.plans p
      where p.unit_id in (select id from mine) and p.created_at > now() - interval '30 days'
    union all
    select 'render_added', p.unit_id, null, p.title, null, p.created_at from public.renders p
      where p.unit_id in (select id from mine) and p.created_at > now() - interval '30 days'
    union all
    select 'deposit_added', l.unit_id, null, l.description, l.amount, l.created_at from public.ledger l
      where l.kind = 'deposit' and l.created_by is distinct from auth.uid() and l.unit_id in (select id from mine) and l.created_at > now() - interval '30 days'
    union all -- a client sent a deposit request: staff who handle money see it until it is reviewed
    select 'deposit_request', d.unit_id, d.client_name, null, d.amount, d.created_at
      from public.deposit_requests d, me
      where d.status = 'pending' and me.role in ('manager','accountant') and d.unit_id in (select id from mine)
    union all -- the client hears back when a request was rejected (an approved one shows up as "deposit_added")
    select 'deposit_rejected', d.unit_id, null, d.review_note, d.amount, d.reviewed_at
      from public.deposit_requests d, me
      where d.status = 'rejected' and d.client_id = me.id and d.reviewed_at > now() - interval '30 days'
    union all -- an engineer sent a purchase / disbursement request: staff who handle money see it until it is reviewed
    select 'purchase_request', p.unit_id, p.engineer_name, p.item_name, null::numeric, p.created_at
      from public.purchase_requests p, me
      where p.status = 'pending' and me.role in ('manager','accountant') and p.unit_id in (select id from mine)
    union all -- the engineer hears back (no amount is shown to engineers here)
    select case when p.status = 'approved' then 'purchase_approved' else 'purchase_rejected' end, p.unit_id, null, p.item_name, null::numeric, p.reviewed_at
      from public.purchase_requests p, me
      where p.status in ('approved','rejected') and p.engineer_id = me.id and p.reviewed_at > now() - interval '30 days'
    union all -- standing alerts: dated by the last money movement (or the end date), so they are "unread" only once
    select case when o.stopped then 'low_balance' else 'near_limit' end, o.id, null, null, o.balance,
      coalesce((select max(l.created_at) from public.ledger l where l.unit_id = o.id), now())
      from public.unit_overview() o
      where o.id in (select id from mine) and (o.stopped or (o.safety_limit is not null and o.balance is not null and o.safety_limit > 0 and o.balance < o.safety_limit * 1.2))
        and (o.stopped is true or o.safety_limit is not null)
    union all
    select 'item_overdue', t.unit_id, null, t.title, null, (t.end_date + 1)::timestamptz
      from public.timeline_items t, me
      where me.role in ('manager','engineer') and t.unit_id in (select id from mine) and t.end_date is not null and t.end_date < (now() at time zone 'Africa/Cairo')::date and t.progress < 100 and t.status <> 'done'
    union all -- a client reacted (like / dislike) or commented: the manager, the project manager and the supervisor of that unit hear about it
    select 'report_reaction', r.unit_id, public.client_name(x.user_id), x.value, null::numeric, x.created_at
      from me, public.report_reactions x join public.reports r on r.id = x.report_id 
      where public.client_name(x.user_id) is not null and me.role in ('manager','engineer','supervisor') and r.unit_id in (select id from mine) and x.created_at > now() - interval '30 days'
    union all
    select case when x.plan_id is not null then 'plan_reaction' else 'render_reaction' end, coalesce(pl.unit_id, rn.unit_id), public.client_name(x.user_id), x.value, null::numeric, x.created_at
      from me, public.media_reactions x
      left join public.plans pl on pl.id = x.plan_id left join public.renders rn on rn.id = x.render_id
      where public.client_name(x.user_id) is not null and me.role in ('manager','engineer','supervisor') and coalesce(pl.unit_id, rn.unit_id) in (select id from mine) and x.created_at > now() - interval '30 days'
    union all
    select case when c.plan_id is not null then 'plan_comment' else 'render_comment' end, coalesce(pl.unit_id, rn.unit_id), c.author_name, null, null::numeric, c.created_at
      from me, public.media_comments c left join public.plans pl on pl.id = c.plan_id left join public.renders rn on rn.id = c.render_id
      where me.role <> 'accountant' and c.user_id is distinct from auth.uid() and coalesce(pl.unit_id, rn.unit_id) in (select id from mine) and c.created_at > now() - interval '30 days'
    union all
    select 'support_message', null, (select full_name from public.profiles where id = s.user_id), left(s.message, 80), null, s.created_at
      from public.support_messages s, me where me.role = 'manager' and s.status = 'open'
  )
  select ev.k, ev.unit_id, (select name from public.units where id = ev.unit_id), ev.actor, ev.lbl, ev.amt, ev.at
  from ev order by ev.at desc limit least(greatest(p_limit, 1), 100)
$$;
grant execute on function public.my_notifications(int) to authenticated;
