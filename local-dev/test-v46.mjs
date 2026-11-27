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

let tx = ''
await db.query("update payment_settings set enabled=true, bank_name='CIB', account_name='VERT', account_number='1000200030' where method='bank'")
const a = await newPage(true); await login(a, 'acc@vert.test'); await go(a, '/settings'); await wait(800)
await a.evaluate(() => document.querySelector('[data-section=payment] .set-head').click()); await wait(800)
let n = await a.$$eval('.pay-row .pay-switch', e => e.length); if (!n) { const hs = await a.$$eval('button', b => b.map(x => x.textContent.trim()).filter(Boolean).slice(0, 30)); console.log('BUTTONS', JSON.stringify(hs)) }
check('each payment method has an ON/OFF pill switch', n >= 2, String(n))
check('no old checkbox left in payment rows', (await a.$$eval('.pay-row input[type=checkbox]', e => e.length)) === 0)
const st = await a.$$eval('.pay-row .pay-switch', els => els.map(e => [e.getAttribute('aria-checked'), e.querySelector('.switch').className, e.querySelector('b').textContent]))
console.log('STATES', JSON.stringify(st))
check('bank (enabled) shows ON, InstaPay (no number) shows OFF', st[0][2] === 'ON' && st[1][2] === 'OFF', JSON.stringify(st))
await shot(a, '170-payment-switches')
// tap the locked one: message appears only after tapping, nothing saved
const before = (await db.query("select enabled from payment_settings where method='instapay'")).rows[0].enabled
await a.evaluate(() => document.querySelectorAll('.pay-row .pay-switch')[1].click()); await wait(700); tx = await text(a)
check('locked switch explains only after tapping and stays off', (await db.query("select enabled from payment_settings where method='instapay'")).rows[0].enabled === before && tx.includes('احفظ') || tx.includes('كمّل'), tx.slice(0, 200))
// turn bank off then on through the switch
await a.evaluate(() => document.querySelectorAll('.pay-row .pay-switch')[0].click()); await wait(1500)
check('tapping ON switch turns the method off in the database', (await db.query("select enabled from payment_settings where method='bank'")).rows[0].enabled === false)
await a.evaluate(() => document.querySelectorAll('.pay-row .pay-switch')[0].click()); await wait(1500)
check('tapping again turns it back on', (await db.query("select enabled from payment_settings where method='bank'")).rows[0].enabled === true)
console.log(`\n${pass} passed, ${fail} failed`); console.log(log.filter(l => l.startsWith('PAGEERROR')).join('\n'))
await browser.close(); app.close(); rest.kill(); await server.stop(); process.exit(fail ? 1 : 0)
