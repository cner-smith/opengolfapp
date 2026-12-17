// Stimp (#1873): the course stimp at round setup (RoundSetupStep) and in the
// round's details (round/[id]), and "This green" in the hole review sheets.
// Never in the live round. Its own file for round/[id]'s 1,000-line cap.
// Same control as web's StimpField: a typed number in feet.
import { useEffect, useRef, useState } from 'react'
import { Alert, Text, TextInput, View } from 'react-native'
import {
  COURSE_STIMP_CAPTION,
  COURSE_STIMP_LABEL,
  STIMP_DEFAULT,
  STIMP_RANGE_MESSAGE,
  THIS_GREEN_CAPTION,
  THIS_GREEN_LABEL,
  formatStimp,
  parseStimp,
} from '@oga/core'
import { updateRound } from '@oga/supabase'
import { supabase, userMessage } from '../../lib/supabase'
import { enqueueHoleScorePatch } from '../../lib/db'
import { syncPendingShots } from '../../lib/sync'
import { TYPE } from '../../lib/typography'
import { FONT_CAP, P, R } from '../paper/tokens'


// A typed stimp, prefilled with `stored ?? prefill`. Nothing reaches
// `onChange` until the player edits it, so an untouched prefill stores
// nothing. Then: a number or null (cleared) when it reads, undefined while it
// doesn't (out of 5–16: the inline message shows and nothing is saved).
export function StimpInput({
  accessibilityLabel,
  caption,
  stored,
  prefill,
  onChange,
  editable = true,
}: {
  accessibilityLabel: string
  caption: string
  stored: number | null
  prefill: number
  onChange: (v: number | null | undefined) => void
  editable?: boolean
}) {
  const [text, setText] = useState(() => formatStimp(stored ?? prefill))
  const [touched, setTouched] = useState(false)
  const [bad, setBad] = useState(false)
  // Untouched, it follows what it shows (a round loaded after the sheet opened).
  useEffect(() => {
    if (!touched) setText(formatStimp(stored ?? prefill))
  }, [stored, prefill, touched])

  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <TextInput
          value={text}
          onChangeText={(t) => {
            setText(t)
            setTouched(true)
            const r = parseStimp(t)
            setBad(!r.ok)
            onChange(r.ok ? r.value : undefined)
          }}
          editable={editable}
          keyboardType="decimal-pad"
          accessibilityLabel={accessibilityLabel}
          accessibilityHint={bad ? STIMP_RANGE_MESSAGE : undefined}
          maxLength={5}
          maxFontSizeMultiplier={FONT_CAP}
          style={[
            TYPE.serif,
            {
              width: 80,
              minHeight: 44,
              paddingHorizontal: 12,
              paddingVertical: 0,
              fontSize: 18,
              color: P.ink,
              backgroundColor: P.raised,
              borderWidth: bad ? 2 : 1,
              borderColor: bad ? P.neg : P.ink,
              borderRadius: R,
            },
          ]}
        />
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { fontSize: 14, color: P.ink }]}>ft</Text>
      </View>
      {bad ? (
        <Text maxFontSizeMultiplier={FONT_CAP} accessibilityLiveRegion="polite" style={[TYPE.body, { color: P.neg, fontSize: 12 }]}>
          {STIMP_RANGE_MESSAGE}
        </Text>
      ) : (
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12 }]}>
          {caption}
        </Text>
      )}
    </View>
  )
}

// A stimp that saves itself once typing stops, so a run of keystrokes is one
// write and can't land out of order. A failed save says why. Leaving (the
// sheet, the screen or the tab) sends a pending value at once.
function SavedStimp({
  accessibilityLabel,
  caption,
  stored,
  prefill,
  save,
  onSaved,
  failTitle,
}: {
  accessibilityLabel: string
  caption: string
  stored: number | null
  prefill: number
  save: (v: number | null) => Promise<{ error: unknown }>
  onSaved: (v: number | null) => void
  failTitle: string
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pending = useRef<{ v: number | null } | null>(null)
  // Unmounted with the screen still up (a tab, a closed sheet): it still hears of the save.
  const latest = useRef({ save, onSaved })
  latest.current = { save, onSaved }
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
    const p = pending.current
    if (!p) return
    const { save: s, onSaved: done } = latest.current
    void s(p.v).then(({ error }) => {
      if (!error) done(p.v)
    })
  }, [])

  function change(next: number | null | undefined) {
    if (timer.current) clearTimeout(timer.current)
    // Not a stimp yet: nothing is saved.
    if (next === undefined) {
      pending.current = null
      return
    }
    pending.current = { v: next }
    timer.current = setTimeout(async () => {
      pending.current = null
      const { error } = await latest.current.save(next)
      if (error) {
        Alert.alert(failTitle, userMessage(error))
        return
      }
      latest.current.onSaved(next)
    }, 600)
  }

  return (
    <StimpInput accessibilityLabel={accessibilityLabel} caption={caption} stored={stored} prefill={prefill} onChange={change} />
  )
}

// The round's details: rounds.green_stimp.
export function RoundCourseStimp({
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
  return (
    <View style={{ marginTop: 18, borderTopWidth: 1, borderColor: P.ink, paddingTop: 10 }}>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { fontSize: 20, lineHeight: 26, color: P.ink, marginBottom: 10 }]}>Course stimp</Text>
      <SavedStimp
        accessibilityLabel={COURSE_STIMP_LABEL}
        caption={COURSE_STIMP_CAPTION}
        stored={value}
        prefill={STIMP_DEFAULT}
        save={async (v) => updateRound(supabase, roundId, { green_stimp: v }, userId)}
        onSaved={onSaved}
        failTitle="Could not save the course stimp"
      />
    </View>
  )
}

// This green: hole_scores.green_stimp, through the offline queue like the
// hole's other edits. Prefilled with the course stimp, else 10. The caller
// heads it "This green".
export function HoleGreenStimp({
  holeScore,
  courseStimp,
  onSaved,
}: {
  holeScore: { id: string; round_id: string; green_stimp: number | null }
  courseStimp: number | null
  onSaved?: (v: number | null) => void
}) {
  return (
    <SavedStimp
        accessibilityLabel={THIS_GREEN_LABEL}
        caption={THIS_GREEN_CAPTION}
        stored={holeScore.green_stimp}
        prefill={courseStimp ?? STIMP_DEFAULT}
        save={async (v) => {
          try {
            await enqueueHoleScorePatch(holeScore, { green_stimp: v })
          } catch (error) {
            return { error }
          }
          syncPendingShots().catch(() => undefined)
          return { error: null }
        }}
        onSaved={(v) => onSaved?.(v)}
        failTitle="Could not save this green's stimp"
      />
  )
}
