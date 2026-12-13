import type { Game } from './types'

/**
 * A short fingerprint of what a scan can change (which games there are, whether each is installed
 * or missing, and where). Two equal fingerprints mean the library screen has nothing new to show.
 */
export function librarySignature(games: Pick<Game, 'id' | 'name' | 'installPath' | 'executablePath' | 'missing' | 'installed'>[]): string {
  return games.map((g) => `${g.id}|${g.name}|${g.installPath ?? ''}|${g.executablePath ?? ''}|${g.missing ? 1 : 0}|${g.installed ? 1 : 0}`).join('\n')
}

type Playable = Pick<Game, 'id' | 'missing' | 'installed'>
const playable = (g: Playable): boolean => g.installed && !g.missing

/** Games that can be played now but couldn't before (just installed, or found again). */
export function newlyPlayable<T extends Playable>(before: Playable[], after: T[]): T[] {
  const was = new Set(before.filter(playable).map((g) => g.id))
  return after.filter((g) => playable(g) && !was.has(g.id))
}
