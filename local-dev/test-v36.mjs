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
const db = new pg.Client({ connectionString: 'postgres://postgres:pw@localhost:54329/vert' }); db.on('error', () => {}); await db.connect()
const uid = async e => (await db.query('select id,full_name from profiles where email=$1', [e + '@vert.test'])).rows[0]
const go = async (page, hash) => { await page.goto(BASE + '#' + hash, { waitUntil: 'networkidle0' }); await page.reload({ waitUntil: 'networkidle0' }); await wait(600) }
import pg from 'pg'
for (const [em, role, nm] of [['tech1', 'tech_engineer', 'م. مكتب فني'], ['sup1', 'supervisor', 'المشرف سامي']]) {
  const u = await db.query('insert into auth.users(email, pw) values ($1,$2) returning id', [em + '@vert.test', 'Test#12345'])
  await db.query('insert into public.profiles(id,email,full_name,role) values ($1,$2,$3,$4)', [u.rows[0].id, em + '@vert.test', nm, role])
}
const sup1 = (await db.query("select id from profiles where email='sup1@vert.test'")).rows[0]
await db.query('insert into unit_engineers(unit_id, engineer_id) values ($1,$2)', [UA, sup1.id])
for (const [em, nm, n] of [['eng1', 'project manager', 126], ['tech1', 'tech engineer', 127], ['sup1', 'supervisor', 128]]) {
  const p = await newPage(true); await login(p, em + '@vert.test'); await go(p, `/unit/${UA}`); await wait(800)
  const tabs = await p.evaluate(() => [...document.querySelectorAll('nav.tabs a')].map(a => a.textContent.trim()))
  check(`${nm}: unit page has the الحساب tab`, tabs.includes('الحساب'), JSON.stringify(tabs))
  const top = await p.evaluate(() => [...document.querySelectorAll('nav.topnav a')].map(a => a.textContent.trim()))
  check(`${nm}: no الحساب in the top nav`, !top.includes('الحساب'), JSON.stringify(top))
  await go(p, `/unit/${UA}/account`); await wait(1000)
  const tx = await text(p)
  check(`${nm}: account shows balance and ledger, read-only (no add/delete)`, (tx.includes('الرصيد') || tx.includes('الإيداعات')) && !(await p.$('form')) && !tx.includes('حذف'), tx.slice(0, 250))
  await shot(p, `${n}-${em}-account-readonly-mobile`)
}
for (const [em, nm, amt, n] of [['manager', 'manager', '111', 129], ['acc', 'accountant', '222', 130]]) {
  const p = await newPage(true); await login(p, em + '@vert.test'); await go(p, `/unit/${UA}/account`); await wait(1000)
  check(`${nm}: add-entry form exists on the account tab`, !!(await p.$('form.form-grid')))
  await p.type('form.form-grid input[type=number]', amt); await p.type('form.form-grid input:not([type])', 'اختبار ' + nm)
  await p.click('form.form-grid button.primary'); await wait(2000)
  check(`${nm}: added a deposit entry through the form`, (await db.query("select 1 from ledger where kind='deposit' and amount=$1", [amt])).rowCount === 1)
  await shot(p, `${n}-${em}-add-entry-mobile`)
}
console.log(`${pass} passed, ${fail} failed`); await browser.close(); app.close(); rest.kill(); await server.stop()
