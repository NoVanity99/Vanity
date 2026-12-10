import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { compareVersions, MacSelfUpdater, notesFromMarkdown, parseLatestMacYml } from '../macUpdater'

const roots: string[] = []
const temp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'vanity-test-macupd-'))
  roots.push(d)
  return d
}
afterEach(() => {
  for (const d of roots.splice(0)) rmSync(d, { recursive: true, force: true })
})

const ZIP = Buffer.from('pretend zip of Vanity 0.35.0 '.repeat(5000))
const sha = (b: Buffer): string => createHash('sha512').update(b).digest('base64')
const yml = (version: string, digest = sha(ZIP)): string =>
  `version: ${version}\nfiles:\n  - url: Vanity-${version}-universal.zip\n    sha512: ${digest}\n    size: ${ZIP.length}\n  - url: Vanity-${version}-universal.dmg\n    sha512: abc\n    size: 5\npath: Vanity-${version}-universal.zip\nsha512: ${digest}\nreleaseDate: '2026-12-10T01:02:03.000Z'\n`

function setup(opts: { version?: string; digest?: string; zip?: Buffer; bundle?: string } = {}) {
  const root = temp()
  const apps = join(root, 'Applications')
  mkdirSync(join(apps, 'Vanity.app', 'Contents'), { recursive: true })
  const asked: string[] = []
  const ran: [string, string[]][] = []
  const swaps: [string, string[]][] = []
  let quit = 0
  const opened: string[] = []
  const states: { progress: number | null | undefined; available: boolean }[] = []
  const updater = new MacSelfUpdater({
    currentVersion: '0.34.0',
    onUpdate: (s) => states.push({ progress: s.progress, available: s.available }),
    fetchFn: async (url) => {
      asked.push(url)
      if (url.endsWith('latest-mac.yml')) return new Response(yml(opts.version ?? '0.35.0', opts.digest))
      if (url.includes('api.github.com')) return Response.json({ body: '## What\'s new\n- **Faster** library\n- Fixes `sign-in`\n' })
      if (url.endsWith('.zip')) return new Response(opts.zip ?? ZIP, { headers: { 'content-length': String((opts.zip ?? ZIP).length) } })
      return new Response('nope', { status: 404 })
    },
    bundlePath: opts.bundle ?? join(apps, 'Vanity.app'),
    downloadDir: join(root, 'cache', 'updates'),
    run: async (file, args) => {
      ran.push([file, args])
      // ditto unpacks: put an app in the stage folder.
      if (file.endsWith('ditto')) mkdirSync(join(args[3], 'Vanity.app', 'Contents'), { recursive: true })
    },
    startSwap: (script, args) => swaps.push([script, args]),
    quit: () => void quit++,
    openPage: async (url) => void opened.push(url)
  })
  return { root, apps, updater, asked, ran, swaps, opened, states, quits: () => quit }
}

describe('the Mac self-updater', () => {
  it('reads latest-mac.yml and compares versions', () => {
    const feed = parseLatestMacYml(yml('0.35.0'))!
    expect(feed.version).toBe('0.35.0')
    expect(feed.files.map((f) => f.url)).toEqual(['Vanity-0.35.0-universal.zip', 'Vanity-0.35.0-universal.dmg'])
    expect(feed.files[0]).toMatchObject({ sha512: sha(ZIP), size: ZIP.length })
    expect(feed.releaseDate).toBe('2026-12-10T01:02:03.000Z')
    expect(parseLatestMacYml('nothing here')).toBeNull()
    expect(compareVersions('0.35.0', '0.34.9')).toBe(1)
    expect(compareVersions('0.34.10', '0.34.9')).toBe(1)
    expect(compareVersions('0.34.0', '0.34.0')).toBe(0)
    expect(compareVersions('0.9.0', '0.34.0')).toBe(-1)
    expect(notesFromMarkdown('1', null, '- **A**\n* b `c`\ntext')[0].changes).toEqual(['A', 'b c'])
  })

  it('downloads the newer version from GitHub, checks it, and installs it on restart', async () => {
    const t = setup()
    const s = await t.updater.check()
    expect(t.asked[0]).toBe('https://github.com/NoVanity99/Vanity/releases/latest/download/latest-mac.yml')
    expect(t.asked).toContain('https://github.com/NoVanity99/Vanity/releases/download/v0.35.0/Vanity-0.35.0-universal.zip')
    expect(s).toMatchObject({ available: true, latest: '0.35.0', mode: 'release', downloadUrl: null, error: null, progress: null })
    expect(s.notes[0].changes).toEqual(['Faster library', 'Fixes sign-in'])
    // It showed how far the download had got.
    expect(t.states.some((x) => typeof x.progress === 'number' && x.progress > 0)).toBe(true)

    await t.updater.apply()
    const stage = join(t.apps, '.Vanity-update-0.35.0')
    expect(t.ran.map(([f]) => f)).toEqual(['/usr/bin/ditto', '/usr/bin/codesign', '/usr/bin/xattr'])
    expect(t.ran[1][1]).toEqual(['--verify', '--deep', '--strict', join(stage, 'Vanity.app')])
    expect(t.swaps).toHaveLength(1)
    expect(t.swaps[0][1]).toEqual([String(process.pid), join(t.apps, 'Vanity.app'), join(stage, 'Vanity.app'), stage])
    expect(existsSync(t.swaps[0][0])).toBe(true)
    expect(t.quits()).toBe(1)
    expect(t.updater.state().applying).toBe('Restarting…')
  })

  it('does nothing when this is already the newest version', async () => {
    const t = setup({ version: '0.34.0' })
    expect(await t.updater.check()).toMatchObject({ available: false, latest: '0.34.0', error: null })
    expect(t.asked.some((u) => u.endsWith('.zip'))).toBe(false)
  })

  it("refuses a download that doesn't match its checksum", async () => {
    const t = setup({ zip: Buffer.from('tampered') })
    const s = await t.updater.check()
    expect(s.available).toBe(false)
    expect(s.error).toMatch(/checksum/)
    await expect(t.updater.apply()).rejects.toThrow(/No update/)
  })

  it('reuses a download that is already there', async () => {
    const t = setup()
    await t.updater.check()
    const again = setup()
    // A second copy pointed at the same download folder finds the file and doesn't download it again.
    mkdirSync(join(again.root, 'cache', 'updates'), { recursive: true })
    writeFileSync(join(again.root, 'cache', 'updates', 'Vanity-0.35.0-universal.zip'), ZIP)
    await again.updater.check()
    expect(again.asked.filter((u) => u.endsWith('.zip'))).toEqual([])
  })

  it('opened from the disk image: offers the download page and says why', async () => {
    const t = setup({ bundle: '/Volumes/Vanity 0.34.0/Vanity.app' })
    const s = await t.updater.check()
    expect(s).toMatchObject({ available: true, downloadUrl: 'https://github.com/NoVanity99/Vanity/releases/latest' })
    expect(s.error).toMatch(/Applications/)
    await t.updater.apply()
    expect(t.opened).toEqual(['https://github.com/NoVanity99/Vanity/releases/latest'])
    expect(t.swaps).toEqual([])
  })
})
