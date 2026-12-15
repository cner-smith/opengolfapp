import { useEffect, useMemo, useRef, useState } from 'react'
import { Text, View, useWindowDimensions } from 'react-native'
import { useRouter } from 'expo-router'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Svg, { Circle, G, Line, Polyline, Text as SvgText } from 'react-native-svg'
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated'
import {
  formatPlayedDate,
  formatSG,
  formatSGTick,
  parseLocalDate,
  sgTrend,
  symmetricNiceTicks,
  type DetailedRound,
  type SGTrendPoint,
} from '@oga/core'
import { useCountUp } from '../../hooks/useCountUp'
import { haptic } from '../../lib/haptics'
import { PressableTouch } from '../ui/PressableTouch'
import { FONT, TYPE } from '../../lib/typography'
import { HardShadow } from '../paper/Paper'
import { PaperTile } from '../paper/Section'
import { FONT_CAP, P, R } from '../paper/tokens'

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
// The count-up's curve (ease-out quart, 600 ms), so a changed bar moves with
// its figure.
const RECOUNT = Easing.out(Easing.poly(4))
const BAR_POS = P.forest
const BAR_NEG = P.neg

// DESIGN.md diverging SG bar: a 1 px rule, an ink zero tick, the bar in pos /
// neg growing out of zero (420 ms, the web st-grow curve). A new value (another
// rounds window) moves the bar from where it was, beside its counting figure.
// Reduce Motion: drawn.
function SgBar({ value, scale, index }: { value: number | null; scale: number; index: number }) {
  const reduce = useReducedMotion()
  // The bar as a signed share of the half track: -1 … 1.
  const target = value == null ? 0 : Math.max(-1, Math.min(1, value / scale))
  const f = useSharedValue(reduce ? target : 0)
  const half = useSharedValue(0)
  const grown = useRef(false)
  useEffect(() => {
    if (reduce) {
      f.value = target
      return
    }
    const first = !grown.current
    grown.current = true
    f.value = first
      ? withDelay(120 + index * 60, withTiming(target, { duration: 420, easing: GROW }))
      : withDelay(index * 60, withTiming(target, { duration: 600, easing: RECOUNT }))
  }, [target, reduce, index, f])
  const bar = useAnimatedStyle(() => ({
    left: half.value + Math.min(0, f.value) * half.value,
    width: Math.abs(f.value) * half.value,
    backgroundColor: f.value >= 0 ? BAR_POS : BAR_NEG,
  }))
  return (
    <View
      aria-hidden
      style={{ height: 8, marginTop: 10 }}
      onLayout={(e) => {
        half.value = e.nativeEvent.layout.width / 2
      }}
    >
      <View style={{ position: 'absolute', left: 0, right: 0, top: 4, height: 1, backgroundColor: P.line }} />
      <View style={{ position: 'absolute', left: '50%', top: -1, width: 1, height: 10, backgroundColor: P.ink }} />
      <Animated.View style={[{ position: 'absolute', top: 1, height: 7 }, bar]} />
    </View>
  )
}

// ---------------------------------------------------------------------------
// Round by round
// ---------------------------------------------------------------------------

const CHART_HEIGHT = 260
const PAD = { top: 16, right: 12, bottom: 28, left: 40 }
const PLATE_W = 176

type Pt = { x: number; y: number }

// Each category's line from core sgTrend: a round with no value in a category
// is a gap, never a 0 (owner ruling 2026-11-09), so a series is a list of
// unbroken runs.
function seriesRuns(points: SGTrendPoint[]) {
  return SERIES.map((s) => {
    const runs: Pt[][] = []
    let run: Pt[] = []
    for (const p of points) {
      const y = p[s.trend]
      if (y == null) {
        if (run.length > 0) runs.push(run)
        run = []
      } else {
        run.push({ x: parseLocalDate(p.date).getTime(), y })
      }
    }
    if (run.length > 0) runs.push(run)
    return { ...s, runs, data: runs.flat() }
  })
}

const courseName = (r: DetailedRound) => (r as { courses?: { name: string | null } | null }).courses?.name ?? null

// The trend: the four categories per round, `focus` drawn forward and the rest
// faint. Hold and drag (or tap) to read a round: an ink rule snaps to the
// nearest round with a tick, and a paper plate gives its date, course and the
// four values; tapping the plate opens the round (#1635).
export function TrendChart({
  rounds,
  focus,
  width,
  revealKey,
}: {
  rounds: DetailedRound[]
  focus: SeriesKey | null
  width: number
  /** The rounds window: the lines ink on again when it changes. */
  revealKey: number
}) {
  const router = useRouter()
  const reduce = useReducedMotion()
  const points = useMemo(() => sgTrend(rounds), [rounds])
  const series = useMemo(() => seriesRuns(points), [points])
  const courses = useMemo(() => new Map(rounds.map((r) => [r.id, courseName(r)])), [rounds])
  // Symmetric Y domain + ticks scaled to the data peak, so the labels always
  // match the lines.
  const axis = useMemo(() => symmetricNiceTicks(series.flatMap((s) => s.data.map((d) => d.y))), [series])

  // X spans every series: a series has gaps, so its own first/last x differ.
  const plotW = width - PAD.left - PAD.right
  const plotH = CHART_HEIGHT - PAD.top - PAD.bottom
  const xs = points.map((p) => parseLocalDate(p.date).getTime())
  const xMin = xs.length ? Math.min(...xs) : 0
  const xMax = xs.length ? Math.max(...xs) : 1
  const xSpan = xMax - xMin || 1
  const yMax = axis.max || 1
  const px = (x: number) => PAD.left + ((x - xMin) / xSpan) * plotW
  const py = (y: number) => PAD.top + (1 - (y + yMax) / (2 * yMax)) * plotH
  const drawn = series.some((s) => s.data.length >= 2)

  const [sel, setSel] = useState<number | null>(null)
  const selRef = useRef<number | null>(null)
  const ruleX = useSharedValue(0)
  // A new window is a new set of rounds: drop the reading.
  useEffect(() => {
    selRef.current = null
    setSel(null)
  }, [points])

  const nearest = (x: number) => {
    let best = 0
    for (let i = 1; i < xs.length; i++) if (Math.abs(px(xs[i]!) - x) < Math.abs(px(xs[best]!) - x)) best = i
    return best
  }
  const read = (x: number) => {
    if (xs.length === 0) return
    const i = nearest(x)
    if (i === selRef.current) return
    haptic('tick')
    const to = px(xs[i]!)
    // The rule slides to the next round; Reduce Motion: it jumps.
    ruleX.value = reduce || selRef.current == null ? to : withTiming(to, { duration: 90, easing: Easing.out(Easing.quad) })
    selRef.current = i
    setSel(i)
  }
  const clear = () => {
    selRef.current = null
    setSel(null)
  }
  const gesture = Gesture.Race(
    // A hold first, so a plain drag still scrolls the page.
    Gesture.Pan()
      .activateAfterLongPress(200)
      .runOnJS(true)
      .onStart((e) => read(e.x))
      .onUpdate((e) => read(e.x)),
    Gesture.Tap()
      .runOnJS(true)
      .onEnd((e) => (selRef.current == null ? read(e.x) : clear())),
  )
  const ruleStyle = useAnimatedStyle(() => ({ transform: [{ translateX: ruleX.value }] }))

  // The lines ink on left to right, once per mount and per window (#1636): a
  // clip whose width runs across the plot, like a pen crossing the page. A
  // clip keeps the dashes whole, where a dash offset would not; the grid and
  // zero line stay put. Reduce Motion: no clip, a 150 ms fade.
  const clipW = useSharedValue(reduce ? width : PAD.left)
  const fade = useSharedValue(1)
  useEffect(() => {
    if (reduce) {
      clipW.value = width
      fade.value = 0
      fade.value = withTiming(1, { duration: 150 })
      return
    }
    clipW.value = PAD.left
    clipW.value = withTiming(width, { duration: 700, easing: Easing.out(Easing.cubic) })
  }, [revealKey, reduce, width, clipW, fade])
  const clipStyle = useAnimatedStyle(() => ({ width: clipW.value, opacity: fade.value }))

  const p = sel == null ? null : points[sel]
  // The plate grows with the text (to the app's cap), so large text wraps no
  // category name to 'Off the t…'; still within the plot.
  const { fontScale } = useWindowDimensions()
  const plateW = Math.min(plotW - 8, Math.round(PLATE_W * Math.min(Math.max(fontScale, 1), FONT_CAP)))
  const plateLeft = sel != null && px(xs[sel]!) > PAD.left + plotW / 2 ? PAD.left + 4 : width - PAD.right - plateW - 4

  return (
    <View>
      <GestureDetector gesture={gesture}>
        <View
          collapsable={false}
          accessible
          accessibilityLabel={`Strokes gained by round, ${points.length} round${points.length === 1 ? '' : 's'}. Hold and drag to read a round.`}
          style={{ width, height: CHART_HEIGHT }}
        >
          <Svg width={width} height={CHART_HEIGHT} style={{ position: 'absolute' }}>
            {axis.ticks.map((t) => (
              <Line key={`g${t}`} x1={PAD.left} x2={width - PAD.right} y1={py(t)} y2={py(t)} stroke="#EBE5D6" strokeWidth={1} />
            ))}
            {axis.ticks.map((t) => (
              <SvgText key={`l${t}`} x={PAD.left - 6} y={py(t) + 4} fontSize={11} fontFamily={FONT.serif} fill={P.inkDim} textAnchor="end">
                {formatSGTick(t)}
              </SvgText>
            ))}
            <Line x1={PAD.left} x2={width - PAD.right} y1={CHART_HEIGHT - PAD.bottom} y2={CHART_HEIGHT - PAD.bottom} stroke={P.line} strokeWidth={1} />
            <Line x1={PAD.left} x2={PAD.left} y1={PAD.top} y2={CHART_HEIGHT - PAD.bottom} stroke={P.line} strokeWidth={1} />
            {drawn && (
              <Line x1={PAD.left} x2={width - PAD.right} y1={py(0)} y2={py(0)} stroke={P.lineStrong} strokeWidth={1} strokeDasharray="3,3" />
            )}
            {drawn && (
              <>
                <SvgText x={px(xMin)} y={CHART_HEIGHT - PAD.bottom + 14} fontSize={11} fontFamily={FONT.body} fill={P.inkDim} textAnchor="start">
                  {new Date(xMin).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                </SvgText>
                <SvgText x={px(xMax)} y={CHART_HEIGHT - PAD.bottom + 14} fontSize={11} fontFamily={FONT.body} fill={P.inkDim} textAnchor="end">
                  {new Date(xMax).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                </SvgText>
              </>
            )}
          </Svg>
          <Animated.View style={[{ position: 'absolute', left: 0, top: 0, height: CHART_HEIGHT, overflow: 'hidden' }, clipStyle]}>
          <Svg width={width} height={CHART_HEIGHT}>
            {series.map((s) => {
              if (s.data.length < 2) return null
              const lead = focus === s.key
              const opacity = focus == null || lead ? 1 : 0.25
              return (
                <G key={s.key}>
                  {s.runs.map((run, i) =>
                    // A value with a gap on both sides is a dot.
                    run.length === 1 ? (
                      <Circle key={i} cx={px(run[0]!.x)} cy={py(run[0]!.y)} r={2.5} fill={s.color} fillOpacity={opacity} />
                    ) : (
                      <Polyline
                        key={i}
                        points={run.map((d) => `${px(d.x)},${py(d.y)}`).join(' ')}
                        fill="none"
                        stroke={s.color}
                        strokeOpacity={opacity}
                        strokeWidth={lead ? 2.5 : 1.5}
                        strokeDasharray={lead ? undefined : s.dash}
                      />
                    ),
                  )}
                  {/* The brought-forward line shows every round as a dot. */}
                  {lead && s.data.map((d, i) => <Circle key={`d${i}`} cx={px(d.x)} cy={py(d.y)} r={2.5} fill={s.color} />)}
                </G>
              )
            })}
          </Svg>
          </Animated.View>
          {sel != null && (
            <Animated.View
              pointerEvents="none"
              style={[{ position: 'absolute', left: 0, top: PAD.top, height: plotH, width: 1, backgroundColor: P.ink }, ruleStyle]}
            />
          )}
        </View>
      </GestureDetector>
      {p && (
        <PressableTouch
          onPress={() => router.push(`/(app)/round/${p.id}`)}
          accessibilityRole="button"
          accessibilityLabel={`${formatPlayedDate(p.date, 'header')}${courses.get(p.id) ? `, ${courses.get(p.id)}` : ''}. ${SERIES.map((s) => `${s.label} ${p[s.trend] == null ? 'no value' : formatSG(p[s.trend]!)}`).join(', ')}`}
          accessibilityHint="Opens the round"
          style={{ position: 'absolute', top: 0, left: plateLeft, width: plateW }}
        >
          <HardShadow>
            <View style={{ backgroundColor: P.raised, borderWidth: 1, borderColor: P.ink, borderRadius: R, paddingHorizontal: 10, paddingVertical: 8 }}>
              <Text maxFontSizeMultiplier={FONT_CAP} numberOfLines={1} style={[TYPE.bodyBold, { color: P.ink, fontSize: 12 }]}>
                {formatPlayedDate(p.date, 'header')}
              </Text>
              {courses.get(p.id) && (
                <Text maxFontSizeMultiplier={FONT_CAP} numberOfLines={2} style={[TYPE.body, { color: P.inkDim, fontSize: 12, marginBottom: 2 }]}>
                  {courses.get(p.id)}
                </Text>
              )}
              {SERIES.map((s) => {
                const v = p[s.trend]
                return (
                  <View key={s.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 }}>
                    <SeriesKeyGlyph series={s} />
                    <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { flex: 1, color: P.ink, fontSize: 12 }]}>
                      {s.label}
                    </Text>
                    <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: v == null ? P.inkDim : s.color, fontSize: 14, fontVariant: ['tabular-nums'] }]}>
                      {v == null ? '—' : formatSG(v)}
                    </Text>
                  </View>
                )
              })}
            </View>
          </HardShadow>
        </PressableTouch>
      )}
    </View>
  )
}
