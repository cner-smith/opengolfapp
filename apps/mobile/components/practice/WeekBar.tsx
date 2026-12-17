import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'
import { pastWeekLine, weekDoneLine, type WeekProgress } from '@oga/core'
import { useOnChange } from '../../hooks/useOnChange'
import { useCountUp } from '../../hooks/useCountUp'
import { TYPE } from '../../lib/typography'
import { FONT_CAP, P } from '../paper/tokens'

// Sessions done of planned and minutes done of planned: one segment per session,
// sized by its minutes and filled by the minutes ticked off. A plan past its
// last day reads in the past tense, its bar stepped back.
export function WeekBar({ week, past }: { week: WeekProgress; past: boolean }) {
  const { sessions, totalMin, doneMin, doneSessions } = week
  const done = week.weekDone && !past
  const finish = useFinish(done)
  if (sessions.length === 0) return null
  return (
    <View
      style={{ marginBottom: 24 }}
      accessible
      accessibilityLabel={
        past ? pastWeekLine(week) : done ? weekDoneLine(week) : `${doneSessions} of ${sessions.length} sessions done, ${doneMin} of ${totalMin} minutes`
      }
    >
      {done ? (
        <Animated.Text
          maxFontSizeMultiplier={FONT_CAP}
          style={[TYPE.serif, { color: P.ink, fontSize: 17, lineHeight: 23, marginBottom: 10 }, finish.line]}
        >
          {weekDoneLine(week)}
        </Animated.Text>
      ) : past ? (
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 14, marginBottom: 8 }]}>
          {pastWeekLine(week)}
        </Text>
      ) : (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <RollNumber value={doneSessions} />
            <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.ink, fontSize: 14 }]}>
              {' '}of {sessions.length} session{sessions.length === 1 ? '' : 's'} done this week
            </Text>
          </View>
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 13 }]}>
            <CountedMinutes value={doneMin} /> of {totalMin} min
          </Text>
        </View>
      )}
      <View style={{ flexDirection: 'row', gap: 3, height: 12, opacity: past ? 0.6 : 1 }}>
        {sessions.map((r, i) => (
          <View key={i} style={{ flex: r.total || 1, backgroundColor: P.well, borderRadius: 1, overflow: 'hidden' }}>
            <FillBar pct={r.total ? r.done / r.total : 0} />
          </View>
        ))}
        {/* The week done: a cream highlight wipes along the bar's top edge. */}
        {done ? (
          <Animated.View
            pointerEvents="none"
            style={[{ position: 'absolute', left: 1, right: 1, top: 1, height: 1, backgroundColor: P.chrome, transformOrigin: 'left' }, finish.wipe]}
          />
        ) : null}
      </View>
    </View>
  )
}

// The week's finish, played when the last session is ticked here (not when a
// finished week loads): the line fades in (180 ms) and the highlight wipes
// left to right (400 ms, ease-out). Reduce Motion: both are simply there.
function useFinish(done: boolean) {
  const reduce = useReducedMotion()
  const line = useSharedValue(1)
  const wipe = useSharedValue(1)
  useOnChange(done, (on) => {
    if (!on || reduce) return
    line.value = 0
    wipe.value = 0
    line.value = withTiming(1, { duration: 180 })
    wipe.value = withTiming(1, { duration: 400, easing: Easing.out(Easing.cubic) })
  })
  return {
    line: useAnimatedStyle(() => ({ opacity: line.value })),
    wipe: useAnimatedStyle(() => ({ transform: [{ scaleX: wipe.value }] })),
  }
}

// The minutes count from the old value to the new one alongside the fill
// (420 ms, the same ease-out quart); static under Reduce Motion (useCountUp).
function CountedMinutes({ value }: { value: number }) {
  const shown = useCountUp(value, { duration: FILL_MS, onceKey: 'practice-week-minutes' })
  return <Text style={[TYPE.serifUpright, { color: P.ink, fontSize: 16 }]}>{Math.round(shown)}</Text>
}

// The sessions numeral rolls one step: the old figure slides up 8 dp and fades
// as the new one rises into place (200 ms). Reduce Motion: it swaps.
function RollNumber({ value }: { value: number }) {
  const reduce = useReducedMotion()
  const [cur, setCur] = useState(value)
  const [old, setOld] = useState<number | null>(null)
  const t = useSharedValue(1)
  if (cur !== value) {
    setOld(reduce ? null : cur)
    setCur(value)
  }
  useOnChange(value, () => {
    if (reduce) return
    t.value = 0
    t.value = withTiming(1, { duration: 200, easing: Easing.out(Easing.cubic) })
  })
  const incoming = useAnimatedStyle(() => ({ opacity: t.value, transform: [{ translateY: 8 * (1 - t.value) }] }))
  const outgoing = useAnimatedStyle(() => ({ opacity: 1 - t.value, transform: [{ translateY: -8 * t.value }] }))
  const numStyle = [TYPE.serifUpright, { color: P.ink, fontSize: 20, lineHeight: 24 }]
  return (
    <View>
      <Animated.Text maxFontSizeMultiplier={FONT_CAP} style={[numStyle, incoming]}>
        {cur}
      </Animated.Text>
      {old != null ? (
        <Animated.Text maxFontSizeMultiplier={FONT_CAP} style={[numStyle, { position: 'absolute', left: 0, top: 0 }, outgoing]}>
          {old}
        </Animated.Text>
      ) : null}
    </View>
  )
}

const FILL_MS = 420

function FillBar({ pct }: { pct: number }) {
  const reduce = useReducedMotion()
  const w = useSharedValue(pct)
  useEffect(() => {
    w.value = reduce ? pct : withTiming(pct, { duration: FILL_MS, easing: Easing.out(Easing.poly(4)) })
  }, [pct, w, reduce])
  const style = useAnimatedStyle(() => ({ width: `${w.value * 100}%` }))
  return <Animated.View style={[{ height: '100%', backgroundColor: P.forest }, style]} />
}
