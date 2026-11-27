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
const go = async (page, hash) => { await page.goto(BASE + '#' + hash, { waitUntil: 'networkidle0' }); await page.reload({ waitUntil: 'networkidle0' }); await wait(400); if (hash === '/settings') { await page.evaluate(() => document.querySelectorAll('.set-head[aria-expanded=false]').forEach(b => b.click())); await wait(600) } }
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
import pg from 'pg'
const db = new pg.Client({ connectionString: 'postgres://postgres:pw@localhost:54329/vert' }); db.on('error', () => {}); await db.connect()
const opts16 = null
const links = p => p.$$eval('a', as => as.map(a => a.getAttribute('href')))
// manager adds two suppliers
const m = await newPage(true); await login(m, 'manager@vert.test'); await go(m, '/suppliers')
const addSup = async (code, name, phone, cat, branch) => {
  const f = await m.$$('form'); const form = f[0]; const ins = await form.$$('input')
  await ins[0].type(code); await ins[1].type(name); await ins[2].type(phone); await ins[3].type(branch); await (await form.$('select')).select(cat)
  await m.evaluate(() => document.querySelector('form button.primary').click()); await wait(2000)
}
await addSup('SUP-01', 'أبو علي للأخشاب', '01001234567', 'أخشاب', 'فرع فيصل، شارع الهرم')
await addSup('SUP-02', 'النور للكهرباء', '01227654321', 'أدوات كهرباء', 'فرع العبور')
let rows = (await db.query("select code,name,category,branch_address from suppliers order by code")).rows
check('manager created 2 suppliers with all fields', rows.length === 2 && rows[0].category === 'أخشاب' && rows[1].branch_address === 'فرع العبور', JSON.stringify(rows))
await shot(m, '60-suppliers-manager-mobile')
await addSup('sup-01 ', 'مكرر', '010', 'عدد', 'x')
check('duplicate supplier code is refused (case-insensitive) with a clear message', (await db.query("select count(*)::int n from suppliers")).rows[0].n === 2 && (await text(m)).includes('مستخدم'))
await m.reload({ waitUntil: 'networkidle0' })
// engineer: sees list, no manager form, logs invoices
const e = await newPage(true); await login(e, 'eng1@vert.test'); await go(e, '/suppliers')
let te = await text(e)
check('engineer sees suppliers, phone and branch', te.includes('أبو علي') && te.includes('01227654321') && te.includes('فرع العبور'))
check('engineer has no supplier-creation form and no balances', !te.includes('مورد جديد') && !te.includes('حساب المورد:'), te.slice(0, 200))
const logInv = async (p, supIdx, kind, amount, desc) => {
  await go(p, '/suppliers')
  const sels = await p.$$('form select'); const last = sels.length
  const form = await p.$$('form'); const fm = form[form.length - 1]
  const s = await fm.$$('select')
  const so = await s[0].$$eval('option', o => o.map(x => x.value).filter(Boolean)); await s[0].select(so[supIdx])
  const uo = await s[1].$$eval('option', o => o.map(x => x.value).filter(Boolean)); await s[1].select(uo[0])
  await s[2].select(kind)
  await (await fm.$('input[type=number]')).type(String(amount))
  if (desc) { const ti = await fm.$$('input:not([type=number]):not([type=file]):not([type=date])'); await ti[0].type(desc) }
  await (await fm.$('input[type=file]')).uploadFile('sample-photo.png')
  await p.evaluate(() => { const f = document.querySelectorAll('form'); f[f.length - 1].querySelector('button.primary').click() }); await wait(2500)
}
await logInv(e, 0, 'credit', 3000, 'ألواح خشب MDF')
await logInv(e, 0, 'cash', 500, '')
await logInv(e, 1, 'credit', 800, 'كابلات')
await shot(e, '61-supplier-invoice-engineer-mobile')
rows = (await db.query("select s.code,i.kind,i.amount,i.unit_code,i.added_by_name,i.description from supplier_invoices i join suppliers s on s.id=i.supplier_id order by i.created_at")).rows
check('3 invoices stored with unit code and engineer name', rows.length === 3 && rows.every(r => r.unit_code && r.added_by_name), JSON.stringify(rows))
const led = (await db.query("select count(*)::int n from ledger")).rows[0].n
const a = await newPage(true); await login(a, 'acc@vert.test'); await go(a, '/suppliers'); await logInv(a, 1, 'cash', 250, 'مفاتيح'); await go(a, '/suppliers')
await a.evaluate(() => [...document.querySelectorAll('.pr-card > .row button')].find(b => b.textContent.includes('عرض')).click()); await wait(500); await shot(a, '62-suppliers-accountant-mobile')
let ta = await text(a)
check('accountant sees supplier balance (minus credit only)', /3[,٬.]?000|٣[,٬.]?٠٠٠/.test(ta) && ta.includes('حساب المورد:'), ta.slice(0, 400))
const bal = (await db.query("select * from supplier_balances_dbg()").catch(() => null))
const sums = (await db.query("select s.code, -coalesce(sum(i.amount) filter (where i.kind='credit'),0) bal from suppliers s join supplier_invoices i on i.supplier_id=s.id group by s.code order by 1")).rows
check('balances: SUP-01 = -3000 (cash ignored), SUP-02 = -800', sums.length === 2 && Number(sums[0].bal) === -3000 && Number(sums[1].bal) === -800, JSON.stringify(sums))
check('ledger untouched by supplier invoices', (await db.query("select count(*)::int n from ledger")).rows[0].n === led)
const md = await newPage(false); await login(md, 'manager@vert.test'); await go(md, '/suppliers'); await shot(md, '63-suppliers-manager-desktop')
const ts = await text(md); check('manager sees both suppliers and balances', ts.includes('أبو علي') && ts.includes('النور') && ts.includes('حساب المورد:'))
// supplier page + payment
const supId = (await db.query("select id from suppliers where code='SUP-01'")).rows[0].id
await go(md, '/suppliers/' + supId)
await md.evaluate(() => { const f = document.querySelector('form'); f.querySelector('input[type=number]').focus() })
await md.type('form input[type=number]', '1200'); await md.type('form input:not([type=number]):not([type=date])', 'دفعة أولى')
await md.evaluate(() => document.querySelector('form button.primary').click()); await wait(2000)
const pay = (await db.query("select amount,method,note,payment_date from supplier_payments")).rows
check('payment recorded with date on the supplier page', pay.length === 1 && Number(pay[0].amount) === 1200 && pay[0].payment_date, JSON.stringify(pay))
await shot(md, '65-supplier-page-desktop')
const mp = await newPage(true); await login(mp, 'acc@vert.test'); await go(mp, '/suppliers/' + supId); await shot(mp, '66-supplier-page-mobile')
const tp = await text(mp); check('supplier page shows balance -1,800 = 1200 - 3000', /1[,٬.]?800|١[,٬.]?٨٠٠/.test(tp) && tp.includes('السداد'), tp.slice(0, 300))
const ep = await newPage(true); await login(ep, 'eng1@vert.test'); await go(ep, '/suppliers/' + supId); const tep = await text(ep)
check('engineer supplier page: no balance, no payments, own invoices only', !tep.includes('حساب المورد:') && !tep.includes('تسجيل سداد') && tep.includes('ألواح خشب'))
// categories in settings
await go(md, '/settings'); await shot(md, '67-settings-categories-desktop')
const catsTxt = await text(md); check('settings lists the 16 ready categories for the manager', ['أدوات سباكة', 'أجهزة منزلية', 'زجاج ومرايات', 'غير ذلك', 'سجاد وستائر'].every(x => catsTxt.includes(x)))
await md.type('form input[maxlength="60"]', 'مقاولات'); await md.evaluate(() => [...document.querySelectorAll('form')].find(f => f.querySelector('input[maxlength="60"]')).querySelector('button').click()); await wait(1500)
check('manager added a category from settings', (await db.query("select count(*)::int n from supplier_categories")).rows[0].n === 17)
const ec = await newPage(true); await login(ec, 'eng1@vert.test'); await go(ec, '/settings'); check('engineer has no categories section in settings', !(await text(ec)).includes('فئات الموردين'))
// purchase request: registered supplier option appears
await go(e, '/purchases'); const opts = await (await e.$$('form select'))[2].$$eval('option', o => o.map(x => x.textContent)); check('purchase form lists suppliers + other', opts.some(o => o.includes('أبو علي')) && opts.some(o => o.includes('مورد آخر')), JSON.stringify(opts))
await shot(e, '64-purchase-supplier-pick-mobile')
const c = await newPage(true); await login(c, 'clienta@vert.test'); await go(c, '/suppliers'); const tc = await text(c); check('client sees no suppliers', !tc.includes('أبو علي') && !(await links(c)).some(h => h && h.includes('suppliers')))
console.log(log.filter(l => l.startsWith('PAGEERROR')).join('\n')); console.log(`\n${pass} passed, ${fail} failed`)
await browser.close(); rest.kill(); await server.stop(); process.exit(fail ? 1 : 0)
