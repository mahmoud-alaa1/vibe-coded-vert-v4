import { start } from './db.mjs'
import { startRest } from './rest.mjs'
import { startServer } from './server.mjs'
import puppeteer from 'puppeteer-core'
import pg from 'pg'
const server = await start(); const rest = startRest(); const app = startServer()
await new Promise(r => setTimeout(r, 2500))
const BASE = 'http://localhost:54340/'
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--lang=ar'] })
let pass = 0, fail = 0
const check = (n, ok, info = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n} ${ok ? '' : info}`) }
const wait = ms => new Promise(r => setTimeout(r, ms))
const db = new pg.Client({ connectionString: 'postgres://postgres:pw@localhost:54329/vert' }); db.on('error', () => {}); await db.connect()
const ctx = await browser.createBrowserContext(); const p = await ctx.newPage(); await p.setViewport({ width: 390, height: 800, isMobile: true, deviceScaleFactor: 2 })
await p.goto(BASE + '#/login', { waitUntil: 'networkidle0' }); await p.type('input[type=email]', 'manager@vert.test'); await p.type('input[type=password]', 'Test#12345')
await Promise.all([p.click('button.primary'), wait(1500)]); await p.waitForNetworkIdle({ idleTime: 500 })
// force a frozen unit: safety limit above balance
await db.query("update units set safety_limit = 99999999 where code='A-12'")
await p.goto(BASE + '#/manager/units', { waitUntil: 'networkidle0' }); await p.reload({ waitUntil: 'networkidle0' }); await wait(800)
const r = await p.$$eval('table .badge.danger', b => b.map(x => ({ lines: x.getClientRects().length, h: x.getBoundingClientRect().height, ws: getComputedStyle(x).whiteSpace, sameRowAsBalance: Math.abs(x.getBoundingClientRect().top - x.parentElement.getBoundingClientRect().top) < 8 })))
console.log(JSON.stringify(r))
check('a frozen badge exists', r.length > 0)
check('badge is one line (nowrap, single rect, short height)', r.every(x => x.lines === 1 && x.ws === 'nowrap' && x.h < 28), JSON.stringify(r))
await p.screenshot({ path: 'shots/190-units-badge.png', fullPage: false })
// settings: supplier categories live in بيانات الاختيار
await p.goto(BASE + '#/settings', { waitUntil: 'networkidle0' }); await p.reload({ waitUntil: 'networkidle0' }); await wait(800)
const open = async id => { await p.evaluate(i => document.querySelector(`[data-section=${i}] .set-head`).click(), id); await wait(500) }
await open('general'); let tx = await p.evaluate(() => document.body.innerText); check('general no longer has supplier categories', !tx.includes('فئات الموردين')); await open('general')
await open('select-data'); tx = await p.evaluate(() => document.body.innerText)
check('select-data has craftsman trades, supplier categories and items', tx.includes('فئات الصنايعية') && tx.includes('فئات الموردين') && tx.includes('البنود'))
const n0 = (await db.query('select count(*)::int n from supplier_categories')).rows[0].n

await p.screenshot({ path: 'shots/191-selectdata-supplier-cats.png' })
console.log('cats', n0)
console.log(`\n${pass} passed, ${fail} failed`)
await browser.close(); app.close(); rest.kill(); await server.stop(); process.exit(fail ? 1 : 0)
