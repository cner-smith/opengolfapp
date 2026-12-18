import { useEffect, useState } from 'react'
import { Text, View, type StyleProp, type ViewStyle } from 'react-native'
import { useRouter } from 'expo-router'
import AsyncStorage from '@react-native-async-storage/async-storage'
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming } from 'react-native-reanimated'
import Svg, { Polyline } from 'react-native-svg'
import { formatBandLabel, formatPlayedDate, formatSG, sparkPoints, type ApproachBandStat, type BestRound, type PuttSplit, type ScoringStats } from '@oga/core'
import { haptic } from '../../lib/haptics'
import { PressableTouch } from '../ui/PressableTouch'
import { StatTile } from '../paper/Section'
import { useUnits } from '../../hooks/useUnits'
import { TYPE } from '../../lib/typography'
import { FONT_CAP, P } from '../paper/tokens'

// Stats rows under the headline tiles (DESIGN.md Stat tile: tiles for the
// headline numbers, divided rows for the rest). Split out of stats.tsx for size.

const sgTone = (v: number | null) => (v == null || v === 0 ? P.inkDim : v > 0 ? P.forest : P.neg)

export function LedgerRow({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'baseline',
        justifyContent: 'space-between',
        borderBottomWidth: 1,
        borderColor: P.line,
        paddingVertical: 10,
      }}
    >
      <View style={{ flex: 1 }}>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.ink, fontSize: 15 }]}>{label}</Text>
        {note && (
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12, marginTop: 2 }]}>
            {note}
          </Text>
        )}
      </View>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 22 }]}>{value}</Text>
    </View>
  )
}

// Approach band as a bar either side of zero, scaled to `max` (the largest
// magnitude among the bands) so the bars compare. Each bar grows out of the
// zero tick (420 ms, the web st-grow curve, 50 ms per band); Reduce Motion: drawn.
const GROW = Easing.bezier(0.22, 1, 0.36, 1)

export function ApproachBandRow({ band, max, index = 0 }: { band: ApproachBandStat; max: number; index?: number }) {
  const { unit, toDisplay } = useUnits()
  const reduce = useReducedMotion()
  const k = useSharedValue(reduce ? 1 : 0)
  useEffect(() => {
    if (reduce) {
      k.value = 1
      return
    }
    k.value = withDelay(index * 50, withTiming(1, { duration: 420, easing: GROW }))
  }, [reduce, index, k])
  const grow = useAnimatedStyle(() => ({ transform: [{ scaleX: k.value }] }))
  const v = band.avgSg
  const half = v == null ? 0 : Math.min(1, Math.abs(v) / max) * 50
  return (
    <View style={{ borderBottomWidth: 1, borderColor: P.line, paddingVertical: 9 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.ink, fontSize: 15 }]}>
          {formatBandLabel(band, unit, toDisplay)}
          <Text style={{ color: P.inkDim, fontSize: 12 }}>
            {band.shots > 0 ? `  ${band.shots} shot${band.shots === 1 ? '' : 's'}` : '  no shots yet'}
          </Text>
        </Text>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: sgTone(v), fontSize: 20 }]}>
          {v == null ? '—' : formatSG(v)}
        </Text>
      </View>
      <View style={{ height: 10, marginTop: 6 }}>
        <View style={{ position: 'absolute', left: '50%', top: -3, bottom: -3, width: 1, backgroundColor: '#8A8B7E' }} />
        {v != null && (
          <Animated.View
            style={[
              {
                position: 'absolute',
                top: 0,
                height: 10,
                backgroundColor: sgTone(v),
                left: v >= 0 ? '50%' : `${50 - half}%`,
                width: `${half}%`,
                transformOrigin: v >= 0 ? 'left' : 'right',
              },
              grow,
            ]}
          />
        )}
      </View>
    </View>
  )
}

// The last rounds under a headline tile's number (#1354): no axis, a dot and
// the latest round's value, labelled 'last' so it doesn't read as another stat
// (#1649), no trend words. The line draws in once (400 ms) and the end dot pops
// in after it (120 ms); Reduce Motion: drawn. Empty draws nothing.
const SPARK_H = 20
const DOT = 2.5

export function Sparkline({ values, suffix = '' }: { values: number[]; suffix?: string }) {
  const [w, setW] = useState(0)
  const reduce = useReducedMotion()
  const draw = useSharedValue(reduce ? 1 : 0)
  const pop = useSharedValue(reduce ? 1 : 0)
  const measured = w > 0
  useEffect(() => {
    if (!measured) return
    if (reduce) {
      draw.value = 1
      pop.value = 1
      return
    }
    draw.value = withTiming(1, { duration: 400, easing: Easing.out(Easing.cubic) })
    pop.value = withDelay(400, withTiming(1, { duration: 120, easing: Easing.out(Easing.quad) }))
  }, [measured, reduce, draw, pop])
  const clip = useAnimatedStyle(() => ({ width: draw.value * w }))
  const dot = useAnimatedStyle(() => ({ transform: [{ scale: pop.value }] }))
  if (values.length === 0) return null
  const pts = w > 0 ? sparkPoints(values, w - DOT, SPARK_H) : []
  const last = pts[pts.length - 1]
  const latest = Math.round(values[values.length - 1]!)
  return (
    <View
      accessible
      accessibilityLabel={`Last ${values.length} rounds: ${values.map((v) => Math.round(v)).join(', ')}. Latest ${latest}${suffix}.`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 }}
    >
      <View style={{ flex: 1, height: SPARK_H + DOT * 2 }} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
        {last && (
          <>
            <Animated.View style={[{ height: SPARK_H + DOT * 2, overflow: 'hidden' }, clip]}>
              <Svg width={w} height={SPARK_H + DOT * 2}>
                <Polyline
                  points={pts.map((p) => `${p.x},${p.y + DOT}`).join(' ')}
                  fill="none"
                  stroke={P.inkDim}
                  strokeWidth={1.25}
                  strokeLinejoin="round"
                />
              </Svg>
            </Animated.View>
            <Animated.View
              style={[
                { position: 'absolute', left: last.x - DOT, top: last.y, width: DOT * 2, height: DOT * 2, borderRadius: DOT, backgroundColor: P.ink },
                dot,
              ]}
            />
          </>
        )}
      </View>
      <Text
        maxFontSizeMultiplier={FONT_CAP}
        style={[TYPE.body, { color: P.inkDim, fontSize: 11, top: last ? last.y + DOT - (SPARK_H + DOT * 2) / 2 : 0 }]}
      >
        last <Text style={[TYPE.serif, { color: P.ink, fontSize: 12 }]}>{latest}{suffix}</Text>
      </Text>
    </View>
  )
}

// Putts per hole as one strip (#1355): 1, 2, 3+ left to right, each told
// apart by position, label and tone (light, mid, ink), never colour alone.
const PUTT_TONE = [P.raised, 'rgba(92,99,86,.55)', P.ink] as const
const PUTT_WORD = { '1': 'one putt', '2': 'two', '3+': 'three or more' } as const
const PUTT_ALIGN = ['left', 'center', 'right'] as const

export function PuttStrip({ split }: { split: PuttSplit | null }) {
  return (
    <View style={{ borderBottomWidth: 1, borderColor: P.line, paddingTop: 10, paddingBottom: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.ink, fontSize: 15 }]}>Putts per hole</Text>
        {split && (
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12 }]}>{split.holes} holes</Text>
        )}
      </View>
      {split ? (
        <View
          accessible
          accessibilityLabel={split.buckets.map((b) => `${PUTT_WORD[b.putts]}: ${Math.round(b.pct)}%, ${b.count} holes`).join('; ')}
        >
          <View style={{ flexDirection: 'row', height: 14, marginTop: 10, borderWidth: 1, borderColor: P.lineStrong }}>
            {split.buckets.map((b, i) => (
              <View
                key={b.putts}
                style={{
                  width: `${b.pct}%`,
                  backgroundColor: PUTT_TONE[i],
                  borderLeftWidth: i > 0 && b.count > 0 ? 1 : 0,
                  borderColor: P.chrome,
                }}
              />
            ))}
          </View>
          <View style={{ flexDirection: 'row', marginTop: 8, gap: 8 }}>
            {split.buckets.map((b, i) => (
              <View key={b.putts} style={{ flex: 1 }}>
                <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 18, textAlign: PUTT_ALIGN[i] }]}>
                  {Math.round(b.pct)}%
                </Text>
                <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12, marginTop: 2, textAlign: PUTT_ALIGN[i] }]}>
                  {PUTT_WORD[b.putts]} · {b.count}
                </Text>
              </View>
            ))}
          </View>
        </View>
      ) : (
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12, marginTop: 4 }]}>Needs putts logged</Text>
      )}
    </View>
  )
}

// The Best round tile (#1647): the score, when and where, and a tap opens that
// round. When the newest whole round is the best, a small forest plate stamps
// on the first time it is seen: 'Best of your last 10', pressed in (scale 1.06
// to 1, 220 ms) with a success haptic, once per round. Reduce Motion: a 150 ms
// fade, the haptic kept. A stamp, not confetti.
export function BestRoundTile({ score, best, style }: { score: string; best: BestRound | null; style?: StyleProp<ViewStyle> }) {
  const router = useRouter()
  const note = best ? `${formatPlayedDate(best.playedAt)}${best.course ? `, ${best.course}` : ''}` : null
  const tile = (
    <StatTile style={best ? { flexGrow: 1 } : style} label="Best round" value={score}>
      {note && (
        <Text maxFontSizeMultiplier={FONT_CAP} numberOfLines={2} style={[TYPE.body, { color: P.inkDim, fontSize: 12, marginTop: 2 }]}>
          {note}
        </Text>
      )}
      {best?.isNewest && <BestPlate id={best.id} of={best.of} />}
    </StatTile>
  )
  if (!best) return tile
  return (
    <PressableTouch
      style={style}
      accessibilityRole="button"
      accessibilityLabel={`Best round ${score}, ${note}${best.isNewest ? `, best of your last ${best.of}` : ''}`}
      accessibilityHint="Opens the round"
      onPress={() => router.push(`/(app)/round/${best.id}`)}
    >
      {tile}
    </PressableTouch>
  )
}

// The 9-hole rounds' own numbers under the 18-hole tiles (#1926), only when
// there are any: their average, and their best with when and where once
// there are two to compare.
export function NineHoleRows({ nine, best }: { nine: ScoringStats['nine']; best: BestRound | null }) {
  if (!nine) return null
  return (
    <>
      <LedgerRow label="9-hole average" value={nine.avgScore.toFixed(1)} note={`${nine.rounds} round${nine.rounds === 1 ? '' : 's'}`} />
      {best && (
        <LedgerRow
          label="Best 9 holes"
          value={String(best.score)}
          note={`${formatPlayedDate(best.playedAt)}${best.course ? `, ${best.course}` : ''}`}
        />
      )}
    </>
  )
}

const plateKey = (id: string) => `oga:bestPlate:${id}`

function BestPlate({ id, of }: { id: string; of: number }) {
  const reduce = useReducedMotion()
  const k = useSharedValue(0)
  useEffect(() => {
    let live = true
    void (async () => {
      let seen = false
      try {
        seen = (await AsyncStorage.getItem(plateKey(id))) === '1'
      } catch {
        /* storage unavailable: stamp without the beat */
      }
      if (!live) return
      if (seen) return void (k.value = 1)
      haptic('success')
      k.value = reduce
        ? withTiming(1, { duration: 150 })
        : withTiming(1, { duration: 220, easing: Easing.out(Easing.back(1.2)) })
      AsyncStorage.setItem(plateKey(id), '1').catch(() => {})
    })()
    return () => {
      live = false
    }
  }, [id, reduce, k])
  const style = useAnimatedStyle(() => ({
    opacity: Math.min(1, k.value),
    transform: [{ rotate: '-2deg' }, { scale: reduce ? 1 : 1.06 - 0.06 * k.value }],
  }))
  return (
    <Animated.View
      style={[
        { alignSelf: 'flex-start', marginTop: 8, borderWidth: 1, borderColor: P.forest, borderRadius: 2, paddingHorizontal: 6, paddingVertical: 1 },
        style,
      ]}
    >
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.forest, fontSize: 12 }]}>
        Best of your last {of}
      </Text>
    </Animated.View>
  )
}
