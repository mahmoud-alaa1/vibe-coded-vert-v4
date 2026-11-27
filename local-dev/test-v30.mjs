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
const row = (page, title) => page.evaluateHandle(t => [...document.querySelectorAll('.pay-row')].find(x => x.textContent.includes(t)), title)
import pg from 'pg'
const db = new pg.Client({ connectionString: 'postgres://postgres:pw@localhost:54329/vert' }); db.on('error', () => {}); await db.connect()
const uid = async e => (await db.query('select id,full_name from profiles where email=$1', [e + '@vert.test'])).rows[0]
const go = async (page, hash) => { await page.goto(BASE + '#' + hash, { waitUntil: 'networkidle0' }); await page.reload({ waitUntil: 'networkidle0' }); await wait(600) }
const eng1 = await uid('eng1'), clienta = await uid('clienta')
console.log(JSON.stringify((await db.query('select code,name,address,client_id from units order by code')).rows), JSON.stringify((await db.query('select unit_id,engineer_id from unit_engineers')).rows))

// 1. client: no Home tab / no nav bar, lands on the unit cards
const ca = await newPage(true); await login(ca, 'clienta@vert.test'); await go(ca, '/')
check('client has no nav bar / Home tab', !(await ca.$('nav.topnav')))
check('client lands on the unit cards', !!(await ca.$('a.unit-card.wide')) && ca.url().endsWith('#/'))
await shot(ca, '104-client-home-cards-mobile')
// 2. home cards for the project manager: big first card, content
const en = await newPage(true); await login(en, 'eng1@vert.test'); await go(en, '/')
const cards = await en.$$eval('a.unit-card', els => els.map(e => ({ big: e.classList.contains('big'), txt: e.innerText.replace(/\s+/g, ' ') })))
check('first card is the big full-width card', cards.length >= 2 && cards[0].big && !cards[1].big, JSON.stringify(cards.map(c => c.big)))
check('card shows status, project manager, progress', /شغالة|متوقفة ماليا/.test(cards[0].txt) && cards[0].txt.includes('مدير المشروع') && cards[0].txt.includes('%'), cards[0].txt)
check('project manager card shows the balance (read-only account, 034)', cards.some(c => c.txt.includes('الرصيد المتاح')))
await shot(en, '105-engineer-home-cards-mobile')
const mgr = await newPage(false); await login(mgr, 'manager@vert.test'); await go(mgr, '/')
// accountant/client see balance on card
check('client card shows the available balance and PM name', (await ca.$$eval('a.unit-card', e => e.map(x => x.innerText)))[0].includes('الرصيد المتاح'))
// ranking: freeze one unit's rule via data: check order function by DOM: stopped first
const stoppedFirst = await db.query('select code, name from units')
await ca.close()
// 3. unit photo by the assigned project manager only
const mine = (await db.query('select unit_id from unit_engineers where engineer_id=$1 limit 1', [eng1.id])).rows[0].unit_id
const foreign = (await db.query('select id from units where id not in (select unit_id from unit_engineers where engineer_id=$1) limit 1', [eng1.id])).rows[0]?.id
await go(en, `/unit/${mine}/plans`)
check('assigned project manager sees the unit photo picker', !!(await en.$('.unit-head .photo-picker input[type=file]')))
await (await en.$('.unit-head .photo-picker input[type=file]')).uploadFile('sample-photo.png'); await wait(2500)
check('unit photo saved by the project manager', !!(await db.query('select photo_path from units where id=$1 and photo_path is not null', [mine])).rowCount)
await shot(en, '106-engineer-unit-photo-set-mobile')
if (foreign) { await go(en, `/unit/${foreign}/plans`); check('foreign unit has no photo picker for the project manager', !(await en.$('.unit-head .photo-picker'))) }
// DB level: foreign unit photo refused
let denied = false
if (foreign) { await db.query('begin'); await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: eng1.id })]); try { await db.query('set local role authenticated'); await db.query('select set_unit_photo($1, null)', [foreign]) } catch { denied = true } await db.query('rollback') }
check('database refuses a photo change on a foreign unit', !foreign || denied)

// 4. plans: PDF / DWG only
await go(en, `/unit/${mine}/plans`)
const inp = async f => { const el = await en.$('form input[type=file]'); await el.uploadFile(f) }
await en.type('form input:not([type=file])', 'مخطط تجريبي'); await inp('sample-photo.png'); await en.click('form button.primary'); await wait(2500)
check('image plan is now accepted (any format)', (await db.query("select 1 from plans where title='مخطط تجريبي' and file_path like '%.png'")).rowCount === 1)
await en.type('form input:not([type=file])', 'مخطط بي دي اف'); await inp('sample-plan.pdf'); await en.click('form button.primary'); await wait(2500)
check('PDF plan is accepted', (await db.query("select 1 from plans where title='مخطط بي دي اف' and file_path like '%.pdf'")).rowCount === 1)
await go(en, `/unit/${mine}/plans`); await en.type('form input:not([type=file])', 'مخطط داك'); await inp('sample-plan.dwg'); await en.click('form button.primary'); await wait(2500)
check('DWG plan is accepted', (await db.query("select 1 from plans where title='مخطط داك' and file_path like '%.dwg'")).rowCount === 1)
let bad = (await db.query("select 1 from pg_constraint where conname='plans_file_type'")).rowCount === 0
check('database accepts any plan file type (033)', bad)
check('plan file input has no type restriction', !(await en.$eval('form input[type=file]', e => e.accept)))
await shot(en, '107-plans-pdf-dwg-mobile')

// 5. client comments: photo + voice, no delete
const cb = await newPage(true); await login(cb, 'clienta@vert.test')
const plan = (await db.query("select p.id, p.unit_id from plans p join units u on u.id=p.unit_id where u.client_id=$1 limit 1", [clienta.id])).rows[0]
let planId = plan?.id, unitId = plan?.unit_id
if (!planId) { unitId = (await db.query('select id from units where client_id=$1 limit 1', [clienta.id])).rows[0].id; planId = (await db.query("insert into plans(unit_id,title,file_path) values ($1,'مخطط للتعليق','x/plans/a.pdf') returning id", [unitId])).rows[0].id }
await go(cb, `/unit/${unitId}/plans`)
await cb.type('.comments .comment-form input:not([type=file])', 'تعليق نصي من العميل'); await cb.click('.comments .comment-form button.primary'); await wait(1500)
check('client text comment saved', (await db.query("select 1 from media_comments where body='تعليق نصي من العميل'")).rowCount === 1)
await (await cb.$('.comments .comment-form input[type=file]')).uploadFile('sample-photo.png'); await wait(2500)
check('client photo comment saved', (await db.query("select 1 from media_comments where attachment_kind='image' and user_id=$1", [clienta.id])).rowCount === 1)
await cb.click('.comments .comment-form button[aria-label]:nth-of-type(2)').catch(() => {})
const mic = await cb.$$('.comments .comment-form button'); const labels = await cb.$$eval('.comments .comment-form button', b => b.map(x => x.getAttribute('aria-label') || x.textContent))
await cb.evaluate(() => [...document.querySelectorAll('.comments .comment-form button')].find(b => b.textContent.includes('🎤'))?.click()); await wait(1500)
check('client sees the recording state', (await text(cb)).includes('جاري التسجيل'), JSON.stringify(labels))
await cb.evaluate(() => [...document.querySelectorAll('.comments .comment-form button.primary')].find(b => b.textContent.includes('➤'))?.click()); await wait(3500)
check('client voice comment saved', (await db.query("select 1 from media_comments where attachment_kind='audio' and user_id=$1", [clienta.id])).rowCount === 1)
check('comment image renders', !!(await cb.$('.comments img.chat-img')) && !!(await cb.$('.comments audio')))
check('client has no delete button on his comments', !(await cb.$$eval('.comments .comment button.link', b => b.length)))
await shot(cb, '108-client-comments-photo-voice-mobile')
await cb.close()
// manager can still delete
await go(mgr, `/unit/${unitId}/plans`); check('manager still has delete on comments', (await mgr.$$eval('.comments .comment button.link', b => b.length)) > 0)
await mgr.close()

// 6. support: direct WhatsApp button, no email
await go(en, '/support')
const wa = await en.$$eval('a', a => a.map(x => x.href).filter(h => h.includes('wa.me')))
check('support page is a WhatsApp button', wa.length >= 1 && wa.every(h => h.startsWith('https://wa.me/201026848555')), JSON.stringify(wa))
check('support page has WhatsApp + in-app form, no email', !(await en.$('a[href^="mailto:"]')) && !!(await en.$('textarea.support-text')))
check('support is titled الدعم الفني أو الشكاوي', (await text(en)).includes('الدعم الفني أو الشكاوي'))
await shot(en, '109-support-whatsapp-mobile')
await en.click('button.gear'); await wait(400)
const menu = await en.$$eval('.menu a', a => a.map(x => [x.textContent.trim(), x.href]))
check('settings menu support item opens WhatsApp directly', menu.some(([t, h]) => t === 'الدعم الفني أو الشكاوي' && h.startsWith('https://wa.me/201026848555')), JSON.stringify(menu))
console.log(log.filter(l => l.startsWith('PAGEERROR')).join('\n')); console.log(`\n${pass} passed, ${fail} failed`)
await browser.close(); rest.kill(); await server.stop(); process.exit(fail ? 1 : 0)
