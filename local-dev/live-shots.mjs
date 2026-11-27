import puppeteer from 'puppeteer-core'
import fs from 'fs'
const V = '/home/sandbox/.vault/vert-manager-login-4f2a1d/'
const email = fs.readFileSync(V + 'username', 'utf8').trim(), pw = fs.readFileSync(V + 'password', 'utf8').trim()
const wait = ms => new Promise(r => setTimeout(r, ms))
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--lang=ar'] })
const p = await b.newPage(); await p.setViewport({ width: 420, height: 900, isMobile: true, deviceScaleFactor: 2 })
await p.goto('https://vert-projects.pages.dev/#/login', { waitUntil: 'networkidle0' })
await p.type('input[type=email]', email); await p.type('input[type=password]', pw)
await Promise.all([p.click('button.primary'), wait(2500)]); await p.waitForNetworkIdle({ idleTime: 600 })
const shot = async n => { const h = await p.evaluate(() => Math.min(2600, Math.max(800, document.documentElement.scrollHeight))); await p.setViewport({ width: 420, height: h, isMobile: true, deviceScaleFactor: 2 }); await wait(300); await p.screenshot({ path: `/tmp/live-${n}.png` }) }
const clickText = async (sel, txt) => { const h = await p.evaluateHandle((sel, txt) => [...document.querySelectorAll(sel)].find(x => x.textContent.trim().includes(txt)), sel, txt); await h.asElement()?.click() }
await p.goto('https://vert-projects.pages.dev/#/settings', { waitUntil: 'networkidle0' }); await p.reload({ waitUntil: 'networkidle0' }); await wait(1200)
await clickText('button.set-head', 'بيانات الاختيار'); await wait(800); await shot('1-settings-selection-data')
await p.goto('https://vert-projects.pages.dev/#/manager/clients', { waitUntil: 'networkidle0' }); await wait(1500); await shot('2-clients-total')
await p.goto('https://vert-projects.pages.dev/#/manager/timeline', { waitUntil: 'networkidle0' }); await wait(1500)
const unitSel = await p.$('select'); const opts = await p.$$eval('select option', o => o.map(x => x.value).filter(Boolean)); if (opts[0]) { await p.select('select', opts[0]); await wait(1500) }
await clickText('button', 'إضافة بند'); await wait(800); await shot('3-timeline-form-new-fields')
console.log('bundle', await p.evaluate(() => [...document.scripts].map(s => s.src).find(s => s.includes('index-'))))
await b.close()
