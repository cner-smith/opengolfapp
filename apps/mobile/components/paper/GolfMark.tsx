import { useEffect, useMemo, useState } from 'react'
import { View } from 'react-native'
import Animated, { useReducedMotion, useSharedValue, withTiming, useAnimatedStyle } from 'react-native-reanimated'
import Svg, { Path } from 'react-native-svg'
import { marksDuration, marksFor, marksPath, pencilLine, pencilTick } from '@oga/core'

import { P } from './tokens'

const GRAPHITE = P.graphite
// The harness draws marks at 0.86 around a 15 sp digit; the box holds a
// double-bogey outer square with its overshoot.
// Kalam figures run larger than the old Fraunces ones: the inner double-bogey
// square crowded a 7's top bar at 0.86.
const SCALE = 1.02
const BOX = 62
// The score digit prints first (90 ms); the mark starts 240 ms after that.
const MARK_DELAY_MS = 330

// Scorecard golf marks around a score (#611 §10, §15): birdie circle,
// eagle-or-better two circles, bogey square, double-bogey-or-worse two
// squares — pencil-drawn, seeded by hole number so each is its own and stays
// the same across renders. Nothing at par. `animate` draws it by hand once
// (the hole just scored); otherwise it shows the finished mark. Centred on
// its parent, nudged up 3 dp to sit on the Kalam figures' visual centre
// (measured on device). A card being written up (#1705) passes its slot:
// `delay`, a slower `pace`, and holds the pencil until `go`.
export function GolfMark({
  toPar,
  seed,
  animate = false,
  delay = MARK_DELAY_MS,
  pace = 1,
  go = true,
  scale = 1,
  ink = GRAPHITE,
}: {
  toPar: number
  seed: number
  animate?: boolean
  delay?: number
  pace?: number
  go?: boolean
  /** Smaller figures (the share card's 360-wide grid) draw the marks smaller. */
  scale?: number
  ink?: string
}) {
  const marks = useMemo(() => marksFor(toPar, seed), [toPar, seed])
  const final = useMemo(() => marksPath(marks, 1e9), [marks])
  const reduce = useReducedMotion()
  const [t, setT] = useState(animate && !reduce ? 0 : 1e9)
  const fade = useSharedValue(animate && reduce ? 0 : 1)
  useEffect(() => {
    if (!animate || !go) return
    if (reduce) {
      fade.value = withTiming(1, { duration: 120 })
      return
    }
    const dur = marksDuration(marks)
    let raf = 0
    let t0 = 0
    const step = (now: number) => {
      if (!t0) t0 = now
      const lt = (now - t0 - delay) / pace
      setT(lt)
      if (lt < dur) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [animate, go, delay, pace, reduce, marks, fade])
  const fadeStyle = useAnimatedStyle(() => ({ opacity: fade.value }))
  if (!marks.length) return null
  const d = t >= 1e9 ? final : marksPath(marks, t)
  const box = BOX * scale
  const half = box / 2
  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: 'absolute', left: '50%', top: '50%', marginLeft: -half, marginTop: -half - 3 * scale }, fadeStyle]}
    >
      <View style={{ width: box, height: box }}>
        <Svg width={box} height={box} viewBox={`${-BOX / 2 / SCALE} ${-BOX / 2 / SCALE} ${BOX / SCALE} ${BOX / SCALE}`}>
          {d ? <Path d={d} fill={ink} opacity={0.9} /> : null}
        </Svg>
      </View>
    </Animated.View>
  )
}

// Fairway / green missed (#1707): a short pencil dash at 0.6, so a miss reads
// as marked but quieter than a hit.
export function PencilDash({ seed }: { seed: number }) {
  const d = useMemo(() => marksPath(pencilLine(9, seed), 1e9), [seed])
  return (
    <Svg width={TICK} height={TICK} viewBox={`${-TICK_VIEW / 2} ${-TICK_VIEW / 2} ${TICK_VIEW} ${TICK_VIEW}`}>
      <Path d={d} fill={GRAPHITE} opacity={0.6} />
    </Svg>
  )
}

// Fairway / green hit on the scorecard, in the same pencil as the golf marks.
// Drawn at 1.4× so its weight matches the golf marks beside it.
const TICK = 24
const TICK_VIEW = TICK / 1.4
export function PencilTick({ seed, ink = GRAPHITE }: { seed: number; ink?: string }) {
  const d = useMemo(() => marksPath(pencilTick(seed), 1e9), [seed])
  return (
    <Svg width={TICK} height={TICK} viewBox={`${-TICK_VIEW / 2} ${-TICK_VIEW / 2} ${TICK_VIEW} ${TICK_VIEW}`}>
      <Path d={d} fill={ink} opacity={0.9} />
    </Svg>
  )
}
