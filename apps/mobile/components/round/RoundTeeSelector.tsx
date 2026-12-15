import { useEffect, useState, type ReactNode } from 'react'
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'
import { Alert, Text, TextInput, View } from 'react-native'
import { getCourseTees, updateRound, upsertCourseTees } from '@oga/supabase'
import type { Database } from '@oga/supabase'
import { supabase } from '../../lib/supabase'
import { TYPE } from '../../lib/typography'
import { haptic } from '../../lib/haptics'
import { Key, KeyText } from '../paper/Paper'
import { PaperTile, SectionHead } from '../paper/Section'
import { FONT_CAP, P, R } from '../paper/tokens'

type CourseTeeRow = Database['public']['Tables']['course_tees']['Row']

const META: import('react-native').TextStyle = { ...TYPE.body, color: P.inkDim, fontSize: 12 }

// Presentational tee picker: lists a course's tees and lets the player add
// one (rating/slope/yards). Selection is reported via `onSelect` — it does
// NOT persist anything to a round, so it works both before a round exists
// (round/new.tsx setup step) and against an existing round (the scorecard
// wrapper below). Adding a tee creates a course-level `course_tees` row and
// immediately selects it. `busy` lets a caller disable the list while it
// persists the selection elsewhere.
export function TeePicker({
  courseId,
  selectedTeeId,
  onSelect,
  busy = false,
}: {
  courseId: string
  selectedTeeId: string | null
  onSelect: (tee: { id: string; tee_color: string }) => void
  busy?: boolean
}) {
  const [tees, setTees] = useState<CourseTeeRow[]>([])
  const [loading, setLoading] = useState(true)
  const [adding, setAdding] = useState(false)
  const [addBusy, setAddBusy] = useState(false)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const { data } = await getCourseTees(supabase, courseId)
        if (active) {
          setTees(data ?? [])
          setLoading(false)
        }
      } catch {
        // Network failure: drop to an empty list rather than stranding the
        // component on "Loading tees…" with an unhandled rejection.
        if (active) {
          setTees([])
          setLoading(false)
        }
      }
    })()
    return () => {
      active = false
    }
  }, [courseId])

  async function addTee(vals: {
    color: string
    rating: number | null
    slope: number | null
    yards: number | null
  }) {
    setAddBusy(true)
    try {
      const { data, error } = await upsertCourseTees(supabase, [
        {
          course_id: courseId,
          tee_color: vals.color.toLowerCase(),
          course_rating: vals.rating,
          slope_rating: vals.slope,
          total_yards: vals.yards,
        },
      ])
      if (error) throw error
      const created = (data ?? [])[0] as CourseTeeRow | undefined
      if (!created) throw new Error('Tee not created')
      setTees((prev) => {
        const without = prev.filter((t) => t.id !== created.id)
        return [...without, created]
      })
      setAdding(false)
      onSelect({ id: created.id, tee_color: created.tee_color })
    } catch (e) {
      Alert.alert('Could not add tee', (e as Error).message)
    } finally {
      setAddBusy(false)
    }
  }

  const disabled = busy || addBusy

  if (loading) {
    return (
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 13 }]}>Loading tees…</Text>
    )
  }

  return (
    <View style={{ gap: 8 }}>
      {tees.map((t) => {
        const active = selectedTeeId === t.id
        const hasRating = t.course_rating != null && t.slope_rating != null
        const rating = hasRating ? `${t.course_rating?.toFixed(1)} / ${t.slope_rating}` : 'No rating'
        return (
          <Key
            key={t.id}
            accessibilityLabel={`${t.tee_color} tee, ${rating}`}
            latched={active}
            pressHaptic={false}
            onPress={() => {
              haptic('toggleOn')
              onSelect({ id: t.id, tee_color: t.tee_color })
            }}
            disabled={disabled}
            faceStyle={{
              flexDirection: 'row',
              alignItems: 'baseline',
              justifyContent: 'space-between',
              paddingVertical: 12,
              paddingHorizontal: 14,
            }}
          >
            <Text
              maxFontSizeMultiplier={FONT_CAP}
              style={[active ? TYPE.bodyBold : TYPE.body, {
                color: disabled ? P.ink35 : P.ink,
                fontSize: 15,
                textTransform: 'capitalize',
              }]}
            >
              {t.tee_color}
            </Text>
            <Text maxFontSizeMultiplier={FONT_CAP} style={{ ...META, color: disabled ? P.ink35 : P.inkDim }}>
              {rating}
            </Text>
          </Key>
        )
      })}

      {adding ? (
        <AddTeeForm busy={addBusy} onCancel={() => setAdding(false)} onSubmit={addTee} />
      ) : (
        <Key
          accessibilityLabel="Add tee"
          onPress={() => setAdding(true)}
          disabled={disabled}
          faceStyle={{ minHeight: 44 }}
        >
          <KeyText size={13} disabled={disabled}>+ Add tee</KeyText>
        </Key>
      )}
    </View>
  )
}

// Scorecard wrapper: a labelled section that persists the picked tee onto
// the round (course_tee_id + tee_color) so the finalize pass can compute a
// WHS score differential. A tee with course rating + slope is the one input
// the crawler can't supply, so the player records it here.
// With a tee chosen it is one row (#1716): "Tee played  White · 71.5 / 132 ·
// differential +14.1", and Change opens the picker (height, 220 ms out-quad;
// Reduce Motion: instant). The caption shows only when the tee has no rating.
export function RoundTeeSelector({
  courseId,
  roundId,
  userId,
  currentTeeId,
  tee,
  differential,
  onChange,
}: {
  courseId: string
  roundId: string
  userId: string
  currentTeeId: string | null
  /** The played tee as resolved for the round (id, then colour). */
  tee: CourseTeeRow | null
  /** rounds.score_differential, as last worked out. */
  differential: number | null
  onChange: (tee: { id: string; color: string }) => void
}) {
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  // A new tee's differential is worked out at the next Update strokes gained.
  const [changed, setChanged] = useState(false)

  async function persist(next: { id: string; tee_color: string }) {
    setBusy(true)
    try {
      const { error } = await updateRound(
        supabase,
        roundId,
        { course_tee_id: next.id, tee_color: next.tee_color },
        userId,
      )
      if (error) throw error
      onChange({ id: next.id, color: next.tee_color })
      if (next.id !== tee?.id) setChanged(true)
      setOpen(false)
    } catch (e) {
      Alert.alert('Could not set tee', (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const rated = tee?.course_rating != null && tee.slope_rating != null
  const diff = changed
    ? 'differential at the next update'
    : differential != null
      ? `differential ${differential >= 0 ? '+' : ''}${differential.toFixed(1)}`
      : null
  const values = tee
    ? [cap(tee.tee_color), rated ? `${tee.course_rating!.toFixed(1)} / ${tee.slope_rating}` : 'no rating', diff].filter(Boolean).join(' · ')
    : null

  return (
    <View style={{ marginTop: 8, borderTopWidth: 1, borderColor: P.ink, paddingTop: 10 }}>
      {tee ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: open ? 12 : 0 }}>
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { flex: 1, fontSize: 13, lineHeight: 20, color: P.ink }]}>
            {'Tee played  '}
            <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { fontSize: 16 }]}>{values}</Text>
          </Text>
          <Key
            accessibilityLabel={open ? 'Close the tee list' : 'Change the tee played'}
            latched={open}
            onPress={() => setOpen((o) => !o)}
            faceStyle={{ minHeight: 40, paddingHorizontal: 12 }}
          >
            <KeyText size={13}>Change</KeyText>
          </Key>
        </View>
      ) : (
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { fontSize: 20, lineHeight: 26, color: P.ink, marginBottom: 4 }]}>Tee played</Text>
      )}
      {(!tee || !rated) && (
        <Text maxFontSizeMultiplier={FONT_CAP} style={{ ...META, marginTop: tee ? 6 : 0, marginBottom: tee && !open ? 0 : 12 }}>
          Add the tee's rating and slope to get a handicap differential.
        </Text>
      )}
      <Expand open={open || !tee}>
        <TeePicker
          courseId={courseId}
          selectedTeeId={currentTeeId}
          onSelect={persist}
          busy={busy}
        />
      </Expand>
    </View>
  )
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

// Opens to its content's height (220 ms, out-quad); Reduce Motion: instant.
// Closed, it is hidden from screen readers too.
// The worklet reads only shared values and always returns a height: Reanimated
// applies just the keys an animated style returns, so a `{}` never undid the
// `height: 0` the closed box mounted with, and a height held in React state
// reached the worklet only through a re-created mapper. The content sits
// absolutely inside the clip, so the folded box can't squeeze its measure; a
// 0 measure (empty content) keeps the last height.
export function Expand({ open, children }: { open: boolean; children: ReactNode }) {
  const reduce = useReducedMotion()
  const h = useSharedValue(0)
  const p = useSharedValue(open ? 1 : 0)
  useEffect(() => {
    p.value = reduce ? (open ? 1 : 0) : withTiming(open ? 1 : 0, { duration: 220, easing: Easing.out(Easing.quad) })
  }, [open, reduce, p])
  const style = useAnimatedStyle(() => ({ height: h.value * p.value }))
  return (
    <Animated.View
      style={[{ overflow: 'hidden' }, style]}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
      accessibilityElementsHidden={!open}
    >
      <View
        style={{ position: 'absolute', top: 0, left: 0, right: 0 }}
        onLayout={(e) => {
          const next = e.nativeEvent.layout.height
          if (next > 0) h.value = next
        }}
      >
        {children}
      </View>
    </Animated.View>
  )
}

function AddTeeForm({
  busy,
  onCancel,
  onSubmit,
}: {
  busy: boolean
  onCancel: () => void
  onSubmit: (vals: {
    color: string
    rating: number | null
    slope: number | null
    yards: number | null
  }) => void
}) {
  const [color, setColor] = useState('white')
  const [rating, setRating] = useState('')
  const [slope, setSlope] = useState('')
  const [yards, setYards] = useState('')

  // Postgres numeric accepts 'NaN'; filter to finite to avoid poisoning the
  // differential math (mirrors the bag form's parseNumOrNull).
  function num(s: string): number | null {
    if (!s.trim()) return null
    const n = Number(s)
    return Number.isFinite(n) ? n : null
  }

  return (
    <PaperTile innerStyle={{ gap: 10 }}>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 18, lineHeight: 23 }]}>
        Add tee
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <TeeField label="Color" value={color} onChangeText={setColor} width="100%" autoCapitalize="none" />
        <TeeField label="Rating" value={rating} onChangeText={setRating} placeholder="71.2" keyboardType="decimal-pad" width="31%" />
        <TeeField label="Slope" value={slope} onChangeText={setSlope} placeholder="124" keyboardType="number-pad" width="31%" />
        <TeeField label="Yards" value={yards} onChangeText={setYards} placeholder="6450" keyboardType="number-pad" width="31%" />
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
        <Key accessibilityLabel="Cancel" onPress={onCancel} faceStyle={{ minHeight: 40, paddingHorizontal: 14 }}>
          <KeyText size={13}>Cancel</KeyText>
        </Key>
        <Key
          tone="primary"
          accessibilityLabel={busy ? 'Saving…' : 'Add tee'}
          onPress={() =>
            color.trim() &&
            onSubmit({ color, rating: num(rating), slope: num(slope), yards: num(yards) })
          }
          disabled={busy || !color.trim()}
          faceStyle={{ minHeight: 40, paddingHorizontal: 16 }}
        >
          <KeyText tone="primary" bold size={13} disabled={busy || !color.trim()}>
            {busy ? 'Saving…' : 'Add tee'}
          </KeyText>
        </Key>
      </View>
    </PaperTile>
  )
}

function TeeField({
  label,
  width,
  ...input
}: {
  label: string
  width: import('react-native').DimensionValue
} & React.ComponentProps<typeof TextInput>) {
  return (
    <View style={{ width, gap: 4 }}>
      <Text maxFontSizeMultiplier={FONT_CAP} style={META}>{label}</Text>
      <TextInput
        {...input}
        maxFontSizeMultiplier={FONT_CAP}
        placeholderTextColor={P.ink45}
        style={[TYPE.body, {
          backgroundColor: P.raised,
          borderWidth: 1,
          borderColor: P.ink,
          borderRadius: R,
          paddingHorizontal: 10,
          paddingVertical: 8,
          fontSize: 14,
          color: P.ink,
        }]}
      />
    </View>
  )
}
