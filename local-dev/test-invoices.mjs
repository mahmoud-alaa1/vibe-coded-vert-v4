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
import { execSync } from 'child_process'
const db = new pg.Client({ connectionString: 'postgres://postgres:pw@localhost:54329/vert' }); db.on('error', () => {}); await db.connect()
const uid = async e => (await db.query('select id,full_name from profiles where email=$1', [e + '@vert.test'])).rows[0]
const e1 = await uid('eng1'), acc = await uid('acc'), mgr = await uid('manager')
await db.query("insert into suppliers(code,name,category,phone,branch_address) values ('SUP-01','أبو علي للأخشاب','أخشاب','0100','فيصل'),('SUP-02','النور للكهرباء','أدوات كهرباء','0122','العبور')")
const s1 = (await db.query("select id from suppliers where code='SUP-01'")).rows[0].id, s2 = (await db.query("select id from suppliers where code='SUP-02'")).rows[0].id
const item = (await db.query("select id,title from timeline_items where unit_id=$1 limit 1", [UA])).rows[0]
await db.query("insert into purchase_requests(unit_id,item_id,item_name,engineer_id,engineer_name,description,amount,invoice_path,supplier_id,supplier_name) values ($1,$2,$3,$4,$5,'مواسير',1850,$6,$7,'أبو علي للأخشاب')", [UA, item.id, item.title, e1.id, e1.full_name, `purchases/${UA}/${e1.id}/a.jpg`, s1])
await db.query("insert into purchase_requests(unit_id,item_id,item_name,engineer_id,engineer_name,description,amount,invoice_path,supplier_name) values ($1,$2,$3,$4,$5,'مسامير من مورد مؤقت',90,$6,'ورشة الحاج')", [UA, item.id, item.title, e1.id, e1.full_name, `purchases/${UA}/${e1.id}/b.jpg`])
const SP1 = `supplier-invoices/${s1}/${e1.id}/1.jpg`
await db.query("insert into supplier_invoices(supplier_id,unit_id,unit_code,invoice_date,added_by,added_by_name,added_by_role,description,kind,amount,invoice_path) values ($1,$2,'A-12','2026-11-20',$3,$4,'engineer','ألواح MDF','credit',3000,$8),($5,$2,'A-12','2026-11-21',$6,$7,'accountant',null,'cash',250,'x/2.jpg')", [s1, UA, e1.id, e1.full_name, s2, acc.id, acc.full_name, SP1])
await db.query("insert into supplier_payments(supplier_id,payment_date,amount,method,note,paid_by,paid_by_name) values ($1,'2026-11-25',1200,'bank','دفعة أولى',$2,$3)", [s1, acc.id, acc.full_name])
// real picture files in the local storage stub for 3 of the invoices
import { createHash } from 'crypto'
fs.mkdirSync('.uploads', { recursive: true })
for (const name of [`purchases/${UA}/${e1.id}/a.jpg`, `purchases/${UA}/${e1.id}/b.jpg`, SP1]) {
  await db.query("insert into storage.objects(bucket_id,name,owner) values ('vert-files',$1,$2)", [name, acc.id])
  const f = '.uploads/' + createHash('md5').update(name).digest('hex'); fs.copyFileSync('/tmp/inv.jpg', f); fs.writeFileSync(f + '.meta', JSON.stringify({ type: 'image/jpeg' }))
}
const dir = '/tmp/dl'; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir)
const a = await newPage(false); await login(a, 'acc@vert.test')
await go(a, '/settings'); await shot(a, '70-settings-invoice-export-desktop')
const ta = await text(a); check('accountant sees the invoice register card with count 5', ta.includes('سجل الفواتير') && /5|٥/.test(ta) && ta.includes('تحميل Excel'), ta.slice(0, 300))
await a.evaluate(() => { const o = URL.createObjectURL.bind(URL); URL.createObjectURL = b => { window.__blob = b; return o(b) }; const orig = HTMLAnchorElement.prototype.click; window.__dl = null; HTMLAnchorElement.prototype.click = function () { window.__dl = this.download } })
await a.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.includes('تحميل Excel')).click()); await wait(2500)
const got = await a.evaluate(async () => window.__blob ? { name: window.__dl, type: window.__blob.type, b64: await new Promise(r => { const f = new FileReader(); f.onload = () => r(String(f.result).split(',')[1]); f.readAsDataURL(window.__blob) }) } : null)
if (got) { fs.writeFileSync(dir + '/' + got.name, Buffer.from(got.b64, 'base64')); check('download name is vert-invoices-<date>.xlsx with the Excel mime type', /^vert-invoices-\d{4}-\d{2}-\d{2}\.xlsx$/.test(got.name) && got.type.includes('spreadsheetml'), got.name + got.type) }
const files = fs.readdirSync(dir).filter(f => f.endsWith('.xlsx')); check('an .xlsx file was downloaded', files.length === 1, JSON.stringify(fs.readdirSync(dir)))
if (files.length) {
  const out = execSync(`python3 -c "
import openpyxl,json
wb=openpyxl.load_workbook('${dir}/${files[0]}'); ws=wb.active
print(json.dumps({'imgs':[(i.anchor._from.row,i.anchor._from.col) for i in ws._images],'rtl':ws.sheet_view.rightToLeft,'freeze':ws.freeze_panes,'rows':[list(r) for r in ws.iter_rows(values_only=True)]},ensure_ascii=False))
"`).toString()
  const j = JSON.parse(out)
  fs.writeFileSync('/tmp/dl/rows.json', out)
  check('last header is the invoice image column', j.rows[0].length === 13 && j.rows[0][12] === 'صورة الفاتورة', JSON.stringify(j.rows[0]))
  check('3 pictures embedded, in the image column, on rows that have a photo', j.imgs.length === 3 && j.imgs.every(i => i[1] === 12), JSON.stringify(j.imgs))
  check('picture rows are the ones whose invoices had an uploaded file (no pic for payment or missing files)', j.imgs.every(i => !['INV-000005'].includes(j.rows[i[0]][0])), JSON.stringify(j.imgs.map(i => j.rows[i[0]][0])))
  check('sheet is right-to-left with a frozen header', j.rtl === true && j.freeze === 'A2', JSON.stringify({ r: j.rtl, f: j.freeze }))
  check('header has code, date, type, category, supplier, unit, engineer, role, amount, how, description, source', j.rows[0].length === 13 && j.rows[0][0] === 'كود الفاتورة' && j.rows[0][5] === 'كود الوحدة' && j.rows[0][6].includes('المهندس'), JSON.stringify(j.rows[0]))
  check('5 invoices exported, newest first', j.rows.length === 6 && j.rows[1][0] === 'INV-000005' && j.rows[5][0] === 'INV-000001', JSON.stringify(j.rows.map(r => r[0])))
  const pay = j.rows.find(r => r[2] === 'فاتورة سداد'); check('payment row: type payment, category from supplier, bank, amount number', pay && pay[3] === 'أخشاب' && pay[8] === 1200 && pay[9] === 'تحويل بنكي', JSON.stringify(pay))
  const pr = j.rows.find(r => r[11] === 'طلب شراء' && r[8] === 1850); check('purchase-request row: unit code, engineer, supplier category', pr && pr[5] && pr[6] === e1.full_name && pr[3] === 'أخشاب' && pr[7] === 'مهندس', JSON.stringify(pr))
  const other = j.rows.find(r => r[8] === 90); check('other-supplier request gets category "غير ذلك"', other && other[3] === 'غير ذلك' && other[4] === 'ورشة الحاج', JSON.stringify(other))
}
const m = await newPage(true); await login(m, 'manager@vert.test'); await go(m, '/settings'); check('manager sees the export card too', (await text(m)).includes('تحميل Excel'))
const e = await newPage(true); await login(e, 'eng1@vert.test'); await go(e, '/settings'); check('engineer has no export in settings', !(await text(e)).includes('تحميل Excel'))
await go(e, '/purchases'); await shot(e, '71-purchase-code-engineer-mobile'); check('engineer sees the code on his request', /INV-00000[12]/.test(await text(e)))
const sp = await newPage(true); await login(sp, 'acc@vert.test'); await go(sp, '/suppliers/' + s1); await shot(sp, '72-supplier-page-codes-mobile'); check('codes shown on supplier invoices and payments', (await text(sp)).match(/INV-\d{6}/g)?.length >= 2)
console.log(log.filter(l => l.startsWith('PAGEERROR')).join('\n')); console.log(`\n${pass} passed, ${fail} failed`)
await browser.close(); rest.kill(); await server.stop(); process.exit(fail ? 1 : 0)
