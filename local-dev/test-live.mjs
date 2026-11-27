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
import pg from 'pg'
const db = new pg.Client({ connectionString: 'postgres://postgres:pw@localhost:54329/vert' }); db.on('error', () => {}); await db.connect()
const eng = (await db.query("select id from profiles where email='eng1@vert.test'")).rows[0].id
const cl = (await db.query("select id,full_name from profiles where email='clienta@vert.test'")).rows[0]
// staff (accountant) sits on the chat page; a new message arrives from the database and must show up with no reload
const acc = await newPage(true); await login(acc, 'acc@vert.test'); await go(acc, '/chat'); await wait(1500)
const before = await text(acc)
check('live: new message not shown yet', !before.includes('رسالة لحظية 123'))
await db.query('begin'); await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: eng })]); await db.query("insert into chat_messages(body) values ('رسالة لحظية 123')"); await db.query('commit')
let seen = false; for (let i = 0; i < 30 && !seen; i++) { await wait(1000); seen = (await text(acc)).includes('رسالة لحظية 123') }
check('live: chat message appears without reload (<30s)', seen)
// bell badge on a client's home page grows by itself
const c = await newPage(true); await login(c, 'clienta@vert.test'); await wait(2000)
const badge = async () => c.evaluate(() => { const b = document.querySelector('.bell-badge'); return b ? parseInt(b.textContent) || 0 : 0 })
const b0 = await badge()
await db.query("insert into deposit_requests(unit_id,client_id,client_name,method,amount,proof_path) values ($1,$2,$3,'bank',777,'deposits/x/z.jpg')", ['00000000-0000-0000-0000-0000000000a1', cl.id, cl.full_name])
await db.query("update deposit_requests set status='rejected', review_note='x', reviewed_at=now() where amount=777")
let b1 = b0; for (let i = 0; i < 30 && b1 === b0; i++) { await wait(1000); b1 = await badge() }
check(`live: bell badge changes by itself (${b0} -> ${b1})`, b1 !== b0)
// silent refresh must not wipe what the user is typing in the chat box
await acc.type('.chat-text', 'مسودة')
await wait(17000)
const typed = await acc.evaluate(() => [...document.querySelectorAll('input.chat-text')].some(e => e.value.includes('مسودة')))
check('live: draft text survives a refresh cycle', typed)
await acc.screenshot({ path: 'shots/45-live-chat.png' })
await db.end(); await browser.close(); app.close(); rest.kill(); await server.stop(); console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
