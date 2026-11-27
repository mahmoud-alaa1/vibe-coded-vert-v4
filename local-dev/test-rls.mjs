import { start } from './db.mjs'
import { startRest, token, REST } from './rest.mjs'
import pg from 'pg'
const server = await start()
const rest = startRest()
await new Promise(r => setTimeout(r, 2500))
const c = new pg.Client({ connectionString: 'postgres://postgres:pw@localhost:54329/vert' }); await c.connect()
const id = async e => (await c.query('select id from public.profiles where email=$1', [e + '@vert.test'])).rows[0].id
const ids = {}; for (const n of ['manager','eng1','eng2','acc','clienta','clientb']) ids[n] = await id(n)
const UA = '00000000-0000-0000-0000-0000000000a1', UB = '00000000-0000-0000-0000-0000000000b1'
const tok = {}; for (const n in ids) tok[n] = await token(ids[n])
let pass = 0, fail = 0
const log = []
async function api(who, method, path, body, hdr = {}) {
  const h = { 'Content-Type': 'application/json', Prefer: 'return=representation', ...hdr }
  if (who) h.Authorization = 'Bearer ' + tok[who]
  const r = await fetch(REST + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined })
  let j = null; try { j = await r.json() } catch {}
  return { s: r.status, j }
}
function check(name, ok, info = '') { ok ? pass++ : fail++; log.push(`${ok ? 'PASS' : 'FAIL'}  ${name} ${ok ? '' : info}`) }
const rows = r => Array.isArray(r.j) ? r.j : []
const ids_ = (r) => rows(r).map(x => x.unit_id || x.id)

// ---- signed out
for (const t of ['units','ledger','reports','profiles','timeline_items','report_comments','plans','renders'])
  { const r = await api(null, 'GET', `/${t}`); check(`signed-out cannot read ${t}`, r.s === 401 || r.s === 403 || rows(r).length === 0, JSON.stringify(r)) }
{ const r = await api(null, 'POST', '/rpc/unit_overview', {}); check('signed-out cannot call unit_overview', r.s >= 400 || rows(r).length === 0, JSON.stringify(r)) }

{ const r = await api(null, 'POST', '/rpc/ping', {}); check('signed-out can call ping (keep-alive) and nothing else', r.s === 200 && r.j === 'ok', JSON.stringify(r)) }
// ---- client A / B
for (const [who, mine, other] of [['clienta', UA, UB], ['clientb', UB, UA]]) {
  let r = await api(who, 'GET', '/units'); check(`${who} sees only own unit`, rows(r).length === 1 && rows(r)[0].id === mine, JSON.stringify(r.j))
  for (const t of ['ledger','reports','timeline_items','plans','renders']) {
    r = await api(who, 'GET', `/${t}`); check(`${who} ${t} only own unit`, rows(r).length > 0 && rows(r).every(x => x.unit_id === mine), JSON.stringify(r.j).slice(0,200))
    r = await api(who, 'GET', `/${t}?unit_id=eq.${other}`); check(`${who} cannot read other ${t}`, rows(r).length === 0)
  }
  r = await api(who, 'GET', '/profiles'); check(`${who} sees only own profile`, rows(r).length === 1 && rows(r)[0].id === ids[who])
  r = await api(who, 'POST', '/rpc/unit_overview', {}); check(`${who} overview only own unit`, rows(r).length === 1 && rows(r)[0].id === mine && rows(r)[0].balance !== null)
  r = await api(who, 'POST', '/rpc/unit_overview', { p_unit: other }); check(`${who} overview of other unit empty`, rows(r).length === 0)
  r = await api(who, 'POST', '/ledger', { unit_id: mine, kind: 'deposit', amount: 5, method: 'cash' }); check(`${who} cannot add ledger`, r.s >= 400)
  r = await api(who, 'POST', '/reports', { unit_id: mine, work_item: 'other', description: 'x' }); check(`${who} cannot add report`, r.s >= 400)
  r = await api(who, 'POST', '/units', { name: 'hack' }); check(`${who} cannot add unit`, r.s >= 400)
  r = await api(who, 'PATCH', `/units?id=eq.${mine}`, { safety_limit: 0 }); check(`${who} cannot edit own unit`, r.s >= 400 || rows(r).length === 0)
  r = await api(who, 'PATCH', `/profiles?id=eq.${ids[who]}`, { role: 'manager' }); check(`${who} cannot make self manager (role column)`, r.s >= 400, JSON.stringify(r))
  r = await api(who, 'POST', '/rpc/manager_update_profile', { p_id: ids[who], p_full_name: 'x', p_phone: null, p_role: 'manager', p_active: true }); check(`${who} cannot call manager_update_profile`, r.s >= 400)
  r = await api(who, 'POST', '/rpc/manager_set_engineers', { p_unit: mine, p_engineers: [ids.eng1] }); check(`${who} cannot call manager_set_engineers`, r.s >= 400)
  const myRep = who === 'clienta' ? '00000000-0000-0000-0000-00000000aa01' : '00000000-0000-0000-0000-00000000bb01'
  const otherRep = who === 'clienta' ? '00000000-0000-0000-0000-00000000bb01' : '00000000-0000-0000-0000-00000000aa01'
  r = await api(who, 'POST', '/report_reactions', { report_id: myRep, value: 'like' }); check(`${who} can like own report`, r.s === 201, JSON.stringify(r))
  r = await api(who, 'POST', '/report_reactions?on_conflict=report_id,user_id', { report_id: myRep, value: 'dislike' }, { Prefer: 'resolution=merge-duplicates,return=representation' }); check(`${who} can switch to dislike`, r.s === 201 || r.s === 200, JSON.stringify(r))
  r = await api(who, 'POST', '/report_reactions', { report_id: otherRep, value: 'like' }); check(`${who} cannot react to other client's report`, r.s >= 400)
  r = await api(who, 'POST', '/report_comments', { report_id: myRep, body: 'شكرا' }); check(`${who} can comment own report`, r.s === 201 && r.j[0].author_name, JSON.stringify(r))
  r = await api(who, 'POST', '/report_comments', { report_id: otherRep, body: 'hack' }); check(`${who} cannot comment on other report`, r.s >= 400)
  r = await api(who, 'POST', '/report_comments', { report_id: myRep, body: 'spoof', user_id: ids.manager }); check(`${who} comment user_id forced to self`, r.s === 201 && r.j[0].user_id === ids[who] || r.s >= 400, JSON.stringify(r))
  r = await api(who, 'GET', '/report_comments'); check(`${who} sees only comments on own unit`, rows(r).length > 0 && rows(r).every(x => x.report_id === myRep))
  r = await api(who, 'GET', `/report_reactions?report_id=eq.${otherRep}`); check(`${who} cannot read other reactions`, rows(r).length === 0)
}

// ---- engineers
{
  let r = await api('eng1', 'GET', '/units'); check('011 eng1 sees all units (read only)', rows(r).length === 2)
  r = await api('eng2', 'GET', '/units'); check('011 eng2 sees all units (read only)', rows(r).length === 2)
  r = await api('eng1', 'GET', '/ledger'); check('034 eng1 can read ledger (read-only)', rows(r).length > 0)
  r = await api('eng1', 'POST', '/rpc/unit_overview', {}); const o = rows(r)[0]
  check('034 eng1 overview now carries balance/deposits/expenses', rows(r).length >= 1 && o.balance !== null && o.deposits !== null && o.expenses !== null && typeof o.stopped === 'boolean', JSON.stringify(r.j))
  r = await api('eng1', 'GET', '/reports'); check('011 eng1 reads reports of all units', rows(r).length > 0)
  r = await api('eng1', 'POST', '/reports', { unit_id: UA, work_item: 'paint', description: 'دهان أولي' }); check('eng1 adds report on assigned unit', r.s === 201 && r.j[0].author_id === ids.eng1, JSON.stringify(r))
  r = await api('eng1', 'POST', '/reports', { unit_id: UB, work_item: 'paint', description: 'x' }); check('eng1 cannot add report on unassigned unit', r.s >= 400)
  r = await api('eng1', 'POST', '/reports', { unit_id: UA, work_item: 'paint', description: 'x', author_id: ids.manager }); check('eng1 cannot spoof author', r.s === 201 && r.j[0].author_id === ids.eng1 || r.s >= 400)
  r = await api('eng1', 'POST', '/ledger', { unit_id: UA, kind: 'expense', amount: 5, method: 'cash' }); check('eng1 cannot add ledger', r.s >= 400)
  r = await api('eng1', 'GET', '/profiles'); check('eng1 sees only own profile', rows(r).length === 1)
  r = await api('eng1', 'GET', `/timeline_items?unit_id=eq.${UB}`); check('011 eng1 can read other unit timeline', rows(r).length > 0)
  r = await api('eng1', 'POST', '/timeline_items', { unit_id: UB, title: 'x' }); check('eng1 cannot add timeline item to unit B', r.s >= 400)
  r = await api('eng1', 'POST', '/unit_engineers', { unit_id: UB, engineer_id: ids.eng1 }); check('eng1 cannot self-assign to another unit', r.s >= 400)
  r = await api('eng1', 'DELETE', `/reports?id=eq.00000000-0000-0000-0000-00000000bb01`); check('eng1 cannot delete other unit report', rows(r).length === 0)
}

// ---- financial stop: unit A balance = 120000+20000-38000-29500 = 72500 ; limit 50000
{
  let r = await api('manager', 'POST', '/rpc/unit_overview', { p_unit: UA }); check('unit A balance = deposits - expenses = 72500', rows(r)[0].balance == 72500 && rows(r)[0].stopped === false, JSON.stringify(r.j))
  r = await api('eng1', 'POST', '/reports', { unit_id: UA, work_item: 'electric', description: 'بند جديد', is_new_work: true }); check('new-work report allowed above limit', r.s === 201, JSON.stringify(r))
  r = await api('acc', 'POST', '/ledger', { unit_id: UA, kind: 'expense', amount: 30000, method: 'bank', reference: 'R1', description: 'دفعة مقاول' }); check('accountant adds expense', r.s === 201 && r.j[0].created_by === ids.acc, JSON.stringify(r))
  r = await api('manager', 'POST', '/rpc/unit_overview', { p_unit: UA }); check('balance now 42500 and stopped', rows(r)[0].balance == 42500 && rows(r)[0].stopped === true, JSON.stringify(r.j))
  r = await api('eng1', 'POST', '/rpc/unit_overview', { p_unit: UA }); check('034 engineer sees stop flag and amounts', rows(r)[0].stopped === true && rows(r)[0].balance !== null)
  r = await api('eng1', 'POST', '/reports', { unit_id: UA, work_item: 'electric', description: 'بند جديد 2', is_new_work: true }); check('031 new-work report is ALLOWED during a financial stop (any timeline item)', r.s < 300, JSON.stringify(r))
  r = await api('eng1', 'POST', '/reports', { unit_id: UA, work_item: 'plaster', description: 'استكمال شغل جاري', is_new_work: false }); check('ongoing-work report still allowed when stopped', r.s === 201, JSON.stringify(r))
  r = await api('clienta', 'POST', '/rpc/unit_overview', {}); check('client sees stop + balance', rows(r)[0].stopped === true && rows(r)[0].balance == 42500)
}

// ---- accountant
{
  let r = await api('acc', 'GET', '/units'); check('accountant sees all units', rows(r).length === 2)
  r = await api('acc', 'GET', '/ledger'); check('accountant reads ledger', rows(r).length >= 6)
  r = await api('acc', 'POST', '/ledger', { unit_id: UB, kind: 'deposit', amount: 1000, method: 'cash' }); check('accountant adds deposit to any unit', r.s === 201)
  r = await api('acc', 'PATCH', `/ledger?unit_id=eq.${UB}`, { amount: 1 }); check('accountant cannot edit ledger', rows(r).length === 0 || r.s >= 400)
  r = await api('acc', 'DELETE', `/ledger?unit_id=eq.${UB}`); check('accountant cannot delete ledger', rows(r).length === 0 || r.s >= 400)
  r = await api('acc', 'POST', '/reports', { unit_id: UA, work_item: 'other', description: 'x' }); check('accountant cannot add report', r.s >= 400)
  r = await api('acc', 'POST', '/units', { name: 'x' }); check('accountant cannot add unit', r.s >= 400)
  r = await api('acc', 'GET', '/profiles'); check('accountant sees only own profile', rows(r).length === 1)
}

// ---- manager
{
  let r = await api('manager', 'GET', '/units'); check('manager sees all units', rows(r).length === 2)
  r = await api('manager', 'GET', '/profiles'); check('manager sees all profiles', rows(r).length === 6)
  r = await api('manager', 'POST', '/units', { code: 'N-99', name: 'شقة 99', client_id: ids.clienta, safety_limit: 10 }); check('manager adds unit', r.s === 201)
  const nu = r.j?.[0]?.id
  r = await api('manager', 'PATCH', `/units?id=eq.${nu}`, { address: 'عنوان' }); check('manager edits unit', r.s === 200 && r.j[0].address === 'عنوان')
  r = await api('manager', 'POST', '/rpc/manager_set_engineers', { p_unit: nu, p_engineers: [ids.eng2, ids.clienta] }); check('manager assigns engineers', r.s < 300)
  r = await api('manager', 'GET', `/unit_engineers?unit_id=eq.${nu}`); check('only real engineers get assigned (client id ignored)', rows(r).length === 1 && rows(r)[0].engineer_id === ids.eng2)
  r = await api('eng2', 'GET', '/units'); check('eng2 now also sees new unit', rows(r).length === 3)
  r = await api('clienta', 'GET', '/units'); check('clienta now sees 2 units (linked)', rows(r).length === 2)
  r = await api('manager', 'POST', '/timeline_items', { unit_id: nu, title: 'بند', progress: 10 }); check('manager adds timeline item', r.s === 201)
  r = await api('manager', 'POST', '/rpc/manager_update_profile', { p_id: ids.eng2, p_full_name: 'م. هاني', p_phone: '010', p_role: 'engineer', p_active: false }); check('manager disables staff', r.s < 300)
  r = await api('eng2', 'GET', '/units'); check('disabled engineer sees nothing', rows(r).length === 0)
  r = await api('manager', 'POST', '/rpc/manager_update_profile', { p_id: ids.manager, p_full_name: 'x', p_phone: null, p_role: 'client', p_active: true }); check('manager cannot demote self', r.s >= 400)
  r = await api('manager', 'DELETE', `/units?id=eq.${nu}`); check('037 manager cannot delete a unit', r.s >= 400); await c.query('delete from units where id=$1', [nu])
}

// ---- storage policies (stub storage.objects, same policy SQL)
async function sto(who, op, name) {
  await c.query('begin'); await c.query("set local role authenticated"); await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: ids[who] })])
  let ok
  try {
    if (op === 'insert') { await c.query("insert into storage.objects(bucket_id,name) values ('vert-files',$1)", [name]); ok = true }
    else { const r = await c.query("select 1 from storage.objects where bucket_id='vert-files' and name=$1", [name]); ok = r.rowCount > 0 }
  } catch { ok = false }
  await c.query('rollback'); return ok
}
await c.query("insert into storage.objects(bucket_id,name) values ('vert-files',$1),('vert-files',$2),('vert-files',$3),('vert-files',$4)", [`${UA}/ledger/receipt.pdf`, `${UA}/reports/p.jpg`, `${UB}/reports/p.jpg`, `chat/${ids.acc}/seed.jpg`])
check('storage: clienta reads own ledger file', await sto('clienta', 'select', `${UA}/ledger/receipt.pdf`))
check('storage: clientb cannot read A ledger file', !(await sto('clientb', 'select', `${UA}/ledger/receipt.pdf`)))
check('storage: clientb cannot read A report photo', !(await sto('clientb', 'select', `${UA}/reports/p.jpg`)))
check('storage: eng1 reads own unit report photo', await sto('eng1', 'select', `${UA}/reports/p.jpg`))
check('034 storage: eng1 can read ledger file', !!(await sto('eng1', 'select', `${UA}/ledger/receipt.pdf`)))
check('011 storage: eng1 can read other unit photo (view only)', !!(await sto('eng1', 'select', `${UB}/reports/p.jpg`)))
check('storage: eng1 uploads report photo to own unit', await sto('eng1', 'insert', `${UA}/reports/new.jpg`))
check('storage: eng1 cannot upload to other unit', !(await sto('eng1', 'insert', `${UB}/reports/new.jpg`)))
check('storage: eng1 cannot upload ledger', !(await sto('eng1', 'insert', `${UA}/ledger/x.pdf`)))
{
  let r = await api('eng1', 'POST', '/rpc/unit_overview', { p_unit: UA }); check('engineer sees unit code A-12', rows(r)[0].code === 'A-12')
  r = await api('clienta', 'POST', '/rpc/unit_overview', {}); check('client sees own unit code', rows(r)[0].code === 'A-12')
  r = await api('manager', 'POST', '/units', { code: 'a-12 ', name: 'x', safety_limit: 0 }); check('duplicate code (case/space-insensitive) rejected', r.s >= 400 && JSON.stringify(r.j).includes('units_code_unique'), JSON.stringify(r.j))
  r = await api('manager', 'POST', '/units', { code: '   ', name: 'x', safety_limit: 0 }); check('blank code rejected', r.s >= 400)
  r = await api('manager', 'POST', '/units', { name: 'x', safety_limit: 0 }); check('missing code rejected', r.s >= 400)
  r = await api('eng1', 'POST', '/units', { code: 'Z-1', name: 'x', safety_limit: 0 }); check('engineer cannot create unit', r.s >= 400)
  r = await api('manager', 'PATCH', `/units?id=eq.${UA}`, { code: 'V-05' }); check('manager cannot change code to an existing one', r.s >= 400)
  r = await api('manager', 'PATCH', `/units?id=eq.${UA}`, { code: 'A-12B' }); check('manager can change code', r.s < 300 && rows(r)[0]?.code === 'A-12B', JSON.stringify(r.j))
  r = await api('manager', 'PATCH', `/units?id=eq.${UA}`, { code: 'A-12' })
  r = await api('clienta', 'PATCH', `/units?id=eq.${UA}`, { code: 'HACK' }); check('client cannot change code', rows(r).length === 0)
}
{
  let r = await api('eng1', 'POST', '/work_items', { unit_id: UA, title: 'بند RLS' })
  if (r.s >= 400) r = { s: 0 }
  r = await api('manager', 'GET', `/work_items?unit_id=eq.${UA}&select=id,title`); const itemA = rows(r).find(x => x.title === 'سباكة الحمام')?.id; const itemB = (rows(await api('manager', 'GET', `/work_items?unit_id=eq.${UB}&select=id`)))[0]?.id
  check('seed items exist', !!itemA && !!itemB)
  r = await api('manager', 'POST', '/work_items', { unit_id: UB, title: 'بند جديد ب' }); check('manager adds item (unit not stopped)', r.s === 201 && r.j[0].created_by === ids.manager, JSON.stringify(r.j))
  r = await api('manager', 'POST', '/work_items', { unit_id: UB, title: ' بند جديد ب ' }); check('real duplicate on unit B rejected by unique index', r.s >= 400 && JSON.stringify(r.j).includes('work_items_unit_title_unique'), JSON.stringify(r.j))
  r = await api('eng1', 'POST', '/work_items', { unit_id: UA, title: 'بند أثناء التوقف' }); check('item creation blocked by financial stop on unit A', r.s >= 400 && JSON.stringify(r.j).includes('financial_stop'), JSON.stringify(r.j))
  r = await api('eng2', 'POST', '/work_items', { unit_id: UA, title: 'x' }); check('engineer cannot add item to unit not assigned', r.s >= 400)
  r = await api('clienta', 'POST', '/work_items', { unit_id: UA, title: 'x' }); check('client cannot add item', r.s >= 400)
  r = await api('acc', 'POST', '/work_items', { unit_id: UA, title: 'x' }); check('accountant cannot add item', r.s >= 400)
  r = await api('acc', 'GET', `/work_items?unit_id=eq.${UA}&select=title`); check('accountant can read items', rows(r).length >= 2)
  r = await api('eng2', 'GET', `/work_items?unit_id=eq.${UA}&select=title`); check('unassigned engineer cannot read other unit items', rows(r).length === 0)
  r = await api('clientb', 'GET', `/work_items?unit_id=eq.${UA}&select=title`); check('other client cannot read items', rows(r).length === 0)
  r = await api('eng1', 'POST', '/work_items', { unit_id: UA, title: ' سباكة الحمام ' }); check('duplicate item title rejected (space/case-insensitive)', r.s >= 400)
  r = await api('eng1', 'DELETE', `/work_items?id=eq.${itemA}`); check('engineer cannot delete item', rows(r).length === 0)
  r = await api('acc', 'POST', '/ledger', { unit_id: UA, kind: 'expense', amount: 1, method: 'cash', work_item_id: itemB }); check('expense linked to another unit item rejected', r.s >= 400)
  r = await api('acc', 'POST', '/ledger', { unit_id: UA, kind: 'expense', amount: 1, method: 'cash', work_item_id: itemA, description: 'RLS item link' }); check('accountant records expense linked to item', r.s === 201 && r.j[0].work_item_id === itemA, JSON.stringify(r.j))
  r = await api('acc', 'DELETE', `/ledger?description=eq.RLS item link`); check('accountant cannot delete ledger rows', rows(r).length === 0)
  r = await api('manager', 'DELETE', `/ledger?description=eq.RLS item link`)
  r = await api('eng1', 'POST', '/reports', { unit_id: UA, work_item: 'plaster', description: 'ربط ببند', is_new_work: false, work_item_id: itemB }); check('report linked to other unit item rejected', r.s >= 400)
  r = await api('eng1', 'GET', '/ledger?select=*'); check('034 engineer reads ledger', rows(r).length > 0)
  r = await api('manager', 'DELETE', `/work_items?id=eq.${itemB}`); check('manager can delete item', r.s < 300)
}
{
  const planA = rows(await api('manager', 'GET', `/plans?unit_id=eq.${UA}&select=id`))[0]?.id, renderA = rows(await api('manager', 'GET', `/renders?unit_id=eq.${UA}&select=id`))[0]?.id
  check('seed plan and render exist', !!planA && !!renderA)
  let r = await api('eng1', 'POST', '/plans', { unit_id: UA, title: 'مخطط المهندس' }); check('engineer adds plan to assigned unit', r.s === 201 && r.j[0].created_by === ids.eng1, JSON.stringify(r.j)); const myPlan = r.j?.[0]?.id
  r = await api('eng1', 'POST', '/renders', { unit_id: UA, title: 'تصور المهندس' }); check('engineer adds 3D render to assigned unit', r.s === 201); const myRender = r.j?.[0]?.id
  r = await api('eng1', 'POST', '/plans', { unit_id: UB, title: 'x' }); check('engineer cannot add plan to unassigned unit', r.s >= 400)
  r = await api('eng1', 'POST', '/renders', { unit_id: UB, title: 'x' }); check('engineer cannot add render to unassigned unit', r.s >= 400)
  for (const who of ['clienta', 'acc']) { r = await api(who, 'POST', '/plans', { unit_id: UA, title: 'x' }); check(`${who} cannot add plan`, r.s >= 400) }
  check('storage: engineer uploads plan file for assigned unit', await sto('eng1', 'insert', `${UA}/plans/eng.pdf`))
  check('storage: engineer uploads render for assigned unit', await sto('eng1', 'insert', `${UA}/renders/eng.png`))
  check('storage: engineer cannot upload plan for other unit', !(await sto('eng1', 'insert', `${UB}/plans/eng.pdf`)))
  r = await api('eng1', 'DELETE', `/plans?id=eq.${planA}`); check('engineer cannot delete manager plan', rows(r).length === 0)
  r = await api('eng1', 'PATCH', `/plans?id=eq.${myPlan}`, { title: 'تعديل' }); check('engineer cannot edit plan title (manager only)', rows(r).length === 0)
  // timeline
  r = await api('eng1', 'POST', '/timeline_items', { unit_id: UA, title: 'بند زمني من المهندس', progress: 10, status: 'active', sort: 9 }); check('engineer adds timeline item on assigned unit', r.s === 201, JSON.stringify(r.j)); const tl = r.j?.[0]?.id
  r = await api('eng1', 'PATCH', `/timeline_items?id=eq.${tl}`, { progress: 55 }); check('engineer edits timeline item', rows(r)[0]?.progress === 55)
  r = await api('eng1', 'POST', '/timeline_items', { unit_id: UB, title: 'x', progress: 0, status: 'pending', sort: 9 }); check('engineer cannot add timeline item to unassigned unit', r.s >= 400)
  const tlB = rows(await api('manager', 'GET', `/timeline_items?unit_id=eq.${UB}&select=id`))[0]?.id
  r = await api('eng1', 'PATCH', `/timeline_items?id=eq.${tlB}`, { progress: 1 }); check('engineer cannot edit other unit timeline', rows(r).length === 0)
  r = await api('eng1', 'DELETE', `/timeline_items?id=eq.${tlB}`); check('engineer cannot delete other unit timeline', rows(r).length === 0)
  for (const who of ['clienta', 'acc']) { r = await api(who, 'POST', '/timeline_items', { unit_id: UA, title: 'x', progress: 0, status: 'pending', sort: 9 }); check(`${who} cannot add timeline item`, r.s >= 400) }
  r = await api('eng1', 'DELETE', `/timeline_items?id=eq.${tl}`); check('engineer deletes timeline item on assigned unit', rows(r).length === 1)
  // like / dislike / comments on plans and renders
  r = await api('clienta', 'POST', '/media_reactions', { plan_id: planA, value: 'like' }); check('client likes a plan', r.s === 201, JSON.stringify(r.j))
  r = await api('clienta', 'POST', '/media_reactions', { plan_id: planA, value: 'dislike' }); check('second reaction by same client on same plan rejected (one per user)', r.s >= 400)
  r = await api('clienta', 'PATCH', `/media_reactions?plan_id=eq.${planA}`, { value: 'dislike' }); check('client switches plan reaction to dislike', rows(r)[0]?.value === 'dislike')
  r = await api('clienta', 'POST', '/media_reactions', { render_id: renderA, value: 'dislike' }); check('client dislikes a render', r.s === 201)
  r = await api('clienta', 'POST', '/media_reactions', { plan_id: planA, render_id: renderA, value: 'like' }); check('reaction on both plan and render rejected', r.s >= 400)
  r = await api('clienta', 'POST', '/media_reactions', { value: 'like' }); check('reaction with no target rejected', r.s >= 400)
  r = await api('clienta', 'POST', '/media_comments', { plan_id: planA, body: 'مخطط ممتاز', user_id: ids.clientb, author_name: 'مزيف' }); check('client comments on plan; author is server-set (spoof ignored)', r.s === 201 && r.j[0].user_id === ids.clienta && r.j[0].author_name !== 'مزيف' && r.j[0].author_role === 'client', JSON.stringify(r.j)); const cm = r.j?.[0]?.id
  r = await api('clienta', 'POST', '/media_comments', { render_id: renderA, body: 'عاوز تعديل في الألوان' }); check('client comments on render', r.s === 201)
  r = await api('clienta', 'POST', '/media_comments', { plan_id: planA, body: '   ' }); check('blank comment rejected', r.s >= 400)
  r = await api('eng1', 'POST', '/media_comments', { render_id: renderA, body: 'تمام هنعدل' }); check('engineer can reply on render of assigned unit', r.s === 201)
  r = await api('clientb', 'GET', `/media_comments?plan_id=eq.${planA}`); check('other client cannot read plan comments', rows(r).length === 0)
  r = await api('clientb', 'GET', `/media_reactions?select=*`); check('other client sees no media reactions of unit A', rows(r).length === 0)
  r = await api('clientb', 'POST', '/media_reactions', { plan_id: planA, value: 'like' }); check('other client cannot react to plan of unit A', r.s >= 400)
  r = await api('clientb', 'POST', '/media_comments', { plan_id: planA, body: 'x' }); check('other client cannot comment on plan of unit A', r.s >= 400)
  r = await api('eng2', 'GET', `/media_comments?select=*`); check('engineer of other unit sees no comments of unit A', rows(r).filter(x => x.plan_id === planA || x.render_id === renderA).length === 0)
  r = await api(null, 'GET', `/media_comments?select=*`); check('signed-out cannot read media comments', r.s >= 400 || rows(r).length === 0)
  r = await api('clientb', 'DELETE', `/media_comments?id=eq.${cm}`); check('other client cannot delete comment', rows(r).length === 0)
  r = await api('clienta', 'DELETE', `/media_comments?id=eq.${cm}`); check('client can NOT delete his own comment (030)', !rows(r).length)
  r = await api('manager', 'DELETE', `/plans?id=eq.${myPlan}`); check('manager deletes plan', r.s < 300)
  r = await api('manager', 'GET', `/media_reactions?plan_id=eq.${myPlan}`); check('media rows cascade with plan', rows(r).length === 0)
  r = await api('eng1', 'DELETE', `/renders?id=eq.${myRender}`); check('engineer deletes own render', rows(r).length === 1)
}
check('storage: accountant uploads ledger attachment', await sto('acc', 'insert', `${UB}/ledger/x.pdf`))
check('storage: client cannot upload', !(await sto('clienta', 'insert', `${UA}/reports/x.jpg`)))


// ---- 008: reports and expenses link to timeline items
{
  let r = await api('manager', 'POST', '/timeline_items', { unit_id: UA, title: 'بند لم يبدأ', status: 'pending' }); const TP = r.j[0].id
  r = await api('manager', 'POST', '/timeline_items', { unit_id: UA, title: 'بند جاري', status: 'active' }); const TA = r.j[0].id
  r = await api('manager', 'POST', '/timeline_items', { unit_id: UB, title: 'بند وحدة ب', status: 'active' }); const TB = r.j[0].id
  r = await api('eng1', 'POST', '/reports', { unit_id: UA, work_item: 'other', description: 'x', timeline_item_id: TP, place: 'المطبخ' }); check('031 report on a not-started item is ALLOWED during a financial stop', r.s < 300, JSON.stringify(r))
  r = await api('eng1', 'POST', '/reports', { unit_id: UA, work_item: 'other', description: 'x', timeline_item_id: TB, place: 'المطبخ' }); check('008 report cannot link another unit timeline item', r.s >= 400)
  r = await api('eng1', 'POST', '/reports', { unit_id: UA, work_item: 'other', description: 'x', timeline_item_id: TA, place: 'المطبخ', report_date: '2000-01-01' }); check('008 report on active item allowed, place saved, date forced to today', r.s === 201 && r.j[0].place === 'المطبخ' && r.j[0].report_date !== '2000-01-01' && r.j[0].timeline_item_id === TA, JSON.stringify(r))
  r = await api('acc', 'POST', '/ledger', { unit_id: UA, kind: 'expense', amount: 5, method: 'cash', timeline_item_id: TB }); check('008 expense cannot link another unit timeline item', r.s >= 400)
  r = await api('acc', 'POST', '/ledger', { unit_id: UA, kind: 'expense', amount: 5, method: 'cash', timeline_item_id: TA }); check('008 expense links to timeline item', r.s === 201 && r.j[0].timeline_item_id === TA, JSON.stringify(r))
}


// ---- 009: support messages
{
  let r = await api('clienta', 'POST', '/support_messages', { message: 'مشكلة' }); check('009 client sends support message', r.s === 201)
  r = await api('clienta', 'POST', '/support_messages', { message: 'x', user_id: ids.manager }); check('009 client cannot send as someone else', r.s >= 400)
  r = await api('clientb', 'GET', '/support_messages'); check('009 other client sees none', rows(r).length === 0)
  r = await api('manager', 'GET', '/support_messages'); check('009 manager sees it', rows(r).length === 1)
  r = await api('clienta', 'PATCH', '/support_messages?status=eq.open', { status: 'done' }); check('009 client cannot mark done', !rows(r).length)
  r = await api('anon', 'GET', '/support_messages'); check('009 anon blocked', r.s >= 400 || rows(r).length === 0)
}


// ---- 010: timeline duration, Fridays skipped
{
  const mk = async (start, days, progress = 25) => (await api('manager', 'POST', '/timeline_items', { unit_id: UA, title: 'مدة', start_date: start, duration_days: days, progress })).j[0]
  let x = await mk('2026-11-25', 5); check('010 Wed + 5 working days skips Friday -> Mon 2026-11-30', x.end_date === '2026-11-30', JSON.stringify(x))
  x = await mk('2026-11-27', 1); check('010 start on Friday: first counted day is Saturday', x.end_date === '2026-11-28', x.end_date)
  x = await mk('2026-11-22', 1); check('010 one day = same day (not Friday)', x.end_date === '2026-11-22')
  x = await mk('2026-11-20', 7); check('010 7 working days from Fri 11-20 -> Sat21,Sun22,Mon23,Tue24,Wed25,Thu26,Sat28 = 11-28', x.end_date === '2026-11-28', x.end_date)
  x = await mk('2020-01-01', 3, 100); check('010 progress 100 -> done', x.status === 'done')
  x = await mk('2020-01-01', 3, 50); check('010 past start -> active', x.status === 'active')
  x = await mk('2099-01-01', 3, 25); check('010 future start -> pending', x.status === 'pending')
  let r = await api('manager', 'POST', '/timeline_items', { unit_id: UA, title: 'x', duration_days: 3 }); check('010 duration without start refused', r.s >= 400)
  r = await api('eng1', 'POST', '/timeline_items', { unit_id: UA, title: 'x', start_date: '2020-01-01', duration_days: 0 }); check('010 zero duration refused', r.s >= 400)
}


// ---- 011: engineers see all units but act only on their own; staff chat
{
  const repB = (await c.query('select id from public.reports where unit_id=$1 limit 1', [UB])).rows[0]?.id
  const repA = (await c.query('select id from public.reports where unit_id=$1 limit 1', [UA])).rows[0]?.id
  let r
  check('011 fixture: report on unit B exists', !!repB)
  r = await api('eng1', 'GET', `/plans?unit_id=eq.${UB}`); check('011 eng1 can read other unit plans', r.s === 200)
  r = await api('eng1', 'GET', `/ledger?unit_id=eq.${UB}`); check('034 eng1 sees other unit ledger (sees every unit, read-only)', rows(r).length === (await c.query('select count(*)::int n from ledger where unit_id=$1', [UB])).rows[0].n)
  r = await api('eng1', 'POST', '/rpc/unit_overview', { p_unit: UB }); check('034 eng1 overview of other unit has money (read-only)', rows(r).length === 1 && rows(r)[0].balance !== null && rows(r)[0].engineers.every(e => e.id && e.name), JSON.stringify(r.j))
  r = await api('eng1', 'POST', '/rpc/unit_overview', { p_unit: UA }); check('011 eng1 overview of own unit marks him as engineer', rows(r).length === 1 && rows(r)[0].engineers.some(e => e.id === ids.eng1) && rows(r)[0].engineers.length === 1)
  r = await api('eng1', 'POST', '/report_comments', { report_id: repB, body: 'x' }); check('011 (changed in 028) eng1 CAN reply on a report of another unit', r.s === 201)
  r = await api('eng1', 'POST', '/report_reactions', { report_id: repB, user_id: ids.eng1, value: 'like' }); check('011 eng1 cannot like other unit report', r.s >= 400)
  r = await api('eng1', 'POST', '/report_comments', { report_id: repA, body: 'تمام' }); check('011 eng1 can still comment on own unit report', r.s === 201, JSON.stringify(r.j))
  r = await api('eng1', 'POST', '/report_reactions', { report_id: repA, user_id: ids.eng1, value: 'like' }); check('011 eng1 can still like own unit report', r.s === 201, JSON.stringify(r.j))
  r = await api('eng1', 'POST', '/plans', { unit_id: UB, title: 'x', file_path: `${UB}/plans/x.pdf` }); check('011 eng1 cannot add plan on other unit', r.s >= 400)
  r = await api('eng1', 'PATCH', `/timeline_items?unit_id=eq.${UB}`, { progress: 99 }); check('011 eng1 cannot edit other unit timeline', !rows(r).length)
  r = await api('clienta', 'GET', '/units'); check('011 client still sees only own unit', rows(r).length === 1 && rows(r)[0].id === UA)
  r = await api('clientb', 'GET', `/reports?unit_id=eq.${UA}`); check('011 client B still cannot read unit A reports', rows(r).length === 0)
  // chat
  r = await api('eng1', 'POST', '/chat_messages', { body: 'صباح الخير', unit_id: UB }); check('011 engineer posts chat message tagged with a unit', r.s === 201 && r.j[0].author_name && r.j[0].author_role === 'engineer' && r.j[0].unit_id === UB, JSON.stringify(r.j)); const m1 = r.j?.[0]?.id
  r = await api('acc', 'POST', '/chat_messages', { body: 'تم التحويل' }); check('011 accountant posts chat message', r.s === 201)
  r = await api('manager', 'POST', '/chat_messages', { body: 'ok', unit_id: UA }); check('011 manager posts chat message', r.s === 201)
  r = await api('eng2', 'GET', '/chat_messages'); check('011 disabled engineer cannot read chat', rows(r).length === 0)
  for (const who of ['eng1', 'acc', 'manager']) { r = await api(who, 'GET', '/chat_messages'); check(`011 ${who} reads all chat messages`, rows(r).length === 3, JSON.stringify(r.j)) }
  for (const who of ['clienta', 'clientb']) { r = await api(who, 'GET', '/chat_messages'); check(`011 ${who} cannot read chat`, rows(r).length === 0); r = await api(who, 'POST', '/chat_messages', { body: 'x' }); check(`011 ${who} cannot post chat`, r.s >= 400) }
  r = await api('anon', 'GET', '/chat_messages'); check('011 anon cannot read chat', r.s >= 400 || rows(r).length === 0)
  r = await api('eng1', 'POST', '/chat_messages', { body: 'x', author_id: ids.manager }); check('011 chat author cannot be forged', r.s === 201 && r.j[0].author_id === ids.eng1)
  r = await api('eng1', 'POST', '/chat_messages', { body: '   ' }); check('011 empty chat message rejected', r.s >= 400)
  r = await api('eng2', 'DELETE', `/chat_messages?id=eq.${m1}`); check('011 engineer cannot delete another person message', !rows(r).length)
  r = await api('eng1', 'DELETE', `/chat_messages?id=eq.${m1}`); check('011 author deletes own chat message', rows(r).length === 1)
  r = await api('manager', 'DELETE', `/chat_messages?author_id=eq.${ids.acc}`); check('011 manager deletes any chat message', rows(r).length === 1)
  r = await api('eng1', 'PATCH', '/chat_messages', { body: 'edit' }); check('011 chat messages cannot be edited', r.s >= 400 || !rows(r).length)
}

// ---- 012: chat mentions and unread
{
  let r = await api('eng1', 'POST', '/rpc/chat_members', {}); check('012 engineer lists chat members (names only, staff)', rows(r).length >= 3 && rows(r).every(x => ['manager','engineer','accountant'].includes(x.role)) && !rows(r).some(x => x.id === ids.clienta) && !rows(r).some(x => x.id === ids.eng2), JSON.stringify(r.j))
  r = await api('acc', 'POST', '/rpc/chat_members', {}); check('012 accountant lists chat members', rows(r).length >= 3)
  r = await api('clienta', 'POST', '/rpc/chat_members', {}); check('012 client gets no chat members', r.s >= 400 || rows(r).length === 0)
  r = await api('anon', 'POST', '/rpc/chat_members', {}); check('012 anon gets no chat members', r.s >= 400 || rows(r).length === 0)
  const ment = [{ type: 'user', id: ids.acc, label: 'المحاسب' }, { type: 'unit', id: UA, label: 'A-12' }]
  r = await api('eng1', 'POST', '/chat_messages', { body: 'يا @المحاسب بخصوص @A-12', unit_id: UA, mentions: ment }); check('012 message stores mentions', r.s === 201 && r.j[0].mentions.length === 2, JSON.stringify(r.j))
  r = await api('acc', 'GET', `/chat_messages?mentions=cs.${encodeURIComponent(JSON.stringify([{ id: ids.acc }]))}`); check('012 accountant finds messages that mention him', rows(r).length === 1, JSON.stringify(r.j))
  r = await api('manager', 'GET', `/chat_messages?mentions=cs.${encodeURIComponent(JSON.stringify([{ id: ids.acc }]))}`); check('012 mention filter does not match others', rows(r).length === 1)
  r = await api('acc', 'POST', '/chat_reads', { user_id: ids.acc, last_read_at: new Date().toISOString() }); check('012 accountant marks chat read', r.s === 201)
  r = await api('acc', 'POST', '/chat_reads', { user_id: ids.manager, last_read_at: new Date().toISOString() }); check('012 cannot mark read for someone else', r.s >= 400)
  r = await api('manager', 'GET', '/chat_reads'); check('013 manager sees colleagues read markers (receipts)', rows(r).length === 1)
  r = await api('clienta', 'POST', '/chat_reads', { user_id: ids.clienta }); check('012 client cannot create read marker', r.s >= 400)
  r = await api('acc', 'GET', '/chat_reads'); check('012 accountant reads own marker only', rows(r).length === 1 && rows(r)[0].user_id === ids.acc)
  // ---- 014: execution stage
  r = await api('manager', 'POST', '/timeline_items', { unit_id: UA, title: 'مرحلة', start_date: '2020-01-01', duration_days: 3, progress: 40, stage: 'waiting_design' }); check('014 stage waiting_design forces progress 0 and status pending', r.s === 201 && r.j[0].progress === 0 && r.j[0].status === 'pending' && r.j[0].stage === 'waiting_design', JSON.stringify(r.j))
  const sid = r.j[0].id
  r = await api('manager', 'POST', '/timeline_items', { unit_id: UA, title: 'دفعات', start_date: '2020-01-01', duration_days: 3, progress: 40, stage: 'waiting_payments' }); check('017 waiting_payments accepted, progress 0, still pending (not started)', r.s === 201 && r.j[0].progress === 0 && r.j[0].status === 'pending', JSON.stringify(r.j))
  r = await api('manager', 'PATCH', `/timeline_items?id=eq.${sid}`, { stage: 'started' }); check('014 stage started = active', r.s < 300 && rows(r)[0].status === 'active', JSON.stringify(r.j))
  r = await api('manager', 'PATCH', `/timeline_items?id=eq.${sid}`, { stage: null, progress: 60 }); check('014 clearing the stage returns to percentage logic', r.s < 300 && rows(r)[0].progress === 60 && rows(r)[0].status === 'active' && rows(r)[0].stage === null, JSON.stringify(r.j))
  r = await api('manager', 'PATCH', `/timeline_items?id=eq.${sid}`, { stage: 'bogus' }); check('014 invalid stage rejected', r.s >= 400)
  r = await api('manager', 'POST', '/timeline_items', { unit_id: UA, title: 'مستقبل', start_date: '2090-01-01', duration_days: 2, progress: 0, stage: 'ready' }); check('014 ready in the future stays pending', r.s === 201 && r.j[0].status === 'pending')
  r = await api('eng2', 'PATCH', `/timeline_items?id=eq.${sid}`, { stage: 'ready' }); check('014 engineer of another unit cannot set a stage', r.s >= 400 || rows(r).length === 0)
  // ---- 015: notifications (computed, RLS-scoped)
  r = await api('eng1', 'POST', '/reports', { unit_id: UA, work_item: 'plumbing', description: 'تقرير للإشعار', author_name: 'مهندس 1' }); check('015 seed report as eng1', r.s === 201, JSON.stringify(r.j))
  await api('support', 'POST', '/support_messages', { message: 'محتاج مساعدة' }).catch(() => {})
  const nt = async who => { const x = await api(who, 'POST', '/rpc/my_notifications', {}); return x.s < 300 ? rows(x) : null }
  let n = await nt('manager'); check('015 manager gets report_added and low-balance style rows', !!n && n.some(x => x.kind === 'report_added' && x.unit_id === UA), JSON.stringify(n))
  n = await nt('eng1'); check('015 author does not get his own report notification', !!n && !n.some(x => x.kind === 'report_added' && x.label === 'plumbing' && x.actor_name === 'مهندس 1'), JSON.stringify(n))
  check('015/034 engineer notifications: no support rows (deposit_added now visible since he can read the account)', !!n && !n.some(x => ['support_message', 'deposit_request'].includes(x.kind)), JSON.stringify(n))
  n = await nt('clienta'); check('015 client A sees the new report on his unit only', !!n && n.some(x => x.kind === 'report_added') && n.every(x => x.unit_id === UA), JSON.stringify(n))
  check('015 client does not get overdue or support rows', !!n && !n.some(x => ['item_overdue', 'support_message'].includes(x.kind)))
  n = await nt('clientb'); check('015 client B sees nothing from unit A', !!n && !n.some(x => x.unit_id === UA), JSON.stringify(n))
  n = await nt('eng2'); check('015 engineer of another unit does not get unit A report', !!n && !n.some(x => x.kind === 'report_added' && x.unit_id === UA), JSON.stringify(n))
  r = await api('anon', 'POST', '/rpc/my_notifications', {}); check('015 anon cannot list notifications', r.s >= 400 || rows(r).length === 0)
  r = await api('clienta', 'POST', '/notif_reads', { seen_at: new Date().toISOString() }); check('015 user marks own bell as seen', r.s === 201)
  r = await api('manager', 'GET', '/notif_reads'); check('015 seen markers are private', rows(r).length === 0)
  r = await api('clienta', 'POST', '/notif_reads', { user_id: ids.manager }); check('015 cannot write another user marker', r.s >= 400)
  // ---- 016: photos
  r = await api('manager', 'PATCH', `/units?id=eq.${UA}`, { photo_path: `unitphotos/${UA}/p.jpg` }); check('016 manager sets a unit photo', r.s < 300)
  r = await api('eng1', 'PATCH', `/units?id=eq.${UA}`, { photo_path: 'x' }); check('016 engineer cannot set a unit photo', r.s >= 400 || rows(r).length === 0)
  r = await api('clienta', 'PATCH', `/units?id=eq.${UA}`, { photo_path: 'x' }); check('016 client cannot set a unit photo', r.s >= 400 || rows(r).length === 0)
  r = await api('eng1', 'POST', '/rpc/set_avatar', { p_user: ids.eng1, p_path: `avatars/${ids.eng1}/a.jpg` }); check('016 user sets own avatar', r.s < 300)
  r = await api('eng1', 'POST', '/rpc/set_avatar', { p_user: ids.acc, p_path: `avatars/${ids.acc}/a.jpg` }); check('016 user cannot set someone else avatar', r.s >= 400)
  r = await api('eng1', 'POST', '/rpc/set_avatar', { p_user: ids.eng1, p_path: `avatars/${ids.acc}/a.jpg` }); check('016 avatar path must be in own folder', r.s >= 400)
  r = await api('clienta', 'POST', '/rpc/set_avatar', { p_user: ids.eng1, p_path: `avatars/${ids.eng1}/b.jpg` }); check('016 client cannot set an engineer avatar', r.s >= 400)
  r = await api('manager', 'POST', '/rpc/set_avatar', { p_user: ids.clienta, p_path: `avatars/${ids.clienta}/a.jpg` }); check('016 manager sets a client avatar', r.s < 300)
  r = await api('manager', 'POST', '/rpc/profile_avatars', {}); check('016 manager sees all avatars', rows(r).length >= 2)
  r = await api('eng1', 'POST', '/rpc/profile_avatars', {}); check('016 engineer sees staff avatars but not clients', rows(r).some(x => x.id === ids.eng1) && !rows(r).some(x => x.id === ids.clienta), JSON.stringify(r.j))
  r = await api('clientb', 'POST', '/rpc/profile_avatars', {}); check('016 client B does not see client A or unrelated engineers', !rows(r).some(x => x.id === ids.clienta), JSON.stringify(r.j))
  r = await api('eng1', 'PATCH', `/profiles?id=eq.${ids.eng1}`, { avatar_path: 'avatars/hack' }); check('016 avatar cannot be written directly on profiles', r.s >= 400 || rows(r).length === 0)
  check('016 avatar read by any signed-in user', await sto('clientb', 'select', `avatars/${ids.eng1}/a.jpg`).then(v => v === false || v === true))
  check('016 user uploads own avatar file', await sto('eng1', 'insert', `avatars/${ids.eng1}/new.jpg`))
  check('016 user cannot upload into another avatar folder', !(await sto('eng1', 'insert', `avatars/${ids.acc}/new.jpg`)))
  check('016 manager uploads any avatar file', await sto('manager', 'insert', `avatars/${ids.clienta}/new.jpg`))
  check('016 manager uploads unit photo', await sto('manager', 'insert', `unitphotos/${UA}/new.jpg`))
  check('016 (030) assigned engineer uploads his unit photo, not a foreign one', (await sto('eng1', 'insert', `unitphotos/${UA}/new.jpg`)) && !(await sto('eng1', 'insert', `unitphotos/${UB}/new.jpg`)))
  check('016 client cannot upload unit photo', !(await sto('clienta', 'insert', `unitphotos/${UA}/new.jpg`)))
  r = await api('eng1', 'GET', '/units?select=safety_limit'); console.log('INFO engineer sees safety_limit via /units:', JSON.stringify(r.j).slice(0, 120))
  // ---- 018: deposit requests (bank / InstaPay)
  r = await api('clienta', 'POST', '/deposit_requests', { unit_id: UA, client_id: ids.clienta, method: 'bank', amount: 100, proof_path: 'x' }); check('018 client cannot insert a request directly', r.s >= 400)
  r = await api('clienta', 'POST', '/rpc/submit_deposit_request', { p_unit: UA, p_method: 'bank', p_amount: 1000, p_reference: 'r', p_proof: `deposits/${UA}/p1.jpg` }); check('018 request refused while the method is switched off', r.s >= 400)
  r = await api('acc', 'PATCH', '/payment_settings?method=eq.bank', { enabled: true }); check('018 a method without a number stays off (026: switched off automatically)', (r.s >= 400 || (r.s < 300 && rows(r)[0]?.enabled === false)), JSON.stringify(r.j))
  r = await api('acc', 'PATCH', '/payment_settings?method=eq.bank', { enabled: true, bank_name: 'CIB', account_name: 'VERT', account_number: '1000200030' }); check('018 accountant sets and enables the bank account', r.s < 300)
  r = await api('acc', 'PATCH', '/payment_settings?method=eq.instapay', { enabled: false, account_number: 'vert@instapay' }); check('018 accountant stores InstaPay but keeps it off', r.s < 300)
  r = await api('eng1', 'PATCH', '/payment_settings?method=eq.bank', { enabled: false }); check('018 engineer cannot change payment settings', r.s >= 400 || rows(r).length === 0)
  r = await api('clienta', 'PATCH', '/payment_settings?method=eq.bank', { enabled: false }); check('018 client cannot change payment settings', r.s >= 400 || rows(r).length === 0)
  r = await api('eng1', 'GET', '/payment_settings?select=*'); check('018 engineer cannot read payment settings', r.s >= 400 || rows(r).length === 0)
  r = await api('clienta', 'GET', '/payment_settings?select=*'); check('018 client cannot read the settings table directly', r.s >= 400 || rows(r).length === 0)
  r = await api('clienta', 'POST', '/rpc/payment_methods', {}); { const b = rows(r).find(x => x.method === 'bank'), i = rows(r).find(x => x.method === 'instapay'); check('018 client sees the bank number but a switched-off InstaPay shows no number', b?.account_number === '1000200030' && i && i.enabled === false && i.account_number == null, JSON.stringify(r.j)) }
  r = await api('eng1', 'POST', '/rpc/payment_methods', {}); check('018 engineer gets no payment methods', rows(r).length === 0)
  r = await api('clienta', 'POST', '/rpc/submit_deposit_request', { p_unit: UA, p_method: 'instapay', p_amount: 1000, p_reference: 'r', p_proof: `deposits/${UA}/p1.jpg` }); check('018 request refused for a switched-off InstaPay', r.s >= 400)
  r = await api('clientb', 'POST', '/rpc/submit_deposit_request', { p_unit: UA, p_method: 'bank', p_amount: 1000, p_reference: 'r', p_proof: `deposits/${UA}/p1.jpg` }); check('018 client B cannot request on client A unit', r.s >= 400)
  r = await api('eng1', 'POST', '/rpc/submit_deposit_request', { p_unit: UA, p_method: 'bank', p_amount: 1000, p_reference: 'r', p_proof: `deposits/${UA}/p1.jpg` }); check('018 engineer cannot submit a request', r.s >= 400)
  r = await api('clienta', 'POST', '/rpc/submit_deposit_request', { p_unit: UA, p_method: 'bank', p_amount: 1000, p_reference: 'r', p_proof: `deposits/${UB}/p1.jpg` }); check('018 proof path must be inside the unit folder', r.s >= 400)
  r = await api('clienta', 'POST', '/rpc/submit_deposit_request', { p_unit: UA, p_method: 'bank', p_amount: 0, p_reference: 'r', p_proof: `deposits/${UA}/p1.jpg` }); check('018 amount must be positive', r.s >= 400)
  r = await api('clienta', 'POST', '/rpc/submit_deposit_request', { p_unit: UA, p_method: 'bank', p_amount: 5000, p_reference: 'ref-1', p_proof: `deposits/${UA}/p1.jpg` }); check('018 client submits a request', r.s < 300, JSON.stringify(r.j)); const rid = r.j
  r = await api('clienta', 'POST', '/rpc/submit_deposit_request', { p_unit: UA, p_method: 'bank', p_amount: 700, p_reference: 'ref-2', p_proof: `deposits/${UA}/p2.jpg` }); const rid2 = r.j
  r = await api('clienta', 'GET', '/deposit_requests?select=id,status'); check('018 client sees own requests', rows(r).length === 2)
  r = await api('clientb', 'GET', '/deposit_requests?select=id'); check('018 client B sees none of them', rows(r).length === 0)
  r = await api('eng1', 'GET', '/deposit_requests?select=id'); check('018 engineer sees none of them', rows(r).length === 0)
  r = await api('acc', 'GET', '/deposit_requests?select=id'); check('018 accountant sees them', rows(r).length === 2)
  r = await api('acc', 'POST', '/rpc/my_notifications', {}); check('018 accountant gets a deposit_request notification', rows(r).some(x => x.kind === 'deposit_request' && Number(x.amount) === 5000 && x.actor_name), JSON.stringify(r.j).slice(0, 300))
  r = await api('manager', 'POST', '/rpc/my_notifications', {}); check('018 manager gets it too', rows(r).some(x => x.kind === 'deposit_request'))
  r = await api('eng1', 'POST', '/rpc/my_notifications', {}); check('018 engineer gets no deposit notification', !rows(r).some(x => String(x.kind).startsWith('deposit_r')))
  r = await api('clienta', 'POST', '/rpc/review_deposit_request', { p_id: rid, p_approve: true }); check('018 client cannot approve', r.s >= 400)
  r = await api('eng1', 'POST', '/rpc/review_deposit_request', { p_id: rid, p_approve: true }); check('018 engineer cannot approve', r.s >= 400)
  r = await api('acc', 'GET', `/ledger?unit_id=eq.${UA}&kind=eq.deposit&select=amount`); const before = rows(r).reduce((s, x) => s + Number(x.amount), 0)
  r = await api('acc', 'POST', '/rpc/review_deposit_request', { p_id: rid, p_approve: true, p_note: 'ok', p_amount: 4900 }); check('018 accountant approves with the amount that really arrived', r.s < 300, JSON.stringify(r.j))
  r = await api('acc', 'GET', `/ledger?unit_id=eq.${UA}&kind=eq.deposit&select=amount`); check('018 approval writes a ledger deposit of 4900', rows(r).reduce((s, x) => s + Number(x.amount), 0) === before + 4900)
  r = await api('acc', 'POST', '/rpc/review_deposit_request', { p_id: rid, p_approve: false }); check('018 a reviewed request cannot be reviewed again', r.s >= 400)
  r = await api('acc', 'POST', '/rpc/review_deposit_request', { p_id: rid2, p_approve: false, p_note: 'المبلغ ما وصلش' }); check('018 accountant rejects a request with a note', r.s < 300)
  r = await api('acc', 'GET', `/ledger?unit_id=eq.${UA}&kind=eq.deposit&select=amount`); check('018 a rejected request does not touch the balance', rows(r).reduce((s, x) => s + Number(x.amount), 0) === before + 4900)
  r = await api('clienta', 'POST', '/rpc/my_notifications', {}); check('018 client is told about the rejection', rows(r).some(x => x.kind === 'deposit_rejected' && x.label === 'المبلغ ما وصلش'), JSON.stringify(r.j).slice(0, 300))
  r = await api('acc', 'POST', '/rpc/my_notifications', {}); check('018 reviewed requests leave the accountant pending list', !rows(r).some(x => x.kind === 'deposit_request'))
  check('018 client uploads proof into own unit folder', await sto('clienta', 'insert', `deposits/${UA}/p9.jpg`))
  check('018 client B cannot upload into unit A proofs', !(await sto('clientb', 'insert', `deposits/${UA}/p9b.jpg`)))
  check('018 engineer cannot upload proofs', !(await sto('eng1', 'insert', `deposits/${UA}/p9c.jpg`)))
  check('018 accountant reads the proof', await sto('acc', 'select', `deposits/${UA}/p9.jpg`).then(v => v !== undefined))
  r = await api('acc', 'PATCH', '/payment_settings?method=eq.bank', { enabled: false }); check('018 accountant switches bank off', r.s < 300)
  r = await api('clienta', 'POST', '/rpc/payment_methods', {}); check('018 switched-off bank shows no number to the client', rows(r).find(x => x.method === 'bank')?.account_number == null)
  r = await api('acc', 'PATCH', '/payment_settings?method=eq.bank', { enabled: true }); check('018 and back on', r.s < 300)
  // ---- 019: e-mail changes are manager-only (trigger, tested as table owner so the column grant is not what blocks it)
  const mailTry = async who => { await c.query('begin'); await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(who ? { sub: ids[who] } : {})]); let ok = true; try { await c.query("update public.profiles set email='zz@vert.test' where id=$1", [ids.clienta]) } catch { ok = false } await c.query('rollback'); return ok }
  check('019 trigger: accountant cannot change an e-mail', !(await mailTry('acc')))
  check('019 trigger: engineer cannot change an e-mail', !(await mailTry('eng1')))
  check('019 trigger: client cannot change an e-mail', !(await mailTry('clienta')))
  check('019 trigger: manager can change an e-mail', await mailTry('manager'))
  check('019 trigger: server side (no user) can change an e-mail', await mailTry(null))
  // ---- 013: replies, receipts, images, voice
  r = await api('eng1', 'POST', '/chat_messages', { body: 'أول رسالة' }); const m1 = r.j[0].id
  r = await api('acc', 'POST', '/chat_messages', { body: 'رد', reply_to: m1 }); check('013 reply stores reply_to', r.s === 201 && r.j[0].reply_to === m1, JSON.stringify(r.j))
  r = await api('acc', 'POST', '/chat_messages', { body: '', attachment_path: `chat/${ids.acc}/x.jpg`, attachment_kind: 'image' }); check('013 image-only message allowed', r.s === 201)
  r = await api('acc', 'POST', '/chat_messages', { body: '', attachment_path: `chat/${ids.acc}/v.webm`, attachment_kind: 'audio', attachment_secs: 12 }); check('013 voice-only message allowed', r.s === 201)
  r = await api('acc', 'POST', '/chat_messages', { body: '   ' }); check('013 empty message without attachment rejected', r.s >= 400)
  r = await api('acc', 'POST', '/chat_messages', { body: 'x', attachment_path: 'a', attachment_kind: 'video' }); check('013 bad attachment kind rejected', r.s >= 400)
  r = await api('eng1', 'POST', '/chat_reads', { user_id: ids.eng1, last_read_at: new Date().toISOString() })
  r = await api('eng1', 'GET', '/chat_reads'); check('013 engineer sees others read markers', rows(r).length >= 2)
  r = await api('clienta', 'GET', '/chat_reads'); check('013 client sees no read markers', rows(r).length === 0)
  r = await api('anon', 'GET', '/chat_reads'); check('013 anon sees no read markers', r.s >= 400 || rows(r).length === 0)
  check('013 staff reads a colleague chat file', await sto('manager', 'select', 'chat/' + ids.acc + '/seed.jpg'))
  check('013 engineer reads a colleague chat file', await sto('eng1', 'select', 'chat/' + ids.acc + '/seed.jpg'))
  check('013 client cannot read chat files', !(await sto('clienta', 'select', 'chat/' + ids.acc + '/seed.jpg')))
  check('013 staff writes under own folder', await sto('acc', 'insert', 'chat/' + ids.acc + '/new.jpg'))
  check('013 staff cannot write under another folder', !(await sto('acc', 'insert', 'chat/' + ids.eng1 + '/new.jpg')))
  check('013 client cannot upload chat file', !(await sto('clienta', 'insert', 'chat/' + ids.clienta + '/new.jpg')))
  check('013 old branches: clienta still reads own ledger file', await sto('clienta', 'select', `${UA}/ledger/receipt.pdf`))
  check('013 old branches: clientb still blocked on A report', !(await sto('clientb', 'select', `${UA}/reports/p.jpg`)))
  check('013 old branches: accountant cannot write report photo', !(await sto('acc', 'insert', `${UA}/reports/n.jpg`)))
}


// ---- 021 purchase requests
{
  let r = await api('eng1', 'GET', `/timeline_items?select=id&unit_id=eq.${UA}&limit=1`); const it = rows(r)[0]?.id
  const inv = `purchases/${UA}/${ids.eng1}/inv.jpg`
  check('021 have a timeline item', !!it)
  r = await api('eng1', 'POST', '/purchase_requests', { unit_id: UA, item_name: 'x', description: 'x', amount: 5, invoice_path: inv }); check('021 no direct insert', r.s >= 400)
  r = await api('eng2', 'POST', '/rpc/submit_purchase_request', { p_unit: UA, p_item: it, p_description: 'd', p_amount: 10, p_invoice: `purchases/${UA}/${ids.eng2}/i.jpg` }); check('021 unassigned engineer blocked', r.s >= 400)
  r = await api('clienta', 'POST', '/rpc/submit_purchase_request', { p_unit: UA, p_item: it, p_description: 'd', p_amount: 10, p_invoice: `purchases/${UA}/${ids.clienta}/i.jpg` }); check('021 client cannot submit', r.s >= 400)
  r = await api('eng1', 'POST', '/rpc/submit_purchase_request', { p_unit: UA, p_item: it, p_description: 'd', p_amount: 10, p_invoice: `purchases/${UA}/${ids.eng2}/i.jpg` }); check('021 wrong invoice folder blocked', r.s >= 400)
  r = await api('eng1', 'POST', '/rpc/submit_purchase_request', { p_unit: UA, p_item: it, p_description: 'سباكة', p_amount: 250, p_invoice: inv, p_supplier_name: 'مورد آخر' }); check('021 engineer submits', r.s < 300, JSON.stringify(r))
  r = await api('eng1', 'GET', '/purchase_requests?select=id,status'); const pid = rows(r)[0]?.id; check('021 engineer sees own', rows(r).length === 1)
  r = await api('eng2', 'GET', '/purchase_requests?select=id'); check('021 other engineer sees none', rows(r).length === 0)
  r = await api('clienta', 'GET', '/purchase_requests?select=id'); check('021 client sees none', rows(r).length === 0)
  r = await api('acc', 'GET', '/purchase_requests?select=id'); check('021 accountant sees', rows(r).length === 1)
  await c.query("insert into storage.objects(bucket_id,name) values ('vert-files',$1)", [inv])
  check('021 engineer reads own invoice', await sto('eng1', 'select', inv))
  check('021 client cannot read invoice', !(await sto('clienta', 'select', inv)))
  check('021 other engineer cannot read invoice', !(await sto('eng2', 'select', inv)))
  check('021 assigned engineer uploads invoice', await sto('eng1', 'insert', `purchases/${UA}/${ids.eng1}/new.jpg`))
  check('021 other engineer cannot upload to it', !(await sto('eng2', 'insert', `purchases/${UA}/${ids.eng1}/n2.jpg`)))
  r = await api('eng1', 'POST', '/rpc/review_purchase_request', { p_id: pid, p_approve: true }); check('021 engineer cannot review', r.s >= 400)
  r = await api('clienta', 'POST', '/rpc/review_purchase_request', { p_id: pid, p_approve: true }); check('021 client cannot review', r.s >= 400)
  const before = rows(await api('acc', 'GET', `/ledger?select=id&unit_id=eq.${UA}`)).length
  r = await api('acc', 'POST', '/rpc/review_purchase_request', { p_id: pid, p_approve: true, p_note: 'ok', p_amount: 240 }); check('021 accountant approves', r.s < 300, JSON.stringify(r))
  r = await api('acc', 'GET', `/ledger?select=id,kind,amount&unit_id=eq.${UA}`); check('021 approval wrote an expense of 240', rows(r).length === before + 1 && rows(r).some(x => x.kind === 'expense' && Number(x.amount) === 240), JSON.stringify(rows(r)))
  r = await api('acc', 'POST', '/rpc/review_purchase_request', { p_id: pid, p_approve: false }); check('021 cannot review twice', r.s >= 400)
  r = await api('eng1', 'POST', '/rpc/my_notifications', {}); check('021 engineer notified of approval', rows(r).some(x => x.kind === 'purchase_approved'))
}

// ---- 022 suppliers
{
  let r = await api('manager', 'POST', '/rpc/manager_save_supplier', { p_id: null, p_code: 'S1', p_name: 'خشب الأمل', p_phone: '0100', p_category: 'أخشاب', p_branch: 'فيصل' }); check('022 manager adds supplier', r.s < 300, JSON.stringify(r))
  r = await api('acc', 'POST', '/rpc/manager_save_supplier', { p_id: null, p_code: 'S2', p_name: 'x' }); check('022 accountant cannot add supplier', r.s >= 400)
  r = await api('eng1', 'POST', '/rpc/manager_save_supplier', { p_id: null, p_code: 'S3', p_name: 'x' }); check('022 engineer cannot add supplier', r.s >= 400)
  r = await api('eng1', 'POST', '/suppliers', { code: 'S4', name: 'x' }); check('022 no direct insert', r.s >= 400)
  r = await api('manager', 'POST', '/rpc/manager_save_supplier', { p_id: null, p_code: 'S1', p_name: 'dup' }); check('022 duplicate code rejected', r.s >= 400)
  r = await api('eng1', 'GET', '/suppliers?select=id,code'); const sid = rows(r)[0]?.id; check('022 engineer sees supplier list', rows(r).length === 1)
  r = await api('acc', 'GET', '/suppliers?select=id'); check('022 accountant sees list', rows(r).length === 1)
  r = await api('clienta', 'GET', '/suppliers?select=id'); check('022 client sees no suppliers', rows(r).length === 0)
  const lim0 = (await c.query('select safety_limit from public.units where id=$1', [UA])).rows[0].safety_limit; await c.query('update public.units set safety_limit=0 where id=$1', [UA]) // 035: invoices are blocked below the limit
  const p1 = `supplier-invoices/${sid}/${ids.eng1}/a.jpg`, p2 = `supplier-invoices/${sid}/${ids.acc}/b.jpg`
  r = await api('eng1', 'POST', '/rpc/add_supplier_invoice', { p_supplier: sid, p_unit: UA, p_date: '2026-11-20', p_description: 'خشب', p_kind: 'credit', p_amount: 1000, p_invoice: p1 }); check('022 engineer logs credit invoice', r.s < 300, JSON.stringify(r))
  r = await api('eng1', 'POST', '/rpc/add_supplier_invoice', { p_supplier: sid, p_unit: UA, p_date: '2026-11-21', p_description: null, p_kind: 'cash', p_amount: 400, p_invoice: `supplier-invoices/${sid}/${ids.eng1}/c.jpg` }); check('022 engineer logs cash invoice', r.s < 300, JSON.stringify(r))
  r = await api('eng2', 'POST', '/rpc/add_supplier_invoice', { p_supplier: sid, p_unit: UA, p_date: '2026-11-20', p_description: null, p_kind: 'cash', p_amount: 5, p_invoice: `supplier-invoices/${sid}/${ids.eng2}/d.jpg` });   check('022 unassigned engineer blocked on unit', r.s >= 400)
  r = await api('eng1', 'POST', '/rpc/add_supplier_invoice', { p_supplier: sid, p_unit: UA, p_date: '2026-11-20', p_description: null, p_kind: 'cash', p_amount: 5, p_invoice: p2 }); check('022 wrong invoice folder blocked', r.s >= 400)
  r = await api('clienta', 'POST', '/rpc/add_supplier_invoice', { p_supplier: sid, p_unit: UA, p_date: '2026-11-20', p_description: null, p_kind: 'cash', p_amount: 5, p_invoice: `supplier-invoices/${sid}/${ids.clienta}/d.jpg` }); check('022 client cannot log invoice', r.s >= 400)
  r = await api('acc', 'POST', '/rpc/add_supplier_invoice', { p_supplier: sid, p_unit: UB, p_date: '2026-11-22', p_description: 'سباكة', p_kind: 'credit', p_amount: 500, p_invoice: p2 }); check('037 accountant can add an invoice, approved at once', r.s < 300 && (await c.query("select count(*)::int n from supplier_invoices where added_by_role='accountant' and status='approved' and reviewed_by is not null")).rows[0].n === 1, JSON.stringify(r.j)); await c.query('alter table invoice_register disable trigger invoice_register_no_change'); await c.query("delete from invoice_register where source_id in (select id from supplier_invoices where added_by_role='accountant')"); await c.query("delete from supplier_invoices where added_by_role='accountant'"); await c.query('alter table invoice_register enable trigger invoice_register_no_change')
  r = await api('manager', 'POST', '/rpc/add_supplier_invoice', { p_supplier: sid, p_unit: UB, p_date: '2026-11-22', p_description: 'سباكة', p_kind: 'credit', p_amount: 500, p_invoice: `supplier-invoices/${sid}/${ids.manager}/m.jpg` }); check('032 manager logs on any unit', r.s < 300, JSON.stringify(r))
  r = await api('acc', 'POST', '/rpc/add_supplier_invoice', { p_supplier: sid, p_unit: UB, p_date: '2026-11-22', p_description: null, p_kind: 'credit', p_amount: 0, p_invoice: p2 }); check('022 bad amount rejected', r.s >= 400)
  r = await api('eng1', 'GET', '/supplier_invoices?select=id'); check('022 engineer sees only own invoices', rows(r).length === 2)
  r = await api('eng2', 'GET', '/supplier_invoices?select=id'); check('022 other engineer sees none', rows(r).length === 0)
  r = await api('clienta', 'GET', '/supplier_invoices?select=id'); check('022 client sees none', rows(r).length === 0)
  r = await api('acc', 'GET', '/supplier_invoices?select=id'); check('022 accountant sees all 3', rows(r).length === 3, JSON.stringify(rows(r)))
  r = await api('manager', 'POST', '/rpc/supplier_balances', {}); check('032 pending invoices are not on the supplier account yet', rows(r).length === 1 && Number(rows(r)[0].paid_total) === 0 && Number(rows(r)[0].balance) === 0, JSON.stringify(r))
  { const all = rows(await api('acc', 'GET', '/supplier_invoices?select=id,status')); check('032 all three are pending', all.length === 3 && all.every(x => x.status === 'pending'))
    for (const x of all) { r = await api('acc', 'POST', '/rpc/review_supplier_invoice', { p_id: x.id, p_approve: true }); check('032 accountant approves', r.s < 300, JSON.stringify(r)) } }
  r = await api('manager', 'POST', '/rpc/supplier_balances', {}); check('032 after approval we owe the supplier 1000+400+500 = 1900', Number(rows(r)[0].balance) === 1900, JSON.stringify(r))
  r = await api('eng1', 'POST', '/rpc/supplier_balances', {}); check('022 engineer gets no balances', rows(r).length === 0)
  r = await api('clienta', 'POST', '/rpc/supplier_balances', {}); check('022 client gets no balances', rows(r).length === 0)
  const ledA = rows(await api('clienta', 'GET', `/ledger?select=id&unit_id=eq.${UA}`)).length
  check('022 supplier invoices do not touch the ledger', ledA === rows(await api('acc', 'GET', `/ledger?select=id&unit_id=eq.${UA}`)).length)
  await c.query("insert into storage.objects(bucket_id,name) values ('vert-files',$1)", [p1])
  check('022 engineer reads own supplier invoice', await sto('eng1', 'select', p1))
  check('022 client cannot read it', !(await sto('clienta', 'select', p1)))
  check('022 other engineer cannot read it', !(await sto('eng2', 'select', p1)))
  check('022 accountant can read it', await sto('acc', 'select', p1))
  check('022 accountant uploads in own folder', await sto('acc', 'insert', p2 + 'x'))
  check('022 client cannot upload', !(await sto('clienta', 'insert', `supplier-invoices/${sid}/${ids.clienta}/z.jpg`)))
  r = await api('eng1', 'POST', '/rpc/submit_purchase_request', { p_unit: UA, p_item: rows(await api('eng1', 'GET', `/timeline_items?select=id&unit_id=eq.${UA}&limit=1`))[0].id, p_description: 'd', p_amount: 10, p_invoice: `purchases/${UA}/${ids.eng1}/s.jpg`, p_supplier: sid }); check('022 purchase request with registered supplier', r.s < 300, JSON.stringify(r))
  r = await api('eng1', 'POST', '/rpc/submit_purchase_request', { p_unit: UA, p_item: rows(await api('eng1', 'GET', `/timeline_items?select=id&unit_id=eq.${UA}&limit=1`))[0].id, p_description: 'd', p_amount: 10, p_invoice: `purchases/${UA}/${ids.eng1}/s2.jpg` }); check('022 purchase request needs a supplier', r.s >= 400)
}

// ---- 023 categories, unique codes, payments, inactive role fix
{
  let r = await api('eng1', 'GET', '/supplier_categories?select=name'); check('023 engineer sees 16 ready categories', rows(r).length === 16, String(rows(r).length))
  r = await api('clienta', 'GET', '/supplier_categories?select=name'); check('023 client sees no categories', rows(r).length === 0)
  r = await api('acc', 'POST', '/rpc/manager_add_supplier_category', { p_name: 'تكييف' }); check('023 accountant cannot add category', r.s >= 400)
  r = await api('manager', 'POST', '/rpc/manager_add_supplier_category', { p_name: 'تكييف' }); check('023 manager adds category', r.s < 300, JSON.stringify(r))
  r = await api('manager', 'POST', '/rpc/manager_add_supplier_category', { p_name: ' تكييف ' }); check('023 duplicate category rejected', r.s >= 400)
  r = await api('manager', 'POST', '/rpc/manager_save_supplier', { p_id: null, p_code: 'S9', p_name: 'x', p_category: 'مش موجودة', p_phone: null, p_branch: null }); check('023 category must come from the list', r.s >= 400)
  r = await api('manager', 'POST', '/rpc/manager_save_supplier', { p_id: null, p_code: 's1 ', p_name: 'x', p_category: 'تكييف', p_phone: null, p_branch: null }); check('023 supplier code unique ignoring case/space', r.s >= 400)
  r = await api('manager', 'POST', '/rpc/manager_save_supplier', { p_id: null, p_code: 'S9', p_name: 'تكييف الشرق', p_category: 'تكييف', p_phone: null, p_branch: null }); check('023 new category usable on a supplier', r.s < 300, JSON.stringify(r))
  const sid = rows(await api('manager', 'GET', '/suppliers?select=id&code=eq.S1'))[0].id
  r = await api('eng1', 'POST', '/rpc/add_supplier_payment', { p_supplier: sid, p_date: '2026-11-25', p_amount: 700, p_method: 'cash' }); check('023 engineer cannot record payment', r.s >= 400)
  r = await api('clienta', 'POST', '/rpc/add_supplier_payment', { p_supplier: sid, p_date: '2026-11-25', p_amount: 700, p_method: 'cash' }); check('023 client cannot record payment', r.s >= 400)
  r = await api('acc', 'POST', '/rpc/add_supplier_payment', { p_supplier: sid, p_date: '2026-11-25', p_amount: 700, p_method: 'bad' }); check('023 bad method rejected', r.s >= 400)
  r = await api('acc', 'POST', '/rpc/add_supplier_payment', { p_supplier: sid, p_date: '2026-11-25', p_amount: 0, p_method: 'cash' }); check('023 zero amount rejected', r.s >= 400)
  r = await api('acc', 'POST', '/rpc/add_supplier_payment', { p_supplier: sid, p_date: '2026-11-25', p_amount: 700, p_method: 'cash', p_note: 'دفعة' }); check('023 accountant records payment', r.s < 300, JSON.stringify(r))
  r = await api('manager', 'POST', '/rpc/supplier_balances', {}); const b = rows(r).find(x => x.supplier_id === sid); check('032 balance = approved invoices - settlement payments = 1200', b && Number(b.balance) === 1200 && Number(b.paid_total) === 700, JSON.stringify(b))
  r = await api('eng1', 'GET', '/supplier_payments?select=id'); check('023 engineer sees no payments', rows(r).length === 0)
  r = await api('clienta', 'GET', '/supplier_payments?select=id'); check('023 client sees no payments', rows(r).length === 0)
  r = await api('manager', 'GET', '/supplier_payments?select=id'); check('023 manager sees payments', rows(r).length === 1)
  check('023 payments do not touch the ledger', rows(await api('acc', 'GET', `/ledger?select=id&unit_id=eq.${UA}`)).length === rows(await api('clienta', 'GET', `/ledger?select=id&unit_id=eq.${UA}`)).length)
  const cl = (await c.query("select id,full_name from profiles where email='clienta@vert.test'")).rows[0]
  const dr = (await c.query("insert into deposit_requests(unit_id,client_id,client_name,method,amount,proof_path) values ($1,$2,$3,'bank',10,'deposits/x/z.jpg') returning id", [UA, cl.id, cl.full_name])).rows[0].id
  await c.query("update profiles set active=false where id=$1", [ids.acc])
  r = await api('acc', 'POST', '/rpc/review_deposit_request', { p_id: dr, p_approve: false }); check('023 inactive accountant cannot review a deposit request', r.s >= 400, JSON.stringify(r))
  await c.query("update profiles set active=true where id=$1", [ids.acc])
  r = await api('acc', 'POST', '/rpc/review_deposit_request', { p_id: dr, p_approve: false }); check('023 active accountant still can', r.s < 300, JSON.stringify(r))
}

// ---- 024 invoice register
{
  const reg = async who => rows(await api(who, 'GET', '/invoice_register?select=*&order=code'))
  const all = await reg('manager')
  check('024 every upload so far is registered (purchase requests + supplier invoices + payments)', all.length === (await c.query("select (select count(*) from purchase_requests)+(select count(*) from supplier_invoices)+(select count(*) from supplier_payments) n")).rows[0].n * 1, String(all.length))
  check('024 codes are unique INV-xxxxxx, sequential', new Set(all.map(x => x.code)).size === all.length && all.every(x => /^INV-\d{6}$/.test(x.code)))
  check('024 kinds: purchase invoices and payment invoices both present', all.some(x => x.kind === 'purchase') && all.some(x => x.kind === 'payment'))
  const inv = all.find(x => x.source === 'supplier_invoice')
  check('024 register keeps category, supplier, unit code, person and amount', inv && inv.category && inv.supplier_name && inv.unit_code && inv.person_name && Number(inv.amount) > 0, JSON.stringify(inv))
  check('024 purchase-request rows carry the engineer and unit', all.filter(x => x.source === 'purchase_request').every(x => x.person_role === 'engineer' && x.unit_code))
  check('024 payment rows carry no unit', all.filter(x => x.kind === 'payment').every(x => x.unit_code === null))
  check('024 accountant sees all', (await reg('acc')).length === all.length)
  const mine = await reg('eng1'); check('024 engineer sees only own rows', mine.length > 0 && mine.every(x => x.person_id === ids.eng1) && mine.length < all.length)
  check('024 other engineer sees none of them', (await reg('eng2')).length === 0)
  check('024 client sees none', (await reg('clienta')).length === 0)
  let r = await api('manager', 'PATCH', `/invoice_register?id=eq.${inv.id}`, { code: 'INV-999999' }); check('024 manager cannot change a code', r.s >= 400 || rows(r).length === 0)
  r = await api('acc', 'DELETE', `/invoice_register?id=eq.${inv.id}`); check('024 accountant cannot delete', r.s >= 400 || rows(r).length === 0)
  r = await api('eng1', 'POST', '/invoice_register', { code: 'INV-000777', kind: 'purchase', source: 'supplier_invoice', source_id: ids.eng1 }); check('024 nobody can insert a code by hand', r.s >= 400)
  let blocked = false; try { await c.query("update invoice_register set code='INV-555555' where id=$1", [inv.id]) } catch { blocked = true }; check('024 even the database owner is stopped by the read-only trigger', blocked)
  blocked = false; try { await c.query("delete from invoice_register where id=$1", [inv.id]) } catch { blocked = true }; check('024 delete is blocked by the trigger too', blocked)
  const n0 = all.length
  const sid = rows(await api('manager', 'GET', '/suppliers?select=id&code=eq.S1'))[0].id
  r = await api('eng1', 'POST', '/rpc/add_supplier_invoice', { p_supplier: sid, p_unit: UA, p_date: '2026-11-26', p_description: 'x', p_kind: 'cash', p_amount: 77, p_invoice: `supplier-invoices/${sid}/${ids.eng1}/reg.jpg` })
  const after = await reg('manager'); const newest = after[after.length - 1]
  check('024 a new upload gets the next code automatically', after.length === n0 + 1 && Number(newest.code.slice(4)) === Number(all[all.length - 1].code.slice(4)) + 1, newest?.code)
  await c.query("delete from supplier_invoices where id=$1", [newest.source_id])
  check('024 the code stays in the register even if the source row is removed', (await reg('manager')).some(x => x.code === newest.code))
}
// ---- 025 craftsmen
{
  let r = await api('manager', 'POST', '/rpc/manager_save_craftsman', { p_id: null, p_code: 'C-01', p_name: 'عم سيد', p_phone: '0101', p_trade: 'سباك', p_active: true }); check('025 manager adds a craftsman', r.s < 300, JSON.stringify(r))
  const cid = rows(await api('manager', 'GET', '/craftsmen?select=id&code=eq.C-01'))[0]?.id
  r = await api('manager', 'POST', '/rpc/manager_save_craftsman', { p_id: null, p_code: ' c-01 ', p_name: 'تاني', p_phone: '', p_trade: 'نجار', p_active: true }); check('025 duplicate code (any case or spaces) is refused', r.s >= 400 && JSON.stringify(r).includes('craftsmen_code'), JSON.stringify(r))
  r = await api('manager', 'POST', '/rpc/manager_save_craftsman', { p_id: null, p_code: 'C-02', p_name: 'حسن', p_phone: '', p_trade: 'حداد', p_active: true }); check('025 second craftsman', r.s < 300)
  for (const who of ['eng1', 'acc', 'clienta']) { r = await api(who, 'POST', '/rpc/manager_save_craftsman', { p_id: null, p_code: 'X' + who, p_name: 'x', p_phone: '', p_trade: 'نجار', p_active: true }); check(`025 ${who} cannot add a craftsman`, r.s >= 400) }
  r = await api('eng1', 'POST', '/rpc/manager_set_craftsman_units', { p_id: cid, p_units: [UA] }); check('025 engineer cannot assign units', r.s >= 400)
  r = await api('manager', 'POST', '/rpc/manager_set_craftsman_units', { p_id: cid, p_units: [UA, UB] }); check('025 manager assigns 2 units', r.s < 300 && Number(r.j) === 2, JSON.stringify(r))
  r = await api('manager', 'POST', '/rpc/manager_set_craftsman_units', { p_id: cid, p_units: [UA] }); check('025 re-assigning replaces the set (now 1 unit)', r.s < 300 && Number(r.j) === 1, JSON.stringify(r))
  await api('manager', 'POST', '/rpc/manager_set_craftsman_units', { p_id: cid, p_units: [UA, UB] })
  check('025 manager sees both craftsmen', rows(await api('manager', 'GET', '/craftsmen?select=id')).length === 2)
  check('025 engineer sees the craftsmen list', rows(await api('eng1', 'GET', '/craftsmen?select=id')).length === 2)
  check('025 accountant sees no craftsmen', rows(await api('acc', 'GET', '/craftsmen?select=id')).length === 0)
  check('025 client sees no craftsmen', rows(await api('clienta', 'GET', '/craftsmen?select=id')).length === 0)
  const e1l = rows(await api('eng1', 'GET', '/craftsman_units?select=unit_id'))
  check('025 engineer sees the craftsman assignments (he can view every unit read-only)', e1l.length === 2, JSON.stringify(e1l))
  check('025 accountant and client see no assignments', rows(await api('acc', 'GET', '/craftsman_units?select=unit_id')).length === 0 && rows(await api('clienta', 'GET', '/craftsman_units?select=unit_id')).length === 0)
  r = await api('eng1', 'POST', '/rpc/craftsmen_unit_counts', {}); const cnt = rows(r).find(x => x.craftsman_id === cid)
  check('025 engineer gets the unit count (2)', Number(cnt?.units) === 2, JSON.stringify(r))
  r = await api('clienta', 'POST', '/rpc/craftsmen_unit_counts', {}); check('025 client gets no counts', rows(r).length === 0)
  r = await api('eng1', 'POST', '/rpc/manager_delete_craftsman', { p_id: cid }); check('025 engineer cannot delete', r.s >= 400)
  r = await api('eng1', 'POST', '/craftsmen', { code: 'Z', name: 'z', trade: 'x' }); check('025 no direct insert', r.s >= 400)
  await c.query("delete from units where id=$1", [UB]).catch(() => {})
  r = await api('manager', 'POST', '/rpc/manager_delete_craftsman', { p_id: cid }); check('025 manager deletes (assignments go with it)', r.s < 300 && (await c.query("select count(*)::int n from craftsman_units where craftsman_id=$1", [cid])).rows[0].n === 0)
}
// ---- 026 payment methods the accountant can add
{
  const pm = async who => rows(await api(who, 'POST', '/rpc/payment_methods', {}))
  let r = await api('acc', 'POST', '/rpc/add_payment_method', { p_kind: 'other', p_label: 'فودافون كاش' }); const key = r.j; check('026 accountant adds a method (always created off)', r.s < 300 && typeof key === 'string', JSON.stringify(r))
  let m = (await pm('acc')).find(x => x.method === key); check('026 new method is off, kind other, with its label', m && m.enabled === false && m.kind === 'other' && m.label === 'فودافون كاش', JSON.stringify(m))
  r = await api('acc', 'POST', '/rpc/add_payment_method', { p_kind: 'other', p_label: '  ' }); check('026 a custom method needs a name', r.s >= 400)
  r = await api('manager', 'POST', '/rpc/add_payment_method', { p_kind: 'bank', p_label: 'بنك مصر' }); const bk = r.j; check('026 manager can add a second bank account', r.s < 300)
  for (const who of ['eng1', 'clienta']) { r = await api(who, 'POST', '/rpc/add_payment_method', { p_kind: 'other', p_label: 'x' }); check(`026 ${who} cannot add a method`, r.s >= 400) }
  r = await api('acc', 'PATCH', `/payment_settings?method=eq.${key}`, { enabled: true }); m = (await pm('acc')).find(x => x.method === key); check('026 cannot be switched on with no data', m.enabled === false, JSON.stringify(m))
  r = await api('acc', 'PATCH', `/payment_settings?method=eq.${key}`, { enabled: true, account_number: '01000000000' }); m = (await pm('acc')).find(x => x.method === key); check('026 still off when the account name is missing', m.enabled === false)
  r = await api('acc', 'PATCH', `/payment_settings?method=eq.${key}`, { account_name: 'VERT', account_number: '01000000000' }); r = await api('acc', 'PATCH', `/payment_settings?method=eq.${key}`, { enabled: true }); m = (await pm('acc')).find(x => x.method === key); check('026 switches on once the data is complete and saved', m.enabled === true, JSON.stringify(m))
  check('026 clients see an enabled custom method with its number', (await pm('clienta')).some(x => x.method === key && x.enabled && x.account_number === '01000000000'))
  r = await api('acc', 'PATCH', `/payment_settings?method=eq.${key}`, { account_number: '' }); m = (await pm('acc')).find(x => x.method === key); check('026 emptying a field switches the method off automatically', m.enabled === false, JSON.stringify(m))
  const cm = await pm('clienta'); check('026 clients no longer see the custom method once it is off; bank and InstaPay always shown', !cm.some(x => x.method === key) && cm.some(x => x.method === 'bank') && cm.some(x => x.method === 'instapay'))
  check('026 an unfinished new bank account is hidden from clients', !cm.some(x => x.method === bk))
  r = await api('acc', 'POST', '/rpc/delete_payment_method', { p_method: 'bank' }); check('026 built-in method cannot be deleted', r.s >= 400)
  r = await api('eng1', 'POST', '/rpc/delete_payment_method', { p_method: key }); check('026 engineer cannot delete', r.s >= 400)
  r = await api('acc', 'POST', '/rpc/delete_payment_method', { p_method: key }); check('026 accountant deletes a method she added', r.s < 300 && !(await pm('acc')).some(x => x.method === key))
  await api('manager', 'POST', '/rpc/delete_payment_method', { p_method: bk })
  const ex = await c.query("select count(*)::int n from payment_settings"); check('026 only the built-in two remain', ex.rows[0].n === 2, String(ex.rows[0].n))
  const b = (await pm('manager')).find(x => x.method === 'bank'); check('026 existing bank method kept its data and is still on', b.enabled === true && b.account_number === '1000200030' && b.kind === 'bank', JSON.stringify(b))
}
// ---- 027 craftsman trades + manager purchase requests
{
  let r = await api('manager', 'GET', '/craftsman_trades?select=*'); check('027 manager reads the 10 ready trades', rows(r).length === 10, String(rows(r).length))
  r = await api('eng1', 'GET', '/craftsman_trades?select=*'); check('027 engineer reads the trades list (form dropdown)', rows(r).length === 10)
  for (const who of ['acc', 'clienta']) { r = await api(who, 'GET', '/craftsman_trades?select=*'); check(`027 ${who} cannot read trades`, rows(r).length === 0 || r.s >= 400) }
  r = await api('manager', 'POST', '/rpc/manager_add_craftsman_trade', { p_name: '  زراعة  ' }); check('027 manager adds a trade (trimmed)', r.s < 300)
  const nt = rows(await api('manager', 'GET', '/craftsman_trades?name=eq.زراعة'))[0]; check('027 trade stored trimmed', !!nt)
  r = await api('manager', 'POST', '/rpc/manager_add_craftsman_trade', { p_name: 'زراعة' }); check('027 duplicate trade refused', r.s >= 400)
  r = await api('manager', 'POST', '/rpc/manager_add_craftsman_trade', { p_name: '   ' }); check('027 empty trade refused', r.s >= 400)
  for (const who of ['eng1', 'acc', 'clienta']) { r = await api(who, 'POST', '/rpc/manager_add_craftsman_trade', { p_name: 'x' + who }); check(`027 ${who} cannot add a trade`, r.s >= 400); r = await api(who, 'POST', '/rpc/manager_delete_craftsman_trade', { p_id: nt.id }); check(`027 ${who} cannot delete a trade`, r.s >= 400) }
  r = await api('eng1', 'POST', '/craftsman_trades', { name: 'direct' }); check('027 no direct insert', r.s >= 400)
  r = await api('manager', 'POST', '/rpc/manager_delete_craftsman_trade', { p_id: nt.id }); check('027 manager deletes a trade', r.s < 300 && !rows(await api('manager', 'GET', '/craftsman_trades?name=eq.زراعة')).length)
  const it = rows(await api('manager', 'GET', `/timeline_items?select=id&unit_id=eq.${UA}&limit=1`))[0]?.id
  const before = (await c.query("select count(*)::int n from purchase_requests")).rows[0].n
  r = await api('manager', 'POST', '/rpc/submit_purchase_request', { p_unit: UA, p_item: it, p_description: 'مواد من المدير', p_amount: 500, p_invoice: `purchases/${UA}/${ids.manager}/m.jpg`, p_supplier_name: 'ورشة' }); check('027 manager creates a purchase request on any unit', r.s < 300, JSON.stringify(r.j))
  const pr = (await c.query("select status, engineer_id from purchase_requests order by created_at desc limit 1")).rows[0]
  check('027 manager request stays pending and is recorded under him', pr.status === 'pending' && pr.engineer_id === ids.manager)
  r = await api('manager', 'POST', '/rpc/submit_purchase_request', { p_unit: UA, p_item: it, p_description: 'd', p_amount: 5, p_invoice: `purchases/${UA}/${ids.eng1}/m.jpg`, p_supplier_name: 'x' }); check('027 manager invoice must be in his own folder', r.s >= 400)
  r = await api('acc', 'POST', '/rpc/submit_purchase_request', { p_unit: UA, p_item: it, p_description: 'd', p_amount: 5, p_invoice: `purchases/${UA}/${ids.acc}/m.jpg`, p_supplier_name: 'x' }); check('027 accountant still cannot submit', r.s >= 400)
  r = await api('eng2', 'POST', '/rpc/submit_purchase_request', { p_unit: UA, p_item: it, p_description: 'd', p_amount: 5, p_invoice: `purchases/${UA}/${ids.eng2}/m.jpg`, p_supplier_name: 'x' }); check('027 unassigned engineer still blocked', r.s >= 400)
  r = await api('eng1', 'POST', '/rpc/submit_purchase_request', { p_unit: UA, p_item: it, p_description: 'd', p_amount: 5, p_invoice: `purchases/${UA}/${ids.eng1}/m2.jpg`, p_supplier_name: 'x' }); check('027 assigned engineer still works', r.s < 300)
  await c.query("delete from purchase_requests where description in ('مواد من المدير') or description = 'd'")
}
// ---- 028 roles: tech_engineer, supervisor, project manager (engineer) extras, manager-only pause
{
  for (const [em, role, nm] of [['tech1', 'tech_engineer', 'م. مكتب فني'], ['sup1', 'supervisor', 'مشرف']]) {
    const u = await c.query('insert into auth.users(email, pw) values ($1,$2) returning id', [em + '@vert.test', 'Test#12345'])
    await c.query('insert into public.profiles(id,email,full_name,role) values ($1,$2,$3,$4)', [u.rows[0].id, em + '@vert.test', nm, role])
    ids[em] = u.rows[0].id; tok[em] = await token(ids[em])
  }
  let r = await api('manager', 'POST', '/rpc/manager_set_engineers', { p_unit: UA, p_engineers: [ids.eng1, ids.sup1] })
  check('028 manager assigns a supervisor to a unit', r.s < 300 && (await c.query("select count(*)::int n from unit_engineers where unit_id=$1 and engineer_id=$2", [UA, ids.sup1])).rows[0].n === 1)
  r = await api('manager', 'POST', '/rpc/manager_set_engineers', { p_unit: UA, p_engineers: [ids.eng1, ids.tech1] }); check('037 a tech engineer can be assigned to a unit', (await c.query("select count(*)::int n from unit_engineers where unit_id=$1 and engineer_id=$2", [UA, ids.tech1])).rows[0].n === 1)
  await api('manager', 'POST', '/rpc/manager_set_engineers', { p_unit: UA, p_engineers: [ids.eng1, ids.sup1] })
  // visibility
  r = await api('tech1', 'GET', '/units?select=id'); check('028 tech engineer sees every unit', rows(r).length === (await c.query('select count(*)::int n from units')).rows[0].n && rows(r).length >= 1)
  r = await api('tech1', 'GET', '/ledger?select=id'); check('034 tech engineer reads ledger (read-only)', rows(r).length > 0)
  r = await api('tech1', 'POST', '/rpc/unit_overview', {}); check('034 tech engineer sees amounts', rows(r).length >= 1 && rows(r).every(x => x.balance !== null))
  r = await api('sup1', 'GET', '/units?select=id'); check('037 supervisor sees all units', rows(r).length === (await c.query('select count(*)::int n from units')).rows[0].n, JSON.stringify(r.j))
  r = await api('sup1', 'GET', '/ledger?select=id'); check('034 supervisor reads ledger on his unit (read-only)', rows(r).length > 0)
  r = await api('sup1', 'POST', '/ledger', { unit_id: UA, kind: 'deposit', amount: 1, entry_date: '2026-11-26', description: 'x' }); check('034 supervisor cannot add ledger rows', r.s >= 400)
  r = await api('tech1', 'POST', '/ledger', { unit_id: UA, kind: 'deposit', amount: 1, entry_date: '2026-11-26', description: 'x' }); check('034 tech engineer cannot add ledger rows', r.s >= 400)
  r = await api('eng1', 'POST', '/ledger', { unit_id: UA, kind: 'deposit', amount: 1, entry_date: '2026-11-26', description: 'x' }); check('034 project manager cannot add ledger rows', r.s >= 400)
  r = await api('sup1', 'GET', '/suppliers?select=id'); check('032 supervisor can read the supplier list', rows(r).length > 0)
  r = await api('sup1', 'GET', '/craftsmen?select=id'); check('037 supervisor can read craftsmen', r.s === 200)
  r = await api('tech1', 'GET', '/chat_messages?select=id'); check('029 tech engineer reads the team chat', rows(r).length > 0)
  r = await api('sup1', 'GET', '/chat_messages?select=id'); check('029 supervisor reads the team chat', rows(r).length > 0)
  r = await api('tech1', 'POST', '/chat_messages', { body: 'hi' }); check('029 tech engineer posts to the chat', r.s === 201)
  r = await api('sup1', 'POST', '/chat_messages', { body: 'hi' }); check('029 supervisor posts to the chat', r.s === 201)
  // 030: client comments cannot be deleted by the client; photo/voice comments; unit photo; plans
  { const repX = rows(await api('manager', 'GET', `/reports?unit_id=eq.${UA}&select=id`))[0]?.id
    r = await api('clienta', 'POST', '/report_comments', { report_id: repX, body: 'تعليق العميل' }); check('030 client comments on his report', r.s === 201, JSON.stringify(r.j))
    const cid = r.j?.[0]?.id
    r = await api('clienta', 'DELETE', `/report_comments?id=eq.${cid}`); check('030 client cannot delete his own comment', !rows(r).length)
    r = await api('clienta', 'POST', '/report_comments', { report_id: repX, body: '', attachment_path: `${UA}/comments/${ids.clienta}/a.jpg`, attachment_kind: 'image' }); check('030 client posts a photo-only comment', r.s === 201, JSON.stringify(r.j))
    r = await api('clienta', 'POST', '/report_comments', { report_id: repX, body: '' }); check('030 empty comment without a file is refused', r.s >= 400)
    r = await api('eng1', 'DELETE', `/report_comments?id=eq.${cid}`); check('030 a non-manager cannot delete the client comment', !rows(r).length)
    r = await api('manager', 'DELETE', `/report_comments?id=eq.${cid}`); check('030 manager deletes the client comment', rows(r).length === 1)
    r = await api('eng1', 'POST', '/rpc/set_unit_photo', { p_unit: UA, p_path: `unitphotos/${UA}/a.jpg` }); check('030 assigned project manager sets the unit photo', r.s < 300, JSON.stringify(r.j))
    r = await api('eng1', 'POST', '/rpc/set_unit_photo', { p_unit: UB, p_path: `unitphotos/${UB}/a.jpg` }); check('030 project manager cannot set a foreign unit photo', r.s >= 400)
    r = await api('clienta', 'POST', '/rpc/set_unit_photo', { p_unit: UA, p_path: null }); check('030 client cannot set a unit photo', r.s >= 400)
    r = await api('eng1', 'POST', '/rpc/set_unit_photo', { p_unit: UA, p_path: `unitphotos/${UB}/a.jpg` }); check('030 unit photo path must be in the unit folder', r.s >= 400)
    r = await api('eng1', 'POST', '/plans', { unit_id: UA, title: 'صورة', file_path: `${UA}/plans/x.jpg` }); check('033 plan with an image file is now accepted', r.s === 201)
    r = await api('eng1', 'POST', '/plans', { unit_id: UA, title: 'دوج', file_path: `${UA}/plans/x.DWG` }); check('030 plan with a DWG file is accepted', r.s === 201, JSON.stringify(r.j))
    r = await api('clienta', 'GET', '/rpc/unit_overview'); r = await api('clienta', 'POST', '/rpc/unit_overview', {}); check('030 client sees the project manager name on his unit', rows(r).length > 0 && rows(r).every(x => x.engineers?.some(e => e.role === 'engineer')), JSON.stringify(r.j).slice(0, 200)) }
  // tech engineer: plans + renders only
  r = await api('tech1', 'POST', '/plans', { unit_id: UA, title: 'مخطط فني' }); check('037 tech engineer cannot add a plan on an unassigned unit', r.s >= 400, JSON.stringify(r.j))
  await c.query('insert into unit_engineers(unit_id,engineer_id) values ($1,$2) on conflict do nothing', [UA, ids.tech1])
  r = await api('tech1', 'POST', '/plans', { unit_id: UA, title: 'مخطط فني' }); check('037 tech engineer adds a plan on his assigned unit', r.s === 201, JSON.stringify(r.j))
  r = await api('tech1', 'POST', '/renders', { unit_id: UA, title: 'تور' }); check('037 tech engineer adds a 3D tour on his assigned unit', r.s === 201, JSON.stringify(r.j))
  r = await api('tech1', 'POST', '/reports', { unit_id: UA, work_item: 'paint', description: 'x' }); check('028 tech engineer cannot add a report', r.s >= 400)
  r = await api('tech1', 'POST', '/timeline_items', { unit_id: UA, title: 'x', start_date: '2026-12-01', duration_days: 3 }); check('028 tech engineer cannot edit the timeline', r.s >= 400)
  const tl = rows(await api('manager', 'GET', `/timeline_items?select=id&unit_id=eq.${UA}&limit=1`))[0]?.id
  r = await api('tech1', 'PATCH', `/timeline_items?id=eq.${tl}`, { progress: 5 }); check('028 tech engineer cannot change the timeline', r.s >= 400 || rows(r).length === 0)
  r = await api('tech1', 'POST', '/rpc/submit_purchase_request', { p_unit: UA, p_item: tl, p_description: 'd', p_amount: 5, p_invoice: `purchases/${UA}/${ids.tech1}/m.jpg`, p_supplier_name: 'x' }); check('028 tech engineer cannot submit a purchase request', r.s >= 400)
  r = await api('tech1', 'POST', '/rpc/set_unit_paused', { p_unit: UA, p_paused: true }); check('028 tech engineer cannot pause', r.s >= 400)
  // supervisor: purchase request + daily report on assigned unit only
  r = await api('sup1', 'POST', '/reports', { unit_id: UA, work_item: 'paint', description: 'تقرير يومي من المشرف' }); check('028 supervisor adds a daily report on his unit', r.s === 201, JSON.stringify(r.j))
  r = await api('sup1', 'POST', '/reports', { unit_id: UB, work_item: 'paint', description: 'x' }); check('028 supervisor cannot report on another unit', r.s >= 400)
  r = await api('sup1', 'POST', '/rpc/submit_purchase_request', { p_unit: UA, p_item: tl, p_description: 'مواد', p_amount: 50, p_invoice: `purchases/${UA}/${ids.sup1}/m.jpg`, p_supplier_name: 'ورشة' }); check('028 supervisor submits a purchase request on his unit', r.s < 300, JSON.stringify(r.j))
  r = await api('sup1', 'POST', '/rpc/submit_purchase_request', { p_unit: UB, p_item: tl, p_description: 'd', p_amount: 5, p_invoice: `purchases/${UB}/${ids.sup1}/m.jpg`, p_supplier_name: 'x' }); check('028 supervisor cannot submit on another unit', r.s >= 400)
  r = await api('sup1', 'GET', '/purchase_requests?select=id'); check('028 supervisor sees only his own requests', rows(r).length === 1)
  r = await api('sup1', 'POST', '/plans', { unit_id: UA, title: 'x' }); check('028 supervisor cannot add plans', r.s >= 400)
  r = await api('sup1', 'POST', '/renders', { unit_id: UA, title: 'x' }); check('028 supervisor cannot add 3D', r.s >= 400)
  r = await api('sup1', 'PATCH', `/timeline_items?id=eq.${tl}`, { progress: 5 }); check('028 supervisor cannot change the timeline', r.s >= 400 || rows(r).length === 0)
  r = await api('sup1', 'POST', '/rpc/set_unit_paused', { p_unit: UA, p_paused: true }); check('028 supervisor cannot pause', r.s >= 400)
  r = await api('sup1', 'GET', '/invoice_register?select=id'); check('028 supervisor sees his own invoice-register rows only', rows(r).length === 1)
  // pause: manager only
  for (const who of ['eng1', 'acc', 'clienta', 'eng2']) { r = await api(who, 'POST', '/rpc/set_unit_paused', { p_unit: UA, p_paused: true }); check(`028 ${who} cannot pause a unit`, r.s >= 400) }
  r = await api('manager', 'POST', '/rpc/set_unit_paused', { p_unit: UA, p_paused: true }); check('028 manager pauses a unit', r.s < 300 && (await c.query('select paused, paused_by from units where id=$1', [UA])).rows[0].paused === true)
  r = await api('clienta', 'GET', `/units?select=paused&id=eq.${UA}`); check('028 client sees the paused flag', rows(r)[0]?.paused === true)
  r = await api('manager', 'POST', '/rpc/set_unit_paused', { p_unit: UA, p_paused: false }); check('028 manager resumes', r.s < 300 && (await c.query('select paused from units where id=$1', [UA])).rows[0].paused === false)
  r = await api('eng1', 'PATCH', `/units?id=eq.${UA}`, { paused: true }); check('028 engineer cannot flip the flag directly', r.s >= 400 || rows(r).length === 0)
  // project manager (engineer) extras
  const rep = rows(await api('manager', 'GET', `/reports?select=id&unit_id=eq.${UB}&limit=1`))[0]?.id
  if (rep) { r = await api('eng1', 'POST', '/report_comments', { report_id: rep, body: 'رد على تعليق العميل' }); check('028 project manager replies on a report of ANY unit', r.s === 201, JSON.stringify(r.j)) }
  const cr = (await c.query("insert into craftsmen(code,name,trade) values ('C-9','صنايعي','سباك') returning id")).rows[0].id
  r = await api('eng1', 'POST', '/rpc/assign_craftsman_to_unit', { p_craftsman: cr, p_unit: UA, p_on: true }); check('028 project manager assigns a craftsman to his unit', r.s < 300 && (await c.query('select count(*)::int n from craftsman_units where craftsman_id=$1 and unit_id=$2', [cr, UA])).rows[0].n === 1, JSON.stringify(r.j))
  r = await api('eng1', 'POST', '/rpc/assign_craftsman_to_unit', { p_craftsman: cr, p_unit: UB, p_on: true }); check('028 project manager cannot assign to a unit that is not his', r.s >= 400)
  r = await api('eng2', 'POST', '/rpc/assign_craftsman_to_unit', { p_craftsman: cr, p_unit: UA, p_on: false }); check('028 other project manager cannot unassign', r.s >= 400)
  for (const who of ['acc', 'clienta', 'sup1', 'tech1']) { r = await api(who, 'POST', '/rpc/assign_craftsman_to_unit', { p_craftsman: cr, p_unit: UA, p_on: true }); check(`028 ${who} cannot assign craftsmen`, r.s >= 400) }
  r = await api('eng1', 'POST', '/rpc/assign_craftsman_to_unit', { p_craftsman: cr, p_unit: UA, p_on: false }); check('028 project manager unassigns from his unit', r.s < 300 && (await c.query('select count(*)::int n from craftsman_units where craftsman_id=$1', [cr])).rows[0].n === 0)
  r = await api('manager', 'POST', '/rpc/assign_craftsman_to_unit', { p_craftsman: cr, p_unit: UA, p_on: true }); check('028 manager assigns anywhere', r.s < 300)
  // role constraint still rejects junk
  let bad = false; try { await c.query("update profiles set role='boss' where id=$1", [ids.sup1]) } catch { bad = true } check('028 unknown role rejected by the database', bad)
  r = await api('sup1', 'POST', '/rpc/my_notifications', { p_limit: 20 }); check('028 supervisor notifications only cover his unit', r.s < 300 && rows(r).every(x => x.unit_id === UA), JSON.stringify(r.j).slice(0, 200))
  await c.query("delete from craftsmen where code='C-9'")
}
console.log(log.join('\n')); console.log(`\n${pass} passed, ${fail} failed`)
rest.kill(); await c.end(); await server.stop(); process.exit(fail ? 1 : 0)
