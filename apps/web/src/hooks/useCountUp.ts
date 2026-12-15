import { useEffect, useRef, useState } from 'react'

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

const counted = (key: string | undefined) => {
  if (!key) return false
  try {
    return sessionStorage.getItem(key) === '1'
  } catch {
    return true
  }
}

// Counts a figure to its value: from 0 on mount, from the old value when the
// target changes, so the number lands rather than swapping. `onceKey` counts
// only once per session (Home, SHL-05). A `snapKey` change (say the unit the
// figure is read in) shows the new value at once, no count. Static under
// reduced motion.
export function useCountUp<T extends number | null>(
  target: T,
  {
    delay = 0,
    duration = 600,
    onceKey,
    snapKey,
  }: { delay?: number; duration?: number; onceKey?: string; snapKey?: string } = {},
): T {
  const [skip] = useState(() => reducedMotion() || counted(onceKey))
  const [shown, setShown] = useState<number | null>(target == null || skip ? target : 0)
  const from = useRef(0)
  // Set in the same render (React's "adjust state on a prop change" pattern),
  // so no frame draws the old figure or null.
  const [snap, setSnap] = useState(snapKey)
  if (snap !== snapKey) {
    setSnap(snapKey)
    setShown(target)
  }
  const snapped = useRef(snapKey)
  useEffect(() => {
    if (snapped.current !== snapKey) {
      snapped.current = snapKey
      from.current = target ?? 0
      setShown(target)
      return
    }
    if (target == null || skip) {
      // Gone: the next value counts from 0 again, as on mobile.
      if (target == null) from.current = 0
      setShown(target)
      return
    }
    const start = from.current
    let raf = 0
    let t0 = 0
    const tick = (now: number) => {
      if (!t0) t0 = now + delay
      const t = Math.min(1, Math.max(0, (now - t0) / duration))
      const v = start + (target - start) * (1 - Math.pow(1 - t, 4))
      from.current = v
      setShown(v)
      if (t < 1) raf = requestAnimationFrame(tick)
      else if (onceKey) {
        try {
          sessionStorage.setItem(onceKey, '1')
        } catch {
          /* private mode: count again next time */
        }
      }
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, delay, duration, onceKey, skip, snapKey])
  return shown as T
}
