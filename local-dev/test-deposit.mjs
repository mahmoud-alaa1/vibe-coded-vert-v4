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
const clickText = async (page, sel, txt) => { const els = await page.$$(sel); for (const e of els) { if ((await e.evaluate(x => x.innerText)).includes(txt)) { await e.click(); return true } } return false }
const tabCount = page => page.evaluate(() => document.querySelectorAll('nav.tabs').length)
const navLinks = page => page.evaluate(() => [...document.querySelectorAll('nav a')].map(a => a.innerText.trim()))

const dark = p => p.evaluateOnNewDocument(() => localStorage.setItem('vert-theme', 'dark'))
const en = p => p.evaluateOnNewDocument(() => localStorage.setItem('vert-lang', 'en'))
const A = 'accountant'
{
  const a = await newPage(true); await login(a, 'acc@vert.test'); await go(a, '/settings'); await wait(1500)
  check('018 accountant sees the deposit methods card', (await text(a)).includes('طرق الإيداع للعملاء'))
  const rows = await a.$$('.pay-row')
  const ins0 = await rows[0].$$('input[type=text], input:not([type])')
  await ins0[0].type('CIB'); await ins0[1].type('شركة فيرت'); await ins0[2].type('100020003000')
  await (await rows[0].$('.btn.primary')).click(); await wait(1500)
  await (await (await a.$$('.pay-row'))[0].$('.pay-switch')).click(); await wait(1500)
  const ins1 = await (await a.$$('.pay-row'))[1].$$('input[type=text], input:not([type])')
  await ins1[0].type('vert@instapay'); await (await (await a.$$('.pay-row'))[1].$('.btn.primary')).click(); await wait(1500)
  await a.screenshot({ path: 'shots/38a-pay-settings-mobile.png' })
  await a.close()
  const c = await newPage(true); await login(c, 'clienta@vert.test'); await go(c, `/unit/${UA}/account`); await wait(1500)
  check('018 client sees the deposit button', await clickText(c, 'button', '+ إيداع')); await wait(500)
  await clickText(c, '.dep-methods button', 'حساب بنكي'); await wait(500)
  let tx = await text(c)
  check('018 bank shows its number', tx.includes('100020003000') && tx.includes('CIB'))
  await c.screenshot({ path: 'shots/38b-client-deposit-bank-mobile.png' })
  await clickText(c, '.dep-methods button', 'إنستا باي'); await wait(500)
  tx = await text(c)
  check('018 switched-off InstaPay says غير متاح حاليا and hides the number', tx.includes('غير متاح حاليا') && !tx.includes('vert@instapay'))
  await c.screenshot({ path: 'shots/38c-client-deposit-unavailable-mobile.png' })
  await clickText(c, '.dep-methods button', 'حساب بنكي'); await wait(400)
  const fi = await c.$$('form.stack input')
  await fi[0].type('2500'); await fi[1].type('TRX-77'); await (await c.$('form.stack input[type=file]')).uploadFile('sample-photo.png')
  await c.click('form.stack button.primary'); await wait(5000)
  tx = await text(c)
  check('018 client sees the sent message and a pending request', tx.includes('اتبعت للمحاسب') && tx.includes('قيد المراجعة'))
  await shot(c, '38d-client-deposit-sent-mobile'); await c.close()
  const a2 = await newPage(true); await login(a2, 'acc@vert.test'); await wait(2500)
  await a2.click('.bell'); await wait(900)
  const nt = await a2.$eval('.notif-menu', e => e.innerText)
  check('018 accountant notification about the deposit request', nt.includes('طلب إيداع'), nt.slice(0, 200))
  await a2.screenshot({ path: 'shots/38e-accountant-notif-mobile.png' })
  await clickText(a2, '.notif-item', 'طلب إيداع'); await wait(2500)
  check('018 notification opens the unit account tab', a2.url().includes('/account'), a2.url())
  tx = await text(a2)
  check('018 accountant sees the request with proof link', tx.includes('طلبات الإيداع') && tx.includes('عرض صورة التحويل') && tx.includes('TRX-77') || tx.includes('عرض صورة التحويل'))
  await shot(a2, '38f-accountant-review-mobile')
  const ri = await a2.$$('.dep-req input'); await ri[0].type('2400')
  await clickText(a2, '.dep-req button', 'تأكيد الإيداع'); await wait(4000)
  tx = await text(a2)
  check('018 approval adds a deposit of 2400 to the account', tx.includes('٢٬٤٠٠') || tx.includes('2,400') || tx.includes('٢٤٠٠'), tx.slice(0, 100))
  await shot(a2, '38g-accountant-after-approve-mobile'); await a2.close()
  const e2 = await newPage(true); await en(e2); await dark(e2); await login(e2, 'clienta@vert.test'); await go(e2, `/unit/${UA}/account`); await wait(1500)
  await clickText(e2, 'button', '+ Deposit'); await wait(400); await clickText(e2, '.dep-methods button', 'InstaPay'); await wait(500)
  check('018 English: unavailable message', (await text(e2)).includes('Currently unavailable'))
  await e2.screenshot({ path: 'shots/38h-client-deposit-en-dark.png' }); await e2.close()
}
console.log(`\n${pass} passed, ${fail} failed`)
await browser.close(); app.close(); rest.kill(); await server.stop(); process.exit(fail ? 1 : 0)
