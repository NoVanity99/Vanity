import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, promises as fs } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { UpdateNote, UpdateState } from '@shared/types'
import { CHECK_EVERY_MS, FIRST_CHECK_MS, type Updater } from './release'

/**
 * Updates for the Mac app straight from GitHub Releases, without Apple's updater.
 *
 * macOS's own updater (Squirrel.Mac, which electron-updater uses) only installs into an app signed
 * with a paid Apple Developer ID. Vanity is ad-hoc signed, so it does the job itself, like the
 * Windows updater: it reads latest-mac.yml from the newest release, downloads that version's .zip
 * in the background, checks it against the SHA-512 in latest-mac.yml, and on "Restart to update"
 * unpacks it next to the running app, and swaps the two once Vanity has quit. Then it opens the
 * new version.
 *
 * When the app can't be replaced where it is (opened from the disk image, or a folder this user
 * can't write to), it says so and offers the download page instead.
 */

const REPO = 'NoVanity99/Vanity'
const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`

export interface MacFeedFile {
  url: string
  sha512: string
  size: number
}
export interface MacFeed {
  version: string
  files: MacFeedFile[]
  releaseDate: string | null
}

/** Reads electron-builder's latest-mac.yml (only the keys used here). */
export function parseLatestMacYml(text: string): MacFeed | null {
  const version = /^version:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(text)?.[1]
  if (!version) return null
  const files: MacFeedFile[] = []
  const block = /^files:\s*\n((?:[ \t]+.*\n?)*)/m.exec(text)?.[1] ?? ''
  for (const item of block.split(/^\s*-\s+/m).slice(1)) {
    const url = /(?:^|\n)\s*url:\s*['"]?([^'"\n]+?)['"]?\s*(?:\n|$)/.exec(`\n${item}`)?.[1]
    const sha512 = /(?:^|\n)\s*sha512:\s*['"]?([^'"\n]+?)['"]?\s*(?:\n|$)/.exec(`\n${item}`)?.[1]
    const size = Number(/(?:^|\n)\s*size:\s*(\d+)/.exec(`\n${item}`)?.[1] ?? 0)
    if (url && sha512) files.push({ url, sha512, size })
  }
  const releaseDate = /^releaseDate:\s*['"]?([^'"\n]+?)['"]?\s*$/m.exec(text)?.[1] ?? null
  return { version, files, releaseDate }
}

/** 1 if a is newer than b, -1 if older, 0 if the same ("0.34.1" vs "0.34.0"). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((n) => parseInt(n, 10) || 0)
  const pb = b.split(/[.-]/).map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d) return d > 0 ? 1 : -1
  }
  return 0
}

/** A GitHub release's text (Markdown) as a list of changes: its "- " lines. */
export function notesFromMarkdown(version: string, date: string | null, body: string): UpdateNote[] {
  const changes = body
    .split(/\r?\n/)
    .map((l) => /^\s*[-*]\s+(.*)$/.exec(l)?.[1]?.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').trim())
    .filter((l): l is string => !!l)
  return [{ version, date, changes: changes.length ? changes : ['Improvements and fixes.'] }]
}

export interface MacUpdaterDeps {
  currentVersion: string
  onUpdate(state: UpdateState): void
  fetchFn: (url: string, init?: RequestInit) => Promise<Response>
  /** The running Vanity.app (…/Vanity.app). */
  bundlePath: string
  /** Where downloads are kept until installed. */
  downloadDir: string
  /** Runs a macOS tool and resolves when it finishes (rejects on failure). */
  run(file: string, args: string[]): Promise<void>
  /** Starts the script that swaps the apps once Vanity has quit, detached from Vanity. */
  startSwap(script: string, args: string[]): void
  quit(): void
  openPage(url: string): Promise<void>
  /** Test hook: a feed to use instead of GitHub (a folder URL that holds latest-mac.yml). */
  feed?: string
  log?(message: string): void
}

export class MacSelfUpdater implements Updater {
  private s: UpdateState
  private timers: ReturnType<typeof setTimeout>[] = []
  private checking: Promise<UpdateState> | null = null
  /** The downloaded, checked .zip of the newer version. */
  private ready: { version: string; zip: string } | null = null

  constructor(private deps: MacUpdaterDeps) {
    this.s = {
      current: deps.currentVersion,
      latest: null,
      available: false,
      notes: [],
      mode: 'release',
      branch: '',
      source: `GitHub Releases (${REPO})`,
      checking: false,
      lastChecked: null,
      error: null,
      needsToken: false,
      applying: null,
      progress: null,
      downloadUrl: null
    }
  }

  state(): UpdateState {
    return { ...this.s, notes: this.s.notes.map((n) => ({ ...n, changes: [...n.changes] })) }
  }

  private set(patch: Partial<UpdateState>): void {
    this.s = { ...this.s, ...patch }
    this.deps.onUpdate(this.state())
  }

  start(): void {
    if (this.timers.length) return
    this.timers.push(setTimeout(() => void this.check(), FIRST_CHECK_MS))
    this.timers.push(setInterval(() => void this.check(), CHECK_EVERY_MS))
  }

  dispose(): void {
    for (const t of this.timers) clearTimeout(t)
    this.timers = []
  }

  private feedUrl(file: string, version: string): string {
    if (this.deps.feed) return `${this.deps.feed.replace(/\/+$/, '')}/${file}`
    return file === 'latest-mac.yml' ? `https://github.com/${REPO}/releases/latest/download/latest-mac.yml` : `https://github.com/${REPO}/releases/download/v${version}/${encodeURIComponent(file)}`
  }

  /** Where it can't replace itself, the reason (and the download page is offered instead). */
  private async cannotReplace(): Promise<string | null> {
    const bundle = this.deps.bundlePath
    if (!/\.app$/i.test(bundle)) return "Vanity isn't running as an installed app."
    // Opened straight from the downloaded file or the disk image: macOS runs it from a read-only copy.
    if (/\/AppTranslocation\//.test(bundle) || bundle.startsWith('/Volumes/')) return 'Vanity is running from the download, not from Applications. Drag Vanity into Applications, open it from there, and it can update itself.'
    try {
      await fs.access(dirname(bundle), fs.constants.W_OK)
      await fs.access(bundle, fs.constants.W_OK)
      return null
    } catch {
      return `Vanity can't update itself in ${dirname(bundle)} (this account can't change it).`
    }
  }

  /** Looks for a newer version and downloads it in the background. Never throws. */
  check(): Promise<UpdateState> {
    if (this.s.available || this.s.applying) return Promise.resolve(this.state())
    this.checking ??= (async () => {
      this.set({ checking: true, error: null })
      try {
        const res = await this.deps.fetchFn(this.feedUrl('latest-mac.yml', ''))
        if (res.status === 404) return this.set({ checking: false, lastChecked: Date.now(), latest: this.s.current })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const feed = parseLatestMacYml(await res.text())
        if (!feed) throw new Error('latest-mac.yml could not be read')
        if (compareVersions(feed.version, this.s.current) <= 0) return this.set({ checking: false, lastChecked: Date.now(), latest: feed.version, progress: null })
        const file = feed.files.find((f) => /\.zip$/i.test(f.url))
        if (!file) throw new Error('The new version has no .zip for Macs')
        this.set({ latest: feed.version, notes: await this.notes(feed), progress: 0 })

        const blocked = await this.cannotReplace()
        if (blocked) {
          // It can't replace itself: offer the download page, and say why.
          return this.set({ available: true, downloadUrl: RELEASES_PAGE, progress: null, checking: false, lastChecked: Date.now(), error: blocked })
        }
        const zip = await this.download(feed.version, file)
        this.ready = { version: feed.version, zip }
        this.set({ available: true, progress: null, checking: false, lastChecked: Date.now(), error: null })
      } catch (err) {
        this.deps.log?.(`[update] ${err instanceof Error ? err.message : err}`)
        const offline = /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|net::|network|offline|socket|fetch failed/i.test(String(err))
        this.set({
          checking: false,
          progress: null,
          lastChecked: Date.now(),
          error: offline ? "Couldn't reach GitHub to check for updates. Vanity will try again later." : this.s.latest && this.s.latest !== this.s.current ? `The update couldn't be downloaded (${err instanceof Error ? err.message : err}).` : "Couldn't check for updates right now. Vanity will try again later."
        })
      } finally {
        this.checking = null
      }
      return this.state()
    })().then(() => this.state())
    return this.checking
  }

  private async notes(feed: MacFeed): Promise<UpdateNote[]> {
    const date = feed.releaseDate ? feed.releaseDate.slice(0, 10) : null
    if (this.deps.feed) return notesFromMarkdown(feed.version, date, '')
    try {
      const res = await this.deps.fetchFn(`https://api.github.com/repos/${REPO}/releases/tags/v${feed.version}`, { headers: { accept: 'application/vnd.github+json' } })
      const body = res.ok ? ((await res.json()) as { body?: string }).body ?? '' : ''
      return notesFromMarkdown(feed.version, date, body)
    } catch {
      return notesFromMarkdown(feed.version, date, '')
    }
  }

  /** Downloads the .zip (or reuses one already downloaded) and checks its SHA-512. */
  private async download(version: string, file: MacFeedFile): Promise<string> {
    await fs.mkdir(this.deps.downloadDir, { recursive: true })
    const dest = join(this.deps.downloadDir, basename(file.url))
    if ((await sha512Of(dest).catch(() => null)) === file.sha512) return dest
    // Earlier downloads are of no use any more.
    for (const old of await fs.readdir(this.deps.downloadDir).catch(() => [])) await fs.rm(join(this.deps.downloadDir, old), { recursive: true, force: true })
    const res = await this.deps.fetchFn(this.feedUrl(file.url, version))
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
    const total = Number(res.headers.get('content-length')) || file.size || 0
    const part = `${dest}.part`
    const out = createWriteStream(part)
    const reader = res.body.getReader()
    let got = 0
    let shown = -1
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (!out.write(value)) await new Promise<void>((r) => out.once('drain', () => r()))
        got += value.length
        const pct = total ? Math.min(99, Math.floor((got / total) * 100)) : 0
        if (pct !== shown) {
          shown = pct
          this.set({ progress: pct })
        }
      }
    } finally {
      await new Promise<void>((r) => out.end(() => r()))
    }
    if ((await sha512Of(part)) !== file.sha512) {
      await fs.rm(part, { force: true })
      throw new Error("the download didn't match its checksum")
    }
    await fs.rename(part, dest)
    return dest
  }

  /** Unpacks the new version next to this one, then quits; a small script swaps them and opens the new one. */
  async apply(): Promise<void> {
    if (!this.s.available) throw new Error('No update has been downloaded yet.')
    if (!this.ready) return this.deps.openPage(this.s.downloadUrl ?? RELEASES_PAGE)
    const bundle = this.deps.bundlePath
    const parent = dirname(bundle)
    const stage = join(parent, `.Vanity-update-${this.ready.version}`)
    this.set({ applying: 'Installing the update…' })
    try {
      await fs.rm(stage, { recursive: true, force: true })
      await fs.mkdir(stage, { recursive: true })
      // ditto keeps the app exactly as built (symlinks, permissions, signature).
      await this.deps.run('/usr/bin/ditto', ['-x', '-k', this.ready.zip, stage])
      const app = (await fs.readdir(stage)).find((n) => n.toLowerCase().endsWith('.app'))
      if (!app) throw new Error('the download has no app in it')
      const fresh = join(stage, app)
      await this.deps.run('/usr/bin/codesign', ['--verify', '--deep', '--strict', fresh])
      await this.deps.run('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', fresh]).catch(() => {})
      const script = join(this.deps.downloadDir, 'swap.sh')
      await fs.writeFile(script, SWAP_SCRIPT, { mode: 0o755 })
      this.set({ applying: 'Restarting…' })
      this.deps.startSwap(script, [String(process.pid), bundle, fresh, stage])
      this.deps.quit()
    } catch (err) {
      await fs.rm(stage, { recursive: true, force: true }).catch(() => {})
      this.ready = null
      this.set({ applying: null, available: false, error: `The update couldn't be installed (${err instanceof Error ? err.message : err}). Vanity will download it again.` })
      void this.check()
    }
  }
}

/**
 * Waits for Vanity to quit, puts the new app where the old one was (the old one is kept until the
 * new one is in place, and put back if anything goes wrong), and opens it.
 * Arguments: Vanity's process id, the installed app, the new app, the folder it was unpacked into.
 */
export const SWAP_SCRIPT = `#!/bin/bash
PID="$1"; OLD="$2"; NEW="$3"; STAGE="$4"
for i in $(seq 1 1200); do kill -0 "$PID" 2>/dev/null || break; sleep 0.1; done
BACKUP="$(dirname "$OLD")/.Vanity-old-$$.app"
if mv "$OLD" "$BACKUP"; then
  if mv "$NEW" "$OLD"; then
    rm -rf "$BACKUP"
  else
    mv "$BACKUP" "$OLD"
  fi
fi
rm -rf "$STAGE"
open "$OLD"
`

function sha512Of(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha512')
    createReadStream(file)
      .on('data', (d) => hash.update(d))
      .on('end', () => resolve(hash.digest('base64')))
      .on('error', reject)
  })
}
