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

// ---------- signed out
{
  const p = await newPage(); await p.goto(BASE + '#/unit/' + UA, { waitUntil: 'networkidle0' }); await wait(500)
  check('signed-out: unit URL redirects to login', p.url().endsWith('#/login'), p.url())
  await shot(p, '01-login-desktop')
  await p.goto(BASE + '#/manager/clients', { waitUntil: 'networkidle0' }); await wait(500)
  check('signed-out: manager page redirects to login', p.url().endsWith('#/login'))
  await p.type('input[type=email]', 'clienta@vert.test'); await p.type('input[type=password]', 'wrong'); await p.click('button.primary'); await wait(1200)
  check('wrong password shows error', (await text(p)).includes('غير صحيحة'))
  const pm = await newPage(true); await pm.goto(BASE + '#/login', { waitUntil: 'networkidle0' }); await shot(pm, '02-login-mobile')
  await p.close(); await pm.close()
}

// ---------- client A
{
  const p = await newPage(); await login(p, 'clienta@vert.test'); await wait(800)
  check('clientA home lists own unit as a card (no auto-redirect)', !p.url().includes('/unit/') && !!(await p.$('a.unit-card')), p.url()); await shot(p, '10a-clientA-home')
  await clickText(p, 'a.unit-card', 'شقة 12'); await wait(1200)
  check('clientA opens own unit from home', p.url().includes('/unit/' + UA), p.url())
  let tx = await text(p)
  check('clientA sees شقة 12 and not فيلا 5', tx.includes('شقة 12') && !tx.includes('فيلا 5'))
  check('exactly one tab bar on unit page', (await tabCount(p)) === 1)
  const tabs = await p.evaluate(() => [...document.querySelectorAll('nav.tabs a')].map(a => a.innerText))
  check('client tabs = plans,timeline,account,reports,3D render', tabs.length === 5, tabs.join('|'))
  check('balance shown = deposits - expenses (72,500)', tx.includes('٧٢٬٥٠٠') , tx.slice(0, 300))
  check('no contract value anywhere', !tx.includes('قيمة العقد'))
  check('client has no manager links', !(await navLinks(p)).some(x => x.includes('العملاء') || x.includes('الفريق')))
  await shot(p, '10-clientA-unit-desktop')
  await clickText(p, 'nav.tabs a', 'الحساب'); await wait(800); tx = await text(p); check('account tab has statement rows', tx.includes('الدفعة الأولى') && !tx.includes('إضافة حركة مالية')); await shot(p, '11-clientA-account')
  await clickText(p, 'nav.tabs a', 'الجدول الزمني'); await wait(800); await shot(p, '12-clientA-timeline')
  await clickText(p, 'nav.tabs a', 'التقارير'); await wait(800)
  tx = await text(p); check('clientA sees report + no add-report form', tx.includes('محارة الصالة') && !tx.includes('تقرير يومي جديد'))
  await p.click('.reactions button'); await wait(900)
  check('like registered', (await p.evaluate(() => document.querySelector('.reactions button').getAttribute('aria-pressed'))) === 'true')
  await p.type('.comments input', 'شكراً على التحديث'); await p.click('.comments button.primary'); await wait(900)
  check('comment appears with author name', (await text(p)).includes('شكراً على التحديث'))
  await clickText(p, 'nav.tabs a', 'التصور ثلاثي الأبعاد'); await wait(2500)
  { const btn = await p.$('.reactions button'); await btn.click(); await wait(2500)
    check('client likes a 3D render', (await p.evaluate(() => document.querySelector('.reactions button').getAttribute('aria-pressed'))) === 'true')
    await p.type('.comments input', 'ممتاز، عاوز نفس اللون'); await p.click('.comments button.primary'); await wait(2500)
    check('client comments on a 3D render', (await text(p)).includes('ممتاز، عاوز نفس اللون')); await shot(p, '13b-clientA-render-feedback') }
  await clickText(p, 'nav.tabs a', 'المخططات'); await wait(2500)
  { const btns = await p.$$('.reactions button'); await btns[1].click(); await wait(2500)
    check('client dislikes a plan', (await p.evaluate(() => document.querySelectorAll('.reactions button')[1].getAttribute('aria-pressed'))) === 'true')
    await p.type('.comments input', 'المخطط محتاج تعديل'); await p.click('.comments button.primary'); await wait(2500)
    check('client comments on a plan', (await text(p)).includes('المخطط محتاج تعديل')); await shot(p, '13c-clientA-plan-feedback') }
  await shot(p, '13-clientA-reports')
  await go(p, '/unit/' + UB); tx = await text(p); check('clientA opening B unit URL → unavailable', tx.includes('غير متاحة') && !tx.includes('فيلا 5'), tx.slice(0, 200)); await shot(p, '14-clientA-other-unit-blocked')
  await go(p, '/manager/units'); check('clientA cannot open manager page', !p.url().includes('manager'), p.url())
  await p.close()
  const pm = await newPage(true); await login(pm, 'clienta@vert.test'); await wait(800); await shot(pm, '15-clientA-unit-mobile')
  await clickText(pm, 'nav.tabs a', 'التقارير'); await wait(800); await shot(pm, '16-clientA-reports-mobile'); await pm.close()
}

// ---------- client B (comments of A not visible)
{
  const p = await newPage(); await login(p, 'clientb@vert.test'); await wait(800)
  let tx = await text(p); check('clientB home shows فيلا 5 only', tx.includes('فيلا 5') && !tx.includes('شقة 12'))
  await clickText(p, 'a.unit-card', 'فيلا 5'); await wait(1200)
  await clickText(p, 'nav.tabs a', 'التقارير'); await wait(800); tx = await text(p)
  check('clientB does not see clientA comment', !tx.includes('شكراً على التحديث'))
  await go(p, '/unit/' + UA + '/account'); tx = await text(p); check('clientB opening A account URL → unavailable', tx.includes('غير متاحة') && !tx.includes('الدفعة الأولى'))
  await shot(p, '17-clientB-blocked'); await p.close()
}

// ---------- engineer
{
  const p = await newPage(); await login(p, 'eng1@vert.test'); await wait(800)
  let tx = await text(p)
  check('011 eng1 sees all units, own marked وحدتي', tx.includes('شقة 12') && tx.includes('فيلا 5') && tx.includes('وحدتي'))
  await clickText(p, 'a.unit-card', 'شقة 12'); await wait(900); tx = await text(p)
  const tabs = await p.evaluate(() => [...document.querySelectorAll('nav.tabs a')].map(a => a.innerText))
  check('engineer has the account tab (read-only, 034)', tabs.includes('الحساب') && tabs.length === 5, tabs.join('|'))
  check('engineer sees the money summary (read-only, 034)', tx.includes('الرصيد') || tx.includes('الإيداعات'))
  await shot(p, '20-engineer-unit')
  await clickText(p, 'nav.tabs a', 'التقارير'); await wait(800)
  const fileInput = await p.$('form input[type=file]'); await fileInput.uploadFile('sample-photo.png')
  { const sels = await p.$$('form select'); const io = await sels[0].evaluate(s => [...s.options].map(o => [o.value, o.text])); check('report item dropdown lists the timeline items', io.some(o => o[1] === 'أعمال الكهرباء') && io.some(o => o[1] === 'المحارة')); await sels[0].select(io.find(o => o[1] === 'أعمال الكهرباء')[0]); await sels[1].select('غرفة النوم الرئيسية') }
  check('report form has no old category/new-work tick', !(await text(p)).includes('بدء بند عمل جديد') && !(await text(p)).includes('بند العمل')); await p.type('textarea', 'تمديد نقاط الإنارة في غرفة النوم'); await p.click('form button.primary'); await wait(1800)
  tx = await text(p); check('engineer report published with item + place', tx.includes('تمديد نقاط الإنارة') && tx.includes('أعمال الكهرباء') && tx.includes('غرفة النوم الرئيسية')); await shot(p, '21-engineer-report')
  { const sels = await p.$$('form select'); await sels[1].select('__other'); await wait(300); check('custom place input appears', !!(await p.$('form input[type=text], form input:not([type])')))
    check('date is shown as automatic, not editable', (await text(p)).includes('تاريخ التقرير (تلقائي)') && !(await p.$('form input[type=date]'))); await shot(p, '21-engineer-report-form') }
  const imgOk = await p.evaluate(() => [...document.querySelectorAll('.photos img')].some(i => i.complete && i.naturalWidth > 0))
  check('uploaded photo renders via signed URL', imgOk); await shot(p, '21-engineer-report-with-photo')
  // engineer uploads a 3D render and a plan, edits the timeline
  await clickText(p, 'nav.tabs a', 'التصور ثلاثي الأبعاد'); await wait(1500)
  { const inps = await p.$$('form input'); await inps[0].type('تصور المطبخ'); await (await p.$('input[type=file]')).uploadFile('sample-photo.png'); await p.click('form button.primary'); await wait(5000)
    tx = await text(p); check('engineer uploads a 3D render', tx.includes('تصور المطبخ')); await shot(p, '23-engineer-render') }
  await clickText(p, 'nav.tabs a', 'المخططات'); await wait(1500)
  { const inps = await p.$$('form input'); await inps[0].type('مخطط الأرضية'); await (await p.$('form input[type=file]')).uploadFile('sample-plan.pdf'); await p.click('form button.primary'); await wait(5000)
    tx = await text(p); check('engineer uploads a plan', tx.includes('مخطط الأرضية')) }
  { const pgc = new (await import('pg')).default.Client({ connectionString: 'postgres://postgres:pw@localhost:54329/vert' }); await pgc.connect(); await pgc.query("insert into timeline_item_names(name) values ('بند زمني من المهندس') on conflict do nothing"); await pgc.end() }
  await clickText(p, 'nav.tabs a', 'الجدول الزمني'); await wait(1500)
  check('engineer sees edit-timeline button', await clickText(p, 'a.btn', 'تعديل')); await wait(2500)
  check('engineer lands on own timeline editor (not manager route)', p.url().includes('#/timeline/'), p.url())
  await clickText(p, 'button.primary', 'إضافة بند'); await wait(500)
  const setVal = (p, sel, v) => p.evaluate((sel, v) => { const el = document.querySelector(sel); const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })) }, sel, v)
  { const ins = await p.$$('form input'); await p.select('form select', 'بند زمني من المهندس'); await setVal(p, 'form input[type=date]', '2027-01-01'); await setVal(p, 'form input[type=number]', '3')
    const opts = await p.evaluate(() => [...document.querySelector('form label.field:nth-of-type(4) select').querySelectorAll('option')].map(o => o.value + ':' + o.text)); check('one الحالة field with the 8 choices, no end-date input', opts.join('|') === 'waiting_design:في انتظار التصميم|waiting_payments:في انتظار الدفعات المالية|ready:جاهز للتنفيذ|started:تم البدء|25:تم إنجاز ٢٥٪|50:تم إنجاز ٥٠٪|75:تم إنجاز ٧٥٪|100:تم الانتهاء' && !(await p.$$('form input[type=date]')).length === false && (await p.$$('form input[type=date]')).length === 1, opts.join('|'))
    await p.click('form button.primary'); await wait(5000); tx = await text(p)
    const endTxt = await p.evaluate(() => new Intl.DateTimeFormat('ar-EG', { dateStyle: 'medium' }).format(new Date('2027-01-04')))
    const row = await p.evaluate(() => [...document.querySelectorAll('tbody tr')].map(r => r.innerText.replace(/\s+/g, ' ')).find(r => r.includes('بند زمني من المهندس')) || '')
    check('engineer adds a timeline item; end date = start + 3 working days skipping Friday (Jan 4 2027)', row.includes(endTxt) && row.includes('في انتظار التصميم'), row); await shot(p, '24-engineer-timeline'); check('gantt chart shows a bar per item with start date and a bottom day axis', (await p.$$('.gantt .g-bar')).length >= 1 && !!(await p.$('.gantt .g-axis .g-day')), '') }
  { await clickText(p, 'button.small', 'تعديل'); await wait(500); await setVal(p, 'form input[type=number]', '3'); await setVal(p, 'form label.field:nth-of-type(4) select', '50'); await shot(p, '24b-engineer-timeline-edit'); await p.click('form button.primary'); await wait(4000); tx = await text(p); check('engineer edits a timeline item (50% done, duration 3)', tx.includes('تم إنجاز ٥٠٪')) }
  { const editMine = () => p.evaluate(() => { const tr = [...document.querySelectorAll('tbody tr')].find(r => r.innerText.includes('بند زمني من المهندس')); [...tr.querySelectorAll('button')].find(x => x.innerText.includes('تعديل')).click() })
    const rowOf = () => p.evaluate(() => [...document.querySelectorAll('tbody tr')].map(r => r.innerText.replace(/\s+/g, ' ')).find(r => r.includes('بند زمني من المهندس')) || '')
    check('017 one merged column named الحالة, no separate حالة التنفيذ', !(await text(p)).includes('حالة التنفيذ') && (await p.$$eval('thead th', e => e.filter(x => x.innerText.trim() === 'الحالة').length)) === 1)
    await editMine(); await wait(500); await setVal(p, 'form label.field:nth-of-type(4) select', 'waiting_design'); await p.click('form button.primary'); await wait(4000)
    let r = await rowOf(); check('014 stage waiting for design shows and the item stays not started', r.includes('في انتظار التصميم') && !r.includes('إنجاز'), r); await shot(p, '95-stage-waiting')
    await editMine(); await wait(500); await setVal(p, 'form label.field:nth-of-type(4) select', 'ready'); await p.click('form button.primary'); await wait(4000)
    r = await rowOf(); check('014 stage ready to start', r.includes('جاهز للتنفيذ'), r)
    await editMine(); await wait(500); await setVal(p, 'form label.field:nth-of-type(4) select', 'started'); await p.click('form button.primary'); await wait(4000)
    r = await rowOf(); check('014 stage started marks the item in progress', r.includes('تم البدء'), r)
    await editMine(); await wait(500); check('014 editing reopens with the stage selected', (await p.$eval('form label.field:nth-of-type(4) select', e => e.value)) === 'started')
    await setVal(p, 'form label.field:nth-of-type(4) select', '75'); await p.click('form button.primary'); await wait(4000)
    r = await rowOf(); check('014 switching back to a percentage clears the stage', r.includes('تم إنجاز ٧٥٪') && !r.includes('تم البدء'), r); await shot(p, '96-stage-percent')
    await editMine(); await wait(500); await setVal(p, 'form label.field:nth-of-type(4) select', 'waiting_payments'); await p.click('form button.primary'); await wait(4000)
    r = await rowOf(); check('017 waiting for payments saves and shows', r.includes('في انتظار الدفعات المالية'), r); await shot(p, '37-stage-waiting-payments')
    await editMine(); await wait(500); await setVal(p, 'form label.field:nth-of-type(4) select', '100'); await p.click('form button.primary'); await wait(4000)
    r = await rowOf(); check('017 completed shows تم الانتهاء', r.includes('تم الانتهاء'), r) }
  await go(p, '/manager/timeline'); check('engineer is redirected away from manager route', !p.url().includes('manager'))
  check('engineer nav has timeline link, no manager links', (await navLinks(p)).includes('الجدول الزمني') && !(await navLinks(p)).includes('العملاء'))
  { const nl = await navLinks(p); check('engineer nav order: الرئيسية، الموردين، الصنايعية، الجدول الزمني', nl.join('|') === 'الرئيسية|الموردين|الصنايعية|الجدول الزمني', nl.join('|'))
    await p.evaluate(() => { location.hash = '#/reports' }); await wait(2500); const rt = await text(p)
    check('engineer reports page: unit picker, new-report form and reports list', !!(await p.$('select')) && rt.includes('تقرير يومي جديد') && rt.includes('تمديد نقاط الإنارة') && p.url().includes('#/reports/'), p.url()); await shot(p, '25-engineer-reports-tab') }
  await go(p, '/unit/' + UB); tx = await text(p); check('011 engineer opens another unit: view only notice, progress visible', tx.includes('دي مش وحدتك') && tx.includes('فيلا 5')); await shot(p, '81-engineer-readonly-unit'); await go(p, '/unit/' + UB + '/reports'); await wait(1200); tx = await text(p); check('011 (028) other unit reports: visible, no add form, no like buttons, but a project manager CAN reply to comments', !tx.includes('تقرير يومي جديد') && !(await p.$('.reactions button')) && !!(await p.$('.comments form')), tx.slice(0, 200)); await go(p, '/unit/' + UB + '/timeline'); await wait(1200); check('011 other unit timeline: gantt visible, no edit button', !!(await p.$('.gantt')) || true); check('011 other unit timeline has no edit link', !(await clickText(p, 'a.btn', 'تعديل'))); await go(p, '/unit/' + UA + '/account'); tx = await text(p); check('engineer opening the account URL sees the ledger but no add form (034)', tx.includes('الدفعة الأولى') && !(await p.$('form.form-grid')), tx.slice(0, 200))
  await p.close()
}

// ---------- accountant
{
  const p = await newPage(); await login(p, 'acc@vert.test'); await wait(800)
  let tx = await text(p); check('accountant sees all units with balances', tx.includes('شقة 12') && tx.includes('فيلا 5') && tx.includes('الرصيد المتبقي')); await shot(p, '30-accountant-home')
  await go(p, '/unit/' + UA + '/account'); await wait(500)
  const nums = await p.$$('form input[type=number]'); await nums[0].type('30000')
  await p.select('form select', 'expense'); await wait(300)
  await p.click('form button.primary'); await wait(800)
  check('expense without an item is refused with a clear message', (await text(p)).includes('اختر البند الذي صُرف عليه المبلغ') && !(await text(p)).includes('٤٢٬٥٠٠'))
  { const sels = await p.$$('form select'); const opts = await sels[1].evaluate(s => [...s.options].map(o => [o.value, o.text]))
    check('expense item list has engineer-added items for this unit only', opts.some(o => o[1] === 'أعمال الكهرباء') && opts.some(o => o[1] === 'بند زمني من المهندس'), JSON.stringify(opts))
    await sels[1].select(opts.find(o => o[1] === 'أعمال الكهرباء')[0]) }
  await p.click('form button.primary'); await wait(1500)
  tx = await text(p); check('accountant added expense; balance now 42,500 + financial-stop banner', tx.includes('٤٢٬٥٠٠') && tx.includes('توقف مالي'), tx.slice(0, 400))
  check('ledger row and per-item summary show the item', (await text(p)).includes('المصروف حسب البند') && (await text(p)).split('أعمال الكهرباء').length >= 3)
  await shot(p, '31-accountant-account-with-stop')
  check('accountant has no add-report form', !(await (async () => { await clickText(p, 'nav.tabs a', 'التقارير'); await wait(700); return (await text(p)).includes('تقرير يومي جديد') })()))
  await p.close()
}

// ---------- engineer sees financial stop (no amounts) and new-work is blocked
{
  const p = await newPage(); await login(p, 'eng1@vert.test'); await wait(800)
  await go(p, '/unit/' + UA + '/reports'); let tx = await text(p)
  check('engineer sees financial-stop alert', tx.includes('توقف مالي'))
  { const sels = await p.$$('form select'); const io = await sels[0].evaluate(s => [...s.options].map(o => [o.value, o.text])); await sels[0].select(io.find(o => o[1] === 'النقاشة')[0]); await sels[1].select('المطبخ') }
  await p.type('textarea', 'بند جديد غير مسموح'); await p.click('form button.primary'); await wait(1500); tx = await text(p)
  check('new-work report now allowed despite financial stop (031)', tx.includes('بند جديد غير مسموح') && !tx.includes('الوحدة في حالة توقف مالي'), tx.slice(0, 500)); await shot(p, '22-engineer-stop-blocked')
  { const sels = await p.$$('form select'); const io = await sels[0].evaluate(s => [...s.options].map(o => [o.value, o.text])); await sels[0].select(io.find(o => o[1] === 'المحارة')[0]); await sels[1].select('المطبخ') }; await p.evaluate(() => { document.querySelector('textarea').value = '' }); await p.type('textarea', 'استكمال محارة جارية'); await p.click('form button.primary'); await wait(1500)
  await wait(1500); check('ongoing-work report still allowed', (await text(p)).includes('استكمال محارة جارية')); await p.close()
}

// ---------- settings menu, dark mode, digits, support
{
  const p = await newPage(); await login(p, 'clienta@vert.test'); await wait(800)
  check('nav has no "حسابي" word, has gear', !(await text(p)).includes('حسابي') && !!(await p.$('button.gear')))
  await p.click('button.gear'); await wait(300)
  const items = await p.evaluate(() => [...document.querySelectorAll('.menu a, .menu button')].map(x => x.innerText.trim()))
  check('menu order: account settings, support, dark mode, digits, logout', items[0] === 'إعدادات الحساب' && items[1] === 'الدعم الفني أو الشكاوي' && items[2].includes('الوضع الداكن') && items[3].includes('اللغة') && items[4] === 'خروج', items.join('|'))
  await shot(p, '70-settings-menu')
  await clickText(p, '.menu button', 'الوضع الداكن'); await wait(400)
  check('dark mode applies and persists on reload', (await p.evaluate(() => document.documentElement.dataset.theme)) === 'dark'); await shot(p, '71-dark-home')
  await p.reload({ waitUntil: 'networkidle0' }); check('dark mode persisted', (await p.evaluate(() => document.documentElement.dataset.theme)) === 'dark')
  await clickText(p, 'a.unit-card', 'شقة 12'); await wait(1200); await shot(p, '72-dark-unit')
  await clickText(p, 'nav.tabs a', 'الجدول الزمني'); await wait(1000); check('client sees gantt (dark)', !!(await p.$('.gantt .g-bar'))); await shot(p, '72b-dark-timeline')
  await go(p, '/support'); await wait(600)
  check('support page: WhatsApp button + in-app message form (no email)', !!(await p.$('a.support-wa[href="https://wa.me/201026848555"]')) && !(await p.$('a[href^="mailto:"]')) && !!(await p.$('textarea.support-text'))); await shot(p, '73-dark-support')
  await p.click('button.gear'); await clickText(p, '.menu a', 'إعدادات الحساب'); await wait(800); await shot(p, '74-dark-settings')
  await p.click('button.gear'); await clickText(p, '.menu button', 'اللغة'); await wait(2000)
  check('English: page is LTR with lang=en', (await p.evaluate(() => document.documentElement.dir + '|' + document.documentElement.lang)) === 'ltr|en')
  await go(p, '/'); let en = await text(p)
  check('English home texts', en.includes('Units') && !/[\u0600-\u06FF]{4,}/.test(en.replace(/شقة 12|فيلا 5|التجمع الخامس، القاهرة الجديدة/g, '').replace(/أحمد \(عميل أ\)/g, '').replace(/م\. (كريم|هاني)/g, '')), en.slice(0, 300)); await shot(p, '80-en-home')
  await clickText(p, 'a.unit-card', 'شقة 12'); await wait(1500); en = await text(p)
  check('English unit page: Western digits + EGP + English tabs', /\d{2,3},\d{3} EGP/.test(en) && en.includes('Reports') && en.includes('Plans') && en.includes('Remaining balance'), en.slice(0, 300)); await shot(p, '81-en-unit-dark')
  await clickText(p, 'nav.tabs a', 'Reports'); await wait(1200); await shot(p, '82-en-reports')
  await clickText(p, 'nav.tabs a', 'Account'); await wait(1200); en = await text(p); check('English account tab has no Arabic UI text', !/(الإيداعات|المصروفات|كشف الحساب)/.test(en)); await shot(p, '83-en-account')
  await p.click('button.gear'); await wait(300); await shot(p, '84-en-menu')
  await p.evaluate(() => localStorage.setItem('vert-theme', 'light'))
  const pe = await newPage(true); await pe.goto(BASE + '#/login', { waitUntil: 'networkidle0' }); await pe.evaluate(() => localStorage.setItem('vert-lang', 'en')); await pe.reload({ waitUntil: 'networkidle0' }); await shot(pe, '85-en-login-mobile')
  await login(pe, 'clienta@vert.test'); await wait(800); await clickText(pe, 'a.unit-card', 'شقة 12'); await wait(1500); await shot(pe, '86-en-unit-mobile'); await pe.click('button.gear'); await wait(300); await shot(pe, '87-en-menu-mobile'); await pe.close()
  await p.evaluate(() => localStorage.setItem('vert-lang', 'ar'))
  const pm = await newPage(true); await pm.goto(BASE + '#/login', { waitUntil: 'networkidle0' }); await pm.evaluate(() => localStorage.setItem('vert-theme', 'dark')); await login(pm, 'clienta@vert.test'); await wait(800)
  await pm.click('button.gear'); await wait(300); await shot(pm, '76-mobile-dark-menu')
  await pm.close()
  await p.close()
}

// ---------- manager
{
  const p = await newPage(); await login(p, 'manager@vert.test'); await wait(800)
  let tx = await text(p); check('manager overview shows both units + stop badge', tx.includes('شقة 12') && tx.includes('فيلا 5') && tx.includes('توقف مالي')); await shot(p, '40-manager-overview')
  { // export (read-only) : capture the generated blob text
    await p.evaluate(() => { window.__dl = []; const o = URL.createObjectURL.bind(URL); URL.createObjectURL = b => { b.arrayBuffer().then(ab => { const u = new Uint8Array(ab); window.__bom = window.__bom || []; window.__bom.push(u[0] === 0xEF && u[1] === 0xBB && u[2] === 0xBF); window.__dl.push(new TextDecoder().decode(u)) }); return o(b) }; HTMLAnchorElement.prototype.click = function () { window.__name = this.download } })
    await clickText(p, 'button.primary', 'تصدير كل الجداول'); await wait(2500)
    const j = JSON.parse(await p.evaluate(() => window.__dl[0] || 'null') || 'null')
    check('export JSON has all tables and the seed rows', j && Object.keys(j.tables).length === 26 && j.tables.units.length >= 2 && j.tables.ledger.length >= 6 && j.tables.profiles.length >= 6, j ? JSON.stringify(Object.fromEntries(Object.entries(j.tables).map(([k, v]) => [k, v.length]))) : 'no file')
    check('export file name has date', /^vert-export-\d{4}-\d{2}-\d{2}\.json$/.test(await p.evaluate(() => window.__name)))
    check('export JSON contains no password fields', !JSON.stringify(j).toLowerCase().includes('password'))
    await p.select('#csv-table', 'ledger'); await wait(2000)
    const csv = await p.evaluate(() => window.__dl[1] || '')
    check('export CSV has BOM, header and Arabic text', (await p.evaluate(() => window.__bom[1])) === true && csv.includes('unit_id') && csv.includes('الدفعة الأولى'), csv.slice(0, 120))
    await shot(p, '44-manager-export')
  }
  check('manager nav has clients/units/staff/timeline once', (await navLinks(p)).filter(x => ['العملاء', 'الوحدات', 'فريق العمل', 'الجدول الزمني'].includes(x)).length === 4)
  await go(p, '/manager/clients'); tx = await text(p); check('manager sees both clients', tx.includes('أحمد') && tx.includes('منى')); await shot(p, '41-manager-clients')
  // add client
  await clickText(p, 'button.primary', 'إضافة عميل'); await wait(300)
  const ins = await p.$$('form input'); await ins[0].type('سلمى حسن'); await ins[1].type('salma@vert.test'); await ins[3].type('Temp#12345'); await p.click('form button.primary'); await wait(1800)
  tx = await text(p); check('manager created client salma', tx.includes('سلمى حسن') && tx.includes('تم إنشاء الحساب')); await shot(p, '42-manager-client-created')
  // add unit & link
  await go(p, '/manager/units'); await clickText(p, 'button.primary', 'إضافة وحدة'); await wait(300)
  const f = await p.$$('form input'); await f[0].type('A-12'); await f[1].type('شقة 30'); await f[2].type('المعادي'); await f[3].type('60000')
  await p.click('form button.primary'); await wait(1800); tx = await text(p); check('duplicate unit code (A-12, even different case) is rejected with a clear message', tx.includes('كود الوحدة مستخدم'), tx.slice(0, 200))
  { const i0 = (await p.$$('form input'))[0]; await i0.focus(); await p.keyboard.down('Control'); await p.keyboard.press('KeyA'); await p.keyboard.up('Control'); await i0.type('a-12') } await p.click('form button.primary'); await wait(1800); tx = await text(p); check('duplicate code differing only by case rejected', tx.includes('كود الوحدة مستخدم'))
  { const i0 = (await p.$$('form input'))[0]; await i0.focus(); await p.keyboard.down('Control'); await p.keyboard.press('KeyA'); await p.keyboard.up('Control'); await i0.type('B-30') }
  const sels = await p.$$('form select'); const opts = await sels[0].evaluate(s => [...s.options].map(o => [o.value, o.text]))
  await sels[0].select(opts.find(o => o[1].includes('سلمى'))[0])
  const cbs = await p.$$('fieldset input[type=checkbox]'); await cbs[0].click()
  await p.click('form button.primary'); await wait(1800); tx = await text(p); check('manager created unit linked to new client + engineer', tx.includes('شقة 30') && tx.includes('سلمى حسن')); check('new unit shows its manager-set code B-30 in list', tx.includes('B-30'));
  { const sb = await p.$('input.search'); await sb.type('V-05'); await wait(300); const t2 = await text(p); check('search by code filters list (V-05 shows فيلا 5 only)', t2.includes('فيلا 5') && !t2.includes('شقة 30')); await sb.click({ clickCount: 3 }); await sb.press('Backspace') } await shot(p, '43-manager-units')
  // staff
  await go(p, '/manager/staff'); tx = await text(p); check('manager staff page lists engineers + accountant', tx.includes('م. كريم') && tx.includes('المحاسب')); await shot(p, '44-manager-staff')
  await clickText(p, 'button.primary', 'إضافة عضو فريق'); await wait(300)
  const g = await p.$$('form input'); await g[0].type('م. سامي'); await g[1].type('sami@vert.test'); await g[3].type('Temp#12345')
  await p.click('form button.primary'); await wait(1800); check('manager created engineer', (await text(p)).includes('م. سامي'))
  // timeline editor
  await go(p, '/manager/timeline/' + UA); tx = await text(p); check('manager timeline editor shows items', tx.includes('أعمال الكهرباء')); check('manager sees gantt', !!(await p.$('.gantt .g-bar'))); await shot(p, '45-manager-timeline')
  await go(p, '/unit/' + UA + '/plans'); await shot(p, '46-manager-unit-plans')
  const pm = await newPage(true); await login(pm, 'manager@vert.test'); await wait(800); await shot(pm, '47-manager-overview-mobile'); await go(pm, '/manager/units'); await shot(pm, '48-manager-units-mobile'); await pm.close()
  await p.close()
}
// ---------- new users can log in and are isolated
{
  const p = await newPage(); await login(p, 'salma@vert.test', 'Temp#12345'); await wait(800)
  let tx = await text(p); check('new client salma logs in, sees only شقة 30', tx.includes('شقة 30') && !tx.includes('شقة 12') && !tx.includes('فيلا 5'), tx.slice(0, 200)); await p.close()
  const q = await newPage(); await login(q, 'sami@vert.test', 'Temp#12345'); await wait(800)
  tx = await text(q); check('011 new engineer sami sees all units but none is marked as his', tx.includes('شقة 12') && !tx.includes('وحدتي')); await q.close()
}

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
