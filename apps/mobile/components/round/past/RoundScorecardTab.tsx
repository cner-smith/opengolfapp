import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming } from 'react-native-reanimated'
import { Alert, ScrollView, Text, TextInput, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  cardWriteUp,
  finishedRecently,
  formatHandicapIndex,
  formatSG,
  formatToPar,
  inferHoleStats,
  personalBest,
  roundBestWorst,
  roundFocusHeadline,
  roundHighlight,
  roundSignOff,
  pencilLine,
  readScoreEntry,
  belowShotsMessage,
  scoredTotals,
  strokesInWords,
  type HoleResult,
  type ResolvedHole,
  type RoundFocus,
  type ScoredTotals,
} from '@oga/core'
import type { Database } from '@oga/supabase'
import { TYPE } from '../../../lib/typography'
import { haptic } from '../../../lib/haptics'
import { HardShadow, Key, KeyText } from '../../paper/Paper'
import { GolfMark, PencilDash, PencilTick } from '../../paper/GolfMark'
import { Icon } from '../../paper/icons'
import { FONT_CAP, P } from '../../paper/tokens'
import { CoachClip, CoachTarget } from '../../help/CoachMarks'
import { useCountUp } from '../../../hooks/useCountUp'
import { getCached } from '../../../lib/screenCache'
import { PencilDraw } from '../../paper/PencilDraw'
import { Expand } from '../RoundTeeSelector'

type RoundRow = Database['public']['Tables']['rounds']['Row']
type HoleRow = Database['public']['Tables']['holes']['Row']
type HoleScoreRow = Database['public']['Tables']['hole_scores']['Row']
type ShotRow = Database['public']['Tables']['shots']['Row']
type DrillRow = Database['public']['Tables']['drills']['Row']

// Past-round Scorecard tab (#611 §19.7), split out of the route screen to keep
// it under the 1000-line limit: totals with a hero-size score, the SG rows,
// the focus lede + drills, and the editable hole table ("Your card").

const sg = (n: number) => formatSG(n)

// Narrow enough that the Shots key ('+ Add shots', '3 shots ›') keeps one
// line on a 360 dp phone (#1706); putts stays 44 for its tap target.
const COL = { hole: 28, par: 28, score: 50, putts: 44, fwy: 32, green: 40 }

export function RoundScorecardTab({
  round,
  courseName,
  holes,
  scoresByHoleId,
  shotCountByHoleScoreId,
  shotsByHoleScoreId,
  shotsReady,
  resolvedHoleByNumber,
  totals,
  handicap,
  bestOf,
  focus,
  drills,
  onCommit,
  onOpenShots,
  banner,
  sgUpdatedAt,
  children,
}: {
  round: RoundRow
  /** For the sign-off: "Signed for 72 at Lake Hefner North." */
  courseName: string
  /** Sorted by hole number. */
  holes: HoleRow[]
  scoresByHoleId: Map<string, HoleScoreRow>
  shotCountByHoleScoreId: Map<string, number>
  shotsByHoleScoreId: Map<string, ShotRow[]>
  /** The shots have loaded: until then a hole's count isn't known. */
  shotsReady: boolean
  /** Par for the tee played with the round's override folded in (resolveHole). */
  resolvedHoleByNumber: Map<number, ResolvedHole>
  /** scoredTotals over the round's holes. */
  totals: ScoredTotals
  /** The player's handicap index, for the "vs a N handicap" caption. */
  handicap: number | null
  /** Set when this is the best whole round of the player's last `bestOf`. */
  bestOf?: number
  focus: RoundFocus | null
  /** null while the drills load. */
  drills: DrillRow[] | null
  /** Resolves true once the hole score is saved. */
  onCommit: (holeId: string, patch: { score?: number; putts?: number | null }) => Promise<boolean>
  onOpenShots: (hole: HoleRow) => void
  /** Under the totals: the greens to fix (#1504). */
  banner?: ReactNode
  /** Bumped when strokes gained is updated: back to the top to watch it move (#1703). */
  sgUpdatedAt: number
  /** Tee selector + Save SG + Delete, below the card. */
  children: ReactNode
}) {
  // Edge-to-edge: the system nav bar sits over the end of the scroll.
  const insets = useSafeAreaInsets()
  const scored: HoleResult[] = []
  for (const h of holes) {
    const score = scoresByHoleId.get(h.id)?.score ?? 0
    if (score > 0) scored.push({ number: h.number, score, par: resolvedHoleByNumber.get(h.number)?.par ?? h.par })
  }
  const bestWorst = roundBestWorst(scored)
  // Strokes gained updated: scroll up so the figures are seen moving from the
  // old values to the new (#1703). Reduce Motion: a jump.
  const reduce = useReducedMotion()
  const scroll = useRef<ScrollView>(null)
  const scrolledFor = useRef(sgUpdatedAt)
  useEffect(() => {
    if (sgUpdatedAt === scrolledFor.current) return
    scrolledFor.current = sgUpdatedAt
    scroll.current?.scrollTo({ y: 0, animated: !reduce })
  }, [sgUpdatedAt, reduce])
  const sgTotal = useCountUp(round.sg_total, { duration: 420, onceKey: `round-${round.id}-sg_total` })
  // The end of a round, once (#1655, #1705): the card is signed for, and its
  // best fact goes under the hero.
  const beat = useFinishBeat(round.id, round.completed_at)
  // The total counts up from 0 on the round's first view this session.
  const shownScore = useCountUp(totals.holesPlayed === 0 ? null : totals.score, { onceKey: `round-${round.id}-score` })
  const highlight = beat
    ? roundHighlight({
        personal:
          totals.holesPlayed === holes.length
            ? personalBest(getCached<Parameters<typeof personalBest>[0]>('roundsList') ?? getCached('home:rounds') ?? [], {
                id: round.id,
                courseId: round.course_id,
                score: totals.score,
                length: holes.length,
              })
            : null,
        length: holes.length,
        holes: scored,
      })
    : null
  // The card writes itself up when it scrolls into view (#1705).
  const [viewH, setViewH] = useState(0)
  const [cardY, setCardY] = useState<number | null>(null)
  const [cardSeen, setCardSeen] = useState(false)
  const seeCard = (y: number, h = viewH) => {
    if (!cardSeen && cardY != null && h > 0 && y + h - 60 > cardY) setCardSeen(true)
  }
  useEffect(() => seeCard(0), [cardY, viewH]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    // Tips skip what's scrolled out of this view (under the round header).
    <CoachClip style={{ flex: 1 }}>
    <ScrollView
      ref={scroll}
      // iOS: scroll a focused score or Course stimp above the keyboard (Android pans).
      automaticallyAdjustKeyboardInsets
      onLayout={(e) => setViewH(e.nativeEvent.layout.height)}
      onScroll={(e: NativeSyntheticEvent<NativeScrollEvent>) => seeCard(e.nativeEvent.contentOffset.y)}
      scrollEventThrottle={64}
      contentContainerStyle={{ paddingHorizontal: 22, paddingTop: 18, paddingBottom: 40 + insets.bottom }}>
      {/* Totals: the score at hero size, to-par beside it, SG on the right. */}
      <CoachTarget id="past.totals">
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', marginBottom: 18 }}>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { fontSize: 54, lineHeight: 62, letterSpacing: -1.5, color: totals.holesPlayed === 0 ? P.ink35 : P.ink }]}>
          {totals.holesPlayed === 0 || shownScore == null ? '—' : Math.round(shownScore)}
        </Text>
        <View style={{ flex: 1, paddingLeft: 10, paddingBottom: 8 }}>
          {bestOf != null && <BestStamp of={bestOf} />}
          {totals.holesPlayed > 0 && (
            <FadeInAt at={beat ? 600 : null}>
              <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { fontSize: 22, lineHeight: 26, color: P.ink }]}>{formatToPar(totals.toPar)}</Text>
              <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { fontSize: 12, color: P.ink }]}>to par · {totals.par}</Text>
            </FadeInAt>
          )}
        </View>
        <View style={{ alignItems: 'flex-end', paddingBottom: 8 }}>
          <Text maxFontSizeMultiplier={FONT_CAP}
            style={[
              TYPE.serif,
              {
                fontSize: 22,
                lineHeight: 26,
                color: round.sg_total == null ? P.ink35 : round.sg_total < 0 ? P.neg : P.ink,
              },
            ]}
          >
            {round.sg_total == null || sgTotal == null ? '—' : sg(sgTotal)}
          </Text>
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { fontSize: 12, lineHeight: 15, color: P.ink, textAlign: 'right' }]}>
            strokes gained{handicap != null ? `\nvs a ${formatHandicapIndex(handicap)} handicap` : ''}
          </Text>
        </View>
      </View>

      {beat && totals.holesPlayed > 0 && <SignOff text={roundSignOff(totals.score, courseName)} />}
      {highlight && <Highlight text={highlight.text} underline={highlight.best} />}

      {/* The web's best / worst line, from the same core pick (#1701). */}
      {bestWorst && (
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serifUpright, { fontSize: 17, lineHeight: 25, color: P.ink, marginBottom: 18 }]}>
          <Text style={TYPE.serif}>Hole {bestWorst.best.number}</Text> was your best ({formatToPar(bestWorst.best.toPar)});{' '}
          {bestWorst.worst.toPar > 0 ? (
            <>
              <Text style={TYPE.serif}>hole {bestWorst.worst.number}</Text> cost you {strokesInWords(bestWorst.worst.toPar)}.
            </>
          ) : (
            'nothing went over par.'
          )}
        </Text>
      )}

      <SGBars round={round} updatedAt={sgUpdatedAt} />
      </CoachTarget>

      {banner}

      {focus && <RoundNudge focus={focus} picks={drills} />}

      <HoleTable
        roundId={round.id}
        writeUpGo={cardSeen}
        onLayoutY={setCardY}
        holes={holes}
        scoresByHoleId={scoresByHoleId}
        resolvedHoleByNumber={resolvedHoleByNumber}
        shotCountByHoleScoreId={shotCountByHoleScoreId}
        shotsByHoleScoreId={shotsByHoleScoreId}
        shotsReady={shotsReady}
        onCommit={onCommit}
        onOpenShots={onOpenShots}
      />

      {children}
    </ScrollView>
    </CoachClip>
  )
}

const SG_ROWS = [
  { key: 'sg_off_tee', label: 'Off the tee' },
  { key: 'sg_approach', label: 'Approach' },
  { key: 'sg_around_green', label: 'Around the green' },
  { key: 'sg_putting', label: 'Putting' },
] as const

// The four categories as the web's diverging bars (#1701, DESIGN.md "Diverging
// SG bar"): a 1px track with a centre tick, the bar scaled to the largest
// value, the figure in Fraunces italic in the bar's colour. The first view of
// the round this session grows each bar out of the tick as its figure counts
// up from 0.00, 60 ms down the rows. Reduce Motion: all there, a 150 ms fade.
function SGBars({ round, updatedAt }: { round: RoundRow; updatedAt: number }) {
  const values = SG_ROWS.map((r) => round[r.key])
  const max = Math.max(1, ...values.map((v) => Math.abs(v ?? 0)))
  const reduce = useReducedMotion()
  const fade = useSharedValue(reduce ? 0 : 1)
  // Under Reduce Motion the new figures swap in with the same fade.
  useEffect(() => {
    if (!reduce) return
    fade.value = 0
    fade.value = withTiming(1, { duration: 150 })
  }, [reduce, fade, updatedAt])
  const fadeStyle = useAnimatedStyle(() => ({ opacity: fade.value }))
  return (
    <Animated.View style={[{ borderTopWidth: 1, borderColor: P.ink }, fadeStyle]}>
      {SG_ROWS.map((r, i) => (
        <SGBarRow key={r.key} label={r.label} value={values[i] ?? null} max={max} delay={i * 60} onceKey={`round-${round.id}-${r.key}`} />
      ))}
    </Animated.View>
  )
}

const TRACK = 130

function SGBarRow({ label, value, max, delay, onceKey }: { label: string; value: number | null; max: number; delay: number; onceKey: string }) {
  // The bar is drawn from the counted figure, so it grows with the count and
  // moves from the old value to the new one when strokes gained is updated.
  const shown = useCountUp(value, { duration: 420, delay, onceKey })
  const v = shown ?? 0
  const w = (Math.min(Math.abs(v) / max, 1) * TRACK) / 2
  const color = value == null ? P.ink35 : value < 0 ? P.neg : value > 0 ? P.forest : P.ink
  return (
    <View
      accessible
      accessibilityLabel={`${label}, ${value == null ? 'no strokes gained' : `${sg(value)} strokes gained`}`}
      style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 10, borderBottomWidth: 1, borderColor: P.line }}
    >
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { flex: 1, fontSize: 15, color: P.ink }]}>{label}</Text>
      <View style={{ width: TRACK, height: 10 }}>
        <View style={{ position: 'absolute', left: 0, right: 0, top: 4.5, height: 1, backgroundColor: P.line }} />
        <View style={{ position: 'absolute', left: TRACK / 2, top: -2, bottom: -2, width: 1, backgroundColor: P.lineStrong }} />
        {value != null && w > 0 && (
          <View style={{ position: 'absolute', top: 1, bottom: 1, left: v > 0 ? TRACK / 2 : TRACK / 2 - w, width: w, backgroundColor: color }} />
        )}
      </View>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { minWidth: 54, textAlign: 'right', fontSize: 17, color, fontVariant: ['tabular-nums'] }]}>
        {value == null || shown == null ? '—' : sg(shown)}
      </Text>
    </View>
  )
}

// What changed since strokes gained was worked out (#1703). SG reads only the
// shots (core computeRoundSG), so a shot edit makes it stale; a score or putts
// edit leaves it standing and moves only the round's totals.
export type SGStale = 'shots' | 'scores' | null
const STALE_LINE = {
  shots: 'Shots changed. Strokes gained is from before.',
  scores: 'Scores changed. Strokes gained comes from your shots, so it still stands. Update to refresh the totals and differential.',
} as const

// The card's one forest key: the line on what is out of date, then the key.
// Updated, its face shows a pencil tick and "Updated" for 1.2 s.
export function UpdateSGKey({
  busy,
  stale,
  updatedAt,
  onPress,
}: {
  busy: boolean
  stale: SGStale
  updatedAt: number
  onPress: () => void
}) {
  const [done, setDone] = useState(false)
  // Only an update made while this key is up: a tab switch remounts it.
  const shown = useRef(updatedAt)
  useEffect(() => {
    if (updatedAt === shown.current) return
    shown.current = updatedAt
    haptic('success')
    setDone(true)
    const t = setTimeout(() => setDone(false), 1200)
    return () => clearTimeout(t)
  }, [updatedAt])
  // The line folds away when strokes gained is updated (#1703): dropped at
  // once, the card under a scrolled-to-the-end view jumped up by its height.
  const lastStale = useRef(stale)
  if (stale) lastStale.current = stale
  return (
    <View style={{ marginTop: 28 }}>
      <Expand open={stale != null}>
        {lastStale.current && (
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { fontSize: 13, lineHeight: 18, color: P.ink, paddingBottom: 10 }]}>
            {STALE_LINE[lastStale.current]}
          </Text>
        )}
      </Expand>
      <Key
        accessibilityLabel={done ? 'Strokes gained updated' : 'Update strokes gained'}
        tone="primary"
        onPress={onPress}
        disabled={busy}
        faceStyle={{ minHeight: 50, paddingHorizontal: 12, flexDirection: 'row', gap: 4 }}
      >
        {done && <PencilTick seed={7} ink={P.raised} />}
        <KeyText tone="primary" bold size={16} disabled={busy}>
          {busy ? 'Updating…' : done ? 'Updated' : 'Update strokes gained'}
        </KeyText>
      </Key>
    </View>
  )
}

// Post-round nudge — mirrors the web RoundSummary's RoundNudge. Drill keys
// open the practice library on the focus's category (#1718), as the web's
// /practice/drills?category= does.
// picks null = the drills haven't answered: the list's room is held, unseen,
// so "Your card" doesn't jump down when they land (#1816).
function RoundNudge({ focus, picks }: { focus: RoundFocus; picks: DrillRow[] | null }) {
  const router = useRouter()
  return (
    <View style={{ marginTop: 28 }}>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { fontSize: 22, lineHeight: 28, color: P.ink }]}>{roundFocusHeadline(focus)}</Text>
      {picks == null && (
        <View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={{ opacity: 0 }}>
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { fontSize: 14, marginTop: 6, marginBottom: 10 }]}>
            Two drills for your next range session:
          </Text>
          <View style={{ gap: 10 }}>
            {[0, 1].map((i) => (
              <Key key={i} accessibilityLabel="" faceStyle={NUDGE_KEY_FACE}>
                <NudgeDrillLabel name="Drill" minutes={10} />
              </Key>
            ))}
          </View>
        </View>
      )}
      {picks != null && picks.length > 0 && (
        <>
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { fontSize: 14, color: P.ink, marginTop: 6, marginBottom: 10 }]}>
            {picks.length === 1 ? 'One drill' : `${picks.length === 2 ? 'Two' : picks.length} drills`} for your next
            range session:
          </Text>
          <View style={{ gap: 10 }}>
            {picks.map((drill) => (
              <Key
                key={drill.id}
                accessibilityLabel={`${drill.name}${drill.duration_min ? `, ${drill.duration_min} minutes` : ''}`}
                onPress={() => router.push({ pathname: '/(app)/drills', params: { category: focus.category } } as never)}
                faceStyle={NUDGE_KEY_FACE}
              >
                <NudgeDrillLabel name={drill.name} minutes={drill.duration_min} />
                <Icon.next size={16} />
              </Key>
            ))}
          </View>
        </>
      )}
    </View>
  )
}

const NUDGE_KEY_FACE = { minHeight: 46, paddingHorizontal: 14, flexDirection: 'row', gap: 8 } as const

// One line at every font scale: a long name ellipsizes and the minutes never
// wrap, so a row is the same height whatever drill lands and the held room
// above (same label, same styles) matches it (#1816). The key's
// accessibilityLabel still reads the full name.
function NudgeDrillLabel({ name, minutes }: { name: string; minutes: number | null }) {
  return (
    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'baseline' }}>
      <Text numberOfLines={1} maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { flexShrink: 1, fontSize: 15, color: P.ink }]}>
        {name}
      </Text>
      {minutes ? (
        <Text numberOfLines={1} maxFontSizeMultiplier={FONT_CAP} style={[TYPE.kicker, { flexShrink: 0, fontSize: 13, color: P.ink }]}>
          {`  ·  ${minutes} min`}
        </Text>
      ) : null}
    </View>
  )
}

function HoleTable({
  roundId,
  writeUpGo,
  onLayoutY,
  holes,
  scoresByHoleId,
  resolvedHoleByNumber,
  shotCountByHoleScoreId,
  shotsByHoleScoreId,
  shotsReady,
  onCommit,
  onOpenShots,
}: {
  roundId: string
  /** The card is in view: its write-up may start. */
  writeUpGo: boolean
  onLayoutY: (y: number) => void
  holes: HoleRow[]
  scoresByHoleId: Map<string, HoleScoreRow>
  resolvedHoleByNumber: Map<number, ResolvedHole>
  shotCountByHoleScoreId: Map<string, number>
  shotsByHoleScoreId: Map<string, ShotRow[]>
  shotsReady: boolean
  onCommit: (holeId: string, patch: { score?: number; putts?: number | null }) => Promise<boolean>
  onOpenShots: (hole: HoleRow) => void
}) {
  // Per-nine totals for the title's right side ("Front nine · 47 (+11)").
  const nine = (lo: number, hi: number) => {
    const t = scoredTotals(
      holes
        .filter((h) => h.number >= lo && h.number <= hi)
        .map((h) => ({
          score: scoresByHoleId.get(h.id)?.score,
          par: resolvedHoleByNumber.get(h.number)?.par ?? h.par,
        })),
    )
    return t.holesPlayed > 0 ? t : null
  }
  const front = nine(1, 9)
  const back = holes.length > 9 ? nine(10, 99) : null
  // The card's first view this session pencils its marks in, hole by hole,
  // birdies and better last (#1705, the web's #1722), 300 ms after it comes
  // into view; later views show them finished.
  const [writeUp] = useState(() => {
    if (writtenUp.has(roundId)) return null
    return cardWriteUp(
      holes.flatMap((h) => {
        const score = scoresByHoleId.get(h.id)?.score ?? 0
        return score > 0 ? [{ number: h.number, toPar: score - (resolvedHoleByNumber.get(h.number)?.par ?? h.par) }] : []
      }),
    )
  })
  useEffect(() => {
    writtenUp.add(roundId)
  }, [roundId])
  // The hole just re-scored redraws its mark by hand (#1704); a par clears the
  // old one with a 120 ms fade. The mark is drawn from the typed score while
  // the save is out, so it starts at the commit, not after the round trip; a
  // failed save goes back to the stored score.
  const [lastEdit, setLastEdit] = useState<{ holeId: string; prevToPar: number; score: number; saving: boolean } | null>(null)
  // The card's cells in reading order (score, putts, next hole's score…): the
  // keyboard's Next moves on to the next one, not out to the header.
  const cells = useRef(new Map<string, TextInput | null>())
  const commit = (h: HoleRow, par: number, patch: { score?: number; putts?: number | null }) => {
    haptic('tick')
    const score = patch.score
    if (score === undefined) {
      void onCommit(h.id, patch)
      return
    }
    const prev = scoresByHoleId.get(h.id)?.score ?? 0
    setLastEdit({ holeId: h.id, prevToPar: prev > 0 ? prev - par : 0, score, saving: true })
    void onCommit(h.id, patch).then(() =>
      setLastEdit((e) => (e?.holeId === h.id && e.score === score ? { ...e, saving: false } : e)),
    )
  }
  const parts: { label: string; t: { score: number; toPar: number } }[] = []
  if (front) parts.push({ label: holes.length > 9 ? 'Out' : 'Front nine', t: front })
  if (back) parts.push({ label: 'In', t: back })

  // FIR/GIR: prefer the persisted hole_scores columns — web parity, a
  // manual/web-set value wins (apps/web useRoundActions) — else infer from the
  // hole's placed shots. par-3 fairway → null (n/a).
  const hitOf = (h: HoleRow) => {
    const hs = scoresByHoleId.get(h.id)
    const inferred = inferHoleStats(hs ? shotsByHoleScoreId.get(hs.id) ?? [] : [], resolvedHoleByNumber.get(h.number)?.par ?? h.par)
    return { fairway: hs?.fairway_hit ?? inferred.fairway, gir: hs?.gir ?? inferred.gir }
  }
  const hits = new Map(holes.map((h) => [h.id, hitOf(h)]))
  // The columns total themselves, as a card does (#1707): "Fwy 8/14". A blank
  // is not a miss, so the count is of the holes recorded.
  const tally = (k: 'fairway' | 'gir') => {
    const vs = [...hits.values()].map((x) => x[k]).filter((v) => v != null)
    return vs.length ? `${vs.filter(Boolean).length}/${vs.length}` : null
  }

  const head = (label: string, width: number, align: 'left' | 'center' = 'center', count?: string | null) => (
    <View style={{ width }}>
      {/* One line: at FONT_CAP 'Green' (46.7 dp) and 'Hole' (34.2) outgrow their columns, so they shrink rather than wrap. */}
      <Text maxFontSizeMultiplier={FONT_CAP} numberOfLines={1} adjustsFontSizeToFit style={[TYPE.body, { textAlign: align, fontSize: 12, color: P.ink }]}>{label}</Text>
      {count && (
        <Text maxFontSizeMultiplier={FONT_CAP} numberOfLines={1} adjustsFontSizeToFit style={[TYPE.serif, { textAlign: align, fontSize: 12, color: P.ink }]}>{count}</Text>
      )}
    </View>
  )

  return (
    <View style={{ marginTop: 28 }} onLayout={(e) => onLayoutY(e.nativeEvent.layout.y)}>
      {/* The tip is about the whole card, so it spotlights all of it. */}
      <CoachTarget id="past.card">
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { fontSize: 24, color: P.ink }]}>Your card</Text>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { flexShrink: 1, fontSize: 13, color: P.ink, textAlign: 'right' }]}>
          {parts.map((p, i) => (
            <Text maxFontSizeMultiplier={FONT_CAP} key={p.label}>
              {i > 0 ? '  ·  ' : ''}
              {p.label} · <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { fontSize: 15 }]}>{p.t.score}</Text> ({formatToPar(p.t.toPar)})
            </Text>
          ))}
        </Text>
      </View>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'flex-end',
          paddingTop: 8,
          paddingBottom: 6,
          borderBottomWidth: 1,
          borderColor: P.ink,
        }}
      >
        {head('Hole', COL.hole, 'left')}
        {head('Par', COL.par)}
        {head('Score', COL.score)}
        {head('Putts', COL.putts)}
        {head('Fwy', COL.fwy, 'center', tally('fairway'))}
        {head('Green', COL.green, 'center', tally('gir'))}
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { flex: 1, textAlign: 'right', fontSize: 12, color: P.ink }]}>Shots</Text>
      </View>
      {holes.map((h, hi) => {
        const hs = scoresByHoleId.get(h.id)
        const edit = lastEdit?.holeId === h.id ? lastEdit : null
        const score = edit?.saving ? edit.score : hs?.score ?? 0
        // Par for the tee played, with the round's override (#710) on top.
        const par = resolvedHoleByNumber.get(h.number)?.par ?? h.par
        const shotCount = hs ? shotCountByHoleScoreId.get(hs.id) ?? 0 : 0
        const { fairway, gir } = hits.get(h.id)!
        return (
          <View
            key={h.id}
            style={{ flexDirection: 'row', alignItems: 'center', minHeight: 48, borderBottomWidth: 1, borderColor: P.line }}
          >
            <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { width: COL.hole, fontSize: 15, color: P.ink }]}>{h.number}</Text>
            <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.kicker, { width: COL.par, textAlign: 'center', fontSize: 15, color: P.ink }]}>{par}</Text>
            <View style={{ width: COL.score, alignItems: 'center', justifyContent: 'center' }}>
              {score > 0 && (
                <ScoreMark key={score} toPar={score - par} seed={h.number} edited={edit != null} slot={writeUp?.get(h.number)} go={writeUpGo} />
              )}
              {edit && edit.prevToPar !== 0 && (score === 0 || score === par) && (
                <FadeOut>
                  <GolfMark toPar={edit.prevToPar} seed={h.number} />
                </FadeOut>
              )}
              <ScoreCell
                value={score}
                width={COL.score}
                serif
                label={`Hole ${h.number} score`}
                inputRef={(r) => cells.current.set(`${hi}:score`, r)}
                onNext={() => cells.current.get(`${hi}:putts`)?.focus()}
                onCommit={(n) => {
                  const entry = readScoreEntry(n, score, shotCount)
                  if (entry.kind === 'belowShots') Alert.alert('Score not saved', belowShotsMessage(entry.shots))
                  if (entry.kind !== 'save') return false
                  commit(h, par, { score: entry.score })
                  return true
                }}
              />
            </View>
            <ScoreCell
              value={hs?.putts ?? null}
              width={COL.putts}
              label={`Hole ${h.number} putts`}
              inputRef={(r) => cells.current.set(`${hi}:putts`, r)}
              onNext={hi < holes.length - 1 ? () => cells.current.get(`${hi + 1}:score`)?.focus() : undefined}
              onCommit={(n) => {
                commit(h, par, { putts: n > 0 ? n : null })
                return true
              }}
            />
            {([fairway, gir] as const).map((v, i) =>
              v === true ? (
                // Pencil tick like the golf marks; seeded per hole + column.
                <View
                  key={i}
                  accessible
                  accessibilityLabel={i === 0 ? 'Fairway hit' : 'Green in regulation'}
                  style={{ width: i === 0 ? COL.fwy : COL.green, alignItems: 'center' }}
                >
                  <PencilTick seed={h.number * 2 + i} />
                </View>
              ) : v === false ? (
                // Missed: a short pencil dash, fainter than a tick (#1707).
                <View
                  key={i}
                  accessible
                  accessibilityLabel={i === 0 ? 'Fairway missed' : 'Green missed'}
                  style={{ width: i === 0 ? COL.fwy : COL.green, alignItems: 'center' }}
                >
                  <PencilDash seed={h.number * 2 + i} />
                </View>
              ) : (
                // Not applicable or not recorded: left blank, as on a paper card.
                <View key={i} style={{ width: i === 0 ? COL.fwy : COL.green }} />
              ),
            )}
            <View style={{ flex: 1, alignItems: 'flex-end' }}>
              {/* Blank until the shots load: a '+ Add shots' that turns into
                  '3 shots' a moment later misreads the hole (#1706). */}
              {shotsReady && (
                <Key
                  accessibilityLabel={
                    shotCount > 0
                      ? `Hole ${h.number}, ${shotCount} shot${shotCount === 1 ? '' : 's'}, edit`
                      : `Hole ${h.number}, add shots`
                  }
                  onPress={() => onOpenShots(h)}
                  hitSlop={8}
                  // A margin note, not a wall of keys (#1706): the count, and a
                  // dimmed "+ Add shots" where the hole has none, so gaps show.
                  // One line: the web's add key has no chevron, and a large font
                  // shrinks the label rather than wrapping it.
                  faceStyle={{ minHeight: 32, paddingHorizontal: 7, flexDirection: 'row', gap: 2 }}
                >
                  <KeyText size={13} numberOfLines={1} adjustsFontSizeToFit disabled={shotCount === 0} style={{ flexShrink: 1 }}>
                    {shotCount > 0 ? `${shotCount} shot${shotCount === 1 ? '' : 's'}` : '+ Add shots'}
                  </KeyText>
                  {shotCount > 0 && <Icon.next size={14} />}
                </Key>
              )}
            </View>
          </View>
        )
      })}
      </CoachTarget>
    </View>
  )
}

// Rounds whose card was written up this app session (#1705).
const writtenUp = new Set<string>()

// A hole's golf mark: redrawn when just re-scored, else pencilled in at its
// slot in the card's write-up, else finished.
function ScoreMark({
  toPar,
  seed,
  edited,
  slot,
  go,
}: {
  toPar: number
  seed: number
  edited: boolean
  slot: { delay: number; pace: number } | undefined
  go: boolean
}) {
  if (edited) return <GolfMark toPar={toPar} seed={seed} animate />
  if (slot) return <GolfMark toPar={toPar} seed={seed} animate delay={300 + slot.delay} pace={slot.pace} go={go} />
  return <GolfMark toPar={toPar} seed={seed} />
}

// Rounds signed for this app session (#1655, #1705).
const signed = new Set<string>()

// The end of a round is marked once per round a session: on the summary's
// first view when the round finished in the last ten minutes, or when it
// finishes while the card is open (a past round's first Update strokes
// gained). Later Updates restamp completed_at, so it was finished before.
function useFinishBeat(id: string, completedAt: string | null): boolean {
  const reduce = useReducedMotion()
  const [beat, setBeat] = useState(() => !signed.has(id) && finishedRecently(completedAt, Date.now()))
  const was = useRef(completedAt)
  useEffect(() => {
    if (was.current == null && completedAt != null && !signed.has(id)) setBeat(true)
    was.current = completedAt
  }, [completedAt, id])
  useEffect(() => {
    if (!beat) return
    signed.add(id)
    // One haptic, as the ink rule is drawn (Reduce Motion: at once).
    const t = setTimeout(() => haptic('success'), reduce ? 0 : 620)
    return () => clearTimeout(t)
    // Once per beat: a Reduce Motion change mustn't fire it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [beat, id])
  return beat
}

// The signed card (#1655): after the total has counted up, one ink rule draws
// left to right under the hero (1.5, 380 ms), then the sign-off in serif
// italic. Reduce Motion: there at once (a 150 ms fade).
function SignOff({ text }: { text: string }) {
  const [w, setW] = useState(0)
  const marks = useMemo(() => (w > 0 ? pencilLine(w, 5, 380, 1.5) : []), [w])
  return (
    <View style={{ marginBottom: 10 }} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
      <View style={{ height: 8, marginBottom: 8 }}>
        {w > 0 && <PencilDraw marks={marks} width={w} height={8} viewBox={`${-w / 2} -4 ${w} 8`} delay={620} ink={P.ink} />}
      </View>
      <FadeInAt at={900}>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { fontSize: 19, lineHeight: 25, color: P.ink }]}>{text}</Text>
      </FadeInAt>
    </View>
  )
}

// Fades its children in `at` ms after mount (240 ms; Reduce Motion: 150 ms at
// once). `at` null: simply there.
function FadeInAt({ at, children }: { at: number | null; children: ReactNode }) {
  const reduce = useReducedMotion()
  const o = useSharedValue(at == null ? 1 : 0)
  useEffect(() => {
    if (at == null) return
    o.value = reduce ? withTiming(1, { duration: 150 }) : withDelay(at, withTiming(1, { duration: 240 }))
  }, [at, reduce, o])
  const style = useAnimatedStyle(() => ({ opacity: o.value }))
  return <Animated.View style={style}>{children}</Animated.View>
}

// The round's best fact, one plain serif line under the hero (#1705). A
// personal best gets the pencil underline, drawn over 500 ms after the line
// lands. Reduce Motion: the line fades in over 150 ms, the underline is there.
function Highlight({ text, underline }: { text: string; underline: boolean }) {
  const reduce = useReducedMotion()
  const o = useSharedValue(0)
  useEffect(() => {
    o.value = reduce ? withTiming(1, { duration: 150 }) : withDelay(1150, withTiming(1, { duration: 240 }))
  }, [reduce, o])
  const style = useAnimatedStyle(() => ({ opacity: o.value }))
  const [w, setW] = useState(0)
  const marks = useMemo(() => (w > 0 ? pencilLine(w, 11, 500, 1.4) : []), [w])
  return (
    <Animated.View style={[{ alignSelf: 'flex-start', marginBottom: 14 }, style]}>
      <Text maxFontSizeMultiplier={FONT_CAP} onLayout={(e) => setW(e.nativeEvent.layout.width)} style={[TYPE.serif, { fontSize: 19, lineHeight: 25, color: P.ink }]}>
        {text}
      </Text>
      {underline && w > 0 && (
        <PencilDraw marks={marks} width={w} height={8} viewBox={`${-w / 2} -4 ${w} 8`} delay={1400} duration={500} />
      )}
    </Animated.View>
  )
}

// The round header's course name (#1655): shrinks to fit, down to 0.8 of its
// size, before it truncates. Measured here rather than with
// adjustsFontSizeToFit, whose minimumFontScale is iOS only (React Native
// docs; Android's Fabric text layout reads only minimumFontSize).
export function RoundTitle({ name, size }: { name: string; size: number }) {
  const [room, setRoom] = useState(0)
  const [natural, setNatural] = useState(0)
  const k = room > 0 && natural > room ? Math.max(0.8, room / natural) : 1
  const type = [TYPE.serif, { color: P.ink }] as const
  return (
    <View onLayout={(e) => setRoom(e.nativeEvent.layout.width)}>
      <Text maxFontSizeMultiplier={FONT_CAP} numberOfLines={1} style={[...type, { fontSize: size * k, lineHeight: size * 1.25 }]}>
        {name}
      </Text>
      {/* Its full width at full size, measured unseen. */}
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ position: 'absolute', width: 2000, opacity: 0 }}>
        <Text maxFontSizeMultiplier={FONT_CAP} onLayout={(e) => setNatural(e.nativeEvent.layout.width)} style={[...type, { alignSelf: 'flex-start', fontSize: size }]}>
          {name}
        </Text>
      </View>
    </View>
  )
}

// A mark on its way out: 120 ms to nothing (also under Reduce Motion).
function FadeOut({ children }: { children: ReactNode }) {
  const o = useSharedValue(1)
  useEffect(() => {
    o.value = withTiming(0, { duration: 120 })
  }, [o])
  const style = useAnimatedStyle(() => ({ opacity: o.value }))
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }, style]}>
      {children}
    </Animated.View>
  )
}

// Inline numeric cell for the editable scorecard (#514). Score 0 / null
// renders as the em-dash placeholder — a fresh past round seeds every
// hole_score at 0, so 0 means "not entered yet", not "scored zero".
function ScoreCell({
  value,
  onCommit,
  label,
  width,
  serif = false,
  inputRef,
  onNext,
}: {
  value: number | null
  /** False: nothing was saved, so the cell shows the stored value again. */
  onCommit: (n: number) => boolean
  label: string
  width: number
  serif?: boolean
  inputRef: (r: TextInput | null) => void
  /** The card's next cell: the key reads Next and goes there (saving this one on the way). */
  onNext?: () => void
}) {
  const [text, setText] = useState(value && value > 0 ? String(value) : '')
  // Re-sync when the persisted value changes from elsewhere (e.g. a
  // Save-SG recompute or a sibling edit) so the cell never goes stale.
  useEffect(() => {
    setText(value && value > 0 ? String(value) : '')
  }, [value])
  return (
    <TextInput
      ref={inputRef}
      value={text}
      onChangeText={(t) => setText(t.replace(/[^0-9]/g, '').slice(0, 2))}
      // The native text, not `text`: Enter can end editing before the last
      // keystroke's re-render, when `text` is still the old value (#1817).
      onEndEditing={(e) => {
        const typed = e.nativeEvent.text.replace(/[^0-9]/g, '')
        const n = typed === '' ? 0 : parseInt(typed, 10)
        if (n !== (value ?? 0) && !onCommit(n)) setText(value && value > 0 ? String(value) : '')
      }}
      keyboardType="number-pad"
      returnKeyType={onNext ? 'next' : 'done'}
      // Next keeps the keyboard up while focus moves on; the move ends this
      // cell's editing, which saves it.
      submitBehavior={onNext ? 'submit' : 'blurAndSubmit'}
      onSubmitEditing={onNext}
      placeholder="—"
      placeholderTextColor={P.ink35}
      selectTextOnFocus
      accessibilityLabel={label}
      style={[
        // Pencilled in (Kalam), like the golf marks and ticks around them.
        TYPE.hand,
        { width, minHeight: 44, textAlign: 'center', fontSize: serif ? 28 : 22, paddingVertical: 0, color: P.graphite },
      ]}
    />
  )
}

// A stamped paper tag beside the score (#1723), the web's and the landing's
// stamp: presses on once (scale .92 to 1, -6 to -3 degrees, 180 ms, overshoot).
// A measurement, not praise. Reduce Motion: simply there.
function BestStamp({ of }: { of: number }) {
  const reduce = useReducedMotion()
  const k = useSharedValue(reduce ? 1 : 0)
  useEffect(() => {
    if (!reduce) k.value = withDelay(300, withTiming(1, { duration: 180, easing: Easing.bezier(0.34, 1.56, 0.64, 1) }))
  }, [reduce, k])
  const style = useAnimatedStyle(() => ({
    opacity: Math.min(1, k.value * 2),
    transform: [{ scale: 0.92 + 0.08 * k.value }, { rotate: `${-6 + 3 * k.value}deg` }],
  }))
  return (
    <Animated.View style={[{ alignSelf: 'flex-start', marginBottom: 8 }, style]}>
      <HardShadow dx={3} dy={3}>
        <View style={{ backgroundColor: '#F7F2E7', borderWidth: 1.5, borderColor: P.ink, paddingHorizontal: 8, paddingTop: 2, paddingBottom: 1 }}>
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.hand, { fontSize: 15, color: P.ink }]}>
            Best of your last {of}
          </Text>
        </View>
      </HardShadow>
    </Animated.View>
  )
}
