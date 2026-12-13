import type { Game } from '@shared/types'

const DAY = 24 * 60 * 60 * 1000
/** How long a game keeps its "New" tag (if it isn't played first). */
export const NEW_FOR_MS = 3 * DAY

/**
 * The games that get a "New" tag: added in the last few days, installed and never played.
 * Not the games Vanity found the first time it looked (a whole library isn't "new"), only ones
 * that came at least a day after the first.
 */
export function newGameIds(games: Pick<Game, 'id' | 'addedAt' | 'installed' | 'missing' | 'lastPlayedAt' | 'playtimeSeconds'>[], now = Date.now()): Set<number> {
  if (games.length === 0) return new Set()
  const first = Math.min(...games.map((g) => g.addedAt))
  return new Set(
    games
      .filter((g) => g.installed && !g.missing && !g.lastPlayedAt && !g.playtimeSeconds && now - g.addedAt < NEW_FOR_MS && g.addedAt - first > DAY)
      .map((g) => g.id)
  )
}
