// Green speed (#1873): optional, at round setup (RoundSetupStep) and in the
// round's details (round/[id]); never in the live round. Its own file for
// round/[id]'s 1,000-line cap. Same control as web's GreenSpeedField.
import { useEffect, useRef, useState } from 'react'
import { Alert, Text, View } from 'react-native'
import {
  GREEN_SPEED_CAPTION,
  STIMP_MAX,
  STIMP_MIN,
  formatStimp,
  stepStimp,
} from '@oga/core'
import { updateRound } from '@oga/supabase'
import { supabase, userMessage } from '../../lib/supabase'
import { haptic } from '../../lib/haptics'
import { TYPE } from '../../lib/typography'
import { Key, KeyText } from '../paper/Paper'
import { FONT_CAP, P } from '../paper/tokens'

// "Not sure" (the default) beside a − value + stepper, 7 to 14 in halves.
// To a screen reader the stepper is one adjustable control that says its
// value ("Not sure" or the reading); "Not sure" says whether it's selected.
// The − and + keys inside it are hidden from screen readers, so it is one stop.
export function GreenSpeedStepper({
  value,
  onChange,
  disabled = false,
}: {
  value: number | null
  onChange: (v: number | null) => void
  disabled?: boolean
}) {
  const step = (dir: 1 | -1) => {
    haptic('tick')
    onChange(stepStimp(value, dir))
  }
  const stepKey = (dir: 1 | -1) => {
    const off = disabled || value === (dir < 0 ? STIMP_MIN : STIMP_MAX)
    return (
      <Key
        accessibilityLabel={dir < 0 ? 'Slower' : 'Faster'}
        disabled={off}
        pressHaptic={false}
        onPress={() => step(dir)}
        style={{ width: 44, opacity: off ? 0.3 : 1 }}
        faceStyle={{ minHeight: 44, paddingHorizontal: 0 }}
      >
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.ink, fontSize: 22, lineHeight: 26 }]}>{dir < 0 ? '−' : '+'}</Text>
      </Key>
    )
  }
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <Key
          accessibilityLabel="Not sure"
          latched={value == null}
          disabled={disabled}
          onPress={() => onChange(null)}
          faceStyle={{ minHeight: 44, paddingHorizontal: 14 }}
        >
          <KeyText size={14} bold={value == null} disabled={disabled}>Not sure</KeyText>
        </Key>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Green speed, stimp in feet"
          accessibilityValue={{ text: value == null ? 'Not sure' : formatStimp(value) }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(e) => {
            if (disabled) return
            const dir = e.nativeEvent.actionName === 'increment' ? 1 : -1
            if (value !== (dir < 0 ? STIMP_MIN : STIMP_MAX)) step(dir)
          }}
        >
          <View
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
            style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
          >
            {stepKey(-1)}
            <Text
              maxFontSizeMultiplier={FONT_CAP}
              style={[TYPE.serif, { minWidth: 52, textAlign: 'center', fontSize: 24, lineHeight: 30, color: value == null ? P.ink35 : P.ink }]}
            >
              {value == null ? '–' : formatStimp(value)}
            </Text>
            {stepKey(1)}
          </View>
        </View>
      </View>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12 }]}>
        {GREEN_SPEED_CAPTION}
      </Text>
    </View>
  )
}

// The round's details: saves rounds.green_stimp once the presses stop, so a
// run of taps is one write and can't land out of order. A failed save puts
// the last saved value back. Leaving the screen sends a pending value at once.
export function RoundGreenSpeed({
  roundId,
  userId,
  value,
  onSaved,
}: {
  roundId: string
  userId: string
  value: number | null
  onSaved: (v: number | null) => void
}) {
  const [shown, setShown] = useState(value)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pending = useRef<{ v: number | null } | null>(null)
  // A tab switch unmounts this but not the screen: the screen still hears of the save.
  const saved = useRef(onSaved)
  saved.current = onSaved
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
    const p = pending.current
    if (!p) return
    void updateRound(supabase, roundId, { green_stimp: p.v }, userId).then(({ error }) => {
      if (!error) saved.current(p.v)
    })
  }, [roundId, userId])

  function change(next: number | null) {
    setShown(next)
    pending.current = { v: next }
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(async () => {
      pending.current = null
      const { error } = await updateRound(supabase, roundId, { green_stimp: next }, userId)
      if (error) {
        setShown(value)
        Alert.alert('Could not save green speed', userMessage(error))
        return
      }
      onSaved(next)
    }, 600)
  }

  return (
    <View style={{ marginTop: 18, borderTopWidth: 1, borderColor: P.ink, paddingTop: 10 }}>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { fontSize: 20, lineHeight: 26, color: P.ink, marginBottom: 10 }]}>Green speed</Text>
      <GreenSpeedStepper value={shown} onChange={change} />
    </View>
  )
}
