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
const go = async (page, hash, open = true) => { await page.goto(BASE + '#' + hash, { waitUntil: 'networkidle0' }); await page.reload({ waitUntil: 'networkidle0' }); await wait(500); if (open && hash === '/settings') { await page.evaluate(() => document.querySelectorAll('.set-head[aria-expanded=false]').forEach(b => b.click())); await wait(600) } }
import pg from 'pg'
import { execSync } from 'child_process'
const db = new pg.Client({ connectionString: 'postgres://postgres:pw@localhost:54329/vert' }); db.on('error', () => {}); await db.connect()
const uid = async e => (await db.query('select id,full_name from profiles where email=$1', [e + '@vert.test'])).rows[0]
for (const [em, role, nm] of [['tech1', 'tech_engineer', 'م. مكتب فني'], ['sup1', 'supervisor', 'المشرف سامي']]) {
  const u = await db.query('insert into auth.users(email, pw) values ($1,$2) returning id', [em + '@vert.test', 'Test#12345'])
  await db.query('insert into public.profiles(id,email,full_name,role) values ($1,$2,$3,$4)', [u.rows[0].id, em + '@vert.test', nm, role])
}
const sup1 = await uid('sup1'); const e1 = await uid('eng1')
await db.query('insert into unit_engineers(unit_id, engineer_id) values ($1,$2)', [UA, sup1.id])
await db.query("insert into craftsmen(code,name,trade) values ('C-1','الأسطى محمود','سباك')")
const heads = page => page.evaluate(() => [...document.querySelectorAll('.set-head')].map(b => b.textContent.trim()))
let h
const navTxt = p => p.evaluate(() => [...document.querySelectorAll('nav.topnav a')].map(a => a.textContent.trim()))
const tabsTxt = p => p.evaluate(() => [...document.querySelectorAll('nav.tabs a')].map(a => a.textContent.trim()))

// tech engineer
const te = await newPage(true); await login(te, 'tech1@vert.test'); await go(te, '/')
let nv = await navTxt(te); check('tech engineer has no nav tabs (no Home)', (await navTxt(te)).length === 0, JSON.stringify(nv))
check('tech engineer has the chat button', !!(await te.$('a.chat-btn')))
await shot(te, '92-tech-engineer-home-mobile')
await go(te, `/unit/${UA}`); let tb = await tabsTxt(te); check('tech engineer unit tabs: plans + 3D + account', tb.length === 3 && tb.includes('الحساب'), JSON.stringify(tb))
check('037 tech engineer on an unassigned unit has no add form', !(await te.$('input[type=file]')))
await shot(te, '93-tech-engineer-unit-mobile')
await go(te, '/purchases'); check('tech engineer is redirected away from purchases', !(await text(te)).includes('طلب جديد') && te.url().endsWith('#/'))
await go(te, '/chat'); check('tech engineer can open the chat', te.url().endsWith('#/chat') && !!(await te.$('input.chat-text')))
await te.type('input.chat-text', 'صباح الخير من المكتب الفني'); await te.click('button.send'); await wait(1500)
check('tech engineer message saved with his name and role', (await db.query("select author_role from chat_messages where body like '%المكتب الفني'")).rows[0]?.author_role === 'tech_engineer')
check('tech engineer sees the message in the chat', (await text(te)).includes('صباح الخير من المكتب الفني'))
await shot(te, '101-tech-engineer-chat-mobile')
await go(te, '/settings', false); h = await heads(te); check('tech engineer settings: personal + general', h.length === 2)
await te.close()
// supervisor
const sp = await newPage(true); await login(sp, 'sup1@vert.test'); await go(sp, '/')
nv = await navTxt(sp); check('supervisor nav: home, reports, suppliers (no purchase request tab)', nv.length === 3 && nv.includes('الموردين') && !nv.includes('طلب شراء'), JSON.stringify(nv))
check('supervisor sees only his unit', (await text(sp)).includes('A-12') && !(await text(sp)).includes('B-'), (await text(sp)).slice(0, 200))
await go(sp, `/unit/${UA}`); tb = await tabsTxt(sp); check('supervisor unit tabs: reports + account', tb.length === 2 && tb[0] === 'التقارير' && tb.includes('الحساب'), JSON.stringify(tb))
await shot(sp, '94-supervisor-unit-reports-mobile')
await go(sp, '/purchases'); await new Promise(r => setTimeout(r, 4000)); check('purchases route redirects to suppliers; supervisor can open suppliers', sp.url().includes('/suppliers'), sp.url() + ' forms=' + (await sp.$$('form')).length + ' ' + (await text(sp)).slice(0,300))
await shot(sp, '95-supervisor-purchases-mobile')
await go(sp, '/craftsmen'); check('037 supervisor can open craftsmen (view only)', sp.url().includes('/craftsmen'))
await go(sp, '/suppliers'); check('supervisor can open suppliers', sp.url().includes('/suppliers'))
await go(sp, '/chat'); check('supervisor can open the chat', sp.url().endsWith('#/chat') && !!(await sp.$('input.chat-text')))
check('supervisor sees the tech engineer message', (await text(sp)).includes('صباح الخير من المكتب الفني'))
await sp.type('input.chat-text', 'وصلت الموقع'); await sp.click('button.send'); await wait(1500)
check('supervisor message saved with role', (await db.query("select author_role from chat_messages where body='وصلت الموقع'")).rows[0]?.author_role === 'supervisor')
await shot(sp, '102-supervisor-chat-mobile')
const mp = await newPage(true); await login(mp, 'eng1@vert.test'); await go(mp, '/chat'); check('project manager sees supervisor message', (await text(mp)).includes('وصلت الموقع'))
const cm = (await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: (await uid('sup1')).id })]), (await db.query('select count(*)::int n from chat_members()')).rows[0].n)
check('chat member list includes the new roles', (await db.query("select count(*)::int n from profiles where active and role in ('tech_engineer','supervisor')")).rows[0].n === 2 && cm >= 5, String(cm))
await mp.close()
const sup = await uid('sup1'), tec = await uid('tech1'), cla = await uid('clienta')
const as = async (u, q, p) => { await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: u.id })]); return (await db.query(q, p)).rows[0].v }
for (const [nm, u] of [['supervisor', sup], ['tech engineer', tec]]) {
  check(`${nm} can read chat files`, await as(u, "select storage_can_read('chat/x/a.jpg') v"))
  check(`${nm} can upload chat files only in own folder`, (await as(u, 'select storage_can_write($1) v', [`chat/${u.id}/a.jpg`])) && !(await as(u, 'select storage_can_write($1) v', [`chat/${(await uid('eng1')).id}/a.jpg`])))
}
check('client cannot read chat files', !(await as(cla, "select storage_can_read('chat/x/a.jpg') v")))
const cl = await newPage(true); await login(cl, 'clienta@vert.test'); await go(cl, '/chat'); check('client still cannot open the chat', cl.url().endsWith('#/')); await cl.close()
await sp.close()
// manager: pause toggle on the timeline + people role list
const mg = await newPage(true); await login(mg, 'manager@vert.test'); await go(mg, `/manager/timeline/${UA}`)
check('manager sees the pause button', !!(await mg.$('[data-testid=pause-toggle]')))
await mg.click('[data-testid=pause-toggle]'); await wait(1200)
check('pause flag saved', (await db.query('select paused from units where id=$1', [UA])).rows[0].paused === true)
check('paused banner shows on the timeline', (await text(mg)).includes('متوقفة مؤقتًا'))
await shot(mg, '96-manager-timeline-paused-mobile')
await go(mg, `/unit/${UA}`); check('paused banner shows on the unit page', (await text(mg)).includes('متوقفة مؤقتًا'))
await go(mg, '/manager/staff'); await mg.evaluate(() => [...document.querySelectorAll('button.primary')].find(b => b.textContent.includes('إضافة')).click()); await wait(600); const ro = await mg.evaluate(() => [...document.querySelectorAll('select option')].map(o => o.textContent.trim()))
check('staff form lists the 5 roles', ['مدير مشروع', 'مهندس مكتب فني', 'مشرف', 'محاسب', 'مدير'].every(x => ro.includes(x)), JSON.stringify(ro))
await shot(mg, '97-manager-staff-roles-mobile')
await mg.close()
// project manager (engineer): no pause button, paused banner visible, assigns craftsman, replies on other unit report
const en = await newPage(true); await login(en, 'eng1@vert.test'); await go(en, `/timeline/${UA}`)
check('project manager has NO pause button', !(await en.$('[data-testid=pause-toggle]')))
check('project manager sees the paused banner', (await text(en)).includes('متوقفة مؤقتًا'))
await go(en, '/craftsmen'); await en.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'تحديد الوحدات').click()); await wait(500)
await shot(en, '98-project-manager-craftsman-assign-mobile')
await en.evaluate(() => { const l = [...document.querySelectorAll('label.row input[type=checkbox]')][0]; l.click() }); await wait(300)
await en.evaluate(() => [...document.querySelectorAll('button')].find(b => b.className.includes('primary') && b.closest('.pr-card')).click()); await wait(1500)
check('project manager assigned a craftsman to his unit', (await db.query("select count(*)::int n from craftsman_units where unit_id=$1", [UA])).rows[0].n === 1, (await text(en)).slice(0, 300))
const eb = await en.evaluate(() => [...document.querySelectorAll('.pr-card button')].map(b => b.textContent.trim()))
check('project manager has no edit/delete on craftsmen', !eb.includes('تعديل') && !eb.includes('حذف'), JSON.stringify(eb))
check('role label on his profile is project manager', (await db.query("select role from profiles where email='eng1@vert.test'")).rows[0].role === 'engineer')
await go(en, '/settings', false); await en.close()
// reply to a report in the other unit
const repB = (await db.query("select id from reports where unit_id=$1 limit 1", [UB])).rows[0]
if (repB) { const e2 = await newPage(true); await login(e2, 'eng1@vert.test'); await go(e2, `/unit/${UB}/reports`); check('project manager sees the comment box on another unit report', !!(await e2.$('input[placeholder*="تعليق"]')) , ''); await shot(e2, '99-project-manager-other-unit-comment-mobile'); await e2.close() }
console.log(log.filter(l => l.startsWith('PAGEERROR')).join('\n')); console.log(`\n${pass} passed, ${fail} failed`)
await browser.close(); rest.kill(); await server.stop(); process.exit(fail ? 1 : 0)
