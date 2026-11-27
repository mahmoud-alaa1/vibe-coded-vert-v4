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
const sup = (await db.query("insert into suppliers(code,name,category,phone) values ('S1','مورد الخشب','خشب','01000000000') returning id")).rows[0].id
const sup2 = (await db.query("insert into suppliers(code,name,category,phone) values ('S2','مورد الكهربا','كهربا','01000000001') returning id")).rows[0].id
await db.query("insert into unit_engineers(unit_id, engineer_id) values ($1,$2) on conflict do nothing", [UA, eng1.id])
await db.query("insert into unit_engineers(unit_id, engineer_id) values ($1,$2) on conflict do nothing", [UB, eng1.id])
const bal = async u => Number((await db.query("select coalesce(sum(amount) filter (where kind='deposit'),0)-coalesce(sum(amount) filter (where kind='expense'),0) b from ledger where unit_id=$1", [u])).rows[0].b)
console.log('balances', await bal(UA), await bal(UB), (await db.query('select code,safety_limit from units')).rows)
// make UA below its limit, UB above
await db.query("update units set safety_limit = $2 where id=$1", [UA, (await bal(UA)) + 1000])
await db.query("update units set safety_limit = $2 where id=$1", [UB, (await bal(UB)) - 1000])
const e = await newPage(true); await login(e, 'eng1@vert.test'); await go(e, '/suppliers'); await wait(1200)
const fill = async (page, unit, amt) => {
  const sels = await page.$$('form select'); await sels[0].select(sup); await sels[1].select(unit)
  await page.$eval('form input[type=number]', el => el.value = ''); await page.type('form input[type=number]', amt)
  await (await page.$('.image-pick input:not([capture])')).uploadFile('sample-photo.png'); await wait(300)
  await page.click('form button.primary'); await wait(2500)
}
await fill(e, UA, '700')
let tx = await text(e)
check('below limit: invoice blocked with Arabic message, nothing saved', tx.includes('رصيد الوحدة أقل من الحد الأدنى') && Number((await db.query("select count(*) n from supplier_invoices")).rows[0].n) === 0)
await shot(e, '131-blocked-below-limit-mobile')
await e.reload({ waitUntil: 'networkidle0' }); await wait(800)
await fill(e, UB, '700')
check('unit above limit: invoice saved pending', (await db.query("select status from supplier_invoices")).rows[0]?.status === 'pending')
// manager also blocked (direct RPC as manager through db role simulation)
const mgr = await uid('mgr').catch(() => null)
const rpcErr = async (email, sql, args) => { await db.query('begin'); try { await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: (await uid(email)).id, role: 'authenticated' })]); await db.query('set local role authenticated'); await db.query(sql, args); await db.query('rollback'); return null } catch (x) { await db.query('rollback'); return x.message } }
const m = (await db.query("select email from profiles where role='manager' limit 1")).rows[0].email.replace('@vert.test', '')
const em = await rpcErr(m, "select add_supplier_invoice($1,$2,current_date,'x','credit',50,$3)", [sup, UA, `supplier-invoices/${sup}/${(await uid(m)).id}/a.jpg`])
check('manager is blocked too below the limit', !!em && em.includes('unit_below_limit'), em)
const em2 = await rpcErr(m, "select add_supplier_invoice($1,$2,current_date,'x','credit',50,$3)", [sup, UB, `supplier-invoices/${sup}/${(await uid(m)).id}/a.jpg`])
check('manager allowed above the limit', em2 === null, em2)
const inv = (await db.query("select id from supplier_invoices order by created_at limit 1")).rows[0].id
const ee = await rpcErr('eng1', "select edit_supplier_invoice($1,$2,$3,current_date,'x',10)", [inv, sup, UB])
check('non-accountant cannot edit', !!ee && ee.includes('not allowed'), ee)
// accountant edits through the UI
const a = await newPage(true); await login(a, 'acc@vert.test'); await go(a, '/suppliers/' + sup); await wait(1500)
await clickText(a, 'button', 'تعديل'); await wait(800)
await shot(a, '132-accountant-edit-form-mobile')
const ef = (await a.evaluateHandle(() => [...document.querySelectorAll('form')].find(f => f.textContent.includes('حفظ التعديل')))).asElement()
const num = await ef.$('input[type=number]'); await ef.evaluate(f => { const i = f.querySelector('input[type=number]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ''); i.dispatchEvent(new Event('input', { bubbles: true })) }); await num.type('650')
const sel2 = await ef.$$('select'); await sel2[0].select(sup2)
await clickText(a, 'button', 'حفظ التعديل'); await wait(2000)
console.log('DBG', (await a.evaluate(() => [...document.querySelectorAll('.alert,.error')].map(x=>x.textContent).join('|'))), await ef.evaluate(f=>f.querySelector('input[type=number]').value))
const r = (await db.query("select amount, supplier_id, edited_by, status from supplier_invoices where id=$1", [inv])).rows[0]
check('edit saved: amount 650, supplier changed, still pending, edited_by set', Number(r.amount) === 650 && r.supplier_id === sup2 && r.status === 'pending' && !!r.edited_by, JSON.stringify(r))
const lg = (await db.query("select old_values, new_values from supplier_invoice_edits where invoice_id=$1", [inv])).rows
check('edit logged with old and new values', lg.length === 1 && Number(lg[0].old_values.amount) === 700 && Number(lg[0].new_values.amount) === 650)
const rg = (await db.query("select amount, supplier_id from invoice_register where source_id=$1", [inv])).rows[0]
check('invoice register follows the edit', Number(rg.amount) === 650 && rg.supplier_id === sup2)
await go(a, '/suppliers/' + sup2); await wait(1500); tx = await text(a)
check('edited tag shown', tx.includes('اتعدلت بواسطة المحاسب'))
await shot(a, '133-edited-invoice-mobile')
// edit to unit below limit refused
const e3 = await rpcErr('acc', "select edit_supplier_invoice($1,$2,$3,current_date,'x',10)", [inv, sup, UA])
check('edit moving to a unit below its limit is refused', !!e3 && e3.includes('unit_below_limit'), e3)
// approve then edit refused
await db.query("update supplier_invoices set status='approved' where id=$1", [inv])
const e4 = await rpcErr('acc', "select edit_supplier_invoice($1,$2,$3,current_date,'x',10)", [inv, sup, UB])
check('approved invoice cannot be edited', !!e4 && e4.includes('already reviewed'), e4)
console.log(`${pass} passed, ${fail} failed`); await browser.close(); app.close(); rest.kill(); await server.stop()
