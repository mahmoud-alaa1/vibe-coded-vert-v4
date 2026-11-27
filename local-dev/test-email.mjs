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
const tok = p => p.evaluate(() => { const k = Object.keys(localStorage).find(x => x.startsWith('sb-')); const j = JSON.parse(localStorage.getItem(k)); return j.access_token })
const call = async (p, path, method, body) => p.evaluate(async (path, method, body, token) => { const r = await fetch(path, { method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token, apikey: 'x', Prefer: 'return=representation' }, body: JSON.stringify(body) }); return { s: r.status, t: await r.text() } }, path, method, body, await tok(p))
{
  // non-managers cannot change an e-mail, by any route
  for (const who of ['acc', 'eng1', 'clienta']) {
    const p = await newPage(); await login(p, `${who}@vert.test`)
    const cid = await p.evaluate(() => { const k = Object.keys(localStorage).find(x => x.startsWith('sb-')); return JSON.parse(localStorage.getItem(k)).user.id })
    let r = await call(p, '/functions/v1/admin-users', 'POST', { action: 'update_email', id: cid, email: who + '2@vert.test' })
    check(`019 ${who}: edge function refuses`, r.s === 403, r.t)
    r = await call(p, `/rest/v1/profiles?id=eq.${cid}`, 'PATCH', { email: who + '3@vert.test' })
    check(`019 ${who}: direct profile update of email refused`, r.s >= 400, r.t)
    await p.close()
  }
  // manager changes a client's e-mail through the UI
  const m = await newPage(); await login(m, 'manager@vert.test'); await go(m, '/manager/clients'); await wait(1200)
  check('019 manager sees client e-mail', (await text(m)).includes('clienta@vert.test'))
  const cards = await m.$$('.card')
  let done = false
  for (const c of cards) { if ((await c.evaluate(x => x.innerText)).includes('clienta@vert.test')) { const b = await c.$('button.small'); await b.click(); done = true; break } }
  await wait(800)
  check('019 manager edit form has an e-mail field', done && !!(await m.$('form input[type=email]')))
  const f = await m.$('form input[type=email]'); await f.focus(); await f.evaluate(e => e.select()); await f.type('client.new@vert.test')
  await shot(m, '39a-manager-edit-email')
  console.log('FORM', await m.evaluate(() => { const f = document.querySelector('form'); return f.checkValidity() + ' ' + [...f.elements].map(e => e.tagName + ':' + e.type + ':' + e.value).join(',') }))
  await m.evaluate(() => document.querySelector('form').requestSubmit()); await wait(2500)
  console.log('AFTER', (await text(m)).slice(0, 600).replace(/\n/g, ' | '))
  check('019 manager: new e-mail shown', (await text(m)).includes('client.new@vert.test'))
  const c2 = await newPage(); await login(c2, 'client.new@vert.test')
  check('019 client signs in with the new e-mail', !(await c2.evaluate(() => location.hash)).includes('login'))
  const c3 = await newPage(); await login(c3, 'clienta@vert.test')
  check('019 old e-mail no longer signs in', (await c3.evaluate(() => location.hash)).includes('login'))
  // manager can also change an accountant / engineer / manager
  const r2 = await call(m, '/functions/v1/admin-users', 'POST', { action: 'update_email', id: '00000000-0000-0000-0000-000000000000', email: 'bad' })
  check('019 bad e-mail rejected', r2.s === 400)
}
console.log(`\n${pass} passed, ${fail} failed`)
await browser.close(); app.close(); rest.kill(); await server.stop(); process.exit(fail ? 1 : 0)
