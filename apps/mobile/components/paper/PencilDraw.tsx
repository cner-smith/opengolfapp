import { useEffect, useMemo, useState } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'
import { useReducedMotion } from 'react-native-reanimated'
import Svg, { Path } from 'react-native-svg'
import { marksDuration, marksPath, type Mark } from '@oga/core'
import { P } from './tokens'

type Marks = { m: Mark; at: number }[]

// Draws pencil marks (core pencil.ts) by hand: the stroke grows over
// `duration` ms (default: the marks' own timing) after `delay`. Not playing,
// or under Reduce Motion, it is the finished mark. `marks` must be stable
// (memoised) or the drawing restarts. `ease` maps progress 0..1 (default linear).
export function useMarkDraw(
  marks: Marks,
  { play = true, delay = 0, duration, ease }: { play?: boolean; delay?: number; duration?: number; ease?: (p: number) => number } = {},
): string {
  const reduce = useReducedMotion()
  const total = useMemo(() => marksDuration(marks), [marks])
  const final = useMemo(() => marksPath(marks, 1e9), [marks])
  const [t, setT] = useState(play && !reduce ? 0 : Infinity)
  useEffect(() => {
    if (!play || reduce) {
      setT(Infinity)
      return
    }
    setT(0)
    const span = duration ?? total
    let raf = 0
    let t0 = 0
    const step = (now: number) => {
      if (!t0) t0 = now + delay
      const p = (now - t0) / span
      if (p >= 1) return setT(Infinity)
      setT((ease ? ease(Math.max(0, p)) : Math.max(0, p)) * total)
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [play, reduce, delay, duration, total])
  return t === Infinity ? final : marksPath(marks, t)
}

export function PencilDraw({
  marks,
  width,
  height,
  viewBox,
  play,
  delay,
  duration,
  ink = P.graphite,
  style,
}: {
  marks: Marks
  width: number
  height: number
  viewBox: string
  play?: boolean
  delay?: number
  duration?: number
  ink?: string
  style?: StyleProp<ViewStyle>
}) {
  const d = useMarkDraw(marks, { play, delay, duration })
  return (
    <Svg width={width} height={height} viewBox={viewBox} style={style} pointerEvents="none">
      {d ? <Path d={d} fill={ink} opacity={0.9} /> : null}
    </Svg>
  )
}
