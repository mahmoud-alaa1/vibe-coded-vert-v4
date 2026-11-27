-- 1) Engineers can add plans and 3D renders for their assigned units (they could already add reports).
alter table public.plans add column if not exists created_by uuid default auth.uid();
alter table public.renders add column if not exists created_by uuid default auth.uid();

drop policy if exists plans_write on public.plans;
drop policy if exists renders_write on public.renders;
create policy plans_insert on public.plans for insert to authenticated
  with check (public.my_role() = 'manager'
    or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = plans.unit_id and e.engineer_id = auth.uid())));
create policy plans_update on public.plans for update to authenticated using (public.is_manager()) with check (public.is_manager());
create policy plans_delete on public.plans for delete to authenticated using (public.is_manager() or (created_by = auth.uid() and public.can_see_unit(unit_id)));
create policy renders_insert on public.renders for insert to authenticated
  with check (public.my_role() = 'manager'
    or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = renders.unit_id and e.engineer_id = auth.uid())));
create policy renders_update on public.renders for update to authenticated using (public.is_manager()) with check (public.is_manager());
create policy renders_delete on public.renders for delete to authenticated using (public.is_manager() or (created_by = auth.uid() and public.can_see_unit(unit_id)));

create or replace function public.storage_can_write(p_name text) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select case
    when (storage.foldername(p_name))[2] = 'ledger' then public.my_role() in ('manager','accountant')
    when (storage.foldername(p_name))[2] in ('plans', 'renders', 'reports') then public.is_manager() or (public.my_role() = 'engineer'
        and exists (select 1 from public.unit_engineers e where e.unit_id = ((storage.foldername(p_name))[1])::uuid and e.engineer_id = auth.uid()))
    else false end
$$;

-- 2) Like / dislike and comments on plans and 3D renders (reports already had them).
create or replace function public.can_see_media(p_plan uuid, p_render uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_see_unit(coalesce((select unit_id from public.plans where id = p_plan), (select unit_id from public.renders where id = p_render)))
$$;
grant execute on function public.can_see_media(uuid, uuid) to authenticated;
revoke execute on function public.can_see_media(uuid, uuid) from public, anon;

create table public.media_reactions (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid references public.plans(id) on delete cascade,
  render_id uuid references public.renders(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  value text not null check (value in ('like','dislike')),
  created_at timestamptz not null default now(),
  check (num_nonnulls(plan_id, render_id) = 1)
);
create unique index media_reactions_plan_user on public.media_reactions (plan_id, user_id) where plan_id is not null;
create unique index media_reactions_render_user on public.media_reactions (render_id, user_id) where render_id is not null;

create table public.media_comments (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid references public.plans(id) on delete cascade,
  render_id uuid references public.renders(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  author_name text,
  author_role text,
  body text not null check (length(btrim(body)) > 0 and length(body) <= 1000),
  created_at timestamptz not null default now(),
  check (num_nonnulls(plan_id, render_id) = 1)
);
create trigger media_comment_before before insert on public.media_comments for each row execute function public.tg_comment_before();

alter table public.media_reactions enable row level security;
alter table public.media_comments enable row level security;
revoke all on public.media_reactions, public.media_comments from anon, public;
grant select, insert, update, delete on public.media_reactions to authenticated;
grant select, insert, delete on public.media_comments to authenticated;

create policy mr_select on public.media_reactions for select to authenticated using (public.can_see_media(plan_id, render_id));
create policy mr_insert on public.media_reactions for insert to authenticated with check (user_id = auth.uid() and public.can_see_media(plan_id, render_id));
create policy mr_update on public.media_reactions for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid() and public.can_see_media(plan_id, render_id));
create policy mr_delete on public.media_reactions for delete to authenticated using (user_id = auth.uid());
create policy mc_select on public.media_comments for select to authenticated using (public.can_see_media(plan_id, render_id));
create policy mc_insert on public.media_comments for insert to authenticated with check (user_id = auth.uid() and public.can_see_media(plan_id, render_id));
create policy mc_delete on public.media_comments for delete to authenticated using (user_id = auth.uid() or public.is_manager());

-- 3) Engineers can edit the timeline of their assigned units (manager keeps full access).
drop policy if exists tl_write on public.timeline_items;
create policy tl_insert on public.timeline_items for insert to authenticated
  with check (public.my_role() = 'manager'
    or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = timeline_items.unit_id and e.engineer_id = auth.uid())));
create policy tl_update on public.timeline_items for update to authenticated
  using (public.my_role() = 'manager'
    or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = timeline_items.unit_id and e.engineer_id = auth.uid())))
  with check (public.my_role() = 'manager'
    or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = timeline_items.unit_id and e.engineer_id = auth.uid())));
create policy tl_delete on public.timeline_items for delete to authenticated
  using (public.my_role() = 'manager'
    or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = timeline_items.unit_id and e.engineer_id = auth.uid())));
