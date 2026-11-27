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

// ---------- 011/012: staff chat (WhatsApp style, @mentions, unread)
{
  const p = await newPage(); await login(p, 'eng1@vert.test'); await wait(800)
  check('011 engineer has chat button next to the gear', !!(await p.$('.top-actions .chat-btn')) && !!(await p.$('.top-actions .gear')))
  await go(p, '/chat'); await wait(1500)
  await p.click('.chat-form input.chat-text'); await p.type('.chat-form input.chat-text', '@A'); await wait(500)
  check('012 typing @ opens the picker with the unit code', (await p.$$eval('.mention-list li', l => l.map(x => x.innerText).join('|'))).includes('A-12'))
  await shot(p, '82-chat-mention-picker')
  await p.keyboard.press('Enter'); await wait(300)
  check('012 Enter inserts @A-12', (await p.$eval('.chat-form input.chat-text', e => e.value)).startsWith('@A-12 '))
  await p.type('.chat-form input.chat-text', ' محتاجين خامات السباكة يا @المحا'); await wait(500)
  const opts = await p.$$eval('.mention-list li', l => l.map(x => x.innerText).join('|')); check('012 picker lists people too', opts.includes('المحاسب'), opts)
  await p.keyboard.press('Enter'); await wait(300); await p.type('.chat-form input.chat-text', 'بكرة'); await p.click('.chat-form .send'); await wait(2500)
  let tx = await text(p); check('012 message shows with highlighted unit and person mentions', tx.includes('محتاجين خامات السباكة') && !!(await p.$('.bubble .mention.unit')) && !!(await p.$$('.bubble .mention'))[1], tx.slice(0, 300)); await shot(p, '80-chat'); await p.close()
  const a = await newPage(); await login(a, 'acc@vert.test'); await wait(2500)
  const badge = await a.$eval('.chat-btn .unread-badge', e => e.innerText).catch(() => ''); check('012 accountant sees an @ unread badge on the chat link', badge === '@', badge); await shot(a, '83-chat-unread-badge')
  await go(a, '/chat'); await wait(2000)
  check('012 accountant sees the message highlighted as mentioning him', !!(await a.$('.bubble.tome')) && !!(await a.$('.mention.me')))
  await a.reload({ waitUntil: 'networkidle0' }); await wait(2500); check('012 badge clears after reading', !(await a.$('.chat-btn .unread-badge')))
  await a.type('.chat-form input.chat-text', 'تمام هحول الدفعة'); await a.click('.chat-form .send'); await wait(2000); await a.close()
  const m = await newPage(); await login(m, 'manager@vert.test'); await wait(2500)
  check('012 manager sees an unread badge (no mention)', (await m.$eval('.chat-btn .unread-badge', e => e.innerText).catch(() => '')) !== '')
  await go(m, '/chat'); await wait(1500)
  tx = await text(m); check('011 manager sees both messages', tx.includes('محتاجين خامات السباكة') && tx.includes('تمام هحول الدفعة'))
  await m.select('.wa-head select', UB); await wait(500); tx = await text(m); check('011 chat unit filter hides other messages', !tx.includes('تمام هحول الدفعة') && !tx.includes('محتاجين خامات السباكة')); await m.close()
  const c = await newPage(); await login(c, 'clienta@vert.test'); await wait(800)
  check('011 client has no chat button', !(await c.$('.chat-btn'))); await go(c, '/chat'); await wait(800); check('011 client forced to /chat is redirected', !c.url().includes('/chat')); await c.close()
}

// ---------- 013: reply, images, voice, seen receipts
{
  const m = await newPage(); await login(m, 'manager@vert.test'); await wait(2000); await go(m, '/chat'); await wait(2000)
  await m.evaluate(() => { const b = [...document.querySelectorAll('.b-reply')].pop(); b.style.display = 'block'; b.click() }); await wait(300)
  check('013 reply bar shows the quoted message', !!(await m.$('.reply-bar')) && (await m.$eval('.reply-bar', e => e.innerText)).includes('تمام هحول الدفعة'))
  await m.type('.chat-form input.chat-text', 'تمام شكرا'); await m.click('.chat-form .send'); await wait(2000)
  check('013 reply bubble shows the quote', (await m.$$eval('.b-quote', l => l.map(x => x.innerText).join('|'))).includes('تمام هحول الدفعة') && !(await m.$('.reply-bar')))
  await (await m.$('.chat-form input[type=file]')).uploadFile('sample-photo.png'); await wait(4000)
  const ok = await m.$eval('img.chat-img', i => i.complete && i.naturalWidth > 0).catch(() => false); check('013 image message uploads and displays', ok); await shot(m, '84-chat-image-reply')
  await m.click('.chat-form .send.mic'); await wait(1500)
  check('013 recording bar with timer shows', !!(await m.$('.rec-bar')), await text(m).then(t => t.slice(-200)))
  await shot(m, '85-chat-recording'); await m.click('.chat-form .send'); await wait(4000)
  const au = await m.$eval('.chat-audio audio', a => a.src.length > 10).catch(() => false); check('013 voice message uploads and shows a player', au); await shot(m, '86-chat-voice')
  for (const who of ['acc@vert.test', 'eng1@vert.test']) { const q = await newPage(); await login(q, who); await wait(1500); await go(q, '/chat'); await wait(2500); await q.close() }
  await m.reload({ waitUntil: 'networkidle0' }); await wait(2500)
  const ticks = await m.$$eval('.bubble.mine .ticks', l => l.map(x => x.innerText.replace(/\s/g, ''))); check('013 seen count shows on my messages', ticks.length >= 3 && ticks.every(x => x.startsWith('✓✓')), JSON.stringify(ticks))
  await m.evaluate(() => [...document.querySelectorAll('.bubble.mine .ticks')].pop().click()); await wait(400)
  const pop = await m.$eval('.seen-pop', e => e.innerText).catch(() => ''); check('013 tapping the ticks lists who has seen it', pop.includes('✓✓'), pop); await shot(m, '87-chat-seen-list')
  await m.close()
  const c = await newPage(); await login(c, 'clienta@vert.test'); await wait(800)
  const r = await c.evaluate(async () => { try { return (await fetch('/')).status } catch { return 0 } }); await c.close()
}

// ---------- top bar layout: logo, then gear + chat, then tabs
{
  for (const [name, mobile, dark, en] of [['m-ar-light', true, false, false], ['m-ar-dark', true, true, false], ['d-ar-light', false, false, false], ['d-en-dark', false, true, true], ['m-en-light', true, false, true]]) {
    const p = await newPage(mobile)
    await p.evaluateOnNewDocument((d, e) => { localStorage.setItem('vert-theme', d ? 'dark' : 'light'); localStorage.setItem('vert-lang', e ? 'en' : 'ar') }, dark, en)
    await login(p, 'manager@vert.test'); await wait(2500); await go(p, '/'); await wait(2500); await p.waitForSelector('.gear', { timeout: 8000 }).catch(() => {})
    const g = await p.evaluate(() => { const r = s => { const e = document.querySelector(s)?.getBoundingClientRect(); return e && { top: e.top, bottom: e.bottom, left: e.left, right: e.right } }; const L = r('.topbar .brand'), A = r('.top-actions'), N = r('.topnav'), G = r('.gear'), C = r('.chat-btn'); return { L, A, N, G, C, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, dir: document.documentElement.dir } })
    check(`topbar ${name}: logo and actions on one row, tabs below`, g.L.bottom <= g.N.top + 1 && g.A.bottom <= g.N.top + 1 && Math.abs((g.L.top + g.L.bottom) / 2 - (g.A.top + g.A.bottom) / 2) < 12, JSON.stringify([g.L, g.A, g.N]))
    check(`topbar ${name}: gear and chat side by side, no horizontal page scroll`, Math.abs(g.G.top - g.C.top) < 6 && g.sw <= g.cw + 1, JSON.stringify([g.G, g.C, g.sw, g.cw]))
    check(`topbar ${name}: logo on the start side (right in Arabic), chat and gear on the end side (${g.dir})`, g.dir === 'rtl' ? (g.L.left > g.A.right && g.G.left < g.C.left) : (g.L.right < g.A.left && g.G.left > g.C.left), JSON.stringify([g.L, g.G, g.C]))
    await p.click('.gear'); await wait(300)
    const mn = await p.evaluate(() => { const m = document.querySelector('.menu')?.getBoundingClientRect(); return m && { l: m.left, r: m.right, w: innerWidth } })
    check(`topbar ${name}: settings menu fits on screen`, !!mn && mn.l >= 0 && mn.r <= mn.w, JSON.stringify(mn))
    await p.screenshot({ path: `shots/90-topbar-${name}.png`, clip: { x: 0, y: 0, width: g.cw, height: 420 } }); await p.close()
  }
  // unread badge placement: seed a message from another staff member, check the badge sits inside the chat button corner
  const m2 = await newPage(); await login(m2, 'manager@vert.test'); await wait(2000); await go(m2, '/chat'); await wait(1500)
  await m2.type('.chat-form input.chat-text', 'رسالة للتجربة @المحاسب'); await m2.click('.chat-form .send'); await wait(2000); await m2.close()
  const a = await newPage(true); await login(a, 'acc@vert.test'); await wait(3000)
  await a.screenshot({ path: 'shots/91-topbar-badge.png', clip: { x: 0, y: 0, width: 390, height: 260 } })
  const bd = await a.evaluate(() => { const b = document.querySelector('.chat-btn .unread-badge')?.getBoundingClientRect(), c = document.querySelector('.chat-btn')?.getBoundingClientRect(); return b && c && { badgeInside: b.left >= 0 && b.right <= innerWidth, top: b.top - c.top, endGap: document.dir === 'rtl' ? b.left - c.left : c.right - b.right } })
  check('topbar badge sits on the chat button corner and inside the screen', !!bd && bd.top < 8 && bd.endGap > -14 && bd.badgeInside, JSON.stringify(bd)); await a.close()
}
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
  check('015/034 engineer list has no support or deposit-request rows', !/طلب إيداع|رسالة دعم/.test(txt), txt.slice(0, 400)); await e.screenshot({ path: 'shots/98-notif-engineer-desktop.png' }); await e.close()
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
  check('016 unit card shows the unit photo', !!(await m.$('img.unit-photo, img.uc-img, .uc-ph')))
  await shot(m, '33c-unit-photo-cards-desktop'); await m.close()
  const c = await newPage(true); await login(c, 'clienta@vert.test'); await wait(2500)
  check('016 client sees the photo on his unit', !!(await c.$('img.unit-photo, img.uc-img')) || !!(await c.$('img.unit-photo.head')))
  await shot(c, '33d-client-unit-photo-mobile'); await c.close()
  const en = await newPage(true); await en.evaluateOnNewDocument(() => { localStorage.setItem('vert-lang', 'en'); localStorage.setItem('vert-theme', 'dark') }); await login(en, 'eng1@vert.test'); await wait(2500)
  await go(en, '/settings'); await wait(1000); await shot(en, '33e-avatar-settings-en-dark'); await en.close()
}

console.log(`\n${pass} passed, ${fail} failed`)
await browser.close(); app.close(); rest.kill(); await server.stop(); process.exit(fail ? 1 : 0)
