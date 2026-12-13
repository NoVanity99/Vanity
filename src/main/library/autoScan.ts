import { watch, type FSWatcher } from 'node:fs'
import { join } from 'node:path'
import type { Game, GameCandidate, ScanProgress, ScanSummary, Settings } from '@shared/types'
import { epicManifestDir } from '../scanners/epic'
import { applicationFolders } from '../scanners/macApps'
import { findSteamRoot, parseLibraryFolders } from '../scanners/steam'
import { isDirectory, safeReadFile } from '../util/fs'
import { librarySignature, newlyPlayable } from '@shared/librarySignature'
import { runScan } from './scan'
import type { LibraryStore } from './store'

/** After a change in a watched folder, wait this long for it to settle (a download writes many files). */
const SETTLE_MS = 4_000
/** And look again this often anyway: registry-based launchers (GOG, EA, Ubisoft) can't be watched. */
const EVERY_MS = 5 * 60_000
/** A "look now" (the window coming to the front) at most this often. */
const POKE_EVERY_MS = 60_000
/** More newly found games than this at once get no message each (the library just updates). */
const MAX_READY_MESSAGES = 3

export interface AutoScanDeps {
  store: LibraryStore
  settings(): Settings
  /** After any scan: owned games, artwork for new games. */
  afterScan(summary: ScanSummary): void
  /** A scan nobody asked for changed the library: the screens should load it again. */
  onChanged(): void
  /** A scan nobody asked for found games in your folders that you haven't been asked about yet. */
  onCandidates(candidates: GameCandidate[]): void
  /** A game became playable without Vanity installing it (installed in its launcher, or put back). */
  onInstalled?(game: Game): void
  /** True while a game is running: background scans wait, so they never cost a frame. */
  busy?: () => boolean
  /** The folders whose changes mean "games were installed or removed" (tests pass their own). */
  folders?: () => Promise<string[]>
  watchFolder?: (dir: string, onChange: () => void) => { close(): void }
  now?: () => number
}

/**
 * Keeps the library in step with what is really on the computer, without anyone pressing Scan:
 * - watches the launchers' own folders (every Steam library's steamapps, the Epic Games
 *   Launcher's manifests, your custom folders, and on a Mac the Applications folders) and scans a
 *   few seconds after something changes there: a game finished downloading, or was uninstalled;
 * - scans every few minutes anyway, and when Vanity's window comes to the front, for launchers
 *   that keep their list in the Windows registry.
 * Every scan, asked for or not, goes through `scan()`, so two never run at once.
 */
export class AutoScanner {
  private inFlight: Promise<ScanSummary> | null = null
  private settle: ReturnType<typeof setTimeout> | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private watchers = new Map<string, { close(): void }>()
  private lastPoke = 0
  /** Folder finds already offered this run (so "Decide later" isn't asked again every few minutes). */
  private offered = new Set<string>()
  private stopped = false

  constructor(private deps: AutoScanDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  /** Runs a scan, or joins the one already running. */
  scan(onProgress: (p: ScanProgress[]) => void = () => {}): Promise<ScanSummary> {
    this.inFlight ??= runScan({ settings: this.deps.settings(), store: this.deps.store, onProgress })
      .then((summary) => {
        for (const c of summary.candidates) this.offered.add(c.externalId)
        this.deps.afterScan(summary)
        return summary
      })
      .finally(() => {
        this.inFlight = null
        void this.rewatch()
      })
    return this.inFlight
  }

  /** A scan nobody asked for: tells the screens only if something changed. */
  async background(): Promise<void> {
    if (this.stopped || this.deps.busy?.()) return
    const offeredBefore = new Set(this.offered)
    // (The scan's own counts can't say this: every game it finds again counts as "updated".)
    const beforeGames = this.deps.store.list()
    const before = librarySignature(beforeGames)
    try {
      const summary = await this.scan()
      const after = this.deps.store.list()
      if (librarySignature(after) !== before) this.deps.onChanged()
      // "Ready to play" for each new game, unless it's a whole pile (a drive plugged back in).
      const ready = newlyPlayable(beforeGames, after)
      if (ready.length <= MAX_READY_MESSAGES) for (const game of ready) this.deps.onInstalled?.(game)
      const fresh = summary.candidates.filter((c) => !offeredBefore.has(c.externalId))
      if (fresh.length) this.deps.onCandidates(fresh)
    } catch (err) {
      console.warn('[scan] background scan failed:', err)
    }
  }

  /** Something changed in a watched folder: scan once things have settled. */
  soon(): void {
    if (this.stopped) return
    if (this.settle) clearTimeout(this.settle)
    this.settle = setTimeout(() => {
      this.settle = null
      void this.background()
    }, SETTLE_MS)
  }

  /** Vanity came to the front: look again, but not more than once a minute. */
  poke(): void {
    if (this.now() - this.lastPoke < POKE_EVERY_MS) return
    this.lastPoke = this.now()
    this.soon()
  }

  start(): void {
    this.stopped = false
    this.timer ??= setInterval(() => void this.background(), EVERY_MS)
    void this.rewatch()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearInterval(this.timer)
    if (this.settle) clearTimeout(this.settle)
    this.timer = this.settle = null
    for (const w of this.watchers.values()) w.close()
    this.watchers.clear()
  }

  /** Watches the folders that exist now (Steam libraries and custom folders can change). */
  private async rewatch(): Promise<void> {
    if (this.stopped) return
    const wanted = new Set(await (this.deps.folders ?? (() => defaultFolders(this.deps.settings())))().catch(() => [] as string[]))
    for (const [dir, w] of this.watchers) {
      if (!wanted.has(dir)) {
        w.close()
        this.watchers.delete(dir)
      }
    }
    for (const dir of wanted) {
      if (this.watchers.has(dir)) continue
      try {
        this.watchers.set(dir, (this.deps.watchFolder ?? watchDir)(dir, () => this.soon()))
      } catch {
        // Gone or not allowed: the timer still covers it.
      }
    }
  }
}

function watchDir(dir: string, onChange: () => void): { close(): void } {
  const w: FSWatcher = watch(dir, { persistent: false }, () => onChange())
  w.on('error', () => w.close())
  return w
}

/** Every folder where an install or uninstall shows up, that exists on this computer. */
export async function defaultFolders(settings: Settings): Promise<string[]> {
  const dirs: string[] = []
  const steam = await findSteamRoot().catch(() => null)
  if (steam) {
    const vdf = await safeReadFile(join(steam, 'steamapps', 'libraryfolders.vdf'))
    for (const lib of vdf ? parseLibraryFolders(vdf, steam) : [steam]) dirs.push(join(lib, 'steamapps'))
  }
  dirs.push(epicManifestDir())
  dirs.push(...settings.customFolders)
  if (process.platform === 'darwin') dirs.push(...applicationFolders())
  const exist = await Promise.all(dirs.map((d) => isDirectory(d)))
  return [...new Set(dirs.filter((_, i) => exist[i]))]
}
