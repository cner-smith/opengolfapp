import { useEffect } from 'react'
import { Text, View } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming } from 'react-native-reanimated'
import { barScale, formatSG, type HomeSummaryArea } from '@oga/core'
import { TYPE } from '../../lib/typography'
import { SectionHead } from '../paper/Section'

// covers: the whole rounds it reads, "14 rounds and 2 nines" (wholeRoundsPhrase).
export function SGBreakdown({ areas, maxAbs, covers }: { areas: HomeSummaryArea[]; maxAbs: number; covers: string }) {
  const scale = barScale(maxAbs)

  return (
    <View style={{ marginBottom: 22 }}>
      <SectionHead title="Strokes gained" />
      <Text style={[TYPE.body, { color: '#5C6356', fontSize: 13, marginTop: -6, marginBottom: 12 }]}>
        Per 18 holes, last {covers}.
      </Text>
      <View style={{ gap: 14 }}>
        {/* The bars grow from the centre tick as Home's tiles land, 60 ms apart (#1619). */}
        {areas.map((a, i) => (
          <SGBar key={a.key} label={a.label} value={a.value} max={scale} growDelay={560 + i * 60} />
        ))}
      </View>
    </View>
  )
}

export function SGBar({
  label,
  value,
  max,
  bold,
  growDelay,
}: {
  label: string
  /** null = no round has this category: no bar, "—". */
  value: number | null
  max: number
  bold?: boolean
  /** Grow the bar out of the centre tick after this many ms (320 ms, out-cubic). */
  growDelay?: number
}) {
  const reduce = useReducedMotion()
  const animate = growDelay != null && !reduce
  const grow = useSharedValue(animate ? 0 : 1)
  useEffect(() => {
    if (!animate) return
    grow.value = withDelay(growDelay, withTiming(1, { duration: 320, easing: Easing.out(Easing.cubic) }))
  }, [animate, growDelay, grow])
  const growStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: grow.value }] }))
  const v = value ?? 0
  const pct = Math.min(Math.abs(v) / max, 1) * 50
  const isPositive = v > 0
  const color = v > 0 ? '#1F3D2C' : v < 0 ? '#A33A2A' : '#8A8B7E'
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Text style={[bold ? TYPE.bodyBold : TYPE.body, { color: '#1C211C', fontSize: 13, width: 124 }]}>
        {label}
      </Text>
      <View style={{ flex: 1, height: 8, position: 'relative' }}>
        <View
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: 4,
            height: 1,
            backgroundColor: '#D9D2BF',
          }}
        />
        <View
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: '50%',
            width: 1,
            backgroundColor: '#9F9580',
          }}
        />
        <Animated.View
          style={[
            {
              position: 'absolute',
              top: 1,
              bottom: 1,
              left: isPositive ? '50%' : `${50 - pct}%`,
              width: `${pct}%`,
              backgroundColor: color,
              // Anchored on the centre tick: a gain grows right, a loss left.
              transformOrigin: isPositive ? 'left' : 'right',
            },
            growStyle,
          ]}
        />
      </View>
      <Text
        style={[
          TYPE.serif,
          {
            color,
            fontSize: 15,
            width: 56,
            textAlign: 'right',
            fontVariant: ['tabular-nums'],
          },
        ]}
      >
        {value == null ? '—' : formatSG(value)}
      </Text>
    </View>
  )
}
