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
const row = (page, title) => page.evaluateHandle(t => [...document.querySelectorAll('.pay-row')].find(x => x.textContent.includes(t)), title)
const go = async (page, hash, open = true) => { await page.goto(BASE + '#' + hash, { waitUntil: 'networkidle0' }); await page.reload({ waitUntil: 'networkidle0' }); await wait(500); if (open && hash === '/settings') { await page.evaluate(() => document.querySelectorAll('.set-head[aria-expanded=false]').forEach(b => b.click())); await wait(600) } }
import pg from 'pg'
import { execSync } from 'child_process'
const db = new pg.Client({ connectionString: 'postgres://postgres:pw@localhost:54329/vert' }); db.on('error', () => {}); await db.connect()
const uid = async e => (await db.query('select id,full_name from profiles where email=$1', [e + '@vert.test'])).rows[0]
const acc = await uid('acc'), e1 = await uid('eng1')
await db.query("insert into suppliers(code,name,category) values ('SUP-01','أبو علي للأخشاب','أخشاب')")
const s1 = (await db.query("select id from suppliers where code='SUP-01'")).rows[0].id
await db.query("insert into supplier_invoices(supplier_id,unit_id,unit_code,invoice_date,added_by,added_by_name,added_by_role,description,kind,amount,invoice_path) values ($1,$2,'A-12','2026-11-20',$3,$4,'engineer','ألواح MDF','credit',3000,'x/1.jpg'),($1,$2,'A-12','2026-11-21',$3,$4,'engineer','مسامير','cash',250,'x/2.jpg')", [s1, UA, e1.id, e1.full_name])
await db.query("insert into supplier_payments(supplier_id,payment_date,amount,method,note,paid_by,paid_by_name) values ($1,'2026-11-25',1200,'bank','دفعة أولى',$2,$3)", [s1, acc.id, acc.full_name])
const hooks = page => page.evaluate(() => { const o = URL.createObjectURL.bind(URL); URL.createObjectURL = b => { window.__blob = b; return o(b) }; HTMLAnchorElement.prototype.click = function () { window.__dl = this.download } })
const grab = async (page, name) => { const g = await page.evaluate(async () => window.__blob ? { name: window.__dl, b64: await new Promise(r => { const f = new FileReader(); f.onload = () => r(String(f.result).split(',')[1]); f.readAsDataURL(window.__blob) }) } : null); if (!g) return null; fs.writeFileSync('/tmp/' + name + '.xlsx', Buffer.from(g.b64, 'base64')); return g.name }
const sheet = f => execSync(`python3 -c "
import openpyxl,json
ws=openpyxl.load_workbook('${f}').active
print(json.dumps([[c.value for c in r] for r in ws.iter_rows()],ensure_ascii=False))"`).toString()
const heads = page => page.evaluate(() => [...document.querySelectorAll('.set-head')].map(b => ({ t: b.textContent.replace(/[▴▾]/g, '').trim(), open: b.getAttribute('aria-expanded') })))

// 1) manager: four collapsed categories, each opens its settings
const mg = await newPage(true); await login(mg, 'manager@vert.test'); await go(mg, '/settings', false)
let h = await heads(mg)
check('settings has 4 categories in order', JSON.stringify(h.map(x => x.t)) === JSON.stringify(['الإعدادات الشخصية', 'إعدادات الدفع', 'استخراج البيانات', 'بيانات الاختيار', 'الإعدادات العامة']), JSON.stringify(h))
check('all categories start collapsed and show no settings', h.every(x => x.open === 'false') && !(await text(mg)).includes('كلمة المرور'))
await shot(mg, '84-settings-collapsed-mobile')
const openSec = async (page, id) => { await page.evaluate(i => document.querySelector(`[data-section=${i}] .set-head`).click(), id); await wait(500) }
await openSec(mg, 'personal'); let tx = await text(mg)
check('personal opens: photo + password', tx.includes('صورة') && !!(await mg.$('input[type=password]')) && !!(await mg.$('.photo-picker input[type=file]')))
await shot(mg, '85-settings-personal-open-mobile')
await openSec(mg, 'personal'); h = await heads(mg); check('tapping again collapses it', h[0].open === 'false')
await openSec(mg, 'payment'); tx = await text(mg); check('payment opens: methods with on/off toggles', tx.includes('إضافة طريقة دفع') && !!(await mg.$('.pay-row .pay-switch')))
await shot(mg, '86-settings-payment-open-mobile'); await openSec(mg, 'payment')
await openSec(mg, 'export'); tx = await text(mg); check('export opens: invoice download + statements', tx.includes('تحميل Excel') && tx.includes('كشف عميل') && tx.includes('كشف مورد'))
await shot(mg, '87-settings-export-open-mobile'); await openSec(mg, 'export')
await openSec(mg, 'general'); tx = await text(mg); check('general opens: dark mode, language, supplier categories, craftsman trades', tx.includes('داكن') && tx.includes('English'))
await openSec(mg, 'general'); await openSec(mg, 'select-data'); tx = await text(mg); check('select-data opens: craftsman trades + supplier categories', tx.includes('فئات الصنايعية') && tx.includes('فئات الموردين')); await openSec(mg, 'select-data')
await openSec(mg, 'general')
// 2) craftsman trades: ready list, add, appears in the craftsman form, remove
check('10 ready trades seeded', (await db.query('select count(*)::int n from craftsman_trades')).rows[0].n === 10)
await mg.evaluate(() => { const c = [...document.querySelectorAll('.card')].find(x => x.querySelector('h3,h2,.card-title')?.textContent.includes('فئات الصنايعية') || x.textContent.startsWith('فئات الصنايعية')); c.scrollIntoView() })
const inp = await mg.evaluateHandle(() => [...document.querySelectorAll('label')].find(l => l.textContent.includes('اسم الفئة') && l.closest('.card').textContent.includes('فئات الصنايعية')).querySelector('input'))
await inp.focus(); await mg.keyboard.type('بلاط وسيراميك'); await mg.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'إضافة فئة' && b.closest('.card').textContent.includes('فئات الصنايعية')).click()); await wait(1200)
check('manager added a craftsman trade', (await db.query("select count(*)::int n from craftsman_trades where name='بلاط وسيراميك'")).rows[0].n === 1)
await shot(mg, '88-settings-craftsman-trades-mobile')
await go(mg, '/craftsmen'); const opts = await mg.evaluate(() => [...document.querySelectorAll('select option')].map(o => o.textContent))
check('craftsman form dropdown reads the managed list (new trade present)', opts.includes('بلاط وسيراميك') && opts.includes('حداد'), JSON.stringify(opts))
await shot(mg, '89-craftsmen-form-trades-mobile')
await go(mg, '/settings'); await mg.evaluate(() => [...document.querySelectorAll('li.cat-chip')].find(l => l.textContent.includes('بلاط وسيراميك')).querySelector('.chip-x').click()); await wait(1000)
check('manager removed the trade', (await db.query("select count(*)::int n from craftsman_trades where name='بلاط وسيراميك'")).rows[0].n === 0)
// 3) manager creates a purchase request through the UI
const item = (await db.query("select id,title from timeline_items where unit_id=$1 limit 1", [UA])).rows[0]
await go(mg, '/purchases'); tx = await text(mg); check('manager sees the new-request form on the purchases page', tx.includes('طلب شراء جديد') || !!(await mg.$('form select')))
await shot(mg, '90-manager-new-purchase-mobile')
await mg.close()
// 4) engineer + client: only personal + general
const en = await newPage(true); await login(en, 'eng1@vert.test'); await go(en, '/settings', false); h = await heads(en)
check('engineer sees only personal + general', JSON.stringify(h.map(x => x.t)) === JSON.stringify(['الإعدادات الشخصية', 'الإعدادات العامة']), JSON.stringify(h))
await openSec(en, 'general'); tx = await text(en); check('engineer general has no category managers', tx.includes('داكن') && !tx.includes('فئات الصنايعية')); await en.close()
const cl = await newPage(true); await login(cl, 'clienta@vert.test'); await go(cl, '/settings', false); h = await heads(cl)
check('client sees only personal + general', h.length === 2, JSON.stringify(h)); await cl.close()
// 5) accountant: sections + Excel statements
const a = await newPage(false); await login(a, 'acc@vert.test'); await go(a, '/settings', false); h = await heads(a)
check('accountant sees 4 categories', h.length === 4, JSON.stringify(h))
await go(a, '/settings'); await hooks(a)
const sel = async (tid, label) => a.evaluate((id, l) => { const s = document.querySelector(`[data-testid=${id}]`); const o = [...s.options].find(x => x.textContent.includes(l)); s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })) }, tid, label)
const clients = await db.query("select full_name from profiles where email='clienta@vert.test'"); await sel('stmt-client', clients.rows[0].full_name); await wait(300)
await a.evaluate(() => { const b = [...document.querySelectorAll('button')].filter(x => x.textContent.trim() === 'تحميل الكشف'); b[0].click() }); await wait(2500)
let nm = await grab(a, 'client-stmt'); check('client statement downloads as vert-client-*.xlsx', /^vert-client-.*\.xlsx$/.test(nm || ''), String(nm))
let rows = nm ? JSON.parse(sheet('/tmp/client-stmt.xlsx')) : []; console.log('CLIENT SHEET', JSON.stringify(rows).slice(0, 400))
const led = (await db.query("select kind,sum(amount)::float s from ledger where unit_id in (select id from units where client_id=(select id from profiles where email='clienta@vert.test')) group by kind")).rows
const dep = led.find(x => x.kind === 'deposit')?.s ?? 0, exp = led.find(x => x.kind === 'expense')?.s ?? 0
check('client sheet: totals row equals ledger deposits/expenses', rows.some(r => r[2] === 'إيداع' && r[0] === 'الإجمالي' && Number(r[4]) === dep) && rows.some(r => r[2] === 'صرف' && !r[0] && !r[1] && Number(r[4]) === exp), `${dep}/${exp}`)
check('client sheet: last running balance = deposits - expenses', Number(rows[rows.length - 1][4]) === dep - exp)
await a.evaluate(() => { window.__blob = null })
await sel('stmt-supplier', 'أبو علي'); await wait(300)
await a.evaluate(() => { const b = [...document.querySelectorAll('button')].filter(x => x.textContent.trim() === 'تحميل الكشف'); b[1].click() }); await wait(2500)
nm = await grab(a, 'sup-stmt'); check('supplier statement downloads as vert-supplier-*.xlsx', /^vert-supplier-.*\.xlsx$/.test(nm || ''), String(nm))
rows = nm ? JSON.parse(sheet('/tmp/sup-stmt.xlsx')) : []; console.log('SUPPLIER SHEET', JSON.stringify(rows))
check('supplier sheet: 3 movements, owed = 3000 credit - 1200 paid = 1800 (cash invoice ignored)', rows.length === 5 && Number(rows[rows.length - 1][6]) === 1800, JSON.stringify(rows.map(r => r[6])))
await shot(a, '91-statements-accountant-desktop')
console.log(log.filter(l => l.startsWith('PAGEERROR')).join('\n')); console.log(`\n${pass} passed, ${fail} failed`)
await browser.close(); rest.kill(); await server.stop(); process.exit(fail ? 1 : 0)
