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
const id = async e => (await db.query('select id from profiles where email=$1', [e + '@vert.test'])).rows[0].id
const ids = { acc: await id('acc'), eng1: await id('eng1'), eng2: await id('eng2'), manager: await id('manager') }
async function say(who, body) { await db.query('begin'); await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: ids[who] })]); await db.query('insert into chat_messages(body) values ($1)', [body]); await db.query('commit'); await wait(40) }
await say('eng1', 'السلام عليكم'); await say('eng1', 'خلصت تركيب السباكة في فيلا 5'); await say('manager', 'تمام يا هندسة، ابعت صور التقرير النهاردة')
await say('acc', 'تم تسجيل دفعة جديدة'); await say('acc', 'رسالة طويلة شوية عشان نشوف شكل الفقاعة لما النص يعدي سطر واحد ويكمل على سطر تاني وتالت، ونتأكد إن الحجم مناسب ومريح للقراءة على الموبايل.')
await say('eng2', 'تمام'); await say('manager', 'ok')
await db.query("insert into chat_reads(user_id,last_read_at) values ($1, now()), ($2, now()) on conflict (user_id) do update set last_read_at=excluded.last_read_at", [ids.eng1, ids.manager])
console.log('seeded')
for (const [who, mobile, tag] of [['acc', true, 'mobile'], ['manager', false, 'desktop']]) {
  console.log('page', who); const p = await newPage(mobile); await login(p, who + '@vert.test'); console.log('in'); await p.goto(BASE + '#/chat'); await wait(4000); console.log('went')
  console.log('shot'); const tick = await p.$('.ticks'); console.log('tick', !!tick); if (tick) { await p.evaluate(e => e.click(), tick); await wait(400) }; console.log('clicked')
  await p.screenshot({ path: `shots/${process.env.PFX || '47'}-chat-${who}-${tag}.png` })
  const m = await p.evaluate(() => ({ vw: innerWidth, sw: document.documentElement.scrollWidth, bubbles: [...document.querySelectorAll('.bubble')].map(b => { const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)] }), chat: (() => { const r = document.querySelector('.chat').getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)] })() }))
  console.log(who, JSON.stringify(m)); await p.close()
}
await db.end(); await browser.close(); app.close(); rest.kill(); await server.stop(); process.exit(0)
