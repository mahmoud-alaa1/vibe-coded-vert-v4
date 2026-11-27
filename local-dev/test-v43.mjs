// End-to-end UI test against the local stack (real Postgres RLS + PostgREST). Saves screenshots to ./shots
import { start } from './db.mjs'
import { startRest } from './rest.mjs'
import { startServer } from './server.mjs'
import puppeteer from 'puppeteer-core'
import fs from 'fs'

const server = await start(); const rest = startRest(); const app = startServer()
await new Promise(r => setTimeout(r, 2500))
const BASE = 'http://localhost:54340/'
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--lang=ar', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })
let pass = 0, fail = 0; const log = []
const check = (n, ok, info = '') => { ok ? pass++ : fail++; const l = `${ok ? 'PASS' : 'FAIL'}  ${n} ${ok ? '' : info}`; log.push(l); console.log(l) }
const wait = ms => new Promise(r => setTimeout(r, ms))
const UA = '00000000-0000-0000-0000-0000000000a1', UB = '00000000-0000-0000-0000-0000000000b1'

async function newPage(mobile = false) {
  const ctx = await browser.createBrowserContext(); const page = await ctx.newPage()
  await page.setViewport(mobile ? { width: 390, height: 800, isMobile: true, deviceScaleFactor: 2 } : { width: 1200, height: 800 })
  page.on('pageerror', e => log.push('PAGEERROR ' + e.message))
  return page
}
const text = page => page.evaluate(() => document.body.innerText)
async function login(page, email, pw = 'Test#12345') {
  await page.goto(BASE + '#/login', { waitUntil: 'networkidle0' })
  await page.type('input[type=email]', email); await page.type('input[type=password]', pw)
  await Promise.all([page.click('button.primary'), wait(1500)]); await page.waitForNetworkIdle({ idleTime: 500 })
}
const shot = async (page, name) => {
  const vp = page.viewport(); const h = await page.evaluate(() => Math.min(2400, Math.max(700, document.documentElement.scrollHeight)))
  await page.setViewport({ ...vp, height: h }); await wait(250)
  await page.screenshot({ path: `shots/${name}.png` }); await page.setViewport(vp)
}
const db = new pg.Client({ connectionString: 'postgres://postgres:pw@localhost:54329/vert' }); db.on('error', () => {}); await db.connect()
const uid = async e => (await db.query('select id,full_name from profiles where email=$1', [e + '@vert.test'])).rows[0]
const go = async (page, hash) => { await page.goto(BASE + '#' + hash, { waitUntil: 'networkidle0' }); await page.reload({ waitUntil: 'networkidle0' }); await wait(600) }
import pg from 'pg'
const clickText = async (page, sel, txt) => { const h = await page.evaluateHandle((sel, txt) => [...document.querySelectorAll(sel)].find(x => x.textContent.trim().includes(txt)), sel, txt); await h.asElement().click() }
const navs = page => page.$$eval('nav.topnav a', a => a.map(x => x.textContent.trim()))

await db.query("update payment_settings set enabled=true, bank_name='CIB', account_name='VERT', account_number='1000200030' where method='bank'")
const cl = await uid('clienta'); const unitA = UA
const engs = (await db.query('select engineer_id from unit_engineers where unit_id=$1', [unitA])).rows.map(r => r.engineer_id)
console.log('assigned to A', engs.length)
await db.query("update profiles set role='supervisor' where email='eng2@vert.test'")
await db.query("insert into unit_engineers(unit_id,engineer_id) values ($1,$2) on conflict do nothing", [unitA, await uid('eng2').then(x => x.id)])
const rep = (await db.query("insert into reports(unit_id,work_item,description,author_name) values ($1,'other','تقرير','م. كريم') returning id", [unitA])).rows[0].id
const plan = (await db.query("insert into plans(unit_id,title) values ($1,'مخطط الدور الأول') returning id", [unitA])).rows[0].id
const ren = (await db.query("insert into renders(unit_id,title) values ($1,'واجهة') returning id", [unitA])).rows[0].id
const as = async (email, sql, args = [], commit = false) => { await db.query('begin'); try { await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: (await uid(email)).id, role: 'authenticated' })]); await db.query('set local role authenticated'); const r = await db.query(sql, args); await db.query(commit ? 'commit' : 'rollback'); await db.query("select set_config('request.jwt.claims','{}',false)"); return { rows: r.rows } } catch (x) { await db.query('rollback'); await db.query("select set_config('request.jwt.claims','{}',false)"); return { err: x.message, rows: [] } } }
let tx = ""; let r = await as('clienta', "insert into report_reactions(report_id,value) values ($1,'like')", [rep], true); check('client can react to a report', !r.err, JSON.stringify(r))
r = await as('clienta', "insert into media_reactions(plan_id,value) values ($1,'dislike')", [plan], true); check('client can react to a plan', !r.err, JSON.stringify(r))
r = await as('clienta', "insert into media_reactions(render_id,value) values ($1,'like')", [ren], true); check('client can react to a render', !r.err, JSON.stringify(r))
r = await as('clienta', "insert into media_comments(plan_id,body) values ($1,'ممكن نغير اللون؟')", [plan], true); check('client can comment on a plan', !r.err, JSON.stringify(r))
r = await as('clienta', "insert into report_comments(report_id,body) values ($1,'تمام')", [rep], true); check('client can comment on a report', !r.err, JSON.stringify(r))
const kinds = async e => (await as(e, "select kind, actor_name, label from my_notifications(100)")).rows.map(x => x.kind)
const want = ['report_reaction','plan_reaction','render_reaction','plan_comment','report_comment']
for (const [e, expect] of [['manager', true], ['eng1', true], ['eng2', true], ['acc', false], ['clientb', false], ['clienta', false]]) {
  const k = await kinds(e); const got = want.every(w => k.includes(w))
  if (e === 'eng1' && !engs.includes((await uid('eng1')).id)) { console.log('eng1 not assigned to A, skipped'); continue }
  check(`${e} ${expect ? 'gets' : 'does NOT get'} the client feedback notifications`, expect ? got : !want.slice(0, 4).some(w => k.includes(w)), JSON.stringify(k))
}
const mk = (await as('manager', "select actor_name, label from my_notifications(100) where kind='report_reaction'")).rows[0]
check('notification carries the client name and like', mk?.actor_name?.includes('أحمد') && mk?.label === 'like', JSON.stringify(mk))
// unassigned supervisor/engineer on unit B must not get B's client feedback
await db.query('delete from unit_engineers where unit_id=$1 and engineer_id=$2', [UB, (await uid('eng2')).id])
const UBr = (await db.query("insert into reports(unit_id,work_item,description) values ($1,'other','x') returning id", [UB])).rows[0].id
await as('clientb', "insert into report_reactions(report_id,value) values ($1,'like')", [UBr], true)
const e2 = (await as('eng2', "select unit_id from my_notifications(100) where kind='report_reaction'")).rows.map(x => x.unit_id)
check('supervisor not assigned to unit B does not get its feedback', !e2.includes(UB), JSON.stringify(e2))
// switching a reaction bumps the time
await db.query("update report_reactions set created_at=now()-interval '2 days' where report_id=$1", [rep]); await as('clienta', "update report_reactions set value='dislike' where report_id=$1", [rep], true)
const age = (await db.query("select now()-created_at as a from report_reactions where report_id=$1", [rep])).rows[0].a; check('changing a reaction refreshes its time', !age.days, JSON.stringify(age))
// deposit UI
const c = await newPage(true); await login(c, 'clienta@vert.test'); await wait(1000)
await go(c, '/unit/' + unitA + '/account'); await wait(1200)
await clickText(c, 'button', 'إيداع'); await wait(500); await clickText(c, 'button', 'CIB').catch(() => {}); await wait(300)
if (!(await text(c)).includes('صورة التحويل')) { const bs = await c.$$eval('.dep-methods button', b => b.map(x => x.textContent)); console.log('methods', bs); await c.click('.dep-methods button'); await wait(400) }
tx = await text(c); check('deposit form shows the receipt-required warning before attaching', tx.includes('لازم تضيف إيصال التحويل'), tx.slice(0, 400))
await c.type('input[type=number]', '500')
await c.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.includes('إرسال للمحاسب')).click()); await wait(700)
tx = await text(c); const cnt0 = (await db.query('select count(*)::int n from deposit_requests')).rows[0].n
check('submitting without a receipt is blocked with the message', tx.includes('لازم تضيف إيصال التحويل') && cnt0 === 0, String(cnt0)); await shot(c, '150-deposit-receipt-warning')
// attach, warning goes, submit works
const inp = await c.$('input[type=file]'); await inp.uploadFile('sample-photo.png'); await wait(800)
tx = await text(c); check('warning disappears after attaching a receipt', !tx.includes('لازم تضيف إيصال التحويل'), tx.slice(0, 300))
await c.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.includes('إرسال للمحاسب')).click()); await wait(2500)
check('deposit with receipt is accepted', (await db.query('select count(*)::int n from deposit_requests')).rows[0].n === 1)
// notifications UI as manager and PM
const m = await newPage(true); await login(m, 'manager@vert.test'); await wait(1200)
await m.click('button.bell'); await wait(900); tx = await text(m)
check('manager bell shows client reaction and comment', tx.includes('عمل 👍') && tx.includes('تعليق جديد من أحمد'), tx.slice(0, 500)); await shot(m, '151-manager-notifications')
const e = await newPage(true); await login(e, 'eng1@vert.test'); await wait(1200); await e.click('button.bell'); await wait(900); tx = await text(e)
check('project manager bell shows client feedback', tx.includes('أحمد') && (tx.includes('👍') || tx.includes('👎')), tx.slice(0, 400)); await shot(e, '152-pm-notifications')
console.log(`\n${pass} passed, ${fail} failed`); console.log(log.filter(l => l.startsWith('PAGEERROR')).join('\n'))
await browser.close(); app.close(); rest.kill(); await server.stop(); process.exit(fail ? 1 : 0)
