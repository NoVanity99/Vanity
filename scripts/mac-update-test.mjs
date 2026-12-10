// Checks the Mac app really updates itself (on GitHub's Mac, in the release workflow).
// Usage: node scripts/mac-update-test.mjs <built Vanity.app>
//
// Installs the built app in ~/Applications, makes a "newer version" of it (the same app with a
// marker file inside, offered as 99.0.0), serves that the way GitHub Releases does
// (latest-mac.yml + .zip), and has the installed app update itself: download, checksum, unpack,
// swap, restart. Then checks the app in ~/Applications is the new one, still correctly signed,
// and running.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { _electron: electron } = require('playwright-core')
const built = process.argv[2]
if (!built) throw new Error('Usage: node scripts/mac-update-test.mjs <Vanity.app>')

let failed = false
const step = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`)
  if (!ok) failed = true
}
const sh = (file, args) => execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

const work = join(tmpdir(), `vanity-update-test-${process.pid}`)
const feed = join(work, 'feed')
mkdirSync(feed, { recursive: true })

// The installed copy.
const installed = join(homedir(), 'Applications', 'Vanity.app')
rmSync(installed, { recursive: true, force: true })
mkdirSync(join(homedir(), 'Applications'), { recursive: true })
sh('/usr/bin/ditto', [built, installed])

// The "newer version": the same app with a marker inside, signed again (ad-hoc, like a release).
const fresh = join(work, 'new', 'Vanity.app')
sh('/usr/bin/ditto', [built, fresh])
writeFileSync(join(fresh, 'Contents', 'Resources', 'update-test-marker.txt'), 'the updated copy\n')
sh('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', '--options', 'runtime', '--entitlements', 'resources/mac/entitlements.plist', fresh])
const zipName = 'Vanity-99.0.0-universal.zip'
sh('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', fresh, join(feed, zipName)])
const zip = readFileSync(join(feed, zipName))
const sha512 = createHash('sha512').update(zip).digest('base64')
writeFileSync(join(feed, 'latest-mac.yml'), `version: 99.0.0\nfiles:\n  - url: ${zipName}\n    sha512: ${sha512}\n    size: ${zip.length}\npath: ${zipName}\nsha512: ${sha512}\nreleaseDate: '${new Date().toISOString()}'\n`)

// Served like GitHub Releases.
const server = createServer((req, res) => {
  const file = join(feed, basename(decodeURIComponent((req.url ?? '/').split('?')[0])))
  if (!existsSync(file)) return res.writeHead(404).end()
  res.writeHead(200, { 'content-length': statSync(file).size })
  createReadStream(file).pipe(res)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${server.address().port}`

const app = await electron.launch({ executablePath: join(installed, 'Contents', 'MacOS', 'Vanity'), env: { ...process.env, VANITY_UPDATE_FEED: url }, timeout: 60_000 })
let pid = null
try {
  const win = await app.firstWindow()
  pid = await app.evaluate(() => process.pid)
  let state = null
  for (let i = 0; i < 120; i++) {
    state = await win.evaluate(() => window.vanity.update.state())
    if (state.available || state.error) break
    await new Promise((r) => setTimeout(r, 500))
  }
  step('it finds the newer version and downloads it', state?.available === true && state.latest === '99.0.0' && !state.downloadUrl, JSON.stringify({ available: state?.available, latest: state?.latest, error: state?.error, downloadUrl: state?.downloadUrl }))
  step('the "Update Vanity to continue" pop-up is showing', (await win.locator('[data-required-update=ready]').count()) === 1)
  await win.click('[data-required-install]')
} catch (err) {
  step('the update ran', false, String(err).slice(0, 300))
}

// Vanity quits, the swap script puts the new app in place, and opens it.
let swapped = false
for (let i = 0; i < 120 && !swapped; i++) {
  await new Promise((r) => setTimeout(r, 500))
  swapped = existsSync(join(installed, 'Contents', 'Resources', 'update-test-marker.txt'))
}
step('the app in Applications was replaced by the new version', swapped)
try {
  sh('/usr/bin/codesign', ['--verify', '--deep', '--strict', installed])
  step('the new copy is correctly signed', true)
} catch (err) {
  step('the new copy is correctly signed', false, String(err.stderr || err).slice(0, 300))
}
step('the old process quit', pid !== null && (() => { try { process.kill(pid, 0); return false } catch { return true } })())
let running = ''
for (let i = 0; i < 40 && !running; i++) {
  await new Promise((r) => setTimeout(r, 500))
  try {
    running = sh('/usr/bin/pgrep', ['-f', `${installed}/Contents/MacOS/Vanity`]).trim()
  } catch {
    running = ''
  }
}
step('the new version was opened by itself', !!running, running.split('\n')[0])
step('no leftover update folders', !existsSync(join(homedir(), 'Applications', '.Vanity-update-99.0.0')))

try {
  execFileSync('/usr/bin/pkill', ['-f', `${installed}/Contents/MacOS/Vanity`])
} catch {
  // Already gone.
}
await app.close().catch(() => {})
server.close()
rmSync(work, { recursive: true, force: true })
console.log(failed ? '\nSome checks failed.' : '\nAll checks passed.')
process.exit(failed ? 1 : 0)
