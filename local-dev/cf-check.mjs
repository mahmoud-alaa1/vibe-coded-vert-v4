import puppeteer from 'puppeteer-core'
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] })
const p = await b.newPage(); await p.setViewport({ width: 390, height: 800, isMobile: true, deviceScaleFactor: 2 })
const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('requestfailed', r => errs.push('FAILED ' + r.url()))
await p.goto('https://vert-projects.pages.dev/#/login', { waitUntil: 'networkidle0' })
console.log('inputs', await p.$$eval('input', e => e.length), 'errs', JSON.stringify(errs))
await p.screenshot({ path: '/downloads/vert-live/49-cloudflare-after.png' }); await b.close()
