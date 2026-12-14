import { useEffect } from 'react'
import { Text, View } from 'react-native'
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'
import { pastWeekLine, type WeekProgress } from '@oga/core'
import { TYPE } from '../../lib/typography'
import { FONT_CAP, P } from '../paper/tokens'

// Sessions done of planned and minutes done of planned: one segment per session,
// sized by its minutes and filled by the minutes ticked off. A plan past its
// last day reads in the past tense, its bar stepped back.
export function WeekBar({ week, past }: { week: WeekProgress; past: boolean }) {
  const { sessions, totalMin, doneMin, doneSessions } = week
  if (sessions.length === 0) return null
  return (
    <View
      style={{ marginBottom: 24 }}
      accessible
      accessibilityLabel={past ? pastWeekLine(week) : `${doneSessions} of ${sessions.length} sessions done, ${doneMin} of ${totalMin} minutes`}
    >
      {past ? (
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 14, marginBottom: 8 }]}>
          {pastWeekLine(week)}
        </Text>
      ) : (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.ink, fontSize: 14 }]}>
            <Text style={[TYPE.serifUpright, { fontSize: 20 }]}>{doneSessions}</Text> of {sessions.length} session
            {sessions.length === 1 ? '' : 's'} done this week
          </Text>
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 13 }]}>
            <Text style={[TYPE.serifUpright, { color: P.ink, fontSize: 16 }]}>{doneMin}</Text> of {totalMin} min
          </Text>
        </View>
      )}
      <View style={{ flexDirection: 'row', gap: 3, height: 12, opacity: past ? 0.6 : 1 }}>
        {sessions.map((r, i) => (
          <View key={i} style={{ flex: r.total || 1, backgroundColor: P.well, borderRadius: 1, overflow: 'hidden' }}>
            <FillBar pct={r.total ? r.done / r.total : 0} />
          </View>
        ))}
      </View>
    </View>
  )
}

function FillBar({ pct }: { pct: number }) {
  const reduce = useReducedMotion()
  const w = useSharedValue(pct)
  useEffect(() => {
    w.value = reduce ? pct : withTiming(pct, { duration: 420 })
  }, [pct, w, reduce])
  const style = useAnimatedStyle(() => ({ width: `${w.value * 100}%` }))
  return <Animated.View style={[{ height: '100%', backgroundColor: P.forest }, style]} />
}
