-- Demo data (synthetic). Requires these users to exist in auth.users + public.profiles (see scripts/seed-demo.mjs):
-- manager@vert.test, eng1@vert.test, eng2@vert.test, acc@vert.test, clienta@vert.test, clientb@vert.test
do $$
declare
  ua uuid := '00000000-0000-0000-0000-0000000000a1';
  ub uuid := '00000000-0000-0000-0000-0000000000b1';
  ca uuid := (select id from public.profiles where email = 'clienta@vert.test');
  cb uuid := (select id from public.profiles where email = 'clientb@vert.test');
  e1 uuid := (select id from public.profiles where email = 'eng1@vert.test');
  e2 uuid := (select id from public.profiles where email = 'eng2@vert.test');
begin
  insert into public.units(id, code, name, address, client_id, safety_limit) values
    (ua, 'A-12', 'شقة 12', 'التجمع الخامس، القاهرة الجديدة', ca, 50000),
    (ub, 'V-05', 'فيلا 5', 'الشيخ زايد، الجيزة', cb, 80000)
  on conflict do nothing;
  insert into public.unit_engineers values (ua, e1), (ub, e2) on conflict do nothing;

  insert into public.timeline_items(unit_id, title, start_date, end_date, progress, status, sort) values
    (ua, 'أعمال السباكة', '2026-10-01', '2026-10-15', 100, 'done', 1),
    (ua, 'أعمال الكهرباء', '2026-10-10', '2026-10-30', 80, 'active', 2),
    (ua, 'المحارة', '2026-11-01', '2026-11-25', 40, 'active', 3),
    (ua, 'النقاشة', '2026-12-01', '2026-12-20', 0, 'pending', 4),
    (ub, 'أعمال السباكة', '2026-09-15', '2026-10-05', 100, 'done', 1),
    (ub, 'أعمال الكهرباء', '2026-10-01', '2026-10-25', 60, 'active', 2),
    (ub, 'المحارة', '2026-11-10', '2026-12-10', 10, 'active', 3);

  insert into public.ledger(unit_id, entry_date, kind, amount, method, reference, description, created_by) values
    (ua, '2026-09-28', 'deposit', 120000, 'bank', 'TRX-1001', 'الدفعة الأولى', null),
    (ua, '2026-10-12', 'expense', 38000, 'cash', null, 'مواد سباكة', null),
    (ua, '2026-10-26', 'expense', 29500, 'cash', null, 'مواد كهرباء وأسلاك', null),
    (ua, '2026-11-05', 'deposit', 20000, 'cash', null, 'دفعة ثانية', null),
    (ub, '2026-09-10', 'deposit', 400000, 'bank', 'TRX-2001', 'الدفعة الأولى', null),
    (ub, '2026-10-20', 'expense', 150000, 'bank', 'TRX-2002', 'مواد وعمالة', null);

  insert into public.reports(id, unit_id, report_date, work_item, description, author_id, author_name) values
    ('00000000-0000-0000-0000-00000000aa01', ua, '2026-11-20', 'plaster', 'تم الانتهاء من محارة الصالة والمطبخ.', e1, 'م. كريم'),
    ('00000000-0000-0000-0000-00000000bb01', ub, '2026-11-18', 'electric', 'تركيب المواسير الكهربائية للدور الأول.', e2, 'م. هاني');

  insert into public.work_items(unit_id, title, created_by) values (ua, 'سباكة الحمام', e1), (ua, 'تأسيس الكهرباء', e1), (ub, 'محارة الواجهة', e2) on conflict do nothing;
  update public.ledger set work_item_id = (select id from public.work_items where unit_id = ua and title = 'سباكة الحمام') where unit_id = ua and description = 'مواد سباكة';
  update public.ledger set work_item_id = (select id from public.work_items where unit_id = ua and title = 'تأسيس الكهرباء') where unit_id = ua and description like 'مواد كهرباء%';

  insert into public.plans(unit_id, title) values (ua, 'المخطط المعماري'), (ub, 'مخطط الكهرباء');
  insert into public.renders(unit_id, title) values (ua, 'تصور غرفة المعيشة'), (ub, 'تصور الواجهة');
end $$;
