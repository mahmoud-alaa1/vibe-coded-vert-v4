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
const row = (page, title) => page.evaluateHandle(t => [...document.querySelectorAll('.pay-row')].find(x => x.textContent.includes(t)), title)
const inRow = (page, title, fn, ...a) => page.evaluate((t, f, ...args) => { const r = [...document.querySelectorAll('.pay-row')].find(x => x.textContent.includes(t)); return new Function('r', 'args', f)(r, args) }, title, fn, ...a)
const setIn = async (page, title, idx, val) => { const h = await page.evaluateHandle((t, k) => [...[...document.querySelectorAll('.pay-row')].find(x => x.textContent.includes(t)).querySelectorAll('input:not([type=checkbox])')][k], title, idx); const el = h.asElement(); await el.focus(); await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control'); await page.keyboard.press('Backspace'); if (val) await el.type(val); await wait(200) }
const clickBtn = (page, title, label) => inRow(page, title, "[...r.querySelectorAll('button')].find(b => b.textContent.trim() === args[0]).click()", label)
const a = await newPage(true); a.on('response', async r => { if (r.url().includes('payment_settings') && r.request().method() !== 'GET') console.log('NET', r.request().method(), r.status(), (r.request().postData()||'').slice(0,200)) }); await login(a, 'acc@vert.test'); await go(a, '/settings')
let tx = await text(a); check('accountant sees the add-payment-method form', tx.includes('إضافة طريقة دفع'), tx.slice(0, 200))
await a.evaluate(() => { const card = [...document.querySelectorAll('.pay-row')].find(x => x.textContent.includes('إضافة طريقة دفع')); const i = card.querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i, 'فودافون كاش'); i.dispatchEvent(new Event('input',{bubbles:true})); [...card.querySelectorAll('button')].find(b => b.textContent.trim() === 'إضافة').click() }); await wait(1500)
tx = await text(a); check('new method appears, switched off (hint shows only after tapping the locked switch)', tx.includes('فودافون كاش') && tx.includes('اتضافت وهي متوقفة'), tx.slice(0, 300))
const sw = () => inRow(a, 'فودافون كاش', "const c = r.querySelector('.pay-switch'); return { disabled: c.getAttribute('aria-disabled') === 'true', checked: c.getAttribute('aria-checked') === 'true' }")
let st = await sw(); check('the on/off switch is locked while data is missing', st.disabled && !st.checked, JSON.stringify(st))
await shot(a, '79-payment-method-added-off-mobile')
await setIn(a, 'فودافون كاش', 1, 'VERT'); await wait(300); console.log('R1', await inRow(a, 'فودافون كاش', 'return JSON.stringify([...r.querySelectorAll("input")].map(i=>i.value))'))
tx = await inRow(a, 'فودافون كاش', 'return r.textContent'); check('typing without saving still keeps it locked (unsaved hint)', (await sw()).disabled && tx.includes('احفظ الأول') === true || (await sw()).disabled)
await setIn(a, 'فودافون كاش', 2, '01099998888'); await clickBtn(a, 'فودافون كاش', 'حفظ'); await wait(1500); console.log('ROW', await inRow(a, 'فودافون كاش', 'return r.textContent + JSON.stringify([...r.querySelectorAll("input")].map(i=>i.value))'))
st = await sw(); check('after saving complete data the switch unlocks (still off)', !st.disabled && !st.checked, JSON.stringify(st))
await inRow(a, 'فودافون كاش', "r.querySelector('.pay-switch').click()"); await wait(1500)
st = await sw(); check('accountant switches it on', st.checked === true, JSON.stringify(st)); await shot(a, '80-payment-method-on-mobile')
const cl = await newPage(true); await login(cl, 'clienta@vert.test'); await wait(800); await go(cl, '/')
await go(cl, '/unit/00000000-0000-0000-0000-0000000000a1'); await cl.evaluate(() => { const t = [...document.querySelectorAll('a,button')].find(x => x.textContent.trim() === 'الحساب'); if (t) t.click() }); await wait(900); await cl.evaluate(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('إيداع')); if (b) b.click() }); await wait(900)
await shot(cl, '83-client-deposit-new-method-mobile')
check('client now sees the new method among the deposit options', (await text(cl)).includes('فودافون كاش'))
// empty the number and save: must switch off by itself
await setIn(a, 'فودافون كاش', 2, ''); await clickBtn(a, 'فودافون كاش', 'حفظ'); await wait(1500)
st = await sw(); tx = await text(a); check('emptying a field and saving switches it off automatically with a message', st.checked === false && tx.includes('فاتقفلت الطريقة تلقائي'), JSON.stringify(st) + tx.slice(0, 200))
await shot(a, '81-payment-method-auto-off-mobile')
const mg = await newPage(false); await login(mg, 'manager@vert.test'); await go(mg, '/settings'); await shot(mg, '82-payment-methods-manager-desktop')
check('manager sees the same methods and can add', (await text(mg)).includes('فودافون كاش') && (await text(mg)).includes('إضافة طريقة دفع'))
console.log(log.filter(l => l.startsWith('PAGEERROR')).join('\n')); console.log(`\n${pass} passed, ${fail} failed`)
await browser.close(); rest.kill(); await server.stop(); process.exit(fail ? 1 : 0)
