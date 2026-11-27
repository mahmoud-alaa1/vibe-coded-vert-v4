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
const m = await newPage(false); await login(m, 'manager@vert.test'); await go(m, '/craftsmen')
let tx = await text(m)
check('manager sees the craftsmen page with the add form', tx.includes('الصنايعية') && tx.includes('صنايعي جديد'), tx.slice(0, 200))
const fill = async (code, name, phone, trade) => {
  const inputs = await m.$$('form input:not([type=checkbox])')
  await inputs[0].click({ clickCount: 3 }); await inputs[0].type(code); await inputs[1].type(name); await inputs[2].type(phone)
  await m.select('form select', trade); await m.click('form button.primary'); await wait(1200)
}
await fill('C-01', 'عم سيد', '01012345678', 'سباك')
await fill('C-02', 'أسطى حسن', '01122334455', 'حداد')
await fill('C-03', 'الحاج نجار', '01234567890', 'نجار')
await fill('c-01', 'مكرر', '0100', 'نجار')
tx = await text(m); check('3 craftsmen added, duplicate code refused with a message', (tx.match(/فاضي/g) || []).length >= 3 && tx.includes('كود الصنايعي ده مستخدم'), tx.slice(0, 400))
check('every new craftsman shows as available (فاضي) with code, phone and trade', tx.includes('C-01') && tx.includes('01012345678') && tx.includes('سباك') && tx.includes('حداد'))
// assign units to عم سيد
await m.evaluate(() => { const li = [...document.querySelectorAll('li.pr-card')].find(x => x.textContent.includes('عم سيد')); [...li.querySelectorAll('button')].find(b => b.textContent.includes('تحديد الوحدات')).click() }); await wait(500)
await m.evaluate(() => { const li = [...document.querySelectorAll('li.pr-card')].find(x => x.textContent.includes('عم سيد')); li.querySelectorAll('input[type=checkbox]').forEach(c => c.click()) }); await wait(300)
await shot(m, '75-craftsmen-assign-manager-desktop')
await m.evaluate(() => { const li = [...document.querySelectorAll('li.pr-card')].find(x => x.textContent.includes('عم سيد')); [...li.querySelectorAll('button')].find(b => b.textContent.includes('حفظ الوحدات')).click() }); await wait(1200)
tx = await text(m); check('after assigning 2 units the card says working on 2 units (وحدتين)', tx.includes('شغال على 2 وحدتين'), tx.slice(0, 500))
const dbn = (await db.query("select count(*)::int n from craftsman_units cu join craftsmen c on c.id=cu.craftsman_id where c.code='C-01'")).rows[0].n
check('database holds the 2 assignments', dbn === 2, String(dbn))
await m.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'الفاضيين').click()); await wait(300)
tx = await text(m); check('filter "available" hides the busy craftsman', !tx.includes('عم سيد') && tx.includes('أسطى حسن'))
await m.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'الشغالين').click()); await wait(300)
tx = await text(m); check('filter "working" shows only the busy one', tx.includes('عم سيد') && !tx.includes('أسطى حسن'))
const e = await newPage(true); await login(e, 'eng1@vert.test'); await go(e, '/craftsmen')
tx = await text(e); await shot(e, '76-craftsmen-engineer-mobile')
check('engineer sees the list with free/working status', tx.includes('عم سيد') && tx.includes('شغال على 2') && tx.includes('أسطى حسن') && tx.includes('فاضي'), tx.slice(0, 400))
check('engineer has no add form, no assign or delete buttons', !tx.includes('صنايعي جديد') && !tx.includes('تحديد الوحدات') && !tx.includes('حذف'))
const a = await newPage(true); await login(a, 'acc@vert.test'); await go(a, '/craftsmen'); tx = await text(a)
check('accountant has no craftsmen page', !tx.includes('عم سيد'))
const c = await newPage(true); await login(c, 'clienta@vert.test'); await go(c, '/craftsmen'); tx = await text(c)
check('client has no craftsmen page', !tx.includes('عم سيد'))
await go(m, '/craftsmen'); await m.setViewport({ width: 390, height: 800, isMobile: true, deviceScaleFactor: 2 }); await go(m, '/craftsmen'); await shot(m, '77-craftsmen-manager-mobile')
check('craftsmen link is in the manager nav', (await text(m)).includes('الصنايعية'))
console.log(log.filter(l => l.startsWith('PAGEERROR')).join('\n')); console.log(`\n${pass} passed, ${fail} failed`)
await browser.close(); rest.kill(); await server.stop(); process.exit(fail ? 1 : 0)
