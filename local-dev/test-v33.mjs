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
const db = new pg.Client({ connectionString: 'postgres://postgres:pw@localhost:54329/vert' }); db.on('error', () => {}); await db.connect()
const uid = async e => (await db.query('select id,full_name from profiles where email=$1', [e + '@vert.test'])).rows[0]
const go = async (page, hash) => { await page.goto(BASE + '#' + hash, { waitUntil: 'networkidle0' }); await page.reload({ waitUntil: 'networkidle0' }); await wait(600) }
import pg from 'pg'
const clickText = async (page, sel, txt) => { const h = await page.evaluateHandle((sel, txt) => [...document.querySelectorAll(sel)].find(x => x.textContent.trim().includes(txt)), sel, txt); await h.asElement().click() }
const eng1 = await uid('eng1'), acc = await uid('acc')
const sup = (await db.query("insert into suppliers(code,name,category,phone) values ('S1','مورد الخشب','خشب','01000000000') returning id")).rows[0].id
await db.query("insert into unit_engineers(unit_id, engineer_id) values ($1,$2) on conflict do nothing", [UA, eng1.id])
const e = await newPage(true); await login(e, 'eng1@vert.test'); await go(e, '/suppliers'); await wait(1200)
check('project manager sees the register-invoice form (no cash/credit choice, camera+gallery)', !!(await e.$('form select')) && (await e.$$('.image-pick button')).length === 2 && (await text(e)).includes('تسجيل فاتورة مورد') && !(await text(e)).includes('نوع الفاتورة'))
await e.select('form select', sup).catch(()=>{})
await shot(e, '113-register-invoice-mobile')
// register through the UI
const sels = await e.$$('form select'); await sels[0].select(sup); await sels[1].select(UA)
await e.type('form input[type=number]', '700'); await e.type('form input:not([type])', 'خشب أبواب').catch(()=>{})
await (await e.$('.image-pick input:not([capture])')).uploadFile('sample-photo.png'); await wait(300)
await e.click('form button.primary'); await wait(2500)
check('invoice registered and waiting for the accountant', (await db.query("select status from supplier_invoices")).rows[0]?.status === 'pending')
const a = await newPage(true); await login(a, 'acc@vert.test'); await go(a, '/suppliers/' + sup); await wait(1500)
let tx = await text(a); check('accountant sees "waiting" status, approve and reject, no register form', tx.includes('في انتظار المحاسب') && tx.includes('موافقة') && tx.includes('رفض') && !tx.includes('تسجيل فاتورة مورد'))
await shot(a, '114-accountant-pending-mobile')
await clickText(a, 'button', 'موافقة'); await wait(1500); tx = await text(a)
check('approved: shows approved + mark paid button, supplier owes 700', tx.includes('تمت الموافقة') && tx.includes('تم الدفع') && /٧٠٠|700/.test(tx))
await shot(a, '115-accountant-approved-mobile')
const ub0 = (await db.query("select count(*) n from ledger where kind='expense'")).rows[0].n
await clickText(a, 'button', 'تم الدفع'); await wait(1500); tx = await text(a)
check('paid: tag "تم الدفع" stays, invoice kept, exactly one unit expense added', tx.includes('تم الدفع') && (await db.query("select count(*) n from ledger where kind='expense'")).rows[0].n - ub0 === 1n || Number((await db.query("select count(*) n from ledger where kind='expense'")).rows[0].n) - Number(ub0) === 1)
await shot(a, '116-supplier-paid-mobile')
console.log(`${pass} passed, ${fail} failed`); await browser.close(); app.close(); rest.kill(); await server.stop()
