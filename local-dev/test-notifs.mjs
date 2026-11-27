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
const cl = (await db.query("select id,full_name from profiles where email='clienta@vert.test'")).rows[0]
await db.query("insert into deposit_requests(unit_id,client_id,client_name,method,amount,proof_path) values ($1,$2,$3,'bank',5000,'deposits/x/p.jpg'),($1,$2,$3,'instapay',1200,'deposits/x/q.jpg')", [UA, cl.id, cl.full_name])
await db.query("update deposit_requests set status='rejected', review_note='الصورة مش واضحة' where method='instapay'")
const WANT = { report_added: 'reports', report_comment: 'reports', plan_added: 'plans', render_added: 'renders', item_overdue: 'timeline', deposit_added: 'account', deposit_request: 'account', deposit_rejected: 'account', low_balance: 'account', near_limit: 'account' }
const seen = new Set()
for (const [who, mobile] of [['acc', true], ['manager', false], ['clienta', true], ['eng1', true]]) {
  const p = await newPage(mobile); await login(p, who + '@vert.test'); await wait(2500)
  await p.bringToFront(); await p.click('.bell'); await wait(900)
  const items = await p.$$eval('.notif-item', els => els.map(e => ({ cls: e.className, r: e.getBoundingClientRect().toJSON(), bg: getComputedStyle(e).backgroundColor, bd: getComputedStyle(e).borderTopWidth, rad: getComputedStyle(e).borderTopLeftRadius })))
  check(`notifs ${who}: has items`, items.length > 0)
  let gaps = true; for (let i = 1; i < items.length; i++) if (items[i].r.top - (items[i - 1].r.top + items[i - 1].r.height) < 4) gaps = false
  check(`notifs ${who}: each item is its own card (border, radius, gap)`, items.every(x => x.bd === '1px' && x.rad !== '0px') && gaps)
  const fits = await p.evaluate(() => { const m = document.querySelector('.notif-menu').getBoundingClientRect(); return m.left >= 0 && m.right <= innerWidth + 1 })
  check(`notifs ${who}: panel fits the screen`, fits)
  const dr = await p.evaluate(() => { const m = document.querySelector('.notif-menu').getBoundingClientRect(); return { left: Math.round(m.left), top: Math.round(m.top), bottom: Math.round(m.bottom), h: innerHeight, back: !!document.querySelector('.notif-menu .notif-back') } })
  check(`notifs ${who}: drawer sits at the left edge, full height, with a back arrow`, dr.left === 0 && dr.top === 0 && dr.bottom >= dr.h - 1 && dr.back, JSON.stringify(dr))
  await p.evaluate(() => document.querySelector('.notif-back').click()); await wait(120)
  const mid = await p.evaluate(() => document.querySelector('.notif-menu')?.getBoundingClientRect().left ?? -9999)
  await wait(500)
  check(`notifs ${who}: arrow slides the drawer back out`, mid < 0 && !(await p.$('.notif-menu')), String(mid))
  await p.click('.bell'); await wait(900)
  await shot(p, `44-notifs-${who}-${mobile ? 'mobile' : 'desktop'}`)
  // tap every distinct kind and check where it lands
  const kinds = [...new Set(items.map(x => x.cls.split(' ').find(c => WANT[c] !== undefined || c === 'support_message')).filter(Boolean))]
  for (const k of kinds) {
    seen.add(k)
    if (!(await p.$('.notif-menu'))) await p.click('.bell'); await wait(500)
    await p.click(`.notif-item.${k}`); await wait(1300)
    const u = p.url()
    check(`notifs ${who}: tapping ${k} opens ${k === 'support_message' ? '/support' : '/unit/<id>/' + WANT[k]}`, k === 'support_message' ? u.endsWith('#/support') : new RegExp(`#/unit/[0-9a-f-]+/${WANT[k]}$`).test(u), u)
    await go(p, '/'); await wait(1200)
  }
  await p.close()
}
console.log('KINDS TESTED', [...seen].join(','))
await db.end(); await browser.close(); app.close(); rest.kill(); await server.stop(); console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
