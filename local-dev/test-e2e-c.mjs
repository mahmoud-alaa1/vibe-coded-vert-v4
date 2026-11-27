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
const wait = ms => new Promise(r => setTimeout(r, ms * (Number(process.env.WAITSCALE) || 1)))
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

// ---------- export covers chat tables and says it is not a backup (read-only, local)
{
  const p = await newPage(); await login(p, 'manager@vert.test'); await wait(2500); await go(p, '/'); await wait(2500)
  await p.evaluate(() => { window.__dl = []; URL.createObjectURL = b => { b.arrayBuffer().then(ab => window.__dl.push(new TextDecoder().decode(new Uint8Array(ab)))); return 'blob:x' } })
  const tx = await text(p); check('export card says data export, not a backup, and names omitted files', tx.includes('مش نسخة احتياطية') && tx.includes('صور الشات والرسائل الصوتية') && tx.includes('اتجرّب على قاعدة بيانات فاضية'))
  await clickText(p, 'button.primary', 'تصدير كل الجداول'); await wait(3000)
  const j = JSON.parse(await p.evaluate(() => window.__dl[0] || 'null') || 'null')
  const cm = j?.tables?.chat_messages ?? []
  check('export includes chat messages with reply and attachment metadata', cm.some(x => x.reply_to) && cm.some(x => x.attachment_kind === 'image' && x.attachment_path) && cm.some(x => x.attachment_kind === 'audio' && x.attachment_secs != null), JSON.stringify(cm.slice(0, 2)))
  check('export includes read markers', (j?.tables?.chat_reads ?? []).length >= 3, String(j?.tables?.chat_reads?.length))
  check('export has no file bytes (only paths)', !JSON.stringify(j).includes('data:image'))
  await shot(p, '92-export-card'); await p.close()
}

// ---------- 015: notifications bell
{
  const c = await newPage(true); await login(c, 'clienta@vert.test'); await wait(3000)
  const b0 = await c.$eval('.bell-badge', e => e.innerText).catch(() => '')
  check('015 client sees a bell with an unread badge', !!(await c.$('.bell')) && b0 !== '', b0)
  const pos = await c.evaluate(() => { const r = s => document.querySelector(s)?.getBoundingClientRect(); const b = r('.bell'), g = r('.gear'); return b && g && { bTop: b.top, gTop: g.top, same: Math.abs(b.top - g.top) < 6, w: innerWidth, bR: b.right, gR: g.right, bL: b.left, gL: g.left } })
  check('015 bell sits next to the gear in the same row', !!pos && pos.same && Math.abs(pos.bL - pos.gR) < 60 || Math.abs(pos.gL - pos.bR) < 60, JSON.stringify(pos))
  await c.click('.bell'); await wait(800)
  let txt = await c.$eval('.notif-menu', e => e.innerText).catch(() => '')
  check('015 client list shows a new report notification', txt.includes('أضاف تقريرًا جديدًا'), txt.slice(0, 300))
  check('015 client list marks them as new', txt.includes('جديد'))
  const menuFits = await c.evaluate(() => { const m = document.querySelector('.notif-menu').getBoundingClientRect(); return m.left >= 0 && m.right <= innerWidth })
  check('015 notification panel fits the phone screen', menuFits)
  await c.screenshot({ path: 'shots/97-notif-client-mobile.png' })
  await c.keyboard.press('Escape'); await c.mouse.click(5, 600); await wait(500)
  await c.reload({ waitUntil: 'networkidle0' }); await wait(2500)
  check('015 badge clears after opening the bell', !(await c.$('.bell-badge')))
  await c.click('.bell'); await wait(600); await c.click('.notif-item'); await wait(1500)
  check('015 tapping a notification opens its unit', c.url().includes('#/unit/'), c.url()); await c.close()
  const e = await newPage(); await login(e, 'eng1@vert.test'); await wait(3000)
  await e.click('.bell'); await wait(800)
  txt = await e.$eval('.notif-menu', x => x.innerText).catch(() => '')
  check('015 engineer list has no money amounts and no deposits', !/ج\.م|جنيه|EGP|إيداع/.test(txt), txt.slice(0, 400)); await e.screenshot({ path: 'shots/98-notif-engineer-desktop.png' }); await e.close()
  const m = await newPage(); await login(m, 'manager@vert.test'); await wait(3000)
  await m.click('.bell'); await wait(800)
  txt = await m.$eval('.notif-menu', x => x.innerText).catch(() => '')
  check('015 manager list shows stop/overdue/report items', txt.length > 40, txt.slice(0, 400)); await m.screenshot({ path: 'shots/99-notif-manager.png' }); await m.close()
  const en = await newPage(true); await en.evaluateOnNewDocument(() => localStorage.setItem('vert-lang', 'en')); await login(en, 'clienta@vert.test'); await wait(3000)
  await en.click('.bell'); await wait(800)
  txt = await en.$eval('.notif-menu', x => x.innerText).catch(() => '')
  check('015 English notifications', txt.includes('Notifications') && txt.includes('added a new report'), txt.slice(0, 300)); await en.screenshot({ path: 'shots/99b-notif-client-en.png' }); await en.close()
}

// ---------- 016: profile photos and unit photos
{
  const e = await newPage(true); await login(e, 'eng1@vert.test'); await wait(2000)
  await go(e, '/settings')
  check('016 settings has a profile photo picker', !!(await e.$('.photo-picker input[type=file]')))
  await (await e.$('.photo-picker input[type=file]')).uploadFile('sample-photo.png'); await wait(5000)
  check('016 engineer avatar shows in the top bar', !!(await e.$('.gear .avatar img')))
  await e.screenshot({ path: 'shots/33a-avatar-settings-mobile.png' })
  const big = await e.evaluate(async () => { const i = document.querySelector('.photo-picker .avatar img'); if (!i) return 0; const r = await fetch(i.src); return (await r.blob()).size })
  check('016 stored avatar is small (<150 KB)', big > 0 && big < 150000, String(big))
  await go(e, '/chat'); await wait(1500)
  await e.close()
  const m = await newPage(); await login(m, 'manager@vert.test'); await wait(2000)
  await go(m, '/manager/staff'); await wait(1500)
  check('016 manager sees engineer avatar in the team list', !!(await m.$('.card .avatar img')))
  await shot(m, '33b-people-avatars-desktop')
  await go(m, '/manager/clients'); await wait(1000)
  await clickText(m, 'button', 'تعديل'); await wait(500)
  check('016 manager can set a client photo', !!(await m.$('.photo-picker input[type=file]')))
  await (await m.$('.photo-picker input[type=file]')).uploadFile('sample-photo.png'); await wait(5000)
  await go(m, '/manager/units'); await wait(1000)
  await clickText(m, 'button', 'تعديل'); await wait(500)
  check('016 manager unit edit has a unit photo picker', !!(await m.$('.photo-picker input[type=file]')))
  await (await m.$('.photo-picker input[type=file]')).uploadFile('sample-photo.png'); await wait(5000)
  await go(m, '/'); await wait(1500)
  check('016 unit card shows the unit photo', !!(await m.$('img.unit-photo')))
  await shot(m, '33c-unit-photo-cards-desktop'); await m.close()
  const c = await newPage(true); await login(c, 'clienta@vert.test'); await wait(2500)
  check('016 client sees the photo on his unit', !!(await c.$('img.unit-photo, img.uc-img')) || !!(await c.$('img.unit-photo.head')))
  await shot(c, '33d-client-unit-photo-mobile'); await c.close()
  const en = await newPage(true); await en.evaluateOnNewDocument(() => { localStorage.setItem('vert-lang', 'en'); localStorage.setItem('vert-theme', 'dark') }); await login(en, 'eng1@vert.test'); await wait(2500)
  await go(en, '/settings'); await wait(1000); await shot(en, '33e-avatar-settings-en-dark'); await en.close()
}

console.log(`\n${pass} passed, ${fail} failed`)
await browser.close(); app.close(); rest.kill(); await server.stop(); process.exit(fail ? 1 : 0)
