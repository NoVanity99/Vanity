import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Game, GameCandidate, ScanSummary, Settings } from '@shared/types'
import type { LibraryStore } from '../store'

const runScan = vi.fn<(...args: unknown[]) => Promise<ScanSummary>>()
vi.mock('../scan', () => ({ runScan: (...args: unknown[]) => runScan(...args) }))
const { AutoScanner } = await import('../autoScan')

const game = (id: number, extra: Partial<Game> = {}): Game => ({ id, name: `Game ${id}`, installPath: `/g/${id}`, executablePath: null, missing: false, installed: true, ...extra }) as Game
const summary = (extra: Partial<ScanSummary> = {}): ScanSummary => ({ progress: [], added: 0, updated: 0, missing: 0, candidates: [], ...extra })
const candidate = (id: string): GameCandidate => ({ source: 'custom', externalId: id, name: id, installPath: id, executablePath: id, alternatives: [] }) as GameCandidate

function setup(opts: { busy?: boolean } = {}) {
  let games: Game[] = [game(1)]
  const watched = new Map<string, () => void>()
  const deps = {
    store: { list: () => games } as unknown as LibraryStore,
    settings: () => ({ customFolders: [] }) as unknown as Settings,
    afterScan: vi.fn(),
    onChanged: vi.fn(),
    onCandidates: vi.fn(),
    busy: () => opts.busy ?? false,
    folders: async () => ['/steam/steamapps', '/epic/Manifests'],
    watchFolder: (dir: string, onChange: () => void) => {
      watched.set(dir, onChange)
      return { close: () => watched.delete(dir) }
    }
  }
  const scanner = new AutoScanner(deps)
  return { scanner, deps, watched, setGames: (g: Game[]) => (games = g) }
}

beforeEach(() => {
  vi.useFakeTimers()
  runScan.mockReset()
  runScan.mockResolvedValue(summary())
})
afterEach(() => vi.useRealTimers())

describe('AutoScanner', () => {
  it('joins a running scan instead of starting a second one', async () => {
    const { scanner, deps } = setup()
    const a = scanner.scan()
    const b = scanner.scan()
    await Promise.all([a, b])
    expect(runScan).toHaveBeenCalledTimes(1)
    expect(deps.afterScan).toHaveBeenCalledTimes(1)
  })

  it('scans a few seconds after a launcher folder changes, once for a burst of changes', async () => {
    const { scanner, watched } = setup()
    scanner.start()
    await vi.advanceTimersByTimeAsync(0)
    expect([...watched.keys()]).toEqual(['/steam/steamapps', '/epic/Manifests'])
    watched.get('/steam/steamapps')!()
    await vi.advanceTimersByTimeAsync(1_000)
    watched.get('/steam/steamapps')!()
    await vi.advanceTimersByTimeAsync(3_000)
    expect(runScan).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_500)
    expect(runScan).toHaveBeenCalledTimes(1)
    scanner.stop()
    expect(watched.size).toBe(0)
  })

  it('tells the screens only when the library really changed', async () => {
    const { scanner, deps, setGames } = setup()
    // Every game found again counts as "updated", which is not a change.
    runScan.mockResolvedValueOnce(summary({ updated: 1 }))
    await scanner.background()
    expect(deps.onChanged).not.toHaveBeenCalled()
    // A game was uninstalled: the scan marks it missing.
    runScan.mockImplementationOnce(async () => {
      setGames([game(1, { missing: true })])
      return summary({ missing: 1 })
    })
    await scanner.background()
    expect(deps.onChanged).toHaveBeenCalledTimes(1)
    // A new download finished.
    runScan.mockImplementationOnce(async () => {
      setGames([game(1, { missing: true }), game(2)])
      return summary({ added: 1 })
    })
    await scanner.background()
    expect(deps.onChanged).toHaveBeenCalledTimes(2)
  })

  it('offers games found in custom folders once, not on every background scan', async () => {
    const { scanner, deps } = setup()
    runScan.mockResolvedValue(summary({ candidates: [candidate('/games/A/a.exe')] }))
    await scanner.background()
    await scanner.background()
    expect(deps.onCandidates).toHaveBeenCalledTimes(1)
    runScan.mockResolvedValue(summary({ candidates: [candidate('/games/A/a.exe'), candidate('/games/B/b.exe')] }))
    await scanner.background()
    expect(deps.onCandidates).toHaveBeenLastCalledWith([candidate('/games/B/b.exe')])
  })

  it('does not offer again what a manual scan already showed', async () => {
    const { scanner, deps } = setup()
    runScan.mockResolvedValue(summary({ candidates: [candidate('/games/A/a.exe')] }))
    await scanner.scan()
    await scanner.background()
    expect(deps.onCandidates).not.toHaveBeenCalled()
  })

  it('waits while a game is running', async () => {
    const { scanner } = setup({ busy: true })
    await scanner.background()
    expect(runScan).not.toHaveBeenCalled()
  })

  it('looks again when the window comes to the front, at most once a minute', async () => {
    const { scanner } = setup()
    scanner.start()
    scanner.poke()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(runScan).toHaveBeenCalledTimes(1)
    scanner.poke()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(runScan).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(60_000)
    scanner.poke()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(runScan).toHaveBeenCalledTimes(2)
    scanner.stop()
  })

  it('scans every few minutes anyway, for launchers that cannot be watched', async () => {
    const { scanner } = setup()
    scanner.start()
    await vi.advanceTimersByTimeAsync(5 * 60_000 + 10)
    expect(runScan).toHaveBeenCalledTimes(1)
    scanner.stop()
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(runScan).toHaveBeenCalledTimes(1)
  })

  it('keeps going when a scan fails', async () => {
    const { scanner, deps } = setup()
    runScan.mockRejectedValueOnce(new Error('disk gone'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await scanner.background()
    warn.mockRestore()
    await scanner.background()
    expect(runScan).toHaveBeenCalledTimes(2)
    expect(deps.onChanged).not.toHaveBeenCalled()
  })
})

describe('AutoScanner ready-to-play messages', () => {
  it('announces a game installed outside Vanity, and one put back after being uninstalled', async () => {
    const { scanner, deps, setGames } = setup()
    const onInstalled = vi.fn()
    Object.assign(deps, { onInstalled })
    setGames([game(1, { missing: true })])
    runScan.mockImplementationOnce(async () => {
      setGames([game(1), game(2), game(3, { installed: false })])
      return summary()
    })
    await scanner.background()
    expect(onInstalled.mock.calls.map(([g]) => g.id)).toEqual([1, 2])
  })

  it('stays quiet for a whole pile at once (a drive plugged back in)', async () => {
    const { scanner, deps, setGames } = setup()
    const onInstalled = vi.fn()
    Object.assign(deps, { onInstalled })
    runScan.mockImplementationOnce(async () => {
      setGames([game(1), game(2), game(3), game(4), game(5)])
      return summary()
    })
    await scanner.background()
    expect(onInstalled).not.toHaveBeenCalled()
    expect(deps.onChanged).toHaveBeenCalledTimes(1)
  })
})
