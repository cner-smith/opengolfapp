import { useEffect, useRef, useState, type ReactNode } from 'react'
import { PixelRatio, Text, View } from 'react-native'
import Animated, { Easing, runOnJS, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { TYPE } from '../../../lib/typography'
import { Icon } from '../../paper/icons'
import { HardShadow, Key, PaperSurface, Rocker } from '../../paper/Paper'
import { FONT_CAP, GAP, MAP_FONT_CAP, MARGIN, P, R } from '../../paper/tokens'
import { Em, NoPinVoice, Primary, Secondary, SmallKey, Voice } from '../../paper/Dock'
import { CoachTarget } from '../../help/CoachMarks'

export type PastMode = 'PLACE_BALL' | 'SET_AIM' | 'PIN'

// Paper footer shared by logging (§19.4) and review (§19.5): voice line or
// stepper row over the buttons, on chrome + grain above the nav bar.
export function PastFooter({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets()
  return (
    <PaperSurface
      style={{
        borderTopWidth: 1,
        borderTopColor: P.ink,
        paddingHorizontal: MARGIN,
        paddingBottom: insets.bottom + 7,
      }}
    >
      {children}
    </PaperSurface>
  )
}

export function ButtonRow({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', gap: GAP, alignItems: 'stretch' }}>{children}</View>
}

// §19.5 stepper row: [‹] "Shot 2 of 5" / summary [›].
export function ShotStepperRow({
  pos,
  count,
  summary,
  onPrev,
  onNext,
}: {
  pos: number
  count: number
  summary: string
  onPrev: () => void
  onNext: () => void
}) {
  const swap = useSwapIn(pos, 8, 160)
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 56, gap: 8, paddingTop: 8, paddingBottom: 6 }}>
      {/* The step's own tick (PastRoundMap stepTo) replaces the press haptic. */}
      <Key accessibilityLabel="Previous shot" onPress={onPrev} disabled={pos <= 0} pressHaptic={false} faceStyle={{ width: 44, height: 44 }}>
        <Icon.prev size={20} color={pos <= 0 ? P.ink35 : P.ink} />
      </Key>
      <Animated.View style={[{ flex: 1, minWidth: 0, alignItems: 'center' }, swap]}>
        <Text maxFontSizeMultiplier={FONT_CAP} numberOfLines={1} style={[TYPE.serif, { fontSize: 18, lineHeight: 22, color: P.ink }]}>
          Shot {pos + 1} of {count}
        </Text>
        <Text maxFontSizeMultiplier={FONT_CAP} numberOfLines={1} style={[TYPE.body, { fontSize: 13, lineHeight: 17, color: P.ink, textAlign: 'center' }]}>
          {summary}
        </Text>
      </Animated.View>
      <Key
        accessibilityLabel="Next shot"
        onPress={onNext}
        pressHaptic={false}
        disabled={pos >= count - 1}
        faceStyle={{ width: 44, height: 44 }}
      >
        <Icon.next size={20} color={pos >= count - 1 ? P.ink35 : P.ink} />
      </Key>
    </View>
  )
}

// PST-09: when `step` changes, the block fades in over `ms` from `dx` dp on
// the side it came from (left for a step back). Reduce Motion: a 120 ms fade.
export function useSwapIn(step: number, dx: number, ms: number) {
  const reduce = useReducedMotion()
  const prev = useRef(step)
  const o = useSharedValue(1)
  const x = useSharedValue(0)
  useEffect(() => {
    if (step === prev.current) return
    const dir = Math.sign(step - prev.current)
    prev.current = step
    o.value = 0
    o.value = withTiming(1, { duration: reduce ? 120 : ms })
    x.value = reduce ? 0 : dir * dx
    x.value = withTiming(0, { duration: reduce ? 0 : ms, easing: Easing.out(Easing.cubic) })
  }, [step, reduce, dx, ms, o, x])
  return useAnimatedStyle(() => ({ opacity: o.value, transform: [{ translateX: x.value }] }))
}

const MODES = [
  { value: 'PLACE_BALL' as const, label: 'Ball', icon: () => <Icon.ball size={18} /> },
  { value: 'SET_AIM' as const, label: 'Aim', icon: () => <Icon.aim size={18} /> },
  { value: 'PIN' as const, label: 'Pin', icon: () => <Icon.pin size={18} /> },
]

// Logging's [Ball | Aim | Pin] rocker (§19.4): glyph beside the label (PR6e),
// Aim disabled until the ball is placed. Sets what a map tap does.
export function ModeRocker({
  value,
  onChange,
  aimDisabled,
  noPin,
}: {
  value: PastMode
  onChange: (m: PastMode) => void
  aimDisabled: boolean
  /** The green view sets the pin on courses with green maps (#1504 follow-up). */
  noPin: boolean
}) {
  return (
    <Rocker
      options={MODES.filter((m) => !(noPin && m.value === 'PIN')).map((m) => ({ ...m, disabled: m.value === 'SET_AIM' && aimDisabled }))}
      value={value}
      onChange={(m) => m && onChange(m)}
      iconBeside
      style={{ width: noPin ? 124 : 186 }}
    />
  )
}

// The past-round footer's controls: logging (§19.4) or review (§19.5), one
// branch per state. Layout only; PastRoundMap owns the state and the saves.
export function PastControls(p: {
  completed: boolean
  mode: PastMode
  hasPin: boolean
  /** The selected shot's number. */
  n: number
  placedNow: boolean
  startedCount: number
  onlyDraft: boolean
  adding: boolean
  addingNumber: number
  count: number
  pos: number
  summary: string
  isLast: boolean
  canEdit: boolean
  onMode: (m: PastMode) => void
  onRemove: () => void
  onAdd: () => void
  onStartAdd: () => void
  onCancelAdd: () => void
  onStep: (pos: number) => void
  onEdit: () => void
}) {
  const { completed, mode, hasPin, n, placedNow, startedCount, onlyDraft, adding, addingNumber, count, pos, summary, isLast, canEdit } = p
  const { onMode, onRemove, onAdd, onStartAdd, onCancelAdd, onStep, onEdit } = p
  // Past the map cap (as the Dock drops Primary's sub line), the disabled Add
  // shot keeps the last shot's glyph + label and drops its caption: the
  // caption's extra lines made the row, and "Shot N of M" above it, jump as
  // the stepper crossed the last shot (PST-12).
  const largeText = PixelRatio.getFontScale() > MAP_FONT_CAP
  return (
    <CoachTarget id="past.footer">
    <PastFooter>
      {mode === 'PIN' && completed ? (
        <Voice trailing={<SmallKey label="Cancel" a11y="Cancel pin placement" onPress={() => onMode('PLACE_BALL')} />}>
          <Em>Where’s the flag?</Em> Tap it on the map.
        </Voice>
      ) : !completed ? (
        /* ───────── LOGGING (§19.4) ───────── */
        <>
          {mode === 'PIN' ? (
            <Voice
              trailing={
                <SmallKey label="Cancel" a11y="Cancel pin placement" onPress={() => onMode('PLACE_BALL')} />
              }
            >
              <Em>Where’s the flag?</Em> Tap it on the map.
            </Voice>
          ) : !hasPin ? (
            <NoPinVoice onPress={() => onMode('PIN')} />
          ) : mode === 'SET_AIM' ? (
            <Voice>
              <Em>Tap where you aimed shot {n}.</Em>
            </Voice>
          ) : !placedNow ? (
            startedCount === 0 ? (
              <Voice>
                <Em>Tap the map where you hit shot {n}.</Em>
              </Voice>
            ) : (
              <Voice>
                Shot {n - 1} is on the map. <Em>Tap where you hit shot {n}.</Em>
              </Voice>
            )
          ) : (
            <Voice>
              {/* The primary below says "Add shot N+1"; repeating it here
                  orphaned the number onto a second line. */}
              Shot {n} is on the map. <Em>Drag to fine-tune.</Em>
            </Voice>
          )}
          <ButtonRow>
            <Secondary
              // Broken on purpose: at maxWidth 120 it wrapped as "Remove shot / 1".
              label={`Remove\nshot ${n}`}
              a11y="Remove this shot"
              onPress={onRemove}
              pressHaptic={false}
              disabled={!placedNow && onlyDraft}
            />
            <Primary
              plus
              label={`Add shot ${n + 1}`}
              a11y="Add another shot"
              onPress={onAdd}
              disabled={!placedNow}
            />
          </ButtonRow>
        </>
      ) : adding ? (
        /* ───────── REVIEW: placing a newly added shot ───────── */
        <Voice trailing={<SmallKey label="Cancel" a11y="Cancel adding shot" onPress={onCancelAdd} />}>
          <Em>Tap the map where you hit shot {addingNumber}.</Em>
        </Voice>
      ) : count === 0 ? (
        /* ───────── REVIEW: finalized hole with no shots ───────── */
        <>
          <Voice>No shots logged for this hole.</Voice>
          <ButtonRow>
            <Primary plus label="Add shot" a11y="Add the first shot" onPress={onStartAdd} />
          </ButtonRow>
        </>
      ) : (
        /* ───────── REVIEW: shot stepper (§19.5) ───────── */
        <>
          <ShotStepperRow
            pos={pos}
            count={count}
            summary={summary}
            onPrev={() => onStep(pos - 1)}
            onNext={() => onStep(pos + 1)}
          />
          <ButtonRow>
            <Secondary even label="Remove" a11y="Remove this shot" color={P.neg} pressHaptic={false} onPress={onRemove} />
            {/* Adding is only offered off the last shot (#593). The key keeps
                its slot elsewhere, and both keys share the row evenly, so Edit
                never moves under the thumb (PST-12). */}
            <Secondary
              even
              label="Add shot"
              caption={isLast || largeText ? undefined : 'from the last shot'}
              a11y={isLast ? 'Add another shot' : 'Add shot, from the last shot'}
              // No glyph while disabled at normal sizes: label and caption then
              // fit the 49 dp row.
              icon={isLast ? <Icon.plus size={18} /> : largeText ? <Icon.plus size={18} color={P.ink35} /> : undefined}
              disabled={!isLast}
              onPress={onStartAdd}
            />
            <Primary
              label={`Edit shot ${pos + 1}`}
              a11y="Edit this shot's details"
              disabled={!canEdit}
              onPress={onEdit}
            />
          </ButtonRow>
        </>
      )}
    </PastFooter>
    </CoachTarget>
  )
}

// The Remove undo slip (PST-02), over the map just above the footer: paper
// chrome on a hard 2/2 shadow. Rises 12 dp and fades in over 180 ms, leaves
// with a 140 ms fade; Reduce Motion only fades.
export function UndoSlip({ label, bottom, onUndo }: { label: string | null; bottom: number; onUndo: () => void }) {
  const reduce = useReducedMotion()
  const [shown, setShown] = useState(label)
  const o = useSharedValue(0)
  const y = useSharedValue(0)
  useEffect(() => {
    if (label) {
      setShown(label)
      o.value = 0
      o.value = withTiming(1, { duration: 180, easing: Easing.out(Easing.cubic) })
      y.value = reduce ? 0 : 12
      y.value = withTiming(0, { duration: 180, easing: Easing.out(Easing.cubic) })
    } else {
      o.value = withTiming(0, { duration: 140 }, (done) => {
        if (done) runOnJS(setShown)(null)
      })
    }
  }, [label, reduce, o, y])
  const style = useAnimatedStyle(() => ({ opacity: o.value, transform: [{ translateY: y.value }] }))
  if (!shown) return null
  return (
    <Animated.View
      pointerEvents={label ? 'box-none' : 'none'}
      style={[{ position: 'absolute', left: MARGIN, right: MARGIN, bottom }, style]}
    >
      <HardShadow>
        <PaperSurface
          accessibilityLiveRegion="polite"
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            borderWidth: 1,
            borderColor: P.ink,
            borderRadius: R,
            overflow: 'hidden',
            paddingVertical: 6,
            paddingLeft: 14,
            paddingRight: 6,
          }}
        >
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { flex: 1, fontSize: 14, lineHeight: 20, color: P.ink }]}>
            {shown}
          </Text>
          <SmallKey label="Undo" a11y="Undo remove" pressHaptic={false} onPress={onUndo} />
        </PaperSurface>
      </HardShadow>
    </Animated.View>
  )
}

// Paper over the map until its first load (PST-20), then lifted over 200 ms
// (Reduce Motion 120 ms), so a tab switch never shows a blank frame. Lifts
// after 4 s regardless: an offline map may never report a load.
export function MapCurtain({ lifted }: { lifted: boolean }) {
  const reduce = useReducedMotion()
  const [gone, setGone] = useState(false)
  const [timedOut, setTimedOut] = useState(false)
  const o = useSharedValue(1)
  useEffect(() => {
    const t = setTimeout(() => setTimedOut(true), 4000)
    return () => clearTimeout(t)
  }, [])
  const up = lifted || timedOut
  useEffect(() => {
    if (!up) return
    o.value = withTiming(0, { duration: reduce ? 120 : 200 }, (done) => {
      if (done) runOnJS(setGone)(true)
    })
  }, [up, reduce, o])
  const style = useAnimatedStyle(() => ({ opacity: o.value }))
  if (gone) return null
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }, style]}>
      <PaperSurface style={{ flex: 1 }} />
    </Animated.View>
  )
}
