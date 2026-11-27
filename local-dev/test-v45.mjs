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

let tx = ''
const U = async e => (await uid(e)).id
const as = async (email, sql, args = []) => { await db.query('begin'); try { await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: await U(email), role: 'authenticated' })]); await db.query('set local role authenticated'); const r = await db.query(sql, args); await db.query('commit'); await db.query("select set_config('request.jwt.claims','{}',false)"); return { rows: r.rows } } catch (x) { await db.query('rollback'); await db.query("select set_config('request.jwt.claims','{}',false)"); return { err: x.message, rows: [] } } }
await db.query("create schema if not exists net; create table if not exists net.sent(id serial, body jsonb, headers jsonb); create or replace function net.http_post(url text, headers jsonb default '{}', body jsonb default '{}') returns bigint language sql as $$ insert into net.sent(body, headers) values (body, headers) returning id::bigint $$")
await db.query("delete from push_config; insert into push_config(id,url,secret) values (1,'https://x.invalid/push','s3cret')")
await db.query("update profiles set role='supervisor' where email='eng2@vert.test'")
await db.query("insert into unit_engineers(unit_id,engineer_id) values ($1,$2) on conflict do nothing", [UA, await U('eng2')])
await db.query("insert into unit_engineers(unit_id,engineer_id) values ($1,$2) on conflict do nothing", [UA, await U('eng1')])
const ids = { mgr: await U('manager'), e1: await U('eng1'), e2: await U('eng2'), acc: await U('acc'), ca: await U('clienta'), cb: await U('clientb') }
const last = async () => { const r = (await db.query('select body, headers from net.sent order by id desc limit 1')).rows[0]; return r }
const count = async () => (await db.query('select count(*)::int n from net.sent')).rows[0].n
const set = a => [...a].sort().join(',')
const has = (b, ...who) => set(b.users) === set(who)
let n0 = await count()
let r = await as('acc', "insert into chat_messages(body) values ('أهلا بالجميع')"); let L = await last()
check('chat message pushes to the other staff, not the author, not clients', !r.err && L.body.users.includes(ids.mgr) && L.body.users.includes(ids.e1) && L.body.users.includes(ids.e2) && !L.body.users.includes(ids.acc) && !L.body.users.includes(ids.ca) && L.body.url === '#/chat' && L.body.body.includes('أهلا'), JSON.stringify(L))
check('push carries the shared secret header', L.headers['x-push-secret'] === 's3cret')
const rep = (await db.query("insert into reports(unit_id,work_item,description,author_name) values ($1,'other','x','م. كريم') returning id", [UA])).rows[0].id
L = await last(); check('new report pushes to manager, assigned PM/supervisor and the unit client', L.body.users.includes(ids.ca) && L.body.users.includes(ids.mgr) && L.body.users.includes(ids.e2) && !L.body.users.includes(ids.cb) && !L.body.users.includes(ids.acc), JSON.stringify(L.body))
n0 = await count(); r = await as('clienta', "insert into report_reactions(report_id,value) values ($1,'like')", [rep]); L = await last()
check('client reaction pushes to manager + assigned PM/supervisor only', (await count()) === n0 + 1 && L.body.users.includes(ids.mgr) && L.body.users.includes(ids.e1) && !L.body.users.includes(ids.ca) && !L.body.users.includes(ids.acc) && L.body.body.includes('👍'), JSON.stringify(L.body))
n0 = await count(); await as('eng1', "insert into report_reactions(report_id,value) values ($1,'like')", [rep]); check('a staff reaction sends no push', (await count()) === n0)
r = await as('clienta', "insert into report_comments(report_id,body) values ($1,'تمام')", [rep]); L = await last()
check('client report comment pushes to the team', !L.body.users.includes(ids.ca) && L.body.users.includes(ids.mgr) && L.body.users.includes(ids.e1), JSON.stringify(L.body))
const plan = (await db.query("insert into plans(unit_id,title) values ($1,'مخطط') returning id", [UA])).rows[0].id
await as('clienta', "insert into media_comments(plan_id,body) values ($1,'؟')", [plan]); L = await last()
check('client plan comment pushes with the plans link', L.body.url === `#/unit/${UA}/plans` && L.body.users.includes(ids.mgr), JSON.stringify(L.body))
await db.query("update payment_settings set enabled=true, bank_name='CIB', account_name='V', account_number='1000200030' where method='bank'")
r = await as('clienta', "select submit_deposit_request($1::uuid,'bank',500,'r','deposits/'||$1::text||'/y.jpg')", [UA]); console.log('DEP', r.err); L = await last()
check('deposit request pushes to manager and accountant only', has(L.body, ids.mgr, ids.acc), JSON.stringify(L.body))
await db.query("update profiles set role='client' where false")
// register_push
r = await as('clienta', "select register_push('https://push.example/endpoint-aaaaaaaaaaaaaaaa','pk','au')"); check('client can register a device', !r.err, r.err)
r = await as('eng1', "select register_push('https://push.example/endpoint-aaaaaaaaaaaaaaaa','pk2','au2')"); check('same device registered by another user moves to him', !r.err && (await db.query("select user_id from push_subscriptions where endpoint like '%endpoint-aaaa%'")).rows.length === 1 && (await db.query("select user_id from push_subscriptions where endpoint like '%endpoint-aaaa%'")).rows[0].user_id === ids.e1, r.err)
r = await as('clienta', "select * from push_subscriptions"); check('a user cannot read others subscriptions', r.rows.length === 0, JSON.stringify(r.rows))
r = await as('manager', "select * from push_config"); check('push_config is not readable through the API role', !!r.err, JSON.stringify(r))
r = await as('manager', "select push_notify(array[$1::uuid],'a','b','c')", [ids.mgr]); check('push_notify cannot be called by users', !!r.err, JSON.stringify(r))
r = await as('manager', "select register_push('x','y','z')"); check('bad subscription rejected', !!r.err)
// failures never block
await db.query("drop function net.http_post(text, jsonb, jsonb)")
r = await as('acc', "insert into chat_messages(body) values ('بدون خدمة الإشعارات')"); check('chat still saves when the push service is down', !r.err, r.err)
// UI: manifest, service worker, menu on iPhone-like browser
const p = await newPage(true); await p.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1')
await login(p, 'manager@vert.test'); await wait(1500)
const hasManifest = await p.evaluate(() => !!document.querySelector('link[rel=manifest]') && !!document.querySelector('link[rel=apple-touch-icon]'))
check('page links the manifest and the iPhone icon', hasManifest)
const sw = await p.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return !!r })
check('service worker registers', sw)
const man = await p.evaluate(async () => (await (await fetch('manifest.webmanifest')).json()).display); check('manifest is standalone', man === 'standalone')
await p.click('button.gear'); await wait(600); tx = await text(p)
check('menu shows the phone-notifications button', tx.includes('إشعارات الموبايل') && (await p.$('.switch.off')) !== null, tx.slice(0, 200))
tx = await text(p); var tx0 = tx; await shot(p, '161-push-toggle-off'); await clickText(p, '.menu button', 'إشعارات الموبايل'); await wait(600); tx = await text(p)
check('no permanent helper text under the toggle before tapping', !tx0.includes('إضافة إلى الشاشة الرئيسية'))
check('on iPhone (not installed) it explains how to add to the home screen', tx.includes('إضافة إلى الشاشة الرئيسية'), tx.slice(0, 400)); await shot(p, '160-push-iphone-install-hint')

// ON state: stub a granted permission and an existing subscription so the real component renders ON
const q = await newPage(true)
await q.evaluateOnNewDocument(() => {
  Object.defineProperty(Notification, 'permission', { get: () => 'granted' })
  const fake = { pushManager: { getSubscription: async () => ({ endpoint: 'https://push.example/x' }) } }
  const orig = navigator.serviceWorker.getRegistration.bind(navigator.serviceWorker)
  navigator.serviceWorker.getRegistration = async () => fake
})
await login(q, 'manager@vert.test'); await wait(1200); await q.click('button.gear'); await wait(700)
check('toggle shows ON when notifications are enabled', (await q.$('.switch.on')) !== null && (await q.$eval('.switch', e => e.innerText)).includes('ON'))
check('label stays on one line', (await q.$eval('.push-toggle > span', e => e.getClientRects().length === 1 && e.getBoundingClientRect().height < 32)))
console.log('MENU', JSON.stringify(await q.$eval('.menu', e => { const r = e.getBoundingClientRect(); return [r.left, r.right, r.width, innerWidth, document.documentElement.scrollWidth] })))
check('switch is small', (await q.$eval('.switch', e => e.getBoundingClientRect().width <= 50)))
await shot(q, '162-push-toggle-on')
console.log(`\n${pass} passed, ${fail} failed`); console.log(log.filter(l => l.startsWith('PAGEERROR')).join('\n'))
await browser.close(); app.close(); rest.kill(); await server.stop(); process.exit(fail ? 1 : 0)
