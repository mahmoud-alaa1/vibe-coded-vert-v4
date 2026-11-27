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
const navs = page => page.$$eval('nav.topnav a', a => a.map(x => x.textContent.trim()))
// clients tab: set one unit to done
await db.query("update units set status='done' where id=$1", [UA])
const m = await newPage(false); await login(m, 'manager@vert.test'); await go(m, '/manager/clients'); await wait(1000)
let tx = await text(m); check('clients page shows total count', tx.includes('إجمالي العملاء'), tx.slice(0, 300)); await shot(m, '144-clients-counts')
const cnts = await m.$$eval('.people-counts *', els => els.map(e => e.innerText.replace(/\s+/g, ' ')).filter(Boolean))
console.log('COUNTS', JSON.stringify(cnts.slice(0, 12)))
await go(m, '/manager/units'); await wait(800); tx = await text(m)
check('manager units list has no delete button', !(await m.$$eval('button', b => b.some(x => x.textContent.trim() === 'حذف'))))
// PM nav
const p = await newPage(false); await login(p, 'eng1@vert.test'); await wait(800)
let nv = await navs(p); check('project manager nav has no Reports tab', !nv.includes('التقارير') && nv.includes('الموردين'), nv.join('|')); await shot(p, '145-pm-nav')
// supervisor
await db.query("update profiles set role='supervisor' where email='eng2@vert.test'")
const s = await newPage(false); await login(s, 'eng2@vert.test'); await wait(1000)
nv = await navs(s); check('supervisor nav: no Reports, has Craftsmen', !nv.includes('التقارير') && nv.includes('الصنايعية'), nv.join('|'))
tx = await text(s); check('supervisor home lists both units', tx.includes('شقة 12') && tx.includes('فيلا 5'), tx.slice(0, 300)); await shot(s, '146-supervisor-home')
await clickText(s, 'nav.topnav a', 'الصنايعية'); await wait(1500); tx = await text(s)
check('supervisor craftsmen tab loads, no add form', tx.includes('الصنايعية') && !tx.includes('صنايعي جديد'), tx.slice(0, 200)); await shot(s, '147-supervisor-craftsmen')
// accountant invoice form
await db.query("insert into suppliers(code,name,active) values ('S9','مورد الكهرباء',true) on conflict do nothing")
const a = await newPage(false); await login(a, 'acc@vert.test'); await go(a, '/suppliers'); await wait(1200); tx = await text(a)
check('accountant sees invoice form on suppliers page', (await a.$$('form')).length > 0, tx.slice(0, 200)); await shot(a, '148-accountant-suppliers')
console.log(`${pass} passed, ${fail} failed`); await browser.close(); app.close(); rest.kill(); await server.stop(); process.exit(0)
