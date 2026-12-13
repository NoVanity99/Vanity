import { describe, expect, it } from 'vitest'
import { newGameIds } from '../newGames'

const DAY = 24 * 60 * 60 * 1000
const NOW = 100 * DAY
const g = (id: number, addedAt: number, extra = {}) => ({ id, addedAt, installed: true, missing: false, lastPlayedAt: null, playtimeSeconds: 0, ...extra })

describe('newGameIds', () => {
  it('tags games added in the last few days, after the first scan', () => {
    const ids = newGameIds([g(1, NOW - 50 * DAY), g(2, NOW - DAY), g(3, NOW - 4 * DAY)], NOW)
    expect([...ids]).toEqual([2])
  })
  it('never tags the games found the first time Vanity looked', () => {
    expect(newGameIds([g(1, NOW - DAY), g(2, NOW - DAY + 1000)], NOW).size).toBe(0)
  })
  it('drops the tag once played, or when not installed or not found', () => {
    const games = [g(1, NOW - 50 * DAY), g(2, NOW - DAY, { lastPlayedAt: NOW }), g(3, NOW - DAY, { playtimeSeconds: 5 }), g(4, NOW - DAY, { installed: false }), g(5, NOW - DAY, { missing: true })]
    expect(newGameIds(games, NOW).size).toBe(0)
  })
  it('handles an empty library', () => {
    expect(newGameIds([], NOW).size).toBe(0)
  })
})
