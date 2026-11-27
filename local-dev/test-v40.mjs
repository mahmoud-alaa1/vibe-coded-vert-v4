// End-to-end UI test against the local stack (real Postgres RLS + PostgREST). Saves screenshots to ./shots
import { start } from './db.mjs'
import { startRest } from './rest.mjs'
import { startServer } from './server.mjs'
import puppeteer from 'puppeteer-core'
import fs from 'fs'
import pg from 'pg'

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
const db = new pg.Client({ connectionString: 'postgres://postgres:pw@localhost:54329/vert' }); db.on('error', () => {}); await db.connect()
const uid = async e => (await db.query('select id,full_name from profiles where email=$1', [e + '@vert.test'])).rows[0]
const go = async (page, hash) => { await page.goto(BASE + '#' + hash, { waitUntil: 'networkidle0' }); await page.reload({ waitUntil: 'networkidle0' }); await wait(600) }
const clickText = async (page, sel, txt) => { const h = await page.evaluateHandle((sel, txt) => [...document.querySelectorAll(sel)].find(x => x.textContent.trim().includes(txt)), sel, txt); await h.asElement().click() }
await db.query("insert into timeline_item_names(name) values ('سباكة وتأسيس') on conflict do nothing")
await db.query("insert into craftsmen(code,name,phone,trade) values ('Z-01','أحمد السباك','010','سباك'),('Z-02','محمود النجار','011','نجار')")
const cid = (await db.query("select id from craftsmen where code='Z-01'")).rows[0].id
const m = await newPage(true); await login(m, 'manager@vert.test'); await go(m, '/manager/timeline/' + UA); await wait(1200)
const setVal = (p, sel, v) => p.evaluate((sel, v) => { const el = document.querySelector(sel); const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })) }, sel, v)
const editMine = async () => { const h = await m.evaluateHandle(() => [...document.querySelectorAll('tbody tr')].find(r => r.innerText.includes('سباكة وتأسيس')).querySelector('button.small')); await h.asElement().click() }
// 1: add with neither optional field
await clickText(m, 'button', 'إضافة بند'); await wait(600)
await m.select('form select', 'سباكة وتأسيس'); await setVal(m, 'form input[type=date]', '2026-12-01'); await setVal(m, 'form input[type=number]', '5')
check('form shows optional description and craftsman fields', (await text(m)).includes('وصف (اختياري)') && (await text(m)).includes('الصنايعي المسؤول (اختياري)'))
await shot(m, '141-timeline-form-new-fields')
await clickText(m, 'form button', 'حفظ'); await wait(1500)
let r = (await db.query("select description,craftsman_id from timeline_items where title='سباكة وتأسيس'")).rows[0]
check('item saved without description or craftsman', r && r.description === null && r.craftsman_id === null, JSON.stringify(r))
// 2: edit, set both
await editMine(); await wait(600)
await setVal(m, 'form textarea', 'تأسيس مواسير الحمام والمطبخ'); await setVal(m, 'form label.field:nth-of-type(6) select', cid)
await clickText(m, 'form button', 'حفظ'); await wait(1500)
r = (await db.query("select description,craftsman_id from timeline_items where title='سباكة وتأسيس'")).rows[0]
check('description and craftsman saved on edit', r.description === 'تأسيس مواسير الحمام والمطبخ' && r.craftsman_id === cid, JSON.stringify(r))
const tx = await text(m)
check('table row shows description and craftsman name', tx.includes('تأسيس مواسير') && tx.includes('أحمد السباك'), tx.slice(0, 300))
await shot(m, '142-timeline-row-with-extras')
// 3: reopen edit shows saved values; clear them
await editMine(); await wait(600)
check('edit reopens with saved values', (await m.$eval('form textarea', e => e.value)) === 'تأسيس مواسير الحمام والمطبخ' && (await m.$eval('form label.field:nth-of-type(6) select', e => e.value)) === cid)
await setVal(m, 'form textarea', ''); await setVal(m, 'form label.field:nth-of-type(6) select', '')
await clickText(m, 'form button', 'حفظ'); await wait(1500)
r = (await db.query("select description,craftsman_id from timeline_items where title='سباكة وتأسيس'")).rows[0]
check('both can be cleared back to empty', r.description === null && r.craftsman_id === null, JSON.stringify(r))
// 4: deleting craftsman keeps item
await db.query("update timeline_items set craftsman_id=$1 where title='سباكة وتأسيس'", [cid]); await db.query("delete from craftsmen where id=$1", [cid])
check('deleting the craftsman keeps the item, craftsman cleared', (await db.query("select count(*)::int n from timeline_items where title='سباكة وتأسيس' and craftsman_id is null")).rows[0].n === 1)
// 5: client sees description but not craftsman
await db.query("update timeline_items set description='وصف للعميل' where title='سباكة وتأسيس'")
const c = await newPage(false); await login(c, 'clienta@vert.test'); await go(c, '/unit/' + UA + '/timeline'); await wait(1500)
const ct = await text(c)
check('client sees the description', ct.includes('وصف للعميل'), ct.slice(0, 200))
await shot(c, '143-client-timeline')
console.log(`${pass} passed, ${fail} failed`); await browser.close(); app.close(); rest.kill(); await server.stop()
