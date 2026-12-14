import { useEffect } from 'react'
import { Text, View } from 'react-native'
import Svg, { Line } from 'react-native-svg'
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated'
import { formatSG } from '@oga/core'
import { useCountUp } from '../../hooks/useCountUp'
import { haptic } from '../../lib/haptics'
import { PressableTouch } from '../ui/PressableTouch'
import { TYPE } from '../../lib/typography'
import { PaperTile } from '../paper/Section'
import { FONT_CAP, P } from '../paper/tokens'

// The four strokes-gained categories: tiles over the round-by-round trend.
// Colours and dashes match the web stats page (StrokesGainedSection SG_SERIES).
export const SERIES = [
  { key: 'sg_off_tee', trend: 'offTee', label: 'Off the tee', color: '#1F3D2C', dash: '0' },
  { key: 'sg_approach', trend: 'approach', label: 'Approach', color: '#A33A2A', dash: '6,3' },
  { key: 'sg_around_green', trend: 'aroundGreen', label: 'Around the green', color: '#A66A1F', dash: '2,3' },
  { key: 'sg_putting', trend: 'putting', label: 'Putting', color: '#1C211C', dash: '6,3,2,3' },
] as const

export type Series = (typeof SERIES)[number]
export type SeriesKey = Series['key']

const tone = (v: number | null) => (v == null || Math.abs(v) < 0.005 ? P.inkDim : v > 0 ? P.forest : P.neg)

// Two tiles per row, filling it edge to edge.
const TILE = { flexGrow: 1, flexBasis: '40%' } as const

// The series' line as drawn in the trend: the tile's key, so the tiles are
// the chart's legend.
export function SeriesKeyGlyph({ series }: { series: Series }) {
  return (
    <Svg width={16} height={4}>
      <Line x1={0} y1={2} x2={16} y2={2} stroke={series.color} strokeWidth={1.5} strokeDasharray={series.dash} />
    </Svg>
  )
}

// The SG headline tiles, as the web SgTile: the figure counts in (60 ms
// stagger), then a small diverging bar on the shared scale grows from zero.
// The tiles are also the trend's selector, as on the web (#1726): a tile
// pressed in has its line brought forward; pressing it again levels the four.
export function SgTiles({
  avgs,
  focus,
  onFocus,
}: {
  avgs: (Series & { value: number | null })[]
  focus: SeriesKey | null
  onFocus: (key: SeriesKey | null) => void
}) {
  const scale = Math.max(1, ...avgs.map((s) => Math.abs(s.value ?? 0)))
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
      {avgs.map((s, i) => (
        <SgTile
          key={s.key}
          series={s}
          value={s.value}
          index={i}
          scale={scale}
          on={focus === s.key}
          onPress={() => {
            haptic('tick')
            onFocus(focus === s.key ? null : s.key)
          }}
        />
      ))}
    </View>
  )
}

function SgTile({
  series,
  value,
  index,
  scale,
  on,
  onPress,
}: {
  series: Series
  value: number | null
  index: number
  scale: number
  on: boolean
  onPress: () => void
}) {
  const shown = useCountUp(value, { delay: index * 60 })
  return (
    <PressableTouch
      style={TILE}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={`${series.label}, ${value == null ? 'no value' : formatSG(value)}`}
      accessibilityHint={on ? 'Shows all four lines' : 'Brings its line forward in the trend'}
    >
    {/* Pressed in: the key-choice well (2 dp ink rim, shade band), sat down
        onto its hard shadow. */}
    <PaperTile
      style={{ flexGrow: 1 }}
      innerStyle={[{ flexGrow: 1 }, on && { backgroundColor: P.well, borderWidth: 2, transform: [{ translateX: 2 }, { translateY: 2 }] }]}
    >
      {on && <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, backgroundColor: P.shade }} />}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <SeriesKeyGlyph series={series} />
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12 }]}>
          {series.label}
        </Text>
      </View>
      {/* Number and bar sit at the tile's foot, so a wrapped label never
          lifts one bar off its row's line. */}
      <View style={{ marginTop: 'auto' }}>
        <Text
          maxFontSizeMultiplier={FONT_CAP}
          style={[TYPE.serif, { fontSize: 26, color: tone(value), fontVariant: ['tabular-nums'] }]}
        >
          {shown == null ? '—' : formatSG(shown)}
        </Text>
        <SgBar value={value} scale={scale} index={index} />
      </View>
    </PaperTile>
    </PressableTouch>
  )
}

const GROW = Easing.bezier(0.22, 1, 0.36, 1)

// DESIGN.md diverging SG bar: a 1 px rule, an ink zero tick, the bar in pos /
// neg growing out of zero (420 ms, the web st-grow curve). Reduce Motion: drawn.
function SgBar({ value, scale, index }: { value: number | null; scale: number; index: number }) {
  const reduce = useReducedMotion()
  const k = useSharedValue(reduce ? 1 : 0)
  useEffect(() => {
    if (reduce) {
      k.value = 1
      return
    }
    k.value = withDelay(120 + index * 60, withTiming(1, { duration: 420, easing: GROW }))
  }, [reduce, index, k])
  const grow = useAnimatedStyle(() => ({ transform: [{ scaleX: k.value }] }))
  const half = value == null ? 0 : Math.min(1, Math.abs(value) / scale) * 50
  return (
    <View aria-hidden style={{ height: 8, marginTop: 10 }}>
      <View style={{ position: 'absolute', left: 0, right: 0, top: 4, height: 1, backgroundColor: P.line }} />
      <View style={{ position: 'absolute', left: '50%', top: -1, width: 1, height: 10, backgroundColor: P.ink }} />
      {value != null && half > 0 && (
        <Animated.View
          style={[
            {
              position: 'absolute',
              top: 1,
              height: 7,
              left: value >= 0 ? '50%' : `${50 - half}%`,
              width: `${half}%`,
              backgroundColor: value >= 0 ? P.forest : P.neg,
              transformOrigin: value >= 0 ? 'left' : 'right',
            },
            grow,
          ]}
        />
      )}
    </View>
  )
}
