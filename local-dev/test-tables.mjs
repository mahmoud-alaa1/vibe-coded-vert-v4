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
  await page.setViewport(mobile ? { width: 360, height: 800, isMobile: true, deviceScaleFactor: 2 } : { width: 1200, height: 800 })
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
async function run(name, email, opts, path) {
  const p = await newPage(true); if (opts.includes('dark')) await dark(p); if (opts.includes('en')) await en(p)
  await login(p, email); await go(p, path); await wait(1500)
  const info = await p.evaluate(() => { const hs = [...document.querySelectorAll('.table-wrap')].filter(e => e.scrollWidth > e.clientWidth + 1).length; const w = document.querySelector('.table-wrap'); const th = [...document.querySelectorAll('th')].map(x => x.getBoundingClientRect().height); const broken = [...document.querySelectorAll('td .btn, td .badge, td .stage, .table-wrap .btn')].filter(e => { const lh = parseFloat(getComputedStyle(e).lineHeight) || parseFloat(getComputedStyle(e).fontSize) * 1.3; return e.getBoundingClientRect().height > lh * 1.9 + 8 }).map(e => e.innerText).slice(0, 5); return { broken, hScrollAreas: hs, pageOverflow: document.documentElement.scrollWidth > innerWidth, hasWrap: !!w, scrolls: w ? w.scrollWidth > w.clientWidth : null, maxTh: Math.max(0, ...th), tabsScroll: (() => { const t = document.querySelector('.tabs'); return t ? t.scrollWidth > t.clientWidth : null })() } })
  check('tables ' + name + ': no horizontal scroll anywhere', !info.pageOverflow && info.hScrollAreas === 0, JSON.stringify(info))
  check('tables ' + name + ': buttons and badges stay on one line', info.broken.length === 0, JSON.stringify(info.broken))
  if (name.includes('timeline')) check('tables ' + name + ': Gantt scrolls sideways, page does not, names stay pinned', await p.evaluate(() => { const w = document.querySelector('.gantt-wrap'); const nm = w && w.querySelector('.g-name'); return !w || (w.scrollWidth > w.clientWidth && getComputedStyle(nm).position === 'sticky' && document.documentElement.scrollWidth <= innerWidth) }))
  await p.screenshot({ path: `shots/35-${name}.png` }); await p.close()
}
await run('client-account-ar', 'clienta@vert.test', [], `/unit/${UA}/account`)
await run('client-timeline-ar', 'clienta@vert.test', [], `/unit/${UA}/timeline`)
await run('client-timeline-en-dark', 'clienta@vert.test', ['en', 'dark'], `/unit/${UA}/timeline`)
await run('client-account-en', 'clienta@vert.test', ['en'], `/unit/${UA}/account`)
await run('engineer-timeline-ar', 'eng1@vert.test', [], `/unit/${UA}/timeline`)
await run('engineer-account-none', 'eng1@vert.test', [], `/`)
await run('engineer-timeline-edit', 'eng1@vert.test', [], `/timeline/${UA}`)
await run('manager-units-ar', 'manager@vert.test', [], `/manager/units`)
await run('manager-units-en-dark', 'manager@vert.test', ['en','dark'], `/manager/units`)
await run('manager-home-ar', 'manager@vert.test', [], `/`)
await run('manager-timeline-edit', 'manager@vert.test', [], `/manager/timeline/${UA}`)
await run('accountant-home-ar', 'acc@vert.test', [], `/`)
await run('accountant-account', 'acc@vert.test', [], `/unit/${UA}/account`)
console.log(`\n${pass} passed, ${fail} failed`)
await browser.close(); app.close(); rest.kill(); await server.stop(); process.exit(fail ? 1 : 0)
