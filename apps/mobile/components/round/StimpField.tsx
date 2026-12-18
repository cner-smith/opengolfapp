// Stimp (#1873): the course stimp at round setup (RoundSetupStep) and in the
// round's details (round/[id]), and "This green" in the hole review sheets.
// Never in the live round. Its own file for round/[id]'s 1,000-line cap.
// Same control as web's StimpField: a typed number in feet.
import { useCallback, useEffect, useRef, useState } from 'react'
import { AccessibilityInfo, Alert, Text, TextInput, View } from 'react-native'
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withTiming } from 'react-native-reanimated'
import { useFocusEffect } from 'expo-router'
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
import { updateHoleScore, updateRound } from '@oga/supabase'
import { supabase, userMessage } from '../../lib/supabase'
import { enqueueHoleScorePatch } from '../../lib/db'
import { syncPendingShots } from '../../lib/sync'
import { TYPE } from '../../lib/typography'
import { FONT_CAP, P, R } from '../paper/tokens'


// A typed stimp, prefilled with `stored ?? prefill`. Nothing reaches
// `onChange` until the player edits it, so an untouched prefill stores
// nothing. Then: a number or null (cleared) when it reads, undefined while it
// doesn't (out of 5–16: the inline message shows and nothing is saved).
// Each new `refusals` count (a Save the caller refused over it) shakes the
// box (Reduce Motion: still), focuses it and reads the message out.
export function StimpInput({
  accessibilityLabel,
  caption,
  stored,
  prefill,
  onChange,
  editable = true,
  refusals = 0,
  onFocusStart,
  onFocusEnd,
}: {
  accessibilityLabel: string
  caption: string
  stored: number | null
  prefill: number
  onChange: (v: number | null | undefined) => void
  editable?: boolean
  refusals?: number
  /** A touch on the box (before it takes focus) or its focus: the caller can move it clear of the keyboard first. */
  onFocusStart?: () => void
  onFocusEnd?: () => void
}) {
  const [text, setText] = useState(() => formatStimp(stored ?? prefill))
  const [touched, setTouched] = useState(false)
  const [bad, setBad] = useState(false)
  // Untouched, it follows what it shows (a round loaded after the sheet opened).
  useEffect(() => {
    if (!touched) setText(formatStimp(stored ?? prefill))
  }, [stored, prefill, touched])

  const inputRef = useRef<TextInput>(null)
  const reduce = useReducedMotion()
  const shakeX = useSharedValue(0)
  const shakeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shakeX.value }] }))
  useEffect(() => {
    if (refusals === 0) return
    // A head-shake: 6 dp each way, settling, ~300 ms.
    if (!reduce) {
      const t = (to: number) => withTiming(to, { duration: 50 })
      shakeX.value = withSequence(t(-6), t(6), t(-5), t(5), t(-2), t(0))
    }
    inputRef.current?.focus()
    AccessibilityInfo.announceForAccessibility(STIMP_RANGE_MESSAGE)
  }, [refusals, reduce, shakeX])

  // The caption (or the 5–16 message) sits above the box: Android pans the
  // window only far enough to show the box (#1698), and iOS scrolls the
  // caret into view, so a line under it sat behind the keyboard.
  return (
    <View style={{ gap: 6 }}>
      {bad ? (
        <Text maxFontSizeMultiplier={FONT_CAP} accessibilityLiveRegion="polite" style={[TYPE.body, { color: P.neg, fontSize: 12 }]}>
          {STIMP_RANGE_MESSAGE}
        </Text>
      ) : (
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12 }]}>
          {caption}
        </Text>
      )}
      <Animated.View style={[{ flexDirection: 'row', alignItems: 'center', gap: 8 }, shakeStyle]}>
        <TextInput
          ref={inputRef}
          value={text}
          onChangeText={(t) => {
            setText(t)
            setTouched(true)
            const r = parseStimp(t)
            setBad(!r.ok)
            onChange(r.ok ? r.value : undefined)
          }}
          editable={editable}
          onPressIn={onFocusStart}
          onFocus={onFocusStart}
          onBlur={onFocusEnd}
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
              // Vertical padding, not just minHeight: Android pans to the
              // caret's line plus the padding under it, so this brings the
              // whole box above the keyboard.
              paddingVertical: 9,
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
      </Animated.View>
    </View>
  )
}

// A stimp that saves itself once typing stops, so a run of keystrokes is one
// write and can't land out of order. A failed save says why. Leaving (the
// sheet, the screen or the tab) sends a pending value at once. `onBad` hears
// whether the box holds a value that isn't a stimp, so a caller's Save can
// refuse it (`refusals`, as StimpInput).
function SavedStimp({
  accessibilityLabel,
  caption,
  stored,
  prefill,
  save,
  onSaved,
  failTitle,
  refusals,
  onBad,
}: {
  accessibilityLabel: string
  caption: string
  stored: number | null
  prefill: number
  save: (v: number | null) => Promise<{ error: unknown }>
  onSaved: (v: number | null) => void
  failTitle: string
  refusals?: number
  onBad?: (bad: boolean) => void
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pending = useRef<{ v: number | null } | null>(null)
  // Unmounted with the screen still up (a tab, a closed sheet): it still hears of the save.
  const latest = useRef({ save, onSaved, onBad })
  latest.current = { save, onSaved, onBad }
  // Leaving the screen drops a typed value that isn't a stimp (it was never
  // saved): back on the screen, the box shows the stored one again.
  const invalid = useRef(false)
  const [resets, setResets] = useState(0)
  useFocusEffect(
    useCallback(
      () => () => {
        if (!invalid.current) return
        invalid.current = false
        latest.current.onBad?.(false)
        setResets((n) => n + 1)
      },
      [],
    ),
  )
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
    invalid.current = next === undefined
    latest.current.onBad?.(next === undefined)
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
    <StimpInput key={resets} accessibilityLabel={accessibilityLabel} caption={caption} stored={stored} prefill={prefill} onChange={change} refusals={refusals} />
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

type HoleScoreStimp = { id: string; round_id: string; green_stimp: number | null }

/** Queues this green's stimp (hole_scores.green_stimp) like the hole's other edits, then syncs. */
export async function saveHoleGreenStimp(holeScore: HoleScoreStimp, v: number | null): Promise<{ error: unknown }> {
  try {
    await enqueueHoleScorePatch(holeScore, { green_stimp: v })
  } catch (error) {
    return { error }
  }
  syncPendingShots().catch(() => undefined)
  return { error: null }
}

/**
 * Writes this green's stimp straight to the server: the past-round shot
 * editor. Its rounds are finished, and the queue drops a finished round's
 * hole patches unsent (drainHoleScorePatches), so it can't queue (#1900).
 */
export async function writeHoleGreenStimp(holeScore: HoleScoreStimp, v: number | null): Promise<{ error: unknown }> {
  const { error } = await updateHoleScore(supabase, holeScore.id, { green_stimp: v }, holeScore.round_id)
  return { error }
}

// This green, saved as it's typed (the live hole review; the past-round shot
// editor saves it with the shot instead). Prefilled with the course stimp,
// else 10. The caller heads it "This green"; its Save refuses a value that
// isn't a stimp (`onBad`, `refusals`), as the shot editor's does (#1896).
export function HoleGreenStimp({
  holeScore,
  courseStimp,
  onSaved,
  refusals,
  onBad,
}: {
  holeScore: HoleScoreStimp
  courseStimp: number | null
  onSaved?: (v: number | null) => void
  refusals?: number
  onBad?: (bad: boolean) => void
}) {
  return (
    <SavedStimp
        accessibilityLabel={THIS_GREEN_LABEL}
        caption={THIS_GREEN_CAPTION}
        stored={holeScore.green_stimp}
        prefill={courseStimp ?? STIMP_DEFAULT}
        save={(v) => saveHoleGreenStimp(holeScore, v)}
        onSaved={(v) => onSaved?.(v)}
        failTitle="Could not save this green's stimp"
        refusals={refusals}
        onBad={onBad}
      />
  )
}
