alter table public.profiles enable row level security;
alter table public.units enable row level security;
alter table public.unit_engineers enable row level security;
alter table public.timeline_items enable row level security;
alter table public.ledger enable row level security;
alter table public.reports enable row level security;
alter table public.report_reactions enable row level security;
alter table public.report_comments enable row level security;
alter table public.plans enable row level security;
alter table public.renders enable row level security;

-- default: nothing for anon, tight grants for authenticated
revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon;
grant usage on schema public to authenticated;
grant execute on all functions in schema public to authenticated;


grant select on public.profiles to authenticated;
grant update (full_name, phone) on public.profiles to authenticated;
grant select, insert, update, delete on public.units, public.unit_engineers, public.timeline_items,
  public.plans, public.renders to authenticated;
grant select, insert, update, delete on public.ledger to authenticated;
grant select, insert, update, delete on public.reports to authenticated;
grant select, insert, update, delete on public.report_reactions to authenticated;
grant select, insert, delete on public.report_comments to authenticated;

-- profiles
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_manager());
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- units & children
create policy units_select on public.units for select to authenticated using (public.can_see_unit(id));
create policy units_write on public.units for all to authenticated using (public.is_manager()) with check (public.is_manager());

create policy ue_select on public.unit_engineers for select to authenticated
  using (public.is_manager() or engineer_id = auth.uid());
create policy ue_write on public.unit_engineers for all to authenticated using (public.is_manager()) with check (public.is_manager());

create policy tl_select on public.timeline_items for select to authenticated using (public.can_see_unit(unit_id));
create policy tl_write on public.timeline_items for all to authenticated using (public.is_manager()) with check (public.is_manager());

create policy plans_select on public.plans for select to authenticated using (public.can_see_unit(unit_id));
create policy plans_write on public.plans for all to authenticated using (public.is_manager()) with check (public.is_manager());
create policy renders_select on public.renders for select to authenticated using (public.can_see_unit(unit_id));
create policy renders_write on public.renders for all to authenticated using (public.is_manager()) with check (public.is_manager());

-- ledger: manager and accountant add; engineers never read it
create policy ledger_select on public.ledger for select to authenticated using (public.can_see_finance(unit_id));
create policy ledger_insert on public.ledger for insert to authenticated
  with check (public.my_role() in ('manager','accountant'));
create policy ledger_update on public.ledger for update to authenticated using (public.is_manager()) with check (public.is_manager());
create policy ledger_delete on public.ledger for delete to authenticated using (public.is_manager());

-- reports
create policy reports_select on public.reports for select to authenticated using (public.can_see_unit(unit_id));
create policy reports_insert on public.reports for insert to authenticated
  with check (public.my_role() = 'manager'
    or (public.my_role() = 'engineer' and exists (select 1 from public.unit_engineers e where e.unit_id = reports.unit_id and e.engineer_id = auth.uid())));
create policy reports_update on public.reports for update to authenticated
  using (public.is_manager() or author_id = auth.uid()) with check (public.is_manager() or author_id = auth.uid());
create policy reports_delete on public.reports for delete to authenticated
  using (public.is_manager() or author_id = auth.uid());

-- reactions & comments
create policy rr_select on public.report_reactions for select to authenticated using (public.can_see_report(report_id));
create policy rr_insert on public.report_reactions for insert to authenticated
  with check (user_id = auth.uid() and public.can_see_report(report_id));
create policy rr_update on public.report_reactions for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and public.can_see_report(report_id));
create policy rr_delete on public.report_reactions for delete to authenticated using (user_id = auth.uid());

create policy rc_select on public.report_comments for select to authenticated using (public.can_see_report(report_id));
create policy rc_insert on public.report_comments for insert to authenticated
  with check (user_id = auth.uid() and public.can_see_report(report_id));
create policy rc_delete on public.report_comments for delete to authenticated
  using (user_id = auth.uid() or public.is_manager());
