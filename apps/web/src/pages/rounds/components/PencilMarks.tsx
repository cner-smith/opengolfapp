import { useEffect, useMemo, useState } from 'react'
import { marksDuration, marksFor, marksPath, pencilEllipse, pencilLine, pencilTick } from '@oga/core'

// Pencil graphite (mobile paper tokens P.graphite).
export const GRAPHITE = '#353430'

// Scorecard golf marks around a score (#611 §15), as on mobile's GolfMark:
// birdie circle, eagle two circles, bogey square, double-or-worse two squares;
// nothing at par. Seeded by hole number so each mark is its own. Centred on
// its parent, nudged up 3px to sit on the Kalam figure's visual centre.
const BOX = 62
const SCALE = 1.02
export function GolfMark({ toPar, seed, scale = 1 }: { toPar: number; seed: number; scale?: number }) {
  const d = useMemo(() => marksPath(marksFor(toPar, seed), 1e9), [toPar, seed])
  if (!d) return null
  const v = BOX / SCALE
  const box = BOX * scale
  return (
    <svg
      aria-hidden
      width={box}
      height={box}
      viewBox={`${-v / 2} ${-v / 2} ${v} ${v}`}
      style={{
        position: 'absolute',
        left: '50%',
        top: '50%',
        marginLeft: -box / 2,
        marginTop: -box / 2 - 3 * scale,
        pointerEvents: 'none',
      }}
    >
      <path d={d} fill={GRAPHITE} opacity={0.9} />
    </svg>
  )
}

// Fairway / green hit, in the same pencil (drawn at 1.4x to match the marks).
const TICK = 24
const TICK_VIEW = TICK / 1.4
export function PencilTick({ seed }: { seed: number }) {
  const d = useMemo(() => marksPath(pencilTick(seed), 1e9), [seed])
  return (
    <svg
      aria-hidden
      width={TICK}
      height={TICK}
      viewBox={`${-TICK_VIEW / 2} ${-TICK_VIEW / 2} ${TICK_VIEW} ${TICK_VIEW}`}
    >
      <path d={d} fill={GRAPHITE} opacity={0.9} />
    </svg>
  )
}

// A round's id as a pencil seed, so each round's ring is its own and stays put.
export const idSeed = (id: string) => [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 7)

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

// The pencil ring round a best score (#1723): core pencilEllipse(26, 18), drawn
// by hand once after `delay` ms; under reduced motion it is simply there.
// Centred on its parent.
export function PencilOval({ seed, delay = 400 }: { seed: number; delay?: number }) {
  const marks = useMemo(() => pencilEllipse(26, 18, 400, seed), [seed])
  const [t, setT] = useState(() => (reducedMotion() ? 1e9 : 0))
  useEffect(() => {
    if (reducedMotion()) return
    const dur = marksDuration(marks)
    let raf = 0
    let t0 = 0
    const step = (now: number) => {
      if (!t0) t0 = now + delay
      const e = now - t0
      setT(e >= dur ? 1e9 : Math.max(0, e))
      if (e < dur) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [marks, delay])
  const d = useMemo(() => marksPath(marks, t), [marks, t])
  return (
    <svg
      aria-hidden
      width={64}
      height={46}
      viewBox="-32 -23 64 46"
      style={{ position: 'absolute', left: '50%', top: '50%', marginLeft: -32, marginTop: -23, pointerEvents: 'none' }}
    >
      {d ? <path d={d} fill={GRAPHITE} opacity={0.9} /> : null}
    </svg>
  )
}

// Fairway / green missed (#1707): a short pencil dash at 0.6, quieter than a hit.
export function PencilDash({ seed }: { seed: number }) {
  const d = useMemo(() => marksPath(pencilLine(9, seed), 1e9), [seed])
  return (
    <svg aria-hidden width={TICK} height={TICK} viewBox={`${-TICK_VIEW / 2} ${-TICK_VIEW / 2} ${TICK_VIEW} ${TICK_VIEW}`}>
      <path d={d} fill={GRAPHITE} opacity={0.6} />
    </svg>
  )
}

// GolfMark drawn by hand (#1722), as mobile's GolfMark draws a fresh score:
// nothing until `draw.delay` ms, then the stroke over the marks' own timing,
// `draw.pace` times slower; a card being written up holds the pencil until
// `go`. No `draw`: the finished mark. Reduced motion: the finished mark with a
// 120 ms fade.
export function DrawnGolfMark({
  toPar,
  seed,
  draw,
  go = true,
}: {
  toPar: number
  seed: number
  draw: { delay: number; pace: number } | null
  go?: boolean
}) {
  const marks = useMemo(() => marksFor(toPar, seed), [toPar, seed])
  const [reduce] = useState(reducedMotion)
  const [t, setT] = useState(() => (draw && !reduce ? 0 : 1e9))
  const delay = draw?.delay
  const pace = draw?.pace ?? 1
  useEffect(() => {
    if (delay == null || !go || reduce) return
    const dur = marksDuration(marks)
    let raf = 0
    let t0 = 0
    const step = (now: number) => {
      if (!t0) t0 = now + delay
      const e = (now - t0) / pace
      setT(e >= dur ? 1e9 : Math.max(0, e))
      if (e < dur) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [marks, delay, pace, go, reduce])
  const d = useMemo(() => marksPath(marks, t), [marks, t])
  if (!marks.length) return null
  const v = BOX / SCALE
  return (
    <svg
      aria-hidden
      width={BOX}
      height={BOX}
      viewBox={`${-v / 2} ${-v / 2} ${v} ${v}`}
      style={{
        position: 'absolute',
        left: '50%',
        top: '50%',
        marginLeft: -BOX / 2,
        marginTop: -BOX / 2 - 3,
        pointerEvents: 'none',
        animation: draw && reduce ? 'rounds-dot 120ms ease-out both' : undefined,
        animationPlayState: go ? undefined : 'paused',
      }}
    >
      {d ? <path d={d} fill={GRAPHITE} opacity={0.9} /> : null}
    </svg>
  )
}
