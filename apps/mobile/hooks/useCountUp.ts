import { useEffect, useRef, useState } from 'react'
import { useReducedMotion } from 'react-native-reanimated'

// Figures counted this app session, by onceKey (the web hook keeps these in
// sessionStorage; a JS module lives exactly one app session).
const counted = new Set<string>()

export interface CountUpOptions {
  /** ms before the count starts. */
  delay?: number
  duration?: number
  /** Count up from 0 only once per app session under this key. */
  onceKey?: string
  /** When this changes, the figure shows its new value at once (no count),
   *  e.g. the unit it is read in changed, so old → new would mean nothing. */
  snapKey?: string
}

// Counts a figure to its value, as the web hook does (600 ms, ease-out quart):
// from 0 on first show, and from the old value whenever the target changes, so
// a new round moves the number rather than swapping it. `onceKey` skips the
// count from 0 after the first time this session; changes still count. Static
// under Reduce Motion. Returns the in-between value; the caller formats it.
export function useCountUp<T extends number | null>(
  target: T,
  { delay = 0, duration = 600, onceKey, snapKey }: CountUpOptions = {},
): T {
  const reduce = useReducedMotion()
  const seen = () => onceKey != null && counted.has(onceKey)
  const [shown, setShown] = useState<number | null>(() =>
    target == null || reduce || seen() ? target : 0,
  )
  // Where the next count starts: the last value drawn, so an interrupted count
  // carries on from where it was.
  const from = useRef<number | null>(shown)
  // A snapKey change shows the target in the same render (React's "adjust
  // state on a prop change" pattern), so no frame draws the old figure or null.
  const [snap, setSnap] = useState(snapKey)
  if (snap !== snapKey) {
    setSnap(snapKey)
    setShown(target)
  }
  const snapped = useRef(snapKey)

  useEffect(() => {
    if (snapped.current !== snapKey) {
      snapped.current = snapKey
      from.current = target
    }
    if (target == null || reduce) {
      from.current = target
      setShown(target)
      return
    }
    const start = from.current ?? (seen() ? target : 0)
    if (start === target) {
      from.current = target
      setShown(target)
      if (onceKey) counted.add(onceKey)
      return
    }
    let raf = 0
    let t0 = 0
    const tick = (now: number) => {
      if (!t0) t0 = now + delay
      const t = Math.min(1, Math.max(0, (now - t0) / duration))
      const v = start + (target - start) * (1 - Math.pow(1 - t, 4))
      from.current = v
      setShown(v)
      if (t < 1) raf = requestAnimationFrame(tick)
      else if (onceKey) counted.add(onceKey)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
    // seen() reads the module set; it isn't a render input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, reduce, delay, duration, onceKey, snapKey])

  return shown as T
}
