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
async function run(name, mobile, opts) {
  const p = await newPage(mobile); if (opts.includes('dark')) await dark(p); if (opts.includes('en')) await en(p)
  await p.goto(BASE + '#/login', { waitUntil: 'networkidle0' }); await wait(800)
  const info = await p.evaluate(() => ({ fb: document.querySelector('a[aria-label=Facebook]')?.href, ig: document.querySelector('a[aria-label=Instagram]')?.href, sup: document.querySelector('.support-link')?.href, overflow: document.documentElement.scrollWidth > innerWidth, order: (() => { const l = document.querySelector('.logo-h').getBoundingClientRect().bottom, k = document.querySelector('.login-links').getBoundingClientRect().top, e = document.querySelector('input[type=email]').getBoundingClientRect().top; return l <= k && k < e })(), supBelowLang: (() => { const lang = document.querySelector('button.link').getBoundingClientRect(), sp = document.querySelector('.support-link').getBoundingClientRect(); return sp.top >= lang.bottom - 1 && !document.querySelector('.login-links .support-link') })(), centered: (() => { const f = document.querySelector('.login').getBoundingClientRect(), mid = f.left + f.width / 2, c = r => Math.abs(r.left + r.width / 2 - mid) < 3; return c(document.querySelector('.login-links').getBoundingClientRect()) && c(document.querySelector('.tagline').getBoundingClientRect()) && getComputedStyle(document.querySelector('.tagline')).textAlign === 'center' && document.querySelector('.login-links').scrollWidth <= f.width && (() => { const a = [...document.querySelectorAll('.login-links a')].map(x => x.getBoundingClientRect()); const L = Math.min(...a.map(x => x.left)), R = Math.max(...a.map(x => x.right)); return Math.abs((L + R) / 2 - mid) < 3 })() })() }))
  check('login ' + name + ' (office pin wired, beside the social icons)', await p.evaluate(() => { const a = document.querySelector('a[aria-label="Office location"], a[aria-label="موقع المكتب"]'); return !!a && a.href === 'https://maps.app.goo.gl/ofGsaq2zepniA6bg7' && a.parentElement.className === 'login-links' }))
  check('login ' + name + ' (instagram wired)', /instagram.com\/vert4decor$/.test(info.ig)); check('login ' + name + ' (facebook wired)', /share\/1FF83QnmLX/.test(info.fb)); check('login ' + name + ': icons under logo, above the form, no overflow', !!info.fb && !!info.ig && /wa\.me\/201026848555/.test(info.sup) && info.order && !info.overflow, JSON.stringify(info)); check('login ' + name + ': support is below the language toggle, not in the icons row', info.supBelowLang, JSON.stringify(info)); check('login ' + name + ': tagline and icons centered', info.centered, JSON.stringify(info))
  await p.screenshot({ path: `shots/36-login-${name}.png` }); await p.close()
}
await run('ar-mobile', true, [])
await run('ar-desktop', false, [])
await run('en-mobile-dark', true, ['en', 'dark'])
await run('ar-mobile-dark', true, ['dark'])
console.log(`\n${pass} passed, ${fail} failed`)
await browser.close(); app.close(); rest.kill(); await server.stop(); process.exit(fail ? 1 : 0)
