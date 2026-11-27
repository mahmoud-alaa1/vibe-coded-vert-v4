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
async function run(name, email, mobile, opts, path = '/manager/units') {
  const p = await newPage(mobile); if (opts.includes('dark')) await dark(p); if (opts.includes('en')) await en(p)
  await login(p, email); await go(p, path); await wait(1200)
  const info = await p.evaluate(() => { const n = document.querySelector('.navbar').getBoundingClientRect(), h = document.querySelector('.topbar').getBoundingClientRect(), a = document.querySelector('.topnav a.active'), ar = a?.getBoundingClientRect(); return { navTop: n.top, topbarBottom: h.bottom, overflow: document.documentElement.scrollWidth > innerWidth, activeBg: a && getComputedStyle(a).backgroundColor, w: innerWidth } })
  check('tabs ' + name + ' sit below the green header on the page color, no overflow', Math.abs(info.navTop - info.topbarBottom) < 3 && !info.overflow, JSON.stringify(info))
  await p.screenshot({ path: `shots/34-${name}.png` }); await p.close()
}
await run('manager-ar-desktop', 'manager@vert.test', false, [])
await run('manager-ar-mobile', 'manager@vert.test', true, [])
await run('manager-ar-mobile-dark', 'manager@vert.test', true, ['dark'])
await run('manager-en-desktop-dark', 'manager@vert.test', false, ['en', 'dark'])
await run('manager-en-mobile', 'manager@vert.test', true, ['en'])
await run('engineer-ar-mobile', 'eng1@vert.test', true, [], '/reports')
console.log(`\n${pass} passed, ${fail} failed`)
await browser.close(); app.close(); rest.kill(); await server.stop(); process.exit(fail ? 1 : 0)
