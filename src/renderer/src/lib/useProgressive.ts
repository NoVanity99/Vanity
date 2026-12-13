import { useEffect, useState } from 'react'

/** How many items show on the first frame (enough to fill a big screen), then how many more per frame. */
export const FIRST = 48
export const BATCH = 96

/**
 * For long lists: shows the first items straight away and the rest over the next few frames,
 * so a page with hundreds of games opens instantly instead of after building every card.
 * It only grows: when the list changes later (a game installed), nothing already shown goes away.
 */
export function useProgressive(total: number): number {
  const [count, setCount] = useState(() => Math.min(total, FIRST))
  useEffect(() => {
    if (count >= total) return
    const frame = requestAnimationFrame(() => setCount((c) => Math.min(total, c + BATCH)))
    return () => cancelAnimationFrame(frame)
  }, [count, total])
  return Math.min(count, total) || Math.min(total, FIRST)
}
