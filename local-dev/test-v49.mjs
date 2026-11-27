// Announcements: several slides that rotate, seconds option, card shape option.
import { start } from './db.mjs'
import { startRest, token, REST } from './rest.mjs'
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
const mid = (await db.query("select id from profiles where email='manager@vert.test'")).rows[0].id; const mtok = await token(mid)
async function newPage() { const ctx = await browser.createBrowserContext(); const page = await ctx.newPage(); await page.setViewport({ width: 390, height: 800, isMobile: true, deviceScaleFactor: 2 }); page.on('pageerror', e => console.log('PAGEERROR', e.message)); return page }
async function login(page, email) { await page.goto(BASE + '#/login', { waitUntil: 'networkidle0' }); await page.type('input[type=email]', email); await page.type('input[type=password]', 'Test#12345'); await Promise.all([page.click('button.primary'), wait(1500)]); await page.waitForNetworkIdle({ idleTime: 500 }) }
const go = async (page, hash) => { await page.goto(BASE + '#' + hash, { waitUntil: 'networkidle0' }); await page.reload({ waitUntil: 'networkidle0' }); await wait(700) }
const shot = async (page, name) => { const vp = page.viewport(); const h = await page.evaluate(() => Math.min(2400, Math.max(700, document.documentElement.scrollHeight))); await page.setViewport({ ...vp, height: h }); await wait(250); await page.screenshot({ path: `shots/${name}.png` }); await page.setViewport(vp) }
const clickBtn = (p, txt) => p.evaluate(t => [...document.querySelectorAll('button')].find(b => b.textContent.trim().includes(t)).click(), txt)

// DB: bad media refused, limits
const ins = (body) => fetch(REST + '/announcements', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + mtok, Prefer: 'return=representation' }, body: JSON.stringify(body) }).then(r => r.status)
const P = i => `announcements/00000000-0000-4000-8000-00000000000${i}/a${i}.jpg`
check('database refuses a media path outside announcements/', (await ins({ title: 'x', media: [{ path: '../x.jpg', kind: 'image' }] })) >= 400)
check('database refuses more than 10 items', (await ins({ title: 'x', media: Array.from({ length: 11 }, (_, i) => ({ path: P(i % 10), kind: 'image' })) })) >= 400)
check('database refuses more than 3 videos', (await ins({ title: 'x', media: [0, 1, 2, 3].map(i => ({ path: P(i), kind: 'video' })) })) >= 400)
check('database refuses a bad shape and bad seconds', (await ins({ title: 'x', aspect: '1:2' })) >= 400 && (await ins({ title: 'x', slide_secs: 1 })) >= 400)
check('nothing was stored by the refused posts', (await db.query('select count(*)::int n from announcements')).rows[0].n === 0)

const m = await newPage(); await login(m, 'manager@vert.test'); await go(m, '/manager/announcements')
await clickBtn(m, 'إعلان جديد'); await wait(400)
const gal = (await m.$$('input[type=file]'))[1]; await gal.uploadFile('s1.jpg', 's2.jpg', 's3.jpg'); await wait(2500)
check('three pictures show as thumbnails', (await m.$$eval('[data-testid=ann-thumbs] .ann-thumb', e => e.length)) === 3)
await m.select('[data-testid=ann-aspect]', '3:1'); await m.select('[data-testid=ann-secs]', '3')
const opts = await m.$$eval('[data-testid=ann-aspect] option', o => o.map(x => x.value)); check('shape options are 1:1, 2:1, 3:1, 4:1', JSON.stringify(opts) === JSON.stringify(['1:1', '2:1', '3:1', '4:1']), JSON.stringify(opts))
const so = await m.$$eval('[data-testid=ann-secs] option', o => o.map(x => x.value)); check('seconds options offered', so.length >= 4, JSON.stringify(so))
// remove the middle one then re-add check
await m.evaluate(() => document.querySelectorAll('[data-testid=ann-thumbs] .ann-thumb button')[1].click()); await wait(300)
check('a thumbnail can be removed', (await m.$$eval('[data-testid=ann-thumbs] .ann-thumb', e => e.length)) === 2)
await gal.uploadFile('s2.jpg'); await wait(1200)
await m.type('[data-testid=ann-title]', 'عرض الصور'); await shot(m, '192-ann-editor-slides')
await m.click('[data-testid=ann-save]'); await wait(2500)
let row = (await db.query('select * from announcements')).rows[0]
check('post saved with 3 slides, 3 seconds, 3:1', row && row.media.length === 3 && row.slide_secs === 3 && row.aspect === '3:1', JSON.stringify(row))
const files = (await db.query("select count(*)::int n from storage.objects where name like 'announcements/%'")).rows[0].n
check('three files stored', files === 3, String(files))

// home: client sees slideshow rotating
const c = await newPage(); await login(c, 'clienta@vert.test'); await go(c, '/'); await wait(1200)
const info = () => c.$eval('[data-testid=ann-media]', e => ({ idx: Number(e.dataset.index), asp: e.dataset.aspect, w: e.getBoundingClientRect().width, h: e.getBoundingClientRect().height, slides: e.querySelectorAll('.ann-slide').length, dots: e.querySelectorAll('.ann-dots i').length, on: [...e.querySelectorAll('.ann-slide')].map(x => getComputedStyle(x).opacity) }))
const i0 = await info()
check('card is 3:1 wide with 3 slides and 3 dots', i0.slides === 3 && i0.dots === 3 && Math.abs(i0.w / i0.h - 3) < 0.1, JSON.stringify(i0))
await shot(c, '193-ann-home-slides')
await wait(3400); const i1 = await info(); await wait(3200); const i2 = await info()
check('slides rotate by themselves every ~3 s', i1.idx !== i0.idx && i2.idx !== i1.idx, JSON.stringify([i0.idx, i1.idx, i2.idx]))
check('only the shown slide is visible', i2.on.filter(x => Number(x) > 0.9).length === 1, JSON.stringify(i2.on))
await c.evaluate(() => { const d = document.createElement('div'); d.style.height = '3000px'; document.querySelector('main').appendChild(d); window.scrollTo(0, 2500) }); await wait(500); console.log('SCROLL', JSON.stringify(await c.evaluate(() => ({ y: scrollY, sh: document.documentElement.scrollHeight, ih: innerHeight, top: document.querySelector('[data-testid=ann-media]').getBoundingClientRect().top })))); const o1 = await info(); await wait(7000); const o2 = await info()
check('rotation pauses while the card is off screen', o1.idx === o2.idx, JSON.stringify([o1.idx, o2.idx]))
// shape 1:1 and 4:1
for (const a of ['1:1', '2:1', '4:1']) {
  await db.query('update announcements set aspect=$1', [a]); await wait(9500)
  const x = await info(); const [w, h] = a.split(':').map(Number)
  check(`shape ${a} applies on the home card`, Math.abs(x.w / x.h - w / h) < 0.1, JSON.stringify(x))
}
// single image: no dots, no timer
await db.query("update announcements set media = jsonb_build_array(media->0), aspect='1:1'"); await wait(9500)
const one = await info(); check('a single picture shows no dots', one.slides === 1 && one.dots === 0, JSON.stringify(one))
// audience: team only
const cid = (await db.query("select id from profiles where email='clienta@vert.test'")).rows[0].id, eid = (await db.query("select id from profiles where email='eng1@vert.test'")).rows[0].id
const ctok = await token(cid), etok = await token(eid)
const get = (tk, path) => fetch(REST + path, { headers: { Authorization: 'Bearer ' + tk } }).then(r => r.json())
await db.query("update announcements set aspect='3:1', audience='all'")
check('default audience is team and clients', (await get(ctok, '/announcements')).length === 1)
await db.query("update announcements set audience='team'")
check('client cannot read a team-only post (database)', (await get(ctok, '/announcements')).length === 0)
check('engineer reads a team-only post', (await get(etok, '/announcements')).length === 1)
check('manager reads it', (await get(mtok, '/announcements')).length === 1)
const pth = (await db.query('select media->0->>\'path\' p from announcements')).rows[0].p
async function asUser(uid, path) { await db.query('begin'); await db.query('set local role authenticated'); await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: uid, role: 'authenticated' })]); let ok = false; try { ok = (await db.query("select 1 from storage.objects where bucket_id='vert-files' and name=$1", [path])).rowCount > 0 } catch {} ; await db.query('rollback'); return ok }
await db.query("insert into storage.objects(bucket_id,name) values ('vert-files',$1) on conflict do nothing", [pth])
check('client cannot read the files of a team-only post', !(await asUser(cid, pth)))
check('engineer can read the files of a team-only post', await asUser(eid, pth))
await db.query("update announcements set audience='all'")
check('client reads the files when the post is for everyone', await asUser(cid, pth))
await db.query("update announcements set audience='team'")
const c2 = await newPage(); await login(c2, 'clienta@vert.test'); await go(c2, '/'); check('client home hides a team-only post', (await c2.$('[data-testid=ann-section]')) === null)
const e2 = await newPage(); await login(e2, 'eng1@vert.test'); await go(e2, '/'); check('engineer home shows it', (await e2.$('[data-testid=ann-section]')) !== null)
await db.query("update announcement_settings set enabled=false"); await go(e2, '/'); check('master OFF still hides it from the team', (await e2.$('[data-testid=ann-section]')) === null)
await db.query("update announcement_settings set enabled=true")
await go(m, '/manager/announcements'); await clickBtn(m, 'تعديل'); await wait(600)
check('manager editor offers the audience choice', (await m.$eval('[data-testid=ann-audience]', e => e.value)) === 'team')
await shot(m, '194-ann-editor-audience')
await m.select('[data-testid=ann-audience]', 'all'); await m.click('[data-testid=ann-save]'); await wait(2000)
check('editing the audience saves', (await db.query('select audience from announcements')).rows[0].audience === 'all')
const badge = await m.$eval('[data-testid=ann-aud-badge]', e => e.textContent); check('manager list shows the audience', badge.includes('الفريق والعملاء'), badge)
await shot(m, '195-ann-manager-list')
console.log(`\n${pass} passed, ${fail} failed`)
await browser.close(); app.close(); rest.kill(); await server.stop(); process.exit(fail ? 1 : 0)
