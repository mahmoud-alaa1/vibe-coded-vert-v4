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
const sleep = wait
const submit = async (p, desc, amount) => {
  await go(p, '/purchases')
  await p.select('select:nth-of-type(1)', ...[]).catch(() => {})
  const sels = await p.$$('form select')
  const opts = await sels[1].$$eval('option', o => o.map(x => x.value).filter(Boolean))
  await sels[1].select(opts[0])
  await sels[2].select('__other'); await p.type('form input:not([type=number]):not([type=file])', 'مورد بالمرة')
  await p.type('form textarea', desc); await p.type('form input[type=number]', String(amount))
  const f = await p.$('form input[type=file]'); await f.uploadFile('sample-photo.png')
  await p.evaluate(() => document.querySelector('form button.primary').click()); await wait(2500)
}
const e = await newPage(true); await login(e, 'eng1@vert.test'); await wait(800)
check('engineer nav has purchases link', (await e.$$eval('a', as => as.map(a => a.getAttribute('href')))).some(h => h && h.includes('purchases')))
await go(e, '/purchases'); await shot(e, '50-purchase-form-mobile')
const unitSel = await e.$$eval('form select', s => s.length); check('engineer sees unit, item and supplier pickers', unitSel === 3, String(unitSel))
await submit(e, 'مواسير سباكة للحمام الرئيسي', 1850); await shot(e, '51-purchase-sent-mobile')
let t1 = await text(e); check('engineer sees sent confirmation and pending status', /قيد|مراجعة|pending/.test(t1), t1.slice(0, 300))
await submit(e, 'دهان تجريبي', 600)
let rows = (await db.query("select status,amount from purchase_requests order by created_at")).rows; check('two requests stored pending', rows.length === 2 && rows.every(r => r.status === 'pending'), JSON.stringify(rows))
check('no money wording of deposits on engineer page', !(await text(e)).includes('إيداع'))
const a = await newPage(true); await login(a, 'acc@vert.test'); await go(a, '/purchases'); await shot(a, '52-purchase-review-mobile')
let ta = await text(a); check('accountant sees both pending with amounts', ta.includes('مواسير') && ta.includes('1,850') || ta.includes('1850') || ta.includes('١٬٨٥٠') || ta.includes('1.850'), ta.slice(0, 400))
await a.evaluate(() => [...document.querySelectorAll('button')].find(b => b.className.includes('primary') && b.closest('.pr-card')).click()); await wait(2500)
rows = (await db.query("select status,ledger_id from purchase_requests order by amount")).rows; rows.reverse(); check('accountant approved newest (600)', rows[1].status === 'approved' && rows[1].ledger_id, JSON.stringify(rows))
const led = (await db.query("select kind,amount,reference,description from ledger where id=$1", [rows[1].ledger_id])).rows[0]; check('ledger expense 600 by item name written', led && led.kind === 'expense' && Number(led.amount) === 600, JSON.stringify(led))
const m = await newPage(false); await login(m, 'manager@vert.test'); await go(m, '/purchases'); await shot(m, '53-purchase-review-desktop')
await m.type('.pr-card input:not([type=number])', 'مش محتاجينه دلوقتي')
await m.evaluate(() => [...document.querySelectorAll('.pr-card button')].find(b => b.className.includes('danger')).click()); await wait(2500)
rows = (await db.query("select status,review_note from purchase_requests order by amount desc")).rows; check('manager rejected the other with note', rows[0].status === 'rejected' && rows[0].review_note, JSON.stringify(rows))
await go(e, '/purchases'); await shot(e, '54-purchase-status-mobile')
let te = await text(e); check('engineer sees approved and rejected + note', /تمت|موافق|اعتم/.test(te) && /مرفوض|رفض/.test(te) && te.includes('مش محتاجينه'), te.slice(0, 500))
await go(e, '/'); await e.click('.bell'); await wait(900); await shot(e, '55-purchase-notif-mobile')
let tn = await text(e); check('engineer notifications mention purchase', /شراء/.test(tn), tn.slice(0, 300))
const c = await newPage(true); await login(c, 'clienta@vert.test'); await go(c, '/purchases'); let tc = await text(c); check('client has no purchases access', !tc.includes('مواسير') && !tc.includes('دهان'), tc.slice(0, 200))
check('client nav has no purchases link', !(await c.$$eval('a', as => as.map(a => a.getAttribute('href')))).some(h => h && h.includes('purchases')))
console.log(log.filter(l => l.startsWith('PAGEERROR')).join('\n')); console.log(`\n${pass} passed, ${fail} failed`)
await browser.close(); rest.kill(); await server.stop(); process.exit(fail ? 1 : 0)
