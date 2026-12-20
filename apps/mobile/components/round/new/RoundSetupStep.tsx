import { useEffect, useRef, useState } from 'react'
import { Keyboard, Platform, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native'
import { PressableTouch } from '../../ui/PressableTouch'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import {
  CAPTURE_MODES,
  CAPTURE_MODE_LABELS,
  HOLE_COUNT_KEYS,
  MAX_ROUND_HOLES,
  calendarMonthCells,
  formatPlayedDate,
  guessHoleCount,
  isFinishedRound,
  isRoundHoleCount,
  parseLocalDate,
  todayLocalDate,
  type CaptureMode,
} from '@oga/core'
import { getCourseTees } from '@oga/supabase'
import { supabase } from '../../../lib/supabase'
import { TYPE } from '../../../lib/typography'
import { getCached } from '../../../lib/screenCache'
import { TeePicker } from '../RoundTeeSelector'
import { COURSE_STIMP_CAPTION, COURSE_STIMP_LABEL, STIMP_DEFAULT } from '@oga/core'
import { StimpInput } from '../StimpField'
import { Key, KeyText } from '../../paper/Paper'
import { SectionHead } from '../../paper/Section'
import { FONT_CAP, P } from '../../paper/tokens'
import { META, inputStyle } from './styles'

// Setup step shown after a course is resolved but before the round is
// created — mirrors web's NewRoundPage where the tee is an up-front field.
// Tee is optional so it never blocks pace of play; "Start round" works with
// no tee picked, and the scorecard can still set it later.
export function RoundSetupStep({
  courseId,
  courseName,
  mode,
  initialCapture,
  busy,
  onBack,
  onStart,
}: {
  courseId: string
  courseName: string
  mode: 'live' | 'past'
  /** Set by the Patterns preview's "Track shot patterns" button (#1076). */
  initialCapture?: CaptureMode
  busy: boolean
  onBack: () => void
  onStart: (
    courseTeeId: string | null,
    teeColor: string | null,
    captureMode: CaptureMode,
    holeCount: number,
    greenStimp: number | null,
    playedAt: string,
  ) => void
}) {
  const insets = useSafeAreaInsets()
  const [teeId, setTeeId] = useState<string | null>(null)
  const [teeColor, setTeeColor] = useState<string | null>(null)
  // Optional (#1873); null until the player changes the prefilled 10.
  const [greenStimp, setGreenStimp] = useState<number | null>(null)
  // The day played (#1912); a live round is today.
  const [playedAt, setPlayedAt] = useState(todayLocalDate)
  // Android pans the whole window to show a focused box the keyboard would
  // cover, which pushed this header under the status bar (#1915). So the
  // stimp box is scrolled up clear of the keyboard as it's touched: the touch
  // comes before the focus, so the window has nothing left to pan. The bottom
  // room lets the scroll go that far; it goes when the box lets go of focus.
  const scrollRef = useRef<ScrollView>(null)
  const stimpY = useRef(0)
  const [lifts, setLifts] = useState(0)
  const [lifted, setLifted] = useState(false)
  const { height: windowHeight } = useWindowDimensions()
  useEffect(() => {
    if (lifts === 0) return
    const f = requestAnimationFrame(() => scrollRef.current?.scrollTo({ y: stimpY.current, animated: false }))
    return () => cancelAnimationFrame(f)
  }, [lifts])
  // #1054: a player's first live round opens on "Just track my round" (live
  // shot tracking was what made new players quit early), and the round after
  // their first finished one nudges toward shot patterns. Read from Home's
  // cached recent rounds — Home is the only way here — rather than a new
  // query. No cache (Home's fetch failed or hasn't landed) = old default.
  const [finishedRounds] = useState(() =>
    getCached<{ completed_at: string | null; total_score: number | null }[]>('home:rounds')
      ?.filter(isFinishedRound).length,
  )
  const [captureMode, setCaptureMode] = useState<CaptureMode>(
    initialCapture ?? (finishedRounds === 0 ? 'just_track' : 'track_patterns'),
  )

  // The round stores how many holes it plays (#727), as on web: the row
  // starts on a guess from the holes on file and the tee's par, and the
  // player can change it. Other opens a field for any count from 1 to 18.
  const [course, setCourse] = useState<{ holeNumbers: number[]; tees: { id: string; par: number | null }[] } | null>(null)
  const [holeChoice, setHoleChoice] = useState<number | null>(null)
  const [otherHoles, setOtherHoles] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const [h, t] = await Promise.all([
          // Repeats of the front nine (#1326) aren't the course's own holes.
          supabase.from('holes').select('number').eq('course_id', courseId).is('loop_of', null),
          getCourseTees(supabase, courseId),
        ])
        if (active) setCourse({ holeNumbers: (h.data ?? []).map((r) => r.number), tees: t.data ?? [] })
      } catch {
        // Offline: start from the no-data guess rather than block the round.
        if (active) setCourse({ holeNumbers: [], tees: [] })
      }
    })()
    return () => {
      active = false
    }
  }, [courseId])
  const teePar = course ? (course.tees.find((t) => t.id === teeId) ?? course.tees[0])?.par : null
  const guessedHoles = guessHoleCount(teePar, course?.holeNumbers ?? [])
  const holeCount = otherHoles != null ? Number(otherHoles) : (holeChoice ?? guessedHoles)
  const onKey = otherHoles == null && (HOLE_COUNT_KEYS as readonly number[]).includes(holeCount)
  const holesValid = otherHoles == null || (otherHoles !== '' && isRoundHoleCount(holeCount))
  const startDisabled = busy || !course || !holesValid

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: P.chrome,
        paddingTop: insets.top + 14,
        paddingHorizontal: 18,
      }}
    >
      <Text maxFontSizeMultiplier={FONT_CAP} style={{ ...META, marginBottom: 6 }}>
        {mode === 'past' ? 'Log past round' : 'Start live round'}
      </Text>
      <Text
        maxFontSizeMultiplier={FONT_CAP}
        style={[TYPE.serif, {
          color: P.ink,
          fontSize: 28,
          marginBottom: 18,
        }]}
      >
        {courseName}
      </Text>

      <View style={{ flex: 1 }}>
      <ScrollView ref={scrollRef} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: lifted ? windowHeight / 2 : 18 }}>
        {mode === 'live' && (
          <View style={{ marginBottom: 22 }}>
            <SectionHead title="How do you want to track it?" />
            {CAPTURE_MODES.map((cm) => {
              const active = captureMode === cm
              return (
                <Key
                  key={cm}
                  accessibilityLabel={CAPTURE_MODE_LABELS[cm].title}
                  latched={active}
                  onPress={() => {
                    // The number pads here have no return key on iPhone, and
                    // a handled tap doesn't close them (#1953, as #1421).
                    Keyboard.dismiss()
                    setCaptureMode(cm)
                  }}
                  style={{ marginBottom: 8 }}
                  faceStyle={{ alignItems: 'stretch', padding: 14 }}
                >
                  <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.bodyBold, { color: P.ink, fontSize: 15, marginBottom: 2 }]}>
                    {CAPTURE_MODE_LABELS[cm].title}
                  </Text>
                  <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12 }]}>
                    {CAPTURE_MODE_LABELS[cm].subtitle}
                  </Text>
                  {cm === 'track_patterns' && finishedRounds === 1 && (
                    <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.bodyItalic, { color: P.forest, fontSize: 12, marginTop: 6 }]}>
                      One round in. This is a good one to start your shot patterns.
                    </Text>
                  )}
                </Key>
              )
            })}
          </View>
        )}

        {mode === 'past' && <PlayedDateField value={playedAt} onChange={setPlayedAt} disabled={busy} />}

        <SectionHead title="Holes" />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 22 }}>
          {HOLE_COUNT_KEYS.map((n) => (
            <Key
              key={n}
              accessibilityLabel={`${n} holes`}
              latched={onKey && holeCount === n}
              disabled={!course}
              onPress={() => {
                Keyboard.dismiss()
                setOtherHoles(null)
                setHoleChoice(n)
              }}
              faceStyle={{ minHeight: 44, minWidth: 48, paddingHorizontal: 12 }}
            >
              <KeyText size={14} bold={onKey && holeCount === n} disabled={!course}>
                {n}
              </KeyText>
            </Key>
          ))}
          <Key
            accessibilityLabel="Other number of holes"
            latched={!onKey}
            disabled={!course}
            onPress={() => setOtherHoles((t) => t ?? '')}
            faceStyle={{ minHeight: 44, paddingHorizontal: 14 }}
          >
            <KeyText size={14} bold={!onKey} disabled={!course}>
              Other
            </KeyText>
          </Key>
          {otherHoles != null && (
            <TextInput
              value={otherHoles}
              onChangeText={(t) => setOtherHoles(t.replace(/[^0-9]/g, '').slice(0, 2))}
              keyboardType="number-pad"
              autoFocus
              accessibilityLabel="Number of holes"
              placeholder={`1–${MAX_ROUND_HOLES}`}
              placeholderTextColor={P.inkDim}
              maxFontSizeMultiplier={FONT_CAP}
              style={[inputStyle, { width: 72, minHeight: 44, paddingVertical: 8, textAlign: 'center' }]}
            />
          )}
        </View>
        {!holesValid && (
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12, marginTop: -14, marginBottom: 18 }]}>
            A whole number from 1 to {MAX_ROUND_HOLES}.
          </Text>
        )}

        <View onLayout={(e) => (stimpY.current = e.nativeEvent.layout.y)}>
          <SectionHead title="Course stimp" />
        </View>
        <View style={{ marginBottom: 22 }}>
          {/* Untouched or out of range, the round starts without one. */}
          <StimpInput
            accessibilityLabel={COURSE_STIMP_LABEL}
            caption={COURSE_STIMP_CAPTION}
            stored={null}
            prefill={STIMP_DEFAULT}
            onChange={(v) => setGreenStimp(v ?? null)}
            editable={!busy}
            // Once per focus: a tap's touch already scrolled, so its focus doesn't again.
            onFocusStart={Platform.OS === 'android' ? () => {
              if (lifted) return
              setLifted(true)
              setLifts((n) => n + 1)
            } : undefined}
            onFocusEnd={() => setLifted(false)}
          />
        </View>

        <SectionHead title="Tee played" style={{ marginBottom: 4 }} />
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12, marginBottom: 12 }]}>
          Optional — add the tee's rating and slope for a handicap differential.
          You can set it later from the scorecard.
        </Text>

        <TeePicker
          courseId={courseId}
          selectedTeeId={teeId}
          onSelect={(t) => {
            setTeeId(t.id)
            setTeeColor(t.tee_color)
          }}
          busy={busy}
        />
      </ScrollView>
      {/* LIV-16: the last 24 dp fade into the paper, so a tee cut by the
          footer reads as "more below", not a layout bug. */}
      <Svg pointerEvents="none" width="100%" height={24} style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
        <Defs>
          <LinearGradient id="teeFade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={P.chrome} stopOpacity={0} />
            <Stop offset="1" stopColor={P.chrome} stopOpacity={1} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="24" fill="url(#teeFade)" />
      </Svg>
      </View>

      <View
        style={{
          flexDirection: 'row',
          gap: 10,
          paddingVertical: 14,
          paddingBottom: insets.bottom + 14,
          borderTopWidth: 1,
          borderColor: P.ink,
          marginHorizontal: -18,
          paddingHorizontal: 18,
        }}
      >
        <Key accessibilityLabel="Back" onPress={onBack} disabled={busy} style={{ flex: 1 }} faceStyle={{ minHeight: 48 }}>
          <KeyText size={13} disabled={busy}>Back</KeyText>
        </Key>
        <Key
          tone="primary"
          accessibilityLabel={busy ? 'Starting…' : mode === 'past' ? 'Log round →' : 'Start round →'}
          onPress={() => onStart(teeId, teeColor, captureMode, holeCount, greenStimp, mode === 'past' ? playedAt : todayLocalDate())}
          disabled={startDisabled}
          style={{ flex: 2 }}
          faceStyle={{ minHeight: 48 }}
        >
          <KeyText tone="primary" bold disabled={startDisabled}>
            {busy ? 'Starting…' : mode === 'past' ? 'Log round →' : 'Start round →'}
          </KeyText>
        </Key>
      </View>
    </View>
  )
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

// The day the round was played (#1912), as web's Date field: today to start,
// never a future day. A calendar in JS, so it needs no native date picker.
function PlayedDateField({ value, onChange, disabled }: { value: string; onChange: (date: string) => void; disabled: boolean }) {
  const [open, setOpen] = useState(false)
  const today = todayLocalDate()
  const [month, setMonth] = useState(() => {
    const d = parseLocalDate(value)
    return { y: d.getFullYear(), m: d.getMonth() }
  })
  const shown = `${month.y}-${String(month.m + 1).padStart(2, '0')}`
  const atThisMonth = shown >= today.slice(0, 7)
  const shift = (n: number) =>
    setMonth(({ y, m }) => {
      const d = new Date(y, m + n, 1)
      return { y: d.getFullYear(), m: d.getMonth() }
    })
  const cells = calendarMonthCells(month.y, month.m)
  while (cells.length % 7) cells.push(null)
  const weeks = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7))
  const label = formatPlayedDate(value, 'header')

  return (
    <View style={{ marginBottom: 22 }}>
      <SectionHead title="Date" />
      <Key
        accessibilityLabel={`Date played, ${label}`}
        accessibilityHint={open ? 'Closes the calendar' : 'Opens a calendar'}
        latched={open}
        disabled={disabled}
        onPress={() => setOpen((o) => !o)}
        style={{ alignSelf: 'flex-start' }}
        faceStyle={{ minHeight: 44, paddingHorizontal: 14 }}
      >
        <KeyText size={15} bold disabled={disabled}>
          {value === today ? `Today, ${label}` : label}
        </KeyText>
      </Key>
      {open && (
        <View style={{ marginTop: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <MonthKey label="Previous month" glyph="‹" onPress={() => shift(-1)} />
            <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { flex: 1, textAlign: 'center', color: P.ink, fontSize: 17 }]}>
              {MONTH_NAMES[month.m]} {month.y}
            </Text>
            <MonthKey label="Next month" glyph="›" disabled={atThisMonth} onPress={() => shift(1)} />
          </View>
          <View style={{ flexDirection: 'row', marginTop: 8 }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
            {WEEKDAYS.map((d, i) => (
              <Text key={i} maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { flex: 1, textAlign: 'center', color: P.inkDim, fontSize: 12 }]}>
                {d}
              </Text>
            ))}
          </View>
          {weeks.map((week, w) => (
            <View key={w} style={{ flexDirection: 'row' }}>
              {week.map((day, i) => {
                if (!day) return <View key={i} style={{ flex: 1 }} />
                const future = day > today
                const picked = day === value
                return (
                  <PressableTouch
                    key={day}
                    accessibilityRole="button"
                    accessibilityLabel={formatPlayedDate(day, 'header')}
                    accessibilityState={{ selected: picked, disabled: future }}
                    disabled={future || disabled}
                    onPress={() => {
                      onChange(day)
                      setOpen(false)
                    }}
                    style={{ flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 3, backgroundColor: picked ? P.forest : undefined }}
                  >
                    <Text
                      maxFontSizeMultiplier={FONT_CAP}
                      style={[TYPE.serif, {
                        fontSize: 15,
                        color: picked ? P.chrome : future ? P.ink35 : P.ink,
                        textDecorationLine: day === today && !picked ? 'underline' : 'none',
                      }]}
                    >
                      {Number(day.slice(8))}
                    </Text>
                  </PressableTouch>
                )
              })}
            </View>
          ))}
        </View>
      )}
    </View>
  )
}

function MonthKey({ label, glyph, disabled, onPress }: { label: string; glyph: string; disabled?: boolean; onPress: () => void }) {
  return (
    <Key accessibilityLabel={label} disabled={disabled} onPress={onPress} faceStyle={{ width: 44, minHeight: 44 }}>
      <KeyText size={18} disabled={disabled}>{glyph}</KeyText>
    </Key>
  )
}
