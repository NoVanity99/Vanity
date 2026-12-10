// Checks the Android app's screens actually start (the release workflow runs it after building the
// APK, so a blank screen can't be released). Loads dist-mobile in Chrome, as the Android WebView
// does, and fails if nothing is drawn or the page throws. The phone's own parts (Capacitor's
// native plugins) don't exist in a browser; their "not implemented on web" messages are expected.
//   node scripts/android-boot-check.mjs [dist-mobile]
import { createReadStream, existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, resolve } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright-core')
const dir = resolve(process.argv[2] ?? 'dist-mobile')
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' }

const server = createServer((req, res) => {
  let file = join(dir, decodeURIComponent((req.url ?? '/').split('?')[0]))
  if (file.endsWith('/')) file += 'index.html'
  if (!file.startsWith(dir) || !existsSync(file)) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
  createReadStream(file).pipe(res)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 412, height: 915 } })
const errors = []
page.on('pageerror', (e) => {
  const text = String(e)
  if (!/plugin is not implemented on web/i.test(text)) errors.push(text.slice(0, 300))
})
await page.goto(`http://127.0.0.1:${server.address().port}/`)
let drawn = { children: 0, gate: false }
for (let i = 0; i < 30 && !(drawn.children && drawn.gate); i++) {
  await page.waitForTimeout(500)
  drawn = await page.evaluate(() => ({ children: document.getElementById('root')?.children.length ?? 0, gate: !!document.querySelector('[data-auth-gate]') }))
}
await browser.close()
server.close()
const ok = drawn.children > 0 && drawn.gate && errors.length === 0
console.log(`${ok ? 'ok  ' : 'FAIL'}  the Android app's screens start and show the sign-in pop-up  (${JSON.stringify(drawn)}${errors.length ? `, errors: ${JSON.stringify(errors)}` : ''})`)
process.exit(ok ? 0 : 1)
