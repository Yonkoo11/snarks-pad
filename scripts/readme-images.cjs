// Builds the README pictures in assets/readme/ from the live site, so none is pasted by hand.
//   node scripts/readme-images.cjs [base url]      (default https://snarks.fun)
// Each picture is a real capture (light theme), set in the same rounded frame with one shadow on a transparent ground.
const fs = require('fs')
const path = require('path')
const os = require('os')
const puppeteer = require(
  [
    '/opt/homebrew/lib/node_modules/@modelcontextprotocol/server-puppeteer/node_modules/puppeteer',
    'puppeteer',
  ].find((p) => { try { require.resolve(p); return true } catch { return false } })
)

const BASE = (process.argv[2] || 'https://snarks.fun').replace(/\/$/, '')
const OUT = path.join(__dirname, '..', 'assets', 'readme')
const SNARKS = 'ABnpAh5jdjD78iAuzsSgT6y57m3hUKpxEKBeeYaddNvJ'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// name, hash route, viewport, words that must be on the page before the capture (proof the data loaded)
const SHOTS = [
  { name: 'home-1440', route: '/', w: 1440, h: 900, ready: 'Live trades' },
  { name: 'coin-1440', route: `/#/coin/${SNARKS}`, w: 1440, h: 900, ready: 'SNARKS' },
  { name: 'payouts-1440', route: '/#/treasury', w: 1440, h: 900, ready: 'epoch-' },
  { name: 'launch-1440', route: '/#/launch', w: 1440, h: 900, ready: 'Launch' },
  { name: 'shielded-390', route: '/#/shielded', w: 390, h: 844, ready: 'Zcash' },
]

const frame = (src, w, h) => `<!doctype html><meta charset=utf-8><body style="margin:0;background:transparent">
<div style="padding:28px;display:inline-block"><img src="${src}"
style="display:block;width:${w}px;height:${h}px;border-radius:18px;box-shadow:0 10px 32px rgba(40,30,10,.22)"></div>`

;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const browser = await puppeteer.launch({
    headless: 'new',
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--no-sandbox'],
  })
  for (const s of SHOTS) {
    const page = await browser.newPage()
    await page.setViewport({ width: s.w, height: s.h, deviceScaleFactor: 1 })
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }])
    await page.goto(BASE + s.route, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await page.waitForFunction(
      (word) => document.body.innerText.includes(word) && !/Not loaded|Lost the connection|Loading/.test(document.body.innerText),
      { timeout: 45000 }, s.ready
    ).catch(() => console.log(`WARN ${s.name}: data words never settled, capturing anyway`))
    await sleep(5000)
    const raw = await page.screenshot({ type: 'png' })
    await page.close()
    const fp = await browser.newPage()
    await fp.setViewport({ width: s.w + 56, height: s.h + 56 })
    const tmp = path.join(os.tmpdir(), `snarks-${s.name}`)
    fs.writeFileSync(tmp + '.png', raw)
    fs.writeFileSync(tmp + '.html', frame(`file://${tmp}.png`, s.w, s.h))
    await fp.goto(`file://${tmp}.html`)
    await fp.evaluate(() => document.querySelector('img').decode())
    await fp.screenshot({ path: path.join(OUT, `${s.name}.png`), omitBackground: true, clip: { x: 0, y: 0, width: s.w + 56, height: s.h + 56 } })
    await fp.close()
    console.log('wrote', `assets/readme/${s.name}.png`)
  }
  await browser.close()
})().catch((e) => { console.error(e); process.exit(1) })
