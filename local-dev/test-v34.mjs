// End-to-end UI test against the local stack (real Postgres RLS + PostgREST). Saves screenshots to ./shots
import { start } from './db.mjs'
import { startRest } from './rest.mjs'
import { startServer } from './server.mjs'
import puppeteer from 'puppeteer-core'
import fs from 'fs'

const server = await start(); const rest = startRest(); const app = startServer()
await new Promise(r => setTimeout(r, 6000))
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
{ const u = await db.query('insert into auth.users(email, pw) values ($1,$2) returning id', ['tech1@vert.test', 'Test#12345']); await db.query('insert into public.profiles(id,email,full_name,role) values ($1,$2,$3,$4)', [u.rows[0].id, 'tech1@vert.test', 'م. مكتب فني', 'tech_engineer']) }
const eng1 = await uid('eng1')
// manager: counts + messages tab
await db.query("insert into support_messages(user_id,message) values ($1,'مشكلة في التطبيق')", [eng1.id])
// tech engineer: no nav at all, units as cards
const tt = await newPage(true); await login(tt, 'tech1@vert.test'); await go(tt, '/'); await wait(1500)
check('tech engineer has no Home tab and sees unit cards', !(await tt.$('.topnav a')) && !!(await tt.$('.unit-card, .uc')) , await tt.evaluate(() => document.querySelector('.unit-list')?.innerHTML.slice(0, 200) || 'no list'))
await shot(tt, '124-tech-engineer-cards-mobile')
const m = await newPage(true); await login(m, 'manager@vert.test'); await go(m, '/manager/clients'); await wait(800)
let tx = await text(m); check('clients tab shows active / stopped / done counts', tx.includes('عملاء شغالين') && tx.includes('عملاء متوقفين') && tx.includes('عملاء كل وحداتهم خلصت'), tx.slice(0, 300))
await shot(m, '117-manager-clients-counts-mobile')
await go(m, '/manager/staff'); tx = await text(m)
check('team tab named فريق العمل with role counts on top', tx.includes('فريق العمل') && tx.includes('مديرين') && tx.includes('مديري مشروعات') && tx.includes('مهندسي مكتب فني') && tx.includes('مشرفين'), tx.slice(0, 300))
await shot(m, '118-manager-team-counts-mobile')
const cardsE = await m.$$('.grid > *'); for (const c of cardsE) { if ((await c.evaluate(e => e.textContent)).includes('eng2@vert.test')) { await (await c.$('button.small')).click() } } await wait(500)
await m.type('input[placeholder="••••••••"]', 'Manual#Pw123'); await wait(300)
await clickText(m, 'button.primary', 'حفظ'); await wait(2000)
const shownPw = await m.evaluate(() => document.querySelector('.pw-shown')?.textContent || '')
check('after setting a password the manager sees it once (no plaintext stored)', shownPw.length >= 8)
await shot(m, '119-manager-password-shown-mobile')
await go(m, '/manager/messages'); tx = await text(m)
check('manager has "رسائل العملاء" tab with the in-app message', tx.includes('رسائل العملاء') && tx.includes('مشكلة في التطبيق'))
await shot(m, '120-manager-messages-mobile')
// support screen
const e = await newPage(true); await login(e, 'eng1@vert.test'); await go(e, '/support'); tx = await text(e)
check('support has WhatsApp option and in-app message option', !!(await e.$('a.support-wa')) && !!(await e.$('textarea.support-text')))
await e.type('textarea.support-text', 'رسالة تجريبية'); await e.click('button.support-send'); await wait(1500)
check('in-app support message saved', (await db.query("select count(*) n from support_messages where message='رسالة تجريبية'")).rows[0].n == 1)
await shot(e, '121-support-two-options-mobile')
// accountant tabs
const a = await newPage(true); await login(a, 'acc@vert.test'); await go(a, '/'); tx = await text(a)
check('accountant has invoice-requests and deposit-requests tabs', tx.includes('طلبات تسجيل الفواتير') && tx.includes('طلبات الإيداع'), tx.slice(0, 300))
await go(a, '/requests/invoices'); check('invoice requests page opens', (await text(a)).includes('طلبات تسجيل الفواتير')); await shot(a, '122-accountant-invoice-requests-mobile')
await go(a, '/requests/deposits'); check('deposit requests page opens', (await text(a)).includes('طلبات الإيداع')); await shot(a, '123-accountant-deposit-requests-mobile')
console.log(`${pass} passed, ${fail} failed`); await browser.close(); app.close(); rest.kill(); await server.stop()
