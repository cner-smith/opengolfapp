import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming } from 'react-native-reanimated'
import Svg, { Path } from 'react-native-svg'
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View, type TextStyle } from 'react-native'
import { Link, useFocusEffect } from 'expo-router'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import {
  barScale,
  focusAreaSG,
  generateMaySendToAi,
  isAiWrittenPlan,
  homeSummary,
  insightUnderFinding,
  normalizeCategoryProse,
  parseLocalDate,
  planWaitLines,
  shouldPromptPlanRefresh,
  todayLocalDate,
  weekProgress,
} from '@oga/core'
import type { StoredFocusArea, StoredSession } from '@oga/core'
import { AppBar } from '../../components/ui/AppBar'
import { haptic } from '../../lib/haptics'
import { useOnChange } from '../../hooks/useOnChange'
import { Entrance } from '../../components/ui/Entrance'
import { PressableTouch } from '../../components/ui/PressableTouch'
import { CATEGORY_LABEL } from '../../components/practice/drillDisplay'
import { DrawnCheck, SessionBlock } from '../../components/practice/SessionBlock'
import { SGBar } from '../../components/home/SGBreakdown'
import { WeekBar } from '../../components/practice/WeekBar'
import { OpenMark, Reveal } from '../../components/practice/OpenMark'
import { getRecentRounds } from '@oga/supabase'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { TYPE } from '../../lib/typography'
import { Key, KeyText, PaperSurface } from '../../components/paper/Paper'
import { SectionHead } from '../../components/paper/Section'
import { FONT_CAP, P } from '../../components/paper/tokens'
import { usePracticePlan } from '../../hooks/usePracticePlan'

const INK = P.ink
const INK_DIM = P.inkDim
const INK_MUTE = '#8A8B7E'
const LINE = P.line
const ACCENT = P.forest
const CREAM = P.chrome
const NEG = P.neg

// Small sentence-case meta line (dates, counters, sources).
const META: import('react-native').TextStyle = { ...TYPE.body, color: INK_DIM, fontSize: 12 }

const FEEDBACK_MAX = 500

// plan.drills is jsonb `{ sessions: StoredSession[] }`; focus_areas is
// jsonb StoredFocusArea[]. Mirror web's asDrills/asFocusAreas guards.
function asSessions(value: unknown): StoredSession[] {
  if (value && typeof value === 'object' && Array.isArray((value as { sessions?: unknown }).sessions)) {
    return (value as { sessions: StoredSession[] }).sessions
  }
  return []
}
function asFocusAreas(value: unknown): StoredFocusArea[] {
  return Array.isArray(value) ? (value as StoredFocusArea[]) : []
}

// `valid_until` / `generated_at` are bare date strings (YYYY-MM-DD), compared
// to today's *local* date so a plan stays current through its final day.
function formatDate(value: string | null): string {
  if (!value) return ''
  const parsed = parseLocalDate(value)
  if (Number.isNaN(parsed.getTime())) return ''
  return parsed.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

// Home's strokes-gained summary over the same window (the 20 most recent whole
// rounds), so the plan opens on the leak it was built for and its focus areas
// show the same numbers; null until it loads.
function useSummary(): ReturnType<typeof homeSummary> | null {
  const { user } = useAuth()
  const [summary, setSummary] = useState<ReturnType<typeof homeSummary> | null>(null)
  useEffect(() => {
    if (!user) return
    let active = true
    getRecentRounds(supabase, user.id, 40).then(({ data, error }) => {
      if (!active) return
      if (error) {
        // eslint-disable-next-line no-console
        console.warn('[practice/getRecentRounds]', error.message)
        return
      }
      setSummary(homeSummary(data ?? []))
    })
    return () => {
      active = false
    }
  }, [user])
  return summary
}

export default function Practice() {
  const summary = useSummary()
  const finding = summary?.finding ?? null
  const {
    plan,
    drillsById,
    loading,
    generating,
    error,
    roundsWithSG,
    loadDrills,
    generate,
    toggleCompletion,
    submitFeedback,
  } = usePracticePlan()

  // Key on plan.drills, not plan: a completion toggle replaces the plan object
  // but leaves drills untouched, so this keeps a stable identity and avoids a
  // redundant getDrillsByIds refetch (via drillIds) on every checkbox tap.
  const sessions = useMemo(() => asSessions(plan?.drills), [plan?.drills])
  const focusAreas = useMemo(() => asFocusAreas(plan?.focus_areas), [plan])
  const drillIds = useMemo(
    () =>
      sessions.flatMap((s) =>
        s.blocks.map((b) => b.drill_id).filter((id): id is string => id !== undefined),
      ),
    [sessions],
  )
  // Resolve the plan's drill rows once the plan (and its ids) are known.
  useEffect(() => {
    loadDrills(drillIds)
  }, [loadDrills, drillIds])

  const completed = new Set(plan?.completed_drill_ids ?? [])
  const week = weekProgress(sessions, completed)

  // Ticking the week's last drill brings the note for next week into view.
  const reduce = useReducedMotion()
  const scroll = useRef<ScrollView>(null)
  const noteY = useRef(0)
  // A plan that loads finished stays put: only a tick here moves the page.
  const ticked = useRef(false)
  const onToggle = (blockId: string) => {
    ticked.current = true
    toggleCompletion(blockId)
  }
  useOnChange(week.weekDone, (done) => {
    if (done && ticked.current) scroll.current?.scrollTo({ y: Math.max(0, noteY.current - 120), animated: !reduce })
  })

  // No-regenerate-within-window: only offer Generate once the plan's date passed,
  // or (#1056) right after the 2nd/3rd round when the plan hasn't seen them.
  const isExpired = !!plan?.valid_until && plan.valid_until < todayLocalDate()
  const isStarter = !!plan && !plan.based_on_rounds
  const promptRefresh =
    !!plan &&
    roundsWithSG != null &&
    shouldPromptPlanRefresh({ planRounds: plan.based_on_rounds, roundsNow: roundsWithSG })
  const generateLabel = promptRefresh
    ? 'Update your plan with your rounds'
    : isExpired
      ? 'Generate this week’s plan'
      : null
  const mayUseAi = generateMaySendToAi(roundsWithSG)
  const waitLines = planWaitLines(roundsWithSG, summary?.areas ?? [])
  // The 2nd/3rd-round update is always built without AI.
  const aiAtGenerate = !!generateLabel && !promptRefresh && mayUseAi
  const sub = !plan
    ? ''
    : isExpired
      ? `Last week's plan, through ${formatDate(plan.valid_until)}`
      : `Week of ${formatDate(plan.generated_at)}${plan.valid_until ? `, through ${formatDate(plan.valid_until)}` : ''}${isStarter ? ' · starter plan' : ''}`

  return (
    <PaperSurface style={{ flex: 1,  }}>
      <AppBar
        title="Practice"
        right={
          <Link href={'/(app)/learn' as never} asChild>
            <PressableTouch
              accessibilityRole="button"
              accessibilityLabel="Learn articles"
              // Extend the touch target to the ~44pt minimum without bloating
              // the compact chip's visual height (padding stays 6).
              hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 5,
                paddingVertical: 6,
                paddingHorizontal: 11,
                borderWidth: 1,
                borderColor: 'rgba(242,238,229,0.25)',
                borderRadius: 2,
              }}
            >
              <MaterialCommunityIcons name="book-open-variant" size={14} color={CREAM} />
              <Text style={[TYPE.bodyBold, { color: CREAM, fontSize: 12, letterSpacing: 0.3 }]}>
                Learn
              </Text>
            </PressableTouch>
          </Link>
        }
      />
      <ScrollView ref={scroll} contentContainerStyle={{ padding: 18, paddingBottom: 48 }}>
        {loading ? (
          <View style={{ paddingTop: 48, alignItems: 'center' }}>
            <ActivityIndicator color={ACCENT} />
          </View>
        ) : !plan ? (
          <NoPlan finding={finding} generating={generating} waitLines={waitLines} error={error} onGenerate={generate} aiDisclosure={mayUseAi} />
        ) : (
          <>
            <Entrance index={0}>
            <Text maxFontSizeMultiplier={FONT_CAP} style={{ ...META, fontSize: 13, marginBottom: 8 }}>{sub}</Text>
            {generating ? (
              <PlanWait lines={waitLines} />
            ) : (
              <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: INK, fontSize: 22, lineHeight: 28, marginBottom: 18 }]}>
                {finding ?? plan.ai_insight ?? 'Your practice plan'}
              </Text>
            )}

            <WeekBar week={week} past={isExpired} />

            {/* Regenerate affordance: once the plan has expired, or the
                post-round "update your plan" prompt. */}
            {generateLabel ? (
              <Key
                tone="primary"
                accessibilityLabel={generateLabel}
                disabled={generating}
                onPress={generate}
                style={{ marginBottom: aiAtGenerate ? 10 : 22 }}
                faceStyle={{ minHeight: 48 }}
              >
                {generating ? (
                  <ActivityIndicator color={INK} />
                ) : (
                  <KeyText tone="primary" bold size={15}>
                    {generateLabel}
                  </KeyText>
                )}
              </Key>
            ) : null}
            {aiAtGenerate ? <AiDisclosure style={{ marginBottom: 22 }} /> : null}

            {error ? (
              <Text style={[TYPE.body, { color: NEG, fontSize: 13, marginBottom: 14 }]}>{error}</Text>
            ) : null}
            </Entrance>

            {/* Keyed by plan: a plan that just arrived rises in again. */}
            <Entrance key={plan.id} index={1}>
            {isExpired ? (
              <PastSessions count={sessions.reduce((n, s) => n + (s.blocks?.length ?? 0), 0)}>
                {sessions.map((session, i) => (
                  <SessionBlock key={`session-${i}`} session={session} drillsById={drillsById} completed={completed} locked />
                ))}
              </PastSessions>
            ) : (
              sessions.map((session, i) => (
                <SessionBlock
                  key={`session-${i}`}
                  session={session}
                  drillsById={drillsById}
                  completed={completed}
                  onToggle={onToggle}
                />
              ))
            )}
            </Entrance>

            <Entrance index={2}>
              <WhyThisPlan
                insight={insightUnderFinding(finding, plan.ai_insight)}
                note={plan.coach_note}
                basis={
                  isStarter
                    ? 'Built from your profile answers, not your rounds yet.'
                    : `Built from your last ${plan.based_on_rounds} round${plan.based_on_rounds === 1 ? '' : 's'}.`
                }
                aiWritten={isAiWrittenPlan(plan.raw_model_output)}
              />
              {focusAreas.length > 0 ? <FocusAreas areas={focusAreas} summary={summary} /> : null}
            </Entrance>

            <View onLayout={(e) => (noteY.current = e.nativeEvent.layout.y)}>
            <Entrance index={3}>
            {plan.id ? (
              <FeedbackSection key={plan.id} initial={plan.feedback ?? ''} onSave={submitFeedback} aiReadsNote={mayUseAi} />
            ) : null}

            <Link href={'/(app)/drills' as never} asChild>
              <PressableTouch accessibilityRole="link" hitSlop={6} style={{ paddingVertical: 8 }}>
                <Text style={[TYPE.bodyBold, { color: ACCENT, fontSize: 15 }]}>Browse all drills →</Text>
              </PressableTouch>
            </Link>
            </Entrance>
            </View>
          </>
        )}
      </ScrollView>
    </PaperSurface>
  )
}

function NoPlan({
  finding,
  generating,
  waitLines,
  error,
  onGenerate,
  aiDisclosure,
}: {
  finding: string | null
  generating: boolean
  waitLines: string[]
  error: string | null
  onGenerate: () => void
  aiDisclosure: boolean
}) {
  return (
    <View>
      {generating ? (
        <PlanWait lines={waitLines} />
      ) : finding ? (
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: INK, fontSize: 22, lineHeight: 28, marginBottom: 18 }]}>
          {finding}
        </Text>
      ) : null}
      <Text
        style={[TYPE.serif, {
          color: INK,
          fontSize: 20,
          lineHeight: 26,
          marginBottom: 8,
        }]}
      >
        A week built from your own numbers.
      </Text>
      <Text style={[TYPE.body, { color: INK_DIM, fontSize: 14, lineHeight: 20, marginBottom: 22 }]}>
        Sessions sized to your strokes gained and the places you practice: which drills, in what order, and why
        each one is there.
      </Text>

      <Key
        tone="primary"
        accessibilityLabel="Generate this week's plan"
        disabled={generating}
        onPress={onGenerate}
        faceStyle={{ minHeight: 52 }}
      >
        {generating ? (
          <ActivityIndicator color={INK} />
        ) : (
          <KeyText tone="primary" bold size={16}>
            Generate this week’s plan
          </KeyText>
        )}
      </Key>
      {aiDisclosure ? <AiDisclosure style={{ marginTop: 10 }} /> : null}
      {error ? (
        <Text style={[TYPE.body, { color: NEG, fontSize: 13, marginTop: 12 }]}>{error}</Text>
      ) : null}

      <View style={{ marginTop: 28, borderTopWidth: 1, borderColor: LINE, paddingTop: 18 }}>
        <Link href={'/(app)/drills' as never} asChild>
          <Pressable>
            <Text style={[TYPE.serif, { color: ACCENT, fontSize: 17 }]}>
              Browse all drills →
            </Text>
          </Pressable>
        </Link>
        <Link href={'/(app)/learn' as never} asChild>
          <Pressable style={{ marginTop: 10 }}>
            <Text style={[TYPE.serif, { color: ACCENT, fontSize: 17 }]}>
              Learn the stats →
            </Text>
          </Pressable>
        </Link>
      </View>
    </View>
  )
}

const SCRAWL =
  'M2 13 C 18 4, 30 19, 46 11 S 74 5, 90 12 S 118 18, 134 10 S 160 4, 178 12 S 206 18, 222 9 S 252 5, 268 12 S 288 15, 298 10'

// While the plan is written (10–16 s): the finding is a pencil scrawl, and the
// generator's real steps fade in under it one at a time, 1.2 s apart. No
// progress numbers: there are none to give. Reduce Motion: the steps appear
// at the same times without fading.
function PlanWait({ lines }: { lines: string[] }) {
  return (
    <View accessible accessibilityLabel="Writing your plan" accessibilityLiveRegion="polite" style={{ marginBottom: 18 }}>
      <Svg width="62%" height={22} viewBox="0 0 300 22" preserveAspectRatio="none">
        <Path d={SCRAWL} fill="none" stroke={P.graphite} strokeWidth={1.6} strokeLinecap="round" opacity={0.55} />
      </Svg>
      <View style={{ marginTop: 12, gap: 6 }}>
        {lines.map((line, i) => (
          <WaitLine key={line} text={`${line}…`} delay={i * 1200} />
        ))}
      </View>
    </View>
  )
}

function WaitLine({ text, delay }: { text: string; delay: number }) {
  const reduce = useReducedMotion()
  const shown = useSharedValue(0)
  useEffect(() => {
    shown.value = withDelay(delay, withTiming(1, { duration: reduce ? 0 : 400 }))
  }, [delay, reduce, shown])
  const style = useAnimatedStyle(() => ({ opacity: shown.value }))
  return (
    <Animated.Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: INK_DIM, fontSize: 14, lineHeight: 20 }, style]}>
      {text}
    </Animated.Text>
  )
}

// Apple 5.1.2(i): say who gets the data before the press that sends it.
function AiDisclosure({ style }: { style?: TextStyle }) {
  return (
    <Text testID="practice-ai-disclosure" maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: INK_DIM, fontSize: 12, lineHeight: 17 }, style]}>
      Claude, Anthropic’s AI, writes your plan. Generating sends it your handicap, skill, goal, how often you play,
      where you practice, strokes gained and plan note. Never your name or email.
    </Text>
  )
}

function WhyThisPlan({
  insight,
  note,
  basis,
  aiWritten,
}: {
  insight: string | null
  note: string | null
  basis: string
  aiWritten: boolean
}) {
  return (
    <View style={{ marginTop: 8, marginBottom: 24 }}>
      <SectionHead title="Why this plan" />
      {insight ? (
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serifUpright, { color: INK, fontSize: 17, lineHeight: 24, marginBottom: 8 }]}>
          {insight}
        </Text>
      ) : null}
      {note ? (
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: INK_DIM, fontSize: 14, lineHeight: 21 }]}>
          {normalizeCategoryProse(note)}
        </Text>
      ) : null}
      <Text maxFontSizeMultiplier={FONT_CAP} style={{ ...META, color: INK_MUTE, marginTop: 8 }}>
        {basis}
      </Text>
      {aiWritten ? (
        <Text testID="practice-ai-written" maxFontSizeMultiplier={FONT_CAP} style={{ ...META, color: INK_MUTE, marginTop: 4 }}>
          Claude wrote this plan from your numbers. Use your judgment.
        </Text>
      ) : null}
    </View>
  )
}

// Last week's sessions under one hairline row, closed: ticking an old plan's
// drills does nothing useful, so they are there to read, not to tick.
function PastSessions({ count, children }: { count: number; children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <View style={{ marginBottom: 22 }}>
      <PressableTouch
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => {
          if (!open) haptic('tick')
          setOpen((o) => !o)
        }}
        style={{
          minHeight: 48,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          borderTopWidth: 1,
          borderBottomWidth: open ? 0 : 1,
          borderColor: LINE,
        }}
      >
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: INK, fontSize: 15, flex: 1 }]}>
          Last week’s drills ({count})
        </Text>
        <OpenMark open={open} />
      </PressableTouch>
      {open ? <Reveal style={{ paddingTop: 14 }}>{children}</Reveal> : null}
    </View>
  )
}

// Each focus area as a diverging strokes-gained bar over the finding's window
// (DESIGN.md: hairline track, centre tick, brick left, the value in Fraunces
// italic at the end), growing from the tick 60 ms apart. With no number for
// the area yet (a starter plan), the plan's reason says why instead.
function FocusAreas({ areas, summary }: { areas: StoredFocusArea[]; summary: ReturnType<typeof homeSummary> | null }) {
  const max = barScale(summary?.maxAbs ?? 0)
  return (
    <View style={{ marginBottom: 24 }}>
      <SectionHead title="What to work on" />
      {areas.map((a, i) => {
        const sg = summary ? focusAreaSG(summary.areas, a.category) : null
        const label = CATEGORY_LABEL[a.category] ?? a.category
        return (
          <View key={`focus-${i}`} style={{ borderTopWidth: i === 0 ? 0 : 1, borderColor: LINE, paddingVertical: 10 }}>
            {sg != null ? (
              <SGBar label={label} value={sg} max={max} growDelay={120 + i * 60} />
            ) : (
              <>
                <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.bodyBold, { color: INK, fontSize: 15 }]}>
                  {label}
                </Text>
                <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: INK_DIM, fontSize: 13, lineHeight: 19, marginTop: 2 }]}>
                  {normalizeCategoryProse(a.reason)}
                </Text>
              </>
            )}
            {a.article ? (
              <Link href={{ pathname: '/(app)/learn/[article]', params: { article: a.article.slug, from: 'practice' } }} asChild>
                <PressableTouch accessibilityRole="link" hitSlop={6} style={{ marginTop: 6 }}>
                  <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.bodyBold, { color: ACCENT, fontSize: 13 }]}>
                    Read: {a.article.title}
                  </Text>
                </PressableTouch>
              </Link>
            ) : null}
          </View>
        )
      })}
    </View>
  )
}

function FeedbackSection({
  initial,
  onSave,
  aiReadsNote,
}: {
  initial: string
  /** Resolves true once saved; false (or a throw) leaves the note unsaved. */
  onSave: (feedback: string) => Promise<boolean>
  aiReadsNote: boolean
}) {
  const [value, setValue] = useState(initial)
  const [saving, setSaving] = useState(false)
  // Refs, so the save on leaving the screen reads the latest text and handler.
  const latest = useRef({ value, onSave })
  latest.current = { value, onSave }
  // What is saved, or being saved: set before the await so the timer, blur
  // and focus loss don't save the same text twice.
  const claimed = useRef(initial)
  const [savedAt, setSavedAt] = useState(0)

  const persist = useCallback(async () => {
    const { value: v, onSave: save } = latest.current
    const next = v.trim()
    const saved = claimed.current
    if (next === saved.trim()) return
    // Handed back on a failure, so the next of them tries again.
    claimed.current = next
    setSaving(true)
    let ok = false
    try {
      ok = await save(next)
    } catch {
      ok = false
    } finally {
      setSaving(false)
    }
    if (!ok) {
      if (claimed.current === next) claimed.current = saved
      return
    }
    setSavedAt(Date.now())
  }, [])

  // Saves 900 ms after typing stops, on blur, and when the screen loses focus:
  // a tab switch with the keyboard up doesn't always blur the box.
  useEffect(() => {
    const t = setTimeout(() => void persist(), 900)
    return () => clearTimeout(t)
  }, [value, persist])
  useFocusEffect(useCallback(() => () => void persist(), [persist]))

  return (
    <View style={{ marginBottom: 28 }}>
      <SectionHead title="Before next week" />
      <Text style={[TYPE.body, { color: INK_DIM, fontSize: 14, lineHeight: 20, marginBottom: 12 }]}>
        One note on how the week went: what worked, what felt off. Next week’s plan reads it.
        {aiReadsNote ? ' Claude reads this note too.' : ''}
      </Text>
      {/* Above the box: the keyboard pans the screen only as far as the box,
          so a line under it sat behind the keyboard while typing (#1698). */}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, minHeight: 20 }}>
        {saving ? (
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: INK_DIM, fontSize: 13 }]}>Saving…</Text>
        ) : savedAt ? (
          <SavedNote key={savedAt} />
        ) : (
          <View />
        )}
        <Text maxFontSizeMultiplier={FONT_CAP} style={{ ...META, fontSize: 11 }}>
          {value.length} / {FEEDBACK_MAX}
        </Text>
      </View>
      <TextInput
        value={value}
        onChangeText={setValue}
        onBlur={() => void persist()}
        maxLength={FEEDBACK_MAX}
        multiline
        textAlignVertical="top"
        placeholder="What worked, what felt off…"
        placeholderTextColor={INK_MUTE}
        style={[TYPE.body, {
          minHeight: 92,
          color: INK,
          backgroundColor: P.raised,
          borderWidth: 1,
          borderColor: INK,
          borderRadius: 3,
          padding: 12,
          fontSize: 15,
          lineHeight: 21,
        }]}
      />
    </View>
  )
}

// 'Saved' with a drawn check: fades in (150 ms) and out again after 1.8 s.
// Reduce Motion: it shows and hides without fading.
function SavedNote() {
  const reduce = useReducedMotion()
  const shown = useSharedValue(reduce ? 1 : 0)
  useEffect(() => {
    const fade = (to: number) => (reduce ? to : withTiming(to, { duration: 150 }))
    shown.value = fade(1)
    const t = setTimeout(() => (shown.value = fade(0)), 1800)
    return () => clearTimeout(t)
  }, [reduce, shown])
  const style = useAnimatedStyle(() => ({ opacity: shown.value }))
  return (
    <Animated.View accessibilityLiveRegion="polite" style={[{ flexDirection: 'row', alignItems: 'center', gap: 5 }, style]}>
      <DrawnCheck color={INK_DIM} />
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: INK_DIM, fontSize: 13 }]}>Saved</Text>
    </Animated.View>
  )
}
