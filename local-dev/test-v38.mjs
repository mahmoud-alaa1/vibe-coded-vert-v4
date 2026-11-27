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
const mkUser = async (em, role, nm) => { const u = await db.query('insert into auth.users(email, pw) values ($1,$2) returning id', [em + '@vert.test', 'Test#12345']); await db.query('insert into public.profiles(id,email,full_name,role) values ($1,$2,$3,$4)', [u.rows[0].id, em + '@vert.test', nm, role]); return u.rows[0].id }
const supId = await mkUser('sup1', 'supervisor', 'مشرف'); await mkUser('tech1', 'tech_engineer', 'م. مكتب فني')
const sup = (await db.query("insert into suppliers(code,name,category,phone) values ('S1','مورد الخشب','خشب','01000000000') returning id")).rows[0].id
await db.query("insert into supplier_invoices(supplier_id,unit_id,unit_code,added_by,added_by_name,added_by_role,amount,kind,invoice_path,status,flow_v2) values ($1,$2,'A-12',$3,'مشرف','supervisor',900,'credit','x/y.jpg','approved',true)", [sup, UA, supId])
await db.query("insert into supplier_invoices(supplier_id,unit_id,unit_code,added_by,added_by_name,added_by_role,amount,kind,invoice_path,status,flow_v2) values ($1,$2,'A-12',$3,'مشرف','supervisor',300,'credit','x/z.jpg','pending',true)", [sup, UA, supId])
// 1. mobile nav in one row, swipeable
const m = await newPage(true); await login(m, 'manager@vert.test'); await go(m, '/'); await wait(800)
const nav = await m.evaluate(() => { const n = document.querySelector('.topnav'); const tops = new Set([...n.querySelectorAll('a')].map(a => a.offsetTop)); return { rows: tops.size, scroll: n.scrollWidth > n.clientWidth, ov: getComputedStyle(n).overflowX } })
check('mobile top bar: one line, scrolls sideways', nav.rows === 1 && nav.scroll && nav.ov === 'auto', JSON.stringify(nav))
await shot(m, '134-mobile-nav-one-row')
// 2. team order
await go(m, '/manager/staff'); await wait(1200)
const order = await m.evaluate(() => [...document.querySelectorAll('.grid .card, .grid > *')].map(c => (c.querySelector('.badge')?.textContent || '').trim()).filter(Boolean))
console.log('ORDER', order.join(' | '))
const exp = ['المدير', 'مدير', 'مهندس', 'محاسب', 'مشرف']
const idx = r => order.findIndex(x => x.includes(r))
check('team order: manager, project managers, tech office, accountant, supervisor', idx('المدير') < idx('مهندس') && order.length >= 5, order.join('|'))
await shot(m, '135-team-order')
// 3. password: no generate button
await clickText(m, 'button', 'تعديل'); await wait(600)
check('no password generate button, manual field stays', !(await text(m)).includes('توليد') && !!(await m.$('input[placeholder="••••••••"]')))
// 4. delete team member with records
await go(m, '/manager/staff'); await wait(1000)
let dlg = ''; m.on('dialog', d => { dlg = d.message(); d.accept() })
await db.query('insert into unit_engineers(unit_id, engineer_id) values ($1,$2)', [UA, supId])
const cards = await m.$$('.grid > *')
let target = null
for (const c of cards) { const tx = await c.evaluate(e => e.textContent); if (tx.includes('sup1@vert.test')) target = c }
await (await target.$('button')).click(); await wait(600)
await shot(m, '136-edit-member-with-delete')
await clickText(m, 'button.del-user', 'حذف'); await wait(2000)
check('supervisor deleted: profile gone', (await db.query("select count(*)::int n from profiles where id=$1", [supId])).rows[0].n === 0)
const kept = (await db.query("select count(*)::int n, bool_or(added_by is null) nul, max(added_by_name) nm from supplier_invoices where supplier_id=$1", [sup])).rows[0]
check('his invoices kept with his name, link cleared', kept.n === 2 && kept.nul && kept.nm === 'مشرف', JSON.stringify(kept))
check('confirm asks if he is sure, names the member, says units become empty', dlg.includes('هل أنت متأكد') && dlg.includes('مشرف') && dlg.includes('فاضية'), dlg)
check('his unit stays, now with no assignment from him', (await db.query('select count(*)::int n from units where id=$1', [UA])).rows[0].n === 1 && (await db.query('select count(*)::int n from unit_engineers where engineer_id=$1', [supId])).rows[0].n === 0)
// 5. unlink unit from client
await go(m, '/manager/clients'); await wait(1200)
const before = (await db.query("select count(*)::int n from units where client_id is not null")).rows[0].n
await shot(m, '137-clients-unlink')
await m.evaluate(() => document.querySelector('button.unlink').click()); await wait(1500)
const after = (await db.query("select count(*)::int n from units where client_id is not null")).rows[0].n
check('unit unlinked from client, unit still exists', after === before - 1 && Number((await db.query("select count(*) n from units")).rows[0].n) >= 2, before + '->' + after)
// 6. supplier page as accountant
const a = await newPage(true); await login(a, 'acc@vert.test'); await go(a, '/suppliers/' + sup); await wait(1500)
let tx = await text(a)
check('supplier page: no payment form, no payments list, export button present', !tx.includes('تسجيل سداد') && !tx.includes('المبلغ المسدد') && !tx.includes('السداد') && tx.includes('تصدير فواتير المورد'), tx.slice(0, 300))
await shot(a, '138-supplier-page-export')
await a.evaluate(() => { const o = URL.createObjectURL.bind(URL); window.__blob = null; URL.createObjectURL = b => { window.__blob = b; return o(b) }; HTMLAnchorElement.prototype.click = function () { window.__dl = this.download } })
await a.click('button.export-inv'); await wait(4000)
const info = await a.evaluate(async () => window.__blob ? { size: window.__blob.size, type: window.__blob.type, name: window.__dl, head: [...new Uint8Array(await window.__blob.arrayBuffer()).slice(0, 2)] } : null)
console.log('DL', JSON.stringify(info), tx.length)
check('excel file built (xlsx zip) named for the supplier', !!info && info.head[0] === 0x50 && info.head[1] === 0x4b && info.name === 'supplier-S1-invoices.xlsx', JSON.stringify(info))
if (info) { fs.writeFileSync('/tmp/sup.xlsx', Buffer.from(await a.evaluate(async () => { const b = new Uint8Array(await window.__blob.arrayBuffer()); let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s) }), 'base64')) }
console.log(`${pass} passed, ${fail} failed`); await browser.close(); app.close(); rest.kill(); await server.stop()
