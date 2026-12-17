import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'

const UNDO_MS = 5000

export interface PendingRemoval<S> {
  shotId: string
  holeScoreId: string
  /** Shown on the slip: "Shot 3 removed." */
  label: string
  /** What Undo puts back on the map. */
  restore: S
}

// Remove with a 5 s undo (PST-02): nothing is deleted on the server until the
// slip runs out, or the player does something else first (flush), changes hole,
// leaves the map or sends the app to the background. Undo only puts the local
// state back. `hidden` holds the shots a removal took off the map, the one on
// the slip and any delete still in flight, so a reseed never brings them back.
// `commit` deletes one shot on the server and returns whether it went.
export function usePendingRemoval<S>(commit: (shotId: string, holeScoreId: string) => Promise<boolean>) {
  const [slip, setSlip] = useState<PendingRemoval<S> | null>(null)
  const [hidden, setHidden] = useState<string[]>([])
  const slipRef = useRef<PendingRemoval<S> | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const commitRef = useRef(commit)
  commitRef.current = commit

  const takeSlip = useCallback(() => {
    const p = slipRef.current
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    slipRef.current = null
    setSlip(null)
    return p
  }, [])

  // Resolves once every delete started so far has finished: a write that
  // carries shot_number waits on it, or it would collide with the old numbering.
  const inflight = useRef<Promise<void>>(Promise.resolve())
  const flush = useCallback((): Promise<void> => {
    const p = takeSlip()
    if (p) {
      inflight.current = inflight.current.then(async () => {
        await commitRef.current(p.shotId, p.holeScoreId).catch(() => false)
        // Gone (the parent dropped the row) or failed (it comes back): either
        // way the map follows `shots` again.
        setHidden((h) => h.filter((id) => id !== p.shotId))
      })
    }
    return inflight.current
  }, [takeSlip])

  const start = useCallback(
    (p: PendingRemoval<S>) => {
      void flush()
      slipRef.current = p
      setSlip(p)
      setHidden((h) => [...h, p.shotId])
      timer.current = setTimeout(() => void flush(), UNDO_MS)
    },
    [flush],
  )

  const undo = useCallback((): S | null => {
    const p = takeSlip()
    if (!p) return null
    setHidden((h) => h.filter((id) => id !== p.shotId))
    return p.restore
  }, [takeSlip])

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => s === 'background' && void flush())
    return () => {
      sub.remove()
      void flush()
    }
  }, [flush])

  return { slip, hidden, start, undo, flush }
}
