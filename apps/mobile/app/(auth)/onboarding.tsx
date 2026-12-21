import { useEffect, useRef, useState } from 'react'
import { Alert, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type StyleProp, type TextStyle } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  DEFAULT_BAG,
  GOALS,
  handicapIndexField,
  PLUS_HANDICAP_EXPLAINER,
  PLUS_HANDICAP_QUESTION,
  plusHandicapToggle,
  plusStartText,
  readHandicapIndexField,
  SEED_HANDICAP,
  SKILL_LEVELS,
  stepHandicapText,
  stepPlusHandicap,
  typedHandicapSign,
  type Goal,
  type SkillLevel,
} from '@oga/core'
import { seedDefaultBag, updateProfile } from '@oga/supabase'
import { supabase, userMessage } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { FONT, TYPE } from '../../lib/typography'
import { Key, KeyText, PaperSurface } from '../../components/paper/Paper'
import { SectionHead } from '../../components/paper/Section'
import { FONT_CAP, P } from '../../components/paper/tokens'
import { openWebImport } from '../../lib/webLinks'
import { haptic } from '../../lib/haptics'
import { PressableTouch } from '../../components/ui/PressableTouch'
import { useShake } from '../../components/ui/useShake'
import { SlideIn } from '../../components/ui/Entrance'

const SKILL_LABEL: Record<SkillLevel, string> = {
  beginner: 'Just starting out',
  casual: 'Casual',
  developing: 'Developing player',
  competitive: 'Competitive amateur',
  professional: 'Professional',
}

const GOAL_LABEL: Record<Goal, string> = {
  break_100: 'Break 100',
  break_90: 'Break 90',
  break_80: 'Break 80',
  break_70s: 'Break into the 70s',
  scratch: 'Scratch and below',
}

export default function MobileOnboarding() {
  const router = useRouter()
  const { user } = useAuth()
  const insets = useSafeAreaInsets()
  const [skill, setSkill] = useState<SkillLevel | null>(null)
  // Seeded by the skill pick (SEED_HANDICAP, as on web) until the player
  // moves it (ONB-14).
  const [handicap, setHandicap] = useState('')
  const [handicapTouched, setHandicapTouched] = useState(false)
  // The last question answered wears the forest ring (ONB-15).
  const [latest, setLatest] = useState<1 | 2 | 3 | null>(null)
  const [plusToggle, setPlusToggle] = useState(() => plusHandicapToggle(null))
  const pickSkill = (s: SkillLevel) => {
    setSkill(s)
    setLatest(1)
    if (!handicapTouched) {
      // A plus seed (a professional's) shows as the number with Plus on.
      setHandicap(handicapIndexField(SEED_HANDICAP[s]).text)
      setPlusToggle(plusHandicapToggle(SEED_HANDICAP[s]))
    }
  }
  // Turning plus on over a number past the plus end lands on a plus 1.
  const stepPlus = (action: Parameters<typeof stepPlusHandicap>[1]) => {
    const next = stepPlusHandicap(plusToggle, action)
    if (next.plus && !plusToggle.plus) setHandicap((t) => plusStartText(t))
    setPlusToggle(next)
  }
  const [goal, setGoal] = useState<Goal | null>(null)
  const [saving, setSaving] = useState(false)
  // The import offer comes after the profile save, so the onboarding gate
  // has already flipped and neither choice can strand the player here.
  const [offerImport, setOfferImport] = useState(false)
  const [opened, setOpened] = useState(false)
  // Bag step starts with all DEFAULT_BAG selected; user untoggles
  // clubs they don't carry. "Skip the bag for now" (issue #156)
  // commits with seed=false so no user_clubs rows are inserted from
  // onboarding — auto-seed in useUserBag (issue #152) covers them on
  // first shot log or bag-page visit.
  const [bagSelection, setBagSelection] = useState<Set<string>>(
    () => new Set(DEFAULT_BAG.map((c) => c.club_type)),
  )

  function toggleBagClub(clubType: string) {
    setBagSelection((prev) => {
      const next = new Set(prev)
      if (next.has(clubType)) next.delete(clubType)
      else next.add(clubType)
      return next
    })
  }

  // ONB-13: no Alert for a missing answer. The keys wait for skill and goal;
  // a tap on them then scrolls to the first unanswered question, shakes its
  // row and fires the penalty haptic. A handicap that won't save says so
  // under the field.
  const scrollRef = useRef<ScrollView>(null)
  const sectionY = useRef<Record<'skill' | 'handicap' | 'goal', number>>({ skill: 0, handicap: 0, goal: 0 })
  const skillShake = useShake()
  const goalShake = useShake()
  const handicapShake = useShake()
  const reduceMotion = useReducedMotion()
  const [handicapError, setHandicapError] = useState<string | null>(null)
  const ready = skill != null && goal != null
  const handicapRead = readHandicapIndexField({ text: handicap, plus: plusToggle.plus })
  const handicapAnswered = (skill != null || handicapTouched) && 'index' in handicapRead && handicapRead.index !== null
  function nudge(to: 'skill' | 'handicap' | 'goal') {
    haptic('penalty')
    scrollRef.current?.scrollTo({ y: Math.max(0, sectionY.current[to] - 12), animated: !reduceMotion })
    ;({ skill: skillShake, handicap: handicapShake, goal: goalShake })[to].shake()
  }
  function nudgeUnanswered() {
    nudge(!skill ? 'skill' : 'goal')
  }

  async function save(opts: { seedBag: boolean } = { seedBag: true }) {
    if (!user) return
    if (!skill || !goal) return nudgeUnanswered()
    const handicapField = readHandicapIndexField({ text: handicap, plus: plusToggle.plus })
    if ('error' in handicapField) {
      setHandicapError(handicapField.error)
      nudge('handicap')
      return
    }
    setSaving(true)
    if (opts.seedBag && bagSelection.size > 0) {
      try {
        const reseeded = DEFAULT_BAG.filter((c) =>
          bagSelection.has(c.club_type),
        ).map((c, idx) => ({
          club_type: c.club_type,
          name: c.name,
          sort_order: idx,
        }))
        await seedDefaultBag(supabase, user.id, reseeded)
      } catch (e) {
        // Bag seeding is best-effort; let the user know but don't
        // block their onboarding completion. They can rebuild the bag
        // from Profile → My bag.
        Alert.alert(
          'Bag setup skipped',
          `Could not save bag: ${userMessage(e)}. You can build it from Profile → My bag.`,
        )
      }
    }
    // Single profile write — saves the required fields AND flips the
    // onboarding gate atomically. If the bag write above failed the
    // gate still flips so the user isn't trapped on /onboarding.
    const { error } = await updateProfile(supabase, user.id, {
      skill_level: skill,
      handicap_index: handicapField.index,
      goal,
      onboarding_completed: true,
    })
    if (error) {
      setSaving(false)
      Alert.alert('Save failed', userMessage(error))
      return
    }
    setSaving(false)
    // The closing beat (ONB-17): the primary holds pressed and says the book
    // is open, with the success haptic, for 600 ms; then the import offer
    // slides in. No confetti, no exclamation mark.
    setOpened(true)
    haptic('success')
    setTimeout(() => setOfferImport(true), 600)
  }

  if (offerImport) {
    return (
      <PaperSurface style={{ flex: 1, paddingTop: insets.top }}>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ padding: 16, paddingTop: 14, paddingBottom: insets.bottom + 32 }}
        >
          <SlideIn>
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 28, lineHeight: 34, marginBottom: 8 }]}>
            Coming from another app?
          </Text>
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 15, lineHeight: 22, marginBottom: 22 }]}>
            Bring your Golf Pad rounds, or a scorecard spreadsheet, and your stats start from day one.
          </Text>
          <Key
            tone="primary"
            accessibilityLabel="Import rounds on the web"
            onPress={() => {
              router.replace('/(app)')
              void openWebImport()
            }}
            faceStyle={{ minHeight: 50 }}
          >
            <KeyText tone="primary" bold size={15}>
              Import rounds ↗
            </KeyText>
          </Key>
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12, textAlign: 'center', marginTop: 8 }]}>
            Opens oga.golf. Sign in there with this account.
          </Text>
          <Key
            accessibilityLabel="Skip"
            onPress={() => router.replace('/(app)')}
            style={{ marginTop: 18 }}
            faceStyle={{ minHeight: 46 }}
          >
            <KeyText size={14}>Skip</KeyText>
          </Key>
          </SlideIn>
        </ScrollView>
      </PaperSurface>
    )
  }

  return (
    // Top inset on the frame, not the content: scrolled text slid under the
    // status bar. Bottom inset clears the 3-button nav bar.
    <PaperSurface style={{ flex: 1, paddingTop: insets.top }}>
    <ScrollView
      ref={scrollRef}
      style={{ flex: 1 }}
      contentContainerStyle={{ padding: 16, paddingTop: 14, paddingBottom: insets.bottom + 32 }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    >
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12, marginBottom: 6 }]}>
        Welcome to OGA
      </Text>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 28, lineHeight: 34, marginBottom: 4 }]}>
        Three quick questions, then your bag.
      </Text>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 13, lineHeight: 18, marginBottom: 22 }]}>
        Calibrates strokes-gained baselines. You can edit these in Profile later.
      </Text>

      <Field label="Skill level" n={1} answered={skill != null} latest={latest === 1} onY={(y) => (sectionY.current.skill = y)}>
        <Animated.View style={[{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }, skillShake.style]}>
          {SKILL_LEVELS.map((s) => (
            <Chip
              key={s}
              label={SKILL_LABEL[s]}
              active={skill === s}
              onPress={() => pickSkill(s)}
            />
          ))}
        </Animated.View>
      </Field>

      <Field label="Handicap index" n={2} answered={handicapAnswered} latest={latest === 2} onY={(y) => (sectionY.current.handicap = y)}>
        <Animated.View style={handicapShake.style}>
        <HandicapStepper
          text={handicap}
          plus={plusToggle.plus}
          onStep={(delta) => {
            setHandicapTouched(true)
            setLatest(2)
            setHandicapError(null)
            setHandicap((t) => stepHandicapText({ text: t, plus: plusToggle.plus }, delta))
          }}
          onType={(v) => {
            setHandicapTouched(true)
            setLatest(2)
            setHandicapError(null)
            const typed = typedHandicapSign(v)
            setHandicap(typed.text)
            if (typed.plus) stepPlus('on')
          }}
        />
        </Animated.View>
        {handicapError && (
          <Text maxFontSizeMultiplier={FONT_CAP} accessibilityLiveRegion="polite" style={[TYPE.body, { color: P.neg, fontSize: 13, marginTop: 8 }]}>
            {handicapError}
          </Text>
        )}
        <View style={{ flexDirection: 'row', marginTop: 12 }}>
          <Chip
            label="Plus handicap"
            active={plusToggle.plus}
            onPress={() => stepPlus(plusToggle.plus ? 'off' : 'on')}
          />
        </View>
        {plusToggle.asking ? (
          // Asked in place, and neither key is the forest primary: an
          // amateur shouldn't turn this on by accident.
          <View style={{ marginTop: 12 }}>
            <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 17, lineHeight: 22 }]}>
              {PLUS_HANDICAP_QUESTION}
            </Text>
            <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 13, lineHeight: 19, marginTop: 4 }]}>
              {PLUS_HANDICAP_EXPLAINER}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
              <Key accessibilityLabel="Turn on plus handicap" onPress={() => stepPlus('confirm')} faceStyle={{ minHeight: 40, paddingHorizontal: 14 }}>
                <KeyText size={13}>Turn on</KeyText>
              </Key>
              <Key accessibilityLabel="Cancel" onPress={() => stepPlus('cancel')} faceStyle={{ minHeight: 40, paddingHorizontal: 14 }}>
                <KeyText size={13}>Cancel</KeyText>
              </Key>
            </View>
          </View>
        ) : null}
      </Field>

      <Field label="Goal" n={3} answered={goal != null} latest={latest === 3} onY={(y) => (sectionY.current.goal = y)}>
        <Animated.View style={[{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }, goalShake.style]}>
          {GOALS.map((g) => (
            <Chip
              key={g}
              label={GOAL_LABEL[g]}
              active={goal === g}
              onPress={() => {
                setGoal(g)
                setLatest(3)
              }}
            />
          ))}
        </Animated.View>
      </Field>

      <View style={{ marginTop: 4, marginBottom: 18 }}>
        <SectionHead title="Bag (optional)" style={{ marginBottom: 6 }} />
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12, lineHeight: 17, marginBottom: 12 }]}>
          Select the clubs you carry. You can change them any time in
          Profile → My bag.
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {DEFAULT_BAG.map((c) => (
            <Chip
              key={c.club_type}
              label={c.name}
              active={bagSelection.has(c.club_type)}
              onPress={() => toggleBagClub(c.club_type)}
            />
          ))}
        </View>
        {/* The count ticks over with every toggle (the Key fires the haptic). */}
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6, marginTop: 10 }}>
          <RollingNumber text={String(bagSelection.size)} style={bagCount} />
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 13 }]}>
            of {DEFAULT_BAG.length} selected
          </Text>
        </View>
      </View>

      {/* A tap on a key still down for a missing answer lands here (a
          disabled Pressable doesn't take the touch) and shows the way. */}
      <Pressable accessible={false} disabled={ready || saving} onPress={nudgeUnanswered} style={{ marginTop: 8 }}>
        <Key
          tone="primary"
          accessibilityLabel={opened ? 'Your book is open.' : 'Start tracking'}
          onPress={() => !opened && save({ seedBag: true })}
          disabled={!ready || saving || plusToggle.asking}
          latched={opened}
          pressHaptic={!opened}
          faceStyle={{ minHeight: 50 }}
        >
          {opened ? (
            <KeyText tone="primary" size={17} style={{ fontFamily: FONT.serifItalic }}>
              Your book is open.
            </KeyText>
          ) : (
            <KeyText tone="primary" bold size={15} disabled={!ready || saving || plusToggle.asking}>
              {saving ? 'Saving…' : 'Start tracking'}
            </KeyText>
          )}
        </Key>
      </Pressable>
      {!ready && (
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12, marginTop: 8 }]}>
          Pick a skill level and a goal.
        </Text>
      )}

      <Pressable accessible={false} disabled={ready || saving} onPress={nudgeUnanswered} style={{ marginTop: 12 }}>
        <Key
          accessibilityLabel="Skip the bag for now"
          onPress={() => !opened && save({ seedBag: false })}
          disabled={!ready || saving || plusToggle.asking}
          faceStyle={{ minHeight: 46 }}
        >
          <KeyText size={14} disabled={!ready || saving || plusToggle.asking}>
            Skip the bag for now
          </KeyText>
        </Key>
      </Pressable>
    </ScrollView>
    </PaperSurface>
  )
}

function Field({
  label,
  n,
  answered,
  latest,
  onY,
  children,
}: {
  label: string
  n: number
  answered: boolean
  latest: boolean
  onY: (y: number) => void
  children: React.ReactNode
}) {
  return (
    <View style={{ marginBottom: 18 }} onLayout={(e) => onY(e.nativeEvent.layout.y)}>
      <SectionHead title={label} trailing={<HoleNumber n={n} answered={answered} latest={latest} />} />
      {children}
    </View>
  )
}

// Latched paper key, as on Profile.
function Chip({
  label,
  active,
  onPress,
}: {
  label: string
  active: boolean
  onPress: () => void
}) {
  // The iOS decimal pad has no return key, and a tap a key handles doesn't
  // close the keyboard under keyboardShouldPersistTaps="handled" (#1421).
  const press = () => {
    Keyboard.dismiss()
    onPress()
  }
  return (
    <Key accessibilityLabel={label} latched={active} onPress={press} faceStyle={{ minHeight: 40, paddingHorizontal: 12 }}>
      <KeyText size={13} bold={active}>
        {label}
      </KeyText>
    </Key>
  )
}

// The handicap as a big Fraunces number between letterpress − and + keys
// (ONB-14): a step is a whole stroke, holding a key repeats every 120 ms with
// a tick, and tapping the number types it. A reseed or step rolls the digits.
function HandicapStepper({
  text,
  plus,
  onStep,
  onType,
}: {
  text: string
  plus: boolean
  onStep: (delta: number) => void
  onType: (text: string) => void
}) {
  const [typing, setTyping] = useState(false)
  const repeat = useRef<ReturnType<typeof setInterval> | null>(null)
  const stop = () => {
    if (repeat.current) clearInterval(repeat.current)
    repeat.current = null
  }
  useEffect(() => stop, [])
  const stepKey = (delta: number, glyph: string, label: string) => (
    <Key
      accessibilityLabel={label}
      onPress={() => {
        Keyboard.dismiss()
        onStep(delta)
      }}
      onLongPress={() => {
        Keyboard.dismiss()
        stop()
        repeat.current = setInterval(() => {
          haptic('tick')
          onStep(delta)
        }, 120)
      }}
      onRelease={stop}
      faceStyle={{ width: 52, height: 52 }}
    >
      <KeyText size={22}>{glyph}</KeyText>
    </Key>
  )
  const shown = text === '' ? '–' : `${plus ? '+' : ''}${text}`
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
      {stepKey(-1, '−', 'One stroke lower')}
      <View style={{ flex: 1, alignItems: 'center', minHeight: 52, justifyContent: 'center' }}>
        {typing ? (
          <TextInput
            autoFocus
            selectTextOnFocus
            keyboardType="decimal-pad"
            value={text}
            accessibilityLabel="Handicap index"
            onChangeText={onType}
            onBlur={() => setTyping(false)}
            onSubmitEditing={() => setTyping(false)}
            maxFontSizeMultiplier={FONT_CAP}
            style={[bigNumber, { minWidth: 100, borderBottomWidth: 1, borderColor: P.ink, paddingVertical: 0 }]}
          />
        ) : (
          <PressableTouch
            accessibilityRole="button"
            accessibilityLabel={`Handicap index ${shown}. Tap to type it.`}
            onPress={() => setTyping(true)}
            hitSlop={8}
          >
            <RollingNumber text={shown} style={bigNumber} />
          </PressableTouch>
        )}
      </View>
      {stepKey(1, '+', 'One stroke higher')}
    </View>
  )
}

const bagCount: TextStyle = { fontFamily: FONT.serif, fontSize: 22, lineHeight: 28, color: P.ink, fontVariant: ['tabular-nums'] }

const bigNumber: TextStyle = {
  fontFamily: FONT.serif,
  fontSize: 38,
  lineHeight: 46,
  color: P.ink,
  textAlign: 'center',
  fontVariant: ['tabular-nums'],
}

// A number that rolls when it changes (web's onb-tick): the old one slides up
// and out, the new one in from 6 px below, 120 ms. Reduce motion: a swap.
// The change is caught during render and each roll mounts fresh lines, so the
// first frame already has the new number hidden and the old one shown (an
// effect after paint let the new number flash first).
function RollingNumber({ text, style }: { text: string; style: StyleProp<TextStyle> }) {
  const reduceMotion = useReducedMotion()
  const [roll, setRoll] = useState<{ text: string; prev: string | null; n: number }>({ text, prev: null, n: 0 })
  if (roll.text !== text) setRoll({ text, prev: reduceMotion ? null : roll.text, n: roll.n + 1 })
  const n = roll.n
  const settle = () => setRoll((r) => (r.n === n ? { ...r, prev: null } : r))
  return (
    <View style={{ overflow: 'hidden' }}>
      <RollLine key={`in${n}`} rolling={n > 0 && !reduceMotion} style={style}>
        {roll.text}
      </RollLine>
      {roll.prev != null && (
        <RollLine key={`out${n}`} out rolling style={style} onDone={settle}>
          {roll.prev}
        </RollLine>
      )}
      {roll.prev != null && (
        // The box takes the incoming line's width, so a wider outgoing number
        // ('10.2' to '9.2') was clipped on both sides. This zero-height copy
        // holds the box at the wider of the two until the roll settles.
        <Text
          maxFontSizeMultiplier={FONT_CAP}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          style={[style, { height: 0, opacity: 0 }]}
        >
          {roll.prev}
        </Text>
      )}
    </View>
  )
}

// One line of a roll. Its shared value starts where the roll starts, and the
// first frame paints useAnimatedStyle's initial run of it.
function RollLine({
  children,
  out = false,
  rolling,
  style,
  onDone,
}: {
  children: string
  out?: boolean
  rolling: boolean
  style: StyleProp<TextStyle>
  onDone?: () => void
}) {
  const t = useSharedValue(rolling ? 0 : 1)
  useEffect(() => {
    if (!rolling) return
    t.value = withTiming(1, { duration: 120, easing: Easing.out(Easing.cubic) })
    if (!onDone) return
    const done = setTimeout(onDone, 130)
    return () => clearTimeout(done)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount (each roll remounts)
  }, [])
  const animated = useAnimatedStyle(() =>
    out
      ? { opacity: 1 - t.value, transform: [{ translateY: -6 * t.value }] }
      : { opacity: t.value, transform: [{ translateY: 6 * (1 - t.value) }] },
  )
  return (
    <Animated.Text
      maxFontSizeMultiplier={FONT_CAP}
      importantForAccessibility={out ? 'no' : 'auto'}
      style={[style, out && outBox(style), animated]}
    >
      {children}
    </Animated.Text>
  )
}

// The outgoing line sits over the incoming one. Pinned to exactly the box's
// width, Android's fresh layout of it could come up a fraction short and wrap
// its last character onto a second line, which overflow:hidden clipped
// ('30.0' painted '30.'). Slack past the box edge (still clipped) means it
// never wraps; a left-aligned number keeps its left edge. Only centred and
// left-aligned numbers roll today; a right-aligned one would need its own box.
const ROLL_SLACK = 24
function outBox(style: StyleProp<TextStyle>): TextStyle {
  const centered = StyleSheet.flatten(style)?.textAlign === 'center'
  return { position: 'absolute', top: 0, left: centered ? -ROLL_SLACK : 0, right: -ROLL_SLACK }
}

// A question's number as a scorecard hole (web's step row, ONB-15): pale
// until answered, then ringed. The latest answer's ring is forest; earlier
// ones settle to ink, so forest stays within its three uses. The ring pops
// in (0.8 to 1, 240 ms, a small overshoot) with a tick. Reduce motion: no pop.
function HoleNumber({ n, answered, latest }: { n: number; answered: boolean; latest: boolean }) {
  const reduceMotion = useReducedMotion()
  const pop = useSharedValue(answered ? 1 : 0)
  const was = useRef(answered)
  useEffect(() => {
    if (answered === was.current) return
    was.current = answered
    if (!answered) {
      pop.value = 0
      return
    }
    haptic('tick')
    pop.value = reduceMotion ? 1 : withTiming(1, { duration: 240, easing: Easing.bezier(0.34, 1.56, 0.64, 1) })
  }, [answered, reduceMotion, pop])
  const ring = useAnimatedStyle(() => ({ opacity: pop.value > 0 ? 1 : 0, transform: [{ scale: 0.8 + 0.2 * pop.value }] }))
  const color = !answered ? P.ink45 : latest ? P.forest : P.ink
  return (
    <View style={{ width: 28, height: 28, alignItems: 'center', justifyContent: 'center' }} accessibilityLabel={answered ? `Question ${n}, answered` : `Question ${n}`}>
      <Animated.View
        pointerEvents="none"
        style={[{ position: 'absolute', top: 0, left: 0, width: 28, height: 28, borderRadius: 14, borderWidth: 1.5, borderColor: color }, ring]}
      />
      <Text maxFontSizeMultiplier={FONT_CAP} style={{ fontFamily: FONT.serifItalic, fontSize: 15, lineHeight: 19, color }}>
        {n}
      </Text>
    </View>
  )
}
