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
const as = async (email, sql, args = []) => { await db.query('begin'); try { await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: (await uid(email)).id, role: 'authenticated' })]); await db.query('set local role authenticated'); await db.query(sql, args); await db.query('commit') } catch (x) { await db.query('rollback'); console.log('AS-ERR', x.message) } await db.query("select set_config('request.jwt.claims','{}',false)") }
const mgr = await uid('manager'); const cl = await uid('clienta')
const plan = (await db.query("insert into plans(unit_id,title) values ($1,'مخطط') returning id", [UA])).rows[0].id
const m = await newPage(false); await login(m, 'manager@vert.test'); await go(m, '/chat'); await wait(1500)
const reqs = []; m.on('request', r => { if (r.url().includes(':54340/rest') || r.url().includes('/rest/v1')) reqs.push(r.url().split('/').pop().split('?')[0]) })
const burst = async (arg) => { reqs.length = 0; await m.evaluate(a => window.__vertLive(a), arg); await wait(1200); return [...reqs] }
const targeted = await burst('chat_messages'); const all = await burst(undefined)
console.log('targeted', JSON.stringify(targeted)); console.log('all', JSON.stringify(all))
check('a chat message event re-reads fewer things than a full refresh', targeted.length > 0 && targeted.length < all.length, `${targeted.length} vs ${all.length}`)
check('unrelated table event does not refetch the chat', (await burst('ledger')).filter(x => x === 'chat_messages').length === 0)
// latency: new chat message -> visible
await as('acc', "insert into chat_messages(body) values ('رسالة-سرعة-1')")
const t0 = Date.now(); await m.evaluate(() => window.__vertLive('chat_messages'))
await m.waitForFunction(() => document.body.innerText.includes('رسالة-سرعة-1'), { timeout: 5000 }).catch(() => {}); const dt = Date.now() - t0
check('new chat message appears quickly after the event', (await text(m)).includes('رسالة-سرعة-1') && dt < 1500, `${dt}ms`); console.log('CHAT_LATENCY_MS', dt)
// notification latency
await go(m, '/'); await wait(1200)
const badge = () => m.evaluate(() => document.querySelector('.bell-badge')?.textContent || '0')
const b0 = await badge()
await as('clienta', "insert into media_comments(plan_id,body) values ($1,'تعليق')", [plan])
const t1 = Date.now(); await m.evaluate(() => window.__vertLive('media_comments'))
await m.waitForFunction(b => (document.querySelector('.bell-badge')?.textContent || '0') !== b, { timeout: 5000 }, b0).catch(() => {}); const dn = Date.now() - t1
check('bell updates quickly after a client comment event', (await badge()) !== b0 && dn < 1500, `${b0}->${await badge()} ${dn}ms`); console.log('NOTIF_LATENCY_MS', dn)
console.log(`\n${pass} passed, ${fail} failed`); console.log(log.filter(l => l.startsWith('PAGEERROR')).join('\n'))
await browser.close(); app.close(); rest.kill(); await server.stop(); process.exit(fail ? 1 : 0)
