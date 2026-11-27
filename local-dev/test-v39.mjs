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
const eng1 = await uid('eng1'), acc = await uid('acc')
await db.query("insert into timeline_items(unit_id,title,sort) values ($1,'أعمال الكهرباء',1)", [UA])
const m = await newPage(true); await login(m, 'manager@vert.test'); await go(m, '/settings'); await wait(1000)
await clickText(m, 'button.set-head', 'بيانات الاختيار'); await wait(500)
let tx = await text(m)
check('settings has "بيانات الاختيار" with trades list and items list', tx.includes('بيانات الاختيار') && tx.includes('البنود') && tx.includes('سباك'), tx.slice(0, 200))
const secSel = '[data-section="select-data"]'
const sec = await m.$(secSel)
const inputs = await sec.$$('input'); await inputs[inputs.length - 1].type('سباكة وتأسيس'); await clickText(m, secSel + ' button', 'إضافة بند'); await wait(1200)
check('new item saved in the list', (await db.query("select count(*)::int n from timeline_item_names where name='سباكة وتأسيس'")).rows[0].n === 1)
const seedSql = fs.readFileSync('../supabase/migrations/036_timeline_item_names.sql', 'utf8').match(/insert into public\.timeline_item_names[\s\S]*?on conflict do nothing;/)[0]
await db.query(seedSql)
check('migration seed copies existing timeline titles into the list (and is repeatable)', (await db.query("select count(*)::int n from timeline_item_names where name='أعمال الكهرباء'")).rows[0].n === 1)
const inp2 = await (await m.$(secSel)).$$('input'); await inp2[inp2.length - 1].type('سباكة وتأسيس'); await clickText(m, secSel + ' button', 'إضافة بند'); await wait(1200)
tx = await text(m); check('duplicate item refused with Arabic message', tx.includes('البند ده موجود بالفعل'))
const inp3 = await (await m.$(secSel)).$$('input'); await inp3[inp3.length - 1].type('x'); await inp3[inp3.length - 1].click({ clickCount: 3 }); await inp3[inp3.length - 1].press('Backspace')
// new trade
const inp4 = await (await m.$(secSel)).$$('input'); await inp4[0].type('مبيض محارة'); await clickText(m, secSel + ' button', 'إضافة فئة'); await wait(1200)
check('new trade added', (await db.query("select count(*)::int n from craftsman_trades where name='مبيض محارة'")).rows[0].n === 1)
await shot(m, '139-settings-selection-data')
// timeline editor uses a select
await go(m, '/manager/timeline/' + UA); await wait(1200)
await clickText(m, 'button', 'إضافة بند'); await wait(600)
const opts = await m.$$eval('form select:first-of-type option', o => o.map(x => x.textContent))
check('timeline item field is a list of the saved items', opts.includes('سباكة وتأسيس') && !(await m.$('form input[type=text]:not([type=date])')) , opts.join('|'))
await shot(m, '140-timeline-item-picker')
await m.select('form select', 'سباكة وتأسيس'); await m.type('form input[type=date]', '2026-12-01'); await m.type('form input[type=number]', '5'); await clickText(m, 'form button', 'حفظ'); await wait(1500)
check('timeline item saved from the picker', (await db.query("select count(*)::int n from timeline_items where title='سباكة وتأسيس'")).rows[0].n === 1)
// engineer can read, cannot add
const rpcErr = async (email, sql, args) => { await db.query('begin'); try { await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: (await uid(email)).id, role: 'authenticated' })]); await db.query('set local role authenticated'); await db.query(sql, args); await db.query('rollback'); return null } catch (x) { await db.query('rollback'); return x.message } }
check('engineer cannot add an item name', (await rpcErr('eng1', "select manager_add_item_name('x')", [])) ?.includes('not allowed'))
check('engineer can read the list', (await rpcErr('eng1', 'select * from timeline_item_names', [])) === null)
const cl = (await rpcErr('clienta', 'select 1/(case when count(*)=0 then 1 else 0 end) from timeline_item_names', [])) === null ? 0 : 1
check('client sees no items', cl === 0, String(cl))
// delete item
await m.close(); const m2 = await newPage(true); await login(m2, 'manager@vert.test'); await go(m2, '/settings'); await wait(800); await clickText(m2, 'button.set-head', 'بيانات الاختيار'); await wait(500)
await m2.evaluate(() => { const li = [...document.querySelectorAll('[data-section="select-data"] .cat-chip')].find(x => x.textContent.includes('سباكة وتأسيس')); li.querySelector('button').click() }); await wait(1200)
check('item removed from the list, timeline row kept', (await db.query("select count(*)::int n from timeline_item_names where name='سباكة وتأسيس'")).rows[0].n === 0 && (await db.query("select count(*)::int n from timeline_items where title='سباكة وتأسيس'")).rows[0].n === 1)
console.log(`${pass} passed, ${fail} failed`); await browser.close(); app.close(); rest.kill(); await server.stop()
