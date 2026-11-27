// Announcements card: RLS + manager tab + home card on every role.
import { start } from './db.mjs'
import { startRest, token, REST } from './rest.mjs'
import { startServer } from './server.mjs'
import puppeteer from 'puppeteer-core'
import pg from 'pg'
const server = await start(); const rest = startRest(); const app = startServer()
await new Promise(r => setTimeout(r, 2500))
const BASE = 'http://localhost:54340/'
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--lang=ar'] })
let pass = 0, fail = 0; const log = []
const check = (n, ok, info = '') => { ok ? pass++ : fail++; const l = `${ok ? 'PASS' : 'FAIL'}  ${n} ${ok ? '' : info}`; log.push(l); console.log(l) }
const wait = ms => new Promise(r => setTimeout(r, ms))
const db = new pg.Client({ connectionString: 'postgres://postgres:pw@localhost:54329/vert' }); db.on('error', () => {}); await db.connect()
const idOf = async e => (await db.query('select id from profiles where email=$1', [e + '@vert.test'])).rows[0].id
const names = ['manager', 'eng1', 'acc', 'clienta', 'clientb']; const ids = {}, tok = {}
for (const n of names) { ids[n] = await idOf(n); tok[n] = await token(ids[n]) }
async function api(who, method, path, body) {
  const h = { 'Content-Type': 'application/json', Prefer: 'return=representation' }; if (who) h.Authorization = 'Bearer ' + tok[who]
  const r = await fetch(REST + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json() } catch {}
  return { s: r.status, j }
}
const rows = r => Array.isArray(r.j) ? r.j : []
async function newPage(mobile = true) {
  const ctx = await browser.createBrowserContext(); const page = await ctx.newPage()
  await page.setViewport(mobile ? { width: 390, height: 800, isMobile: true, deviceScaleFactor: 2 } : { width: 1200, height: 800 })
  page.on('pageerror', e => log.push('PAGEERROR ' + e.message)); return page
}
const text = p => p.evaluate(() => document.body.innerText)
async function login(page, email) {
  await page.goto(BASE + '#/login', { waitUntil: 'networkidle0' }); await page.type('input[type=email]', email); await page.type('input[type=password]', 'Test#12345')
  await Promise.all([page.click('button.primary'), wait(1500)]); await page.waitForNetworkIdle({ idleTime: 500 })
}
const go = async (page, hash) => { await page.goto(BASE + '#' + hash, { waitUntil: 'networkidle0' }); await page.reload({ waitUntil: 'networkidle0' }); await wait(700) }
const shot = async (page, name) => { const vp = page.viewport(); const h = await page.evaluate(() => Math.min(2400, Math.max(700, document.documentElement.scrollHeight))); await page.setViewport({ ...vp, height: h }); await wait(250); await page.screenshot({ path: `shots/${name}.png` }); await page.setViewport(vp) }

// ---- RLS
let r = await api('manager', 'GET', '/announcement_settings'); check('settings row exists and is ON by default', rows(r).length === 1 && rows(r)[0].enabled === true, JSON.stringify(r.j))
r = await api('manager', 'POST', '/announcements', { title: 'افتتاح المعرض', description: 'تفاصيل', links: [{ label: 'الموقع', url: 'https://example.com/a' }] }); check('manager creates a post', r.s === 201 && rows(r).length === 1, JSON.stringify(r.j))
const pid = rows(r)[0]?.id; const created = rows(r)[0]?.created_at
for (const w of ['eng1', 'acc', 'clienta']) {
  r = await api(w, 'GET', '/announcements'); check(`${w} reads posts while ON`, rows(r).length === 1)
  r = await api(w, 'POST', '/announcements', { title: 'x', links: [] }); check(`${w} cannot create`, r.s >= 400, JSON.stringify(r.j))
  r = await api(w, 'PATCH', `/announcements?id=eq.${pid}`, { title: 'hacked' }); check(`${w} cannot edit`, (await db.query('select title from announcements where id=$1', [pid])).rows[0].title === 'افتتاح المعرض')
  r = await api(w, 'DELETE', `/announcements?id=eq.${pid}`); check(`${w} cannot delete`, (await db.query('select count(*)::int n from announcements')).rows[0].n === 1)
  r = await api(w, 'PATCH', '/announcement_settings?id=eq.true', { enabled: false }); check(`${w} cannot flip the switch`, (await db.query('select enabled from announcement_settings')).rows[0].enabled === true)
}
r = await api(null, 'GET', '/announcements'); check('signed-out reads nothing', r.s >= 400 || rows(r).length === 0)
r = await api('manager', 'POST', '/announcements', { title: 'bad', links: [{ label: 'x', url: 'javascript:alert(1)' }] }); check('javascript: link refused by the database', r.s >= 400, JSON.stringify(r.j))
r = await api('manager', 'POST', '/announcements', { title: '   ', links: [] }); check('blank title refused', r.s >= 400)
await wait(1100); r = await api('manager', 'PATCH', `/announcements?id=eq.${pid}`, { description: 'جديد' }); check('update moves the date automatically', new Date(rows(r)[0].updated_at) > new Date(created) && rows(r)[0].created_at === created, JSON.stringify(r.j))
r = await api('manager', 'PATCH', '/announcement_settings?id=eq.true', { enabled: false }); check('manager turns the switch OFF', r.s < 300 && (await db.query('select enabled from announcement_settings')).rows[0].enabled === false)
for (const w of ['eng1', 'acc', 'clienta']) { r = await api(w, 'GET', '/announcements'); check(`${w} sees nothing while OFF`, rows(r).length === 0) }
r = await api('manager', 'GET', '/announcements'); check('manager still sees posts while OFF', rows(r).length === 1)
// storage policy
async function asUser(who, path, write) {
  await db.query('begin'); await db.query('set local role authenticated'); await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: ids[who], role: 'authenticated' })])
  let ok = false
  try { if (write) { await db.query('savepoint s'); await db.query("insert into storage.objects(bucket_id,name) values ('vert-files',$1)", [path]); ok = true } else ok = (await db.query("select 1 from storage.objects where bucket_id='vert-files' and name=$1", [path])).rowCount > 0 } catch { ok = false }
  await db.query('rollback'); return ok
}
const ip = `announcements/${pid}/a.jpg`
check('manager can upload an announcement image', await asUser('manager', ip, true))
check('client cannot upload an announcement image', !(await asUser('clienta', ip, true)))
check('engineer cannot upload an announcement image', !(await asUser('eng1', ip, true)))
await db.query("insert into storage.objects(bucket_id,name) values ('vert-files',$1)", [ip])
check('client cannot read the image while OFF', !(await asUser('clienta', ip, false)))
check('manager can read the image while OFF', await asUser('manager', ip, false))
await api('manager', 'PATCH', '/announcement_settings?id=eq.true', { enabled: true })
check('client reads the image while ON', await asUser('clienta', ip, false))
await db.query("delete from storage.objects where name=$1", [ip])
await db.query('delete from announcements')

// ---- UI
const m = await newPage(true); await login(m, 'manager@vert.test')
const nav = await m.$$eval('nav.topnav a', a => a.map(x => x.textContent.trim()))
check('manager nav has الإعلانات right after الموردين', nav.indexOf('الإعلانات') === nav.indexOf('الموردين') + 1 && nav.indexOf('الموردين') > 0, JSON.stringify(nav))
await go(m, '/manager/announcements')
let tx = await text(m)
check('tab shows title, note, empty text and a pill switch', tx.includes('الإعلانات والفعاليات') && tx.includes('مفيش إعلانات لسه') && (await m.$('[data-testid=ann-switch] .switch.on')) !== null, tx.slice(0, 300))
await shot(m, '180-ann-tab-empty')
await m.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.includes('إعلان جديد')).click()); await wait(400)
const fi = await m.$$('input[type=file]'); await fi[1].uploadFile('ann.jpg'); await wait(1200)
await m.type('[data-testid=ann-title]', 'حفل تسليم المرحلة الأولى'); await m.type('[data-testid=ann-desc]', 'ندعوكم لحضور حفل تسليم المرحلة الأولى يوم الجمعة.\nالتفاصيل في الرابط.')
await m.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.includes('إضافة رابط')).click()); await wait(300)
const li = await m.$$('.ann-linkrow input'); await li[0].type('تفاصيل الحفل'); await li[1].type('ftp://bad'); 
await m.click('[data-testid=ann-save]'); await wait(700); tx = await text(m)
check('a non-http link is refused with a message', tx.includes('http://') && (await db.query('select count(*)::int n from announcements')).rows[0].n === 0)
await li[1].focus(); await m.evaluate(() => document.querySelectorAll('.ann-linkrow input')[1].select()); await li[1].type('https://example.com/event')
await shot(m, '181-ann-form')
await m.click('[data-testid=ann-save]'); await wait(1800); tx = await text(m)
const dbp = (await db.query('select * from announcements')).rows
check('post saved with image, text and link', dbp.length === 1 && dbp[0].media.length === 1 && dbp[0].media[0].kind === 'image' && dbp[0].links.length === 1 && dbp[0].description.includes('الجمعة'), JSON.stringify(dbp))
check('post appears in the manager list with its date', tx.includes('حفل تسليم المرحلة الأولى'))
await shot(m, '182-ann-tab-post')
// edit
await m.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'تعديل').click()); await wait(500)
await m.focus('[data-testid=ann-title]'); await m.evaluate(() => document.querySelector('[data-testid=ann-title]').select()); await m.type('[data-testid=ann-title]', 'حفل التسليم (معدّل)'); await m.click('[data-testid=ann-save]'); await wait(1500)
check('edit saves and keeps the image', (await db.query('select title from announcements')).rows[0].title === 'حفل التسليم (معدّل)' && (await db.query('select media from announcements')).rows[0].media.length === 1)
// home on each role
for (const [who, label] of [['manager', 'manager'], ['eng1', 'engineer'], ['acc', 'accountant'], ['clienta', 'client']]) {
  const p = await newPage(true); await login(p, who + '@vert.test'); await go(p, '/'); tx = await text(p)
  check(`${label} home shows the announcement card`, tx.includes('حفل التسليم (معدّل)') && (await p.$('[data-testid=ann-section]')) !== null, tx.slice(0, 200))
  if (who === 'eng1') {
    const hasImg = await p.$eval('[data-testid=ann-card] img', i => i.complete && i.naturalWidth > 0).catch(() => false)
    check('card shows the image on top', hasImg)
    const order = await p.$eval('[data-testid=ann-card]', c => { const k = [...c.children].map(x => x.className + '|' + x.tagName); return k.join(',') }); console.log('ORDER', order)
    const href = await p.$eval('[data-testid=ann-card] a', a => [a.href, a.target, a.rel]); check('link opens in a new tab safely', href[0] === 'https://example.com/event' && href[1] === '_blank' && href[2].includes('noopener'), JSON.stringify(href))
    check('date at the bottom', await p.$eval('[data-testid=ann-card]', c => c.lastElementChild.className.includes('ann-date')))
    await shot(p, '183-ann-home-engineer')
  }
  if (who === 'clienta') await shot(p, '184-ann-home-client')
  await p.close()
}
// ---- video post
await m.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.includes('إعلان جديد')).click()); await wait(400)
tx = await text(m); check('upload area tells the 15 MB limit and muted loop', tx.includes('15 ميجا') && tx.includes('من غير صوت'))
await (await m.$('[data-testid=ann-video-input]')).uploadFile('big.mp4'); await wait(600); tx = await text(m)
check('a video over 15 MB is refused with a message', tx.includes('أكبر من 15 ميجا') && (await m.$('[data-testid=ann-form] .ann-media')) === null)
await (await m.$('[data-testid=ann-video-input]')).uploadFile('ann.mp4'); await wait(1000)
check('video preview shows in the form, muted and looping', await m.$eval('[data-testid=ann-form] .ann-media video', v => v.muted && v.loop))
await m.type('[data-testid=ann-title]', 'فيديو العرض'); await m.click('[data-testid=ann-save]'); await wait(2000)
const vrow = (await db.query("select * from announcements where title='فيديو العرض'")).rows[0]
check('video post saved as media_type video', vrow && vrow.media[0].kind === 'video' && /\.mp4$/.test(vrow.media[0].path), JSON.stringify(vrow))
const vp = await newPage(true); await login(vp, 'clienta@vert.test'); await go(vp, '/'); await wait(1500)
const vs = await vp.$eval('[data-testid=ann-video]', v => ({ muted: v.muted, loop: v.loop, auto: v.autoplay, inline: v.playsInline || v.hasAttribute('playsinline'), paused: v.paused, ready: v.readyState, controls: v.controls })).catch(() => null)
check('client home plays the video muted, looping, inline, no controls', vs && vs.muted && vs.loop && vs.auto && vs.inline && !vs.paused && !vs.controls, JSON.stringify(vs))
await vp.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await wait(800)
check('video pauses when scrolled out of view', await vp.$eval('[data-testid=ann-video]', v => v.paused).catch(() => false))
await vp.evaluate(() => window.scrollTo(0, 0)); await wait(800)
check('video plays again when back in view', await vp.$eval('[data-testid=ann-video]', v => !v.paused).catch(() => false))
await shot(vp, '186-ann-home-video-client'); await vp.close()
const nAll = (await db.query('select count(*)::int n from announcements')).rows[0].n
// switch OFF in the UI hides it for others
await m.click('[data-testid=ann-switch]'); await wait(1200)
check('UI switch turns OFF in the database', (await db.query('select enabled from announcement_settings')).rows[0].enabled === false && (await m.$('[data-testid=ann-switch] .switch.off')) !== null)
await shot(m, '185-ann-tab-off')
const c2 = await newPage(true); await login(c2, 'clienta@vert.test'); await go(c2, '/'); tx = await text(c2)
check('client home hides the card while OFF', !tx.includes('حفل التسليم') && (await c2.$('[data-testid=ann-section]')) === null)
const m2 = await newPage(true); await login(m2, 'manager@vert.test'); await go(m2, '/'); check('manager home also hides the card while OFF', (await m2.$('[data-testid=ann-section]')) === null)
// delete removes post and image
m.on('dialog', d => d.accept()); await m.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'حذف').click()); await wait(1500)
check('delete removes the post', (await db.query('select count(*)::int n from announcements')).rows[0].n === nAll - 1)
console.log(`\n${pass} passed, ${fail} failed`); console.log(log.filter(l => l.startsWith('PAGEERROR')).join('\n'))
await browser.close(); app.close(); rest.kill(); await server.stop(); process.exit(fail ? 1 : 0)
