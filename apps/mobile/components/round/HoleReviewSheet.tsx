import { useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { haptic } from '../../lib/haptics'
import {
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  DEFAULT_BAG,
  LIE_TYPES,
  LIE_TYPE_LABELS,
  legacyShotResult,
  combinedBreakDirection,
  clubChipLabel,
  formatClubLabel,
  horizontalBreakFromAim,
  isPuttEntry,
  lieSlopeLabel,
  applyReviewRowDelete,
  applyReviewRowEdit,
  reviewScoreMessage,
  holeReviewHeadline,
  REVIEW_SCORE_CHECK_MESSAGE,
  reviewNamedScore,
  reviewRowsAfterEdit,
  reviewScoreUnchecked,
  seedReviewTally,
  PUTTING_BASELINES,
  reviewedPuttLengthFt,
  reviewedShotStroke,
  reviewedShotYards,
  scoreBelowShots,
  type BreakDirectionHorizontal,
  type BreakDirectionVertical,
  type Club,
  type LieType,
  type ReviewTally,
  type ReviewedShotRow,
} from '@oga/core'
import { GreenDiagram } from './GreenDiagram'
import { HoleGreenStimp } from './StimpField'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { useUnits } from '../../hooks/useUnits'
import { useUserBag } from '../../hooks/useUserBag'
import { TYPE } from '../../lib/typography'
import { Key, KeyText, PaperSurface } from '../paper/Paper'
import {
  Chip,
  ClubPicker,
  ResultPicker,
  RockerRows,
  PuttMissRows,
  SlopeGrid,
  resultSummary,
  useStackedLabels,
  type Opt,
  type ResultValue,
} from '../paper/Pickers'
import { Icon } from '../paper/icons'
import { GolfMark } from '../paper/GolfMark'
import { FONT_CAP, GAP, P, R } from '../paper/tokens'

export interface HoleReviewSheetProps {
  visible: boolean
  holeNumber: number
  /** Saving the last hole ends the round, so the button says so. */
  isLastHole: boolean
  par: number
  /** Prebuilt by the caller via @oga/core buildInitialRows. The component
   *  owns editing state, hydrating from these once per (hole, visible). */
  initialRows: ReviewedShotRow[]
  saving: boolean
  /** Rows keep `_shotId` so the save pairs by id, not by (renumbered) number. */
  onSave: (
    rows: EditableRow[],
    summary: { score: number; putts: number; penalties: number },
  ) => void
  /** Dismiss to let the user drag markers on the map. */
  onEditOnMap: () => void
  /** Shot client-ids aligned 1:1 with initialRows (same order). */
  shotIds: string[]
  /** Delete a shot by id; resolves true on success, false on failure. */
  onDeleteShot: (shotId: string) => Promise<boolean>
  /** Live round: the last putt's "Made it" switched off means the hole isn't
   *  done. Resolves false when it couldn't, and the switch stays a plain edit. */
  onUnhole?: (shotId: string) => Promise<boolean>
  /** This green (#1873): the hole's own stimp, saved as it's typed. */
  green: {
    holeScore: { id: string; round_id: string; green_stimp: number | null }
    courseStimp: number | null
    onSaved: (v: number | null) => void
  } | null
}

type EditableRow = ReviewedShotRow & { _shotId: string | undefined }

// Putt read vocab. Break line = the horizontal read, slope = up/down.
const BREAK_LINE_OPTIONS: Opt<BreakDirectionHorizontal>[] = [
  { value: 'left_to_right', label: 'L → R' },
  { value: 'right_to_left', label: 'R → L' },
  { value: 'straight', label: 'Straight' },
]
const BREAK_SLOPE_OPTIONS: Opt<BreakDirectionVertical>[] = [
  { value: 'uphill', label: 'Uphill' },
  { value: 'flat', label: 'Level' },
  { value: 'downhill', label: 'Downhill' },
]

export function HoleReviewSheet({
  visible,
  holeNumber,
  isLastHole,
  par,
  initialRows,
  saving,
  onSave,
  onEditOnMap,
  shotIds,
  onDeleteShot,
  onUnhole,
  green,
}: HoleReviewSheetProps): JSX.Element | null {
  const insets = useSafeAreaInsets()
  const [rows, setRows] = useState<EditableRow[]>([])
  // Score / putts / penalties are editable tickers. Score and putts pre-fill
  // from the placed shots (shot count, to be checked when the last isn't a
  // putt, #1909; green-lie shots); penalties from the OB-marked shots. All
  // three become the hole_scores values on save.
  const [tally, setTally] = useState<ReviewTally>({ score: 0, putts: 0, penalties: 0 })
  const { score, putts, penalties } = tally
  const belowShots = scoreBelowShots(score, rows.length)
  // The Score ticker set by hand: the player has checked a seeded score the
  // last row doesn't hole.
  const [scoreSetByHand, setScoreSetByHand] = useState(false)
  const unchecked = reviewScoreUnchecked(rows, scoreSetByHand)
  // A score that is unchecked or can't be saved is never named (#1897).
  const named = reviewNamedScore(score, rows, scoreSetByHand)
  // This green holds a value that isn't a stimp; each Save refused over it
  // bumps `greenRefusals` (shake, focus, read out: StimpInput, #1896).
  const [greenBad, setGreenBad] = useState(false)
  const [greenRefusals, setGreenRefusals] = useState(0)
  const win = useWindowDimensions()
  const stackTickers = tickersStack(win.width, win.fontScale)
  // Which putt row (by shotNumber) has the on-demand aimer open, if any. The
  // read tool is a full-screen overlay — never auto-opens.
  const [aimingShot, setAimingShot] = useState<number | null>(null)
  // The row a delete is waiting on — confirmed in the paper dialog below.
  const [pendingDelete, setPendingDelete] = useState<EditableRow | null>(null)

  // Android Back. The sheet and the aimer are overlays, not Modals, so Back
  // fell through to the live round's handler and asked "Leave round?". Newest
  // listener runs first: close the aimer, else the sheet (= its ✕).
  useEffect(() => {
    if (!visible) return
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (aimingShot != null) setAimingShot(null)
      else onEditOnMap()
      return true
    })
    return () => sub.remove()
  }, [visible, aimingShot, onEditOnMap])

  // Read the latest initialRows inside the effect via ref so the effect
  // doesn't re-fire (and clobber user edits) just because the parent returned
  // a new array reference.
  const initialRowsRef = useRef(initialRows)
  initialRowsRef.current = initialRows
  const shotIdsRef = useRef(shotIds)
  shotIdsRef.current = shotIds

  // Hydrate rows once per (hole, visible). After hydration the user's edits
  // are the source of truth — the sheet re-hydrates fresh on next open.
  // During render, not in an effect: the sheet's first frame shows the seeded
  // score, so the headline and numbers don't roll over from 0 as it opens.
  const [hydratedHole, setHydratedHole] = useState<number | null>(null)
  if (!visible && hydratedHole != null) setHydratedHole(null)
  if (visible && hydratedHole !== holeNumber) {
    const next = initialRowsRef.current
    const ids = shotIdsRef.current
    setHydratedHole(holeNumber)
    setRows(next.map((r, i) => ({ ...r, _shotId: ids[i] })))
    // The caller marks a live OB on its row (shotResult 'ob'), so the seed
    // counts its stroke; without it Save would persist the struck count back
    // over the live chip's bump (#839).
    setTally(seedReviewTally(next))
    setScoreSetByHand(false)
    setGreenBad(false)
    setGreenRefusals(0)
  }
  // A holed birdie or better is marked once, as the sheet opens; a par is not.
  // Only on a made putt: a last putt that missed still seeds the shot count.
  useEffect(() => {
    if (hydratedHole == null) return
    const rows0 = initialRowsRef.current
    const holed = rows0[rows0.length - 1]?.puttMade === true
    const seeded = seedReviewTally(rows0)
    if (holed && seeded.score - par <= -1) haptic('success')
    // Once per hydration.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydratedHole])

  // LIV-09 entrance: the scrim fades in (180 ms) while the sheet rises 48 dp
  // (240 ms, out-cubic); closing fades both out in 160 ms, then unmounts.
  // Reduce motion: fade only, 120 ms. Nothing waits on it: the keys are live.
  const reduceMotion = useReducedMotion()
  const [mounted, setMounted] = useState(visible)
  const scrimIn = useSharedValue(0)
  const sheetIn = useSharedValue(0)
  useEffect(() => {
    if (visible) {
      setMounted(true)
      scrimIn.value = withTiming(1, { duration: reduceMotion ? 120 : 180 })
      sheetIn.value = withTiming(1, { duration: reduceMotion ? 120 : 240, easing: Easing.out(Easing.cubic) })
      return
    }
    scrimIn.value = withTiming(0, { duration: reduceMotion ? 120 : 160 })
    sheetIn.value = withTiming(0, { duration: reduceMotion ? 120 : 160 }, (done) => {
      if (done) runOnJS(setMounted)(false)
    })
  }, [visible, reduceMotion, scrimIn, sheetIn])
  const scrimStyle = useAnimatedStyle(() => ({ opacity: scrimIn.value }))
  const sheetStyle = useAnimatedStyle(() => ({
    opacity: sheetIn.value,
    transform: [{ translateY: reduceMotion ? 0 : (1 - sheetIn.value) * 48 }],
  }))

  if (!visible && !mounted) return null

  const setRow = (idx: number, nextRow: ReviewedShotRow) => {
    // Transition-driven, so a hand-set ticker is kept (#839, #1039).
    const prevRow = rows[idx]
    const shotId = prevRow?._shotId
    if (onUnhole && shotId && idx === rows.length - 1 && prevRow.puttMade && !nextRow.puttMade && !saving) {
      // A mis-tapped "Made it": back to the map for the next putt (owner, 2026-11-28).
      void onUnhole(shotId).then((ok) => {
        if (!ok) applyEdit(idx, prevRow, nextRow)
      })
      return
    }
    applyEdit(idx, prevRow, nextRow)
  }

  const applyEdit = (idx: number, prevRow: EditableRow | undefined, nextRow: ReviewedShotRow) => {
    if (prevRow) setTally((t) => applyReviewRowEdit(t, prevRow, nextRow))
    setRows((prev) => reviewRowsAfterEdit(prev, idx, { ...nextRow, _shotId: prev[idx]?._shotId }))
  }

  const confirmDelete = (row: EditableRow) => {
    if (!row._shotId || saving) return
    setPendingDelete(row)
  }

  const runDelete = async (row: EditableRow) => {
    setPendingDelete(null)
    const ok = await onDeleteShot(row._shotId!)
    if (!ok) return // handler already showed the connection alert; keep the row
    // Filter + renumber in one atomic update: the server RPC renumbers
    // survivors to stay contiguous (delete #2 of [1,2,3,4] -> [1,2,3]),
    // and this sheet's hydration is gated once per (hole, visible) — a
    // delete changes neither, so without this the sheet would keep
    // stale numbers and saveHoleSummary would re-persist the gap.
    setRows((prev) =>
      prev
        .filter((r) => r._shotId !== row._shotId)
        .map((r) =>
          r.shotNumber > row.shotNumber
            ? { ...r, shotNumber: r.shotNumber - 1 }
            : r,
        ),
    )
    // Matches delete_shot's server-side re-tally: the row, its OB and
    // Penalty strokes, and its putt.
    setTally((t) => applyReviewRowDelete(t, row))
  }

  return (
    // RN <Modal> is intentionally NOT used — it's an absolute-fill overlay
    // above the map HUD, and the caller mounts this inside the map's gesture
    // root. Our own GestureHandlerRootView lets the aimer overlay's
    // GreenDiagram pan work (#496).
    <GestureHandlerRootView
      pointerEvents={visible ? 'auto' : 'none'}
      style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, zIndex: 40 }}
    >
      <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: P.scrim }, scrimStyle]} />
      {/* Hole review sheet (#611 §11): paper, top ≈ 85 % of the screen. Hidden
          from screen readers while Aim & break covers it (#1881). */}
      <Animated.View
        accessibilityElementsHidden={aimingShot != null}
        importantForAccessibility={aimingShot != null ? 'no-hide-descendants' : 'auto'}
        style={[{ position: 'absolute', left: 0, right: 0, bottom: 0, top: insets.top + 123 }, sheetStyle]}
      >
      <PaperSurface
        style={{
          flex: 1,
          borderTopWidth: 1,
          borderColor: P.ink,
          borderTopLeftRadius: R,
          borderTopRightRadius: R,
          paddingBottom: insets.bottom,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', paddingTop: 16, paddingRight: 8, paddingBottom: 10, paddingLeft: 22 }}>
          <View style={{ flex: 1 }}>
            {/* LIV-02: a measurement of the score, never praise. */}
            <Swap value={holeReviewHeadline(holeNumber, par, named)} dist={0} duration={160}>
              {(v) => (
                <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 26, lineHeight: 30 }]}>
                  {v}
                </Text>
              )}
            </Swap>
            {/* Always takes its room (hidden, not dropped), so a score
                stepping to or from 0 never moves the steppers. */}
            <Text
              maxFontSizeMultiplier={FONT_CAP}
              accessibilityElementsHidden={named <= 0}
              importantForAccessibility={named > 0 ? 'auto' : 'no-hide-descendants'}
              style={[TYPE.body, { color: P.ink, fontSize: 13, marginTop: 2, opacity: named > 0 ? 1 : 0 }]}
            >
              Hole {holeNumber} · par {par}
            </Text>
          </View>
          {/* ✕ = back to the map to fix a marker. Disabled while a save is in
              flight: onEditOnMap drops roundState to PLACE_BALL, but an
              in-flight saveHoleSummary would still advanceAfterHole() out
              from under the player. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close and edit shots on the map"
            accessibilityState={{ disabled: saving }}
            disabled={saving}
            onPress={onEditOnMap}
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: saving ? 0.35 : 1 }}
          >
            <Icon.x size={20} />
          </Pressable>
        </View>

        <View style={{ flexDirection: 'row', gap: GAP, paddingTop: 4, paddingHorizontal: 22, paddingBottom: 14 }}>
          <Ticker
            label="Score"
            value={score}
            onChange={(n) => {
              setScoreSetByHand(true)
              setTally((t) => ({ ...t, score: n }))
            }}
            mark={named > 0 ? (w) => <GolfMark toPar={named - par} seed={holeNumber} animate scale={markFit(named - par, w)} /> : null}
            stacked={stackTickers}
          />
          <Ticker label="Putts" value={putts} onChange={(n) => setTally((t) => ({ ...t, putts: n }))} stacked={stackTickers} />
          <Ticker
            label="Penalties"
            value={penalties}
            onChange={(n) => setTally((t) => ({ ...t, penalties: n }))}
            warn
            stacked={stackTickers}
          />
        </View>

        <ScrollView
          // iOS: scroll a focused This green above the keyboard (Android pans).
          automaticallyAdjustKeyboardInsets
          style={{ flex: 1, borderTopWidth: 1, borderColor: P.line }}
          contentContainerStyle={{ paddingHorizontal: 22, paddingBottom: 14 }}
        >
          {rows.length === 0 ? (
            <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.ink, paddingVertical: 22, fontSize: 14 }]}>
              No placed shots. Drop them on the map and try again.
            </Text>
          ) : (
            <>
              <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 16, paddingTop: 12 }]}>
                Your shots <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { fontSize: 13 }]}>· optional</Text>
              </Text>
              {rows.map((row, idx) => (
                <ShotRow
                  // Key on the stable shot id, not shotNumber: confirmDelete
                  // renumbers survivors, so a shotNumber key would shift every
                  // row below a deletion and reattach each ShotRow's local
                  // picker-open state to the wrong shot.
                  key={row._shotId ?? `shot-${row.shotNumber}`}
                  row={row}
                  stroke={reviewedShotStroke(rows, idx)}
                  shotYards={reviewedShotYards(rows, idx)}
                  onOpenAimer={() => setAimingShot(row.shotNumber)}
                  onChange={(nextRow) => setRow(idx, nextRow)}
                  onDelete={() => confirmDelete(row)}
                  deleteDisabled={saving || !row._shotId}
                />
              ))}
            </>
          )}
          {green && (
            <View style={{ paddingTop: 18, gap: 8 }}>
              <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 16 }]}>This green</Text>
              <HoleGreenStimp key={green.holeScore.id} {...green} refusals={greenRefusals} onBad={setGreenBad} />
            </View>
          )}
        </ScrollView>

        <View style={{ paddingVertical: 10, paddingHorizontal: 12, borderTopWidth: 1, borderColor: P.ink }}>
          {/* The server refuses a score below the hole's shot rows (0065), and
              the queued save would drop it unseen (#1894): say so here. */}
          {(belowShots || unchecked) && (
            <Text
              accessibilityLiveRegion="polite"
              maxFontSizeMultiplier={FONT_CAP}
              // The unchecked line is soft: Save stays on (owner: prefill and warn).
              style={[TYPE.body, { color: belowShots ? P.neg : P.warn, fontSize: 13, paddingHorizontal: 4, paddingBottom: 8 }]}
            >
              {belowShots ? reviewScoreMessage(score, rows.length) : REVIEW_SCORE_CHECK_MESSAGE}
            </Text>
          )}
          <Key
            accessibilityLabel={isLastHole ? 'Save hole and finish round' : 'Save hole and continue to next hole'}
            tone="primary"
            disabled={saving || rows.length === 0 || belowShots}
            pressHaptic={false}
            onPress={() => {
              // This green outside 5–16 refuses the save, as the shot editor does.
              if (green && greenBad) {
                setGreenRefusals((n) => n + 1)
                return
              }
              haptic('confirm')
              onSave(rows, tally)
            }}
            faceStyle={{ minHeight: 50 }}
          >
            <KeyText tone="primary" bold size={16} disabled={saving || rows.length === 0 || belowShots}>
              {saving ? 'Saving…' : isLastHole ? 'Save & finish round' : 'Save & next hole'}
            </KeyText>
          </Key>
        </View>
      </PaperSurface>
      </Animated.View>

      {aimingShot != null &&
        (() => {
          const idx = rows.findIndex((r) => r.shotNumber === aimingShot)
          if (idx < 0) return null
          return (
            <AimerOverlay
              row={rows[idx]!}
              stroke={reviewedShotStroke(rows, idx)}
              onChange={(nextRow) => setRow(idx, nextRow)}
              onClose={() => setAimingShot(null)}
            />
          )
        })()}
      <ConfirmDialog
        visible={pendingDelete != null}
        title="Delete this shot?"
        message="This removes the shot and renumbers the rest of the hole."
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (pendingDelete) void runDelete(pendingDelete)
        }}
        onCancel={() => setPendingDelete(null)}
      />
    </GestureHandlerRootView>
  )
}

// Whether the three plates are too narrow for [− value +] on one line (#1898):
// the sheet is full width with 22 dp sides and GAP between plates; each plate
// loses 10 dp to border + padding. The value gets room for two digits
// (Fraunces 30, ~0.55 em each) at the capped font scale, so a 10 never spills.
function tickersStack(windowWidth: number, fontScale: number): boolean {
  const inner = (windowWidth - 44 - 2 * GAP) / 3 - 10
  return inner < 2 * 36 + 2 * 0.55 * 30 * Math.min(fontScale, FONT_CAP)
}

// Score / putts / penalties plate (§11): [− value +], paper key steppers
// (ledge, sink, tick). The value rolls 8 dp the way it changed (140 ms).
// Stacked (narrow or large text): the value on its own line, the − and + keys
// sharing the plate's width under it.
function Ticker({
  label,
  value,
  onChange,
  warn,
  mark,
  stacked,
}: {
  label: string
  value: number
  onChange: (n: number) => void
  warn?: boolean
  /** The scorecard's pencil mark drawn round the number (Score only), given
   *  the room between the keys. */
  mark?: ((width: number) => React.ReactNode) | null
  stacked: boolean
}) {
  const lastDir = useRef(1)
  const [midW, setMidW] = useState(0)
  const step = (delta: number, disabled: boolean) => (
    <Key
      accessibilityLabel={`${delta < 0 ? 'Fewer' : 'More'} ${label.toLowerCase()}`}
      disabled={disabled}
      pressHaptic={false}
      onPress={() => {
        haptic('tick')
        lastDir.current = delta
        onChange(Math.max(0, value + delta))
      }}
      style={stacked ? { flex: 1, opacity: disabled ? 0.3 : 1 } : { width: 36, opacity: disabled ? 0.3 : 1 }}
      hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
      faceStyle={{ height: 38, paddingHorizontal: 0 }}
    >
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.ink, fontSize: 22, lineHeight: 26 }]}>{delta < 0 ? '−' : '+'}</Text>
    </Key>
  )
  const number = (
    <View
      onLayout={(e) => setMidW(e.nativeEvent.layout.width)}
      style={{ flex: stacked ? undefined : 1, alignItems: 'center', justifyContent: 'center', minWidth: 30 }}
    >
      {/* Stacked, the line is wide but short: the mark gets a square's room
          so it stays off the label and the keys. */}
      {mark && midW > 0 ? mark(stacked ? Math.min(midW, 44) : midW) : null}
      <Swap value={value} dist={lastDir.current * 8} duration={140}>
        {(v) => (
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { fontSize: 30, lineHeight: 34, color: warn && v > 0 ? P.warn : P.ink }]}>{v}</Text>
        )}
      </Swap>
    </View>
  )
  return (
    <PaperSurface
      fill={P.raised}
      style={{ flex: 1, borderWidth: 1, borderColor: P.ink, borderRadius: R, paddingTop: 6, paddingBottom: 6, paddingHorizontal: 4 }}
    >
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.ink, fontSize: 12, textAlign: 'center', paddingHorizontal: 8 }]}>{label}</Text>
      {stacked ? (
        <>
          {number}
          <View style={{ flexDirection: 'row', gap: 4, marginTop: 4 }}>
            {step(-1, value === 0)}
            {step(1, false)}
          </View>
        </>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          {step(-1, value === 0)}
          {number}
          {step(1, false)}
        </View>
      )}
    </PaperSurface>
  )
}

// The pencil marks' widest reach at scale 1, in dp (core marksPath extents
// over every seed, x the GolfMark box's 1.02): birdie circle, bogey square,
// eagle double circle, double-bogey double square.
// Scales the mark down so it stays between the − and + keys (it drew under
// them at full size), but never below 0.6, where it would cut the digit.
function markFit(toPar: number, room: number): number {
  const span = toPar <= -2 ? 49 : toPar === -1 ? 38 : toPar === 1 ? 40 : 54
  return Math.max(0.6, Math.min(1, (room - 2) / span))
}

// Swaps `value` with motion: the old one leaves `dist` dp up (a negative dist
// leaves down) as the new one arrives from the other side, both fading.
// dist 0 is a plain crossfade. Reduce motion: an instant swap.
function Swap<T extends string | number>({
  value,
  dist,
  duration,
  children,
}: {
  value: T
  dist: number
  duration: number
  children: (v: T) => React.ReactNode
}) {
  const reduce = useReducedMotion()
  const [prev, setPrev] = useState<{ v: T; d: number } | null>(null)
  const shown = useRef(value)
  const p = useSharedValue(1)
  useEffect(() => {
    if (shown.current === value) return
    const old = shown.current
    shown.current = value
    if (reduce) return
    setPrev({ v: old, d: dist })
    p.value = 0
    p.value = withTiming(1, { duration, easing: Easing.out(Easing.cubic) }, (done) => {
      if (done) runOnJS(setPrev)(null)
    })
  }, [value, dist, duration, reduce, p])
  const d = prev?.d ?? 0
  const inStyle = useAnimatedStyle(() => ({ opacity: p.value, transform: [{ translateY: (1 - p.value) * d }] }))
  const outStyle = useAnimatedStyle(() => ({ opacity: 1 - p.value, transform: [{ translateY: -p.value * d }] }))
  return (
    <View>
      {prev ? (
        <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, right: 0, top: 0 }, outStyle]}>
          {children(prev.v)}
        </Animated.View>
      ) : null}
      <Animated.View style={inStyle}>{children(value)}</Animated.View>
    </View>
  )
}

function ShotRow({
  row,
  stroke,
  shotYards,
  onChange,
  onOpenAimer,
  onDelete,
  deleteDisabled,
}: {
  row: ReviewedShotRow
  /** Its label: the stroke, penalties counted, as the header numbers them (#1910). */
  stroke: number
  /** How far it went; none for the last shot (#1848). */
  shotYards: number | null
  onChange: (next: ReviewedShotRow) => void
  /** Open the full-screen green aimer for this putt row. */
  onOpenAimer: () => void
  /** Delete this shot (confirm dialog owned by the parent). */
  onDelete: () => void
  deleteDisabled: boolean
}) {
  // Putt-ness is the green lie only (set when a putt is placed). Raw distance
  // must NOT classify — a chip/bunker inside 30 yd is not a putt (#660).
  const isPutt = isPuttEntry(row.lieType, row.club)
  const { toDisplay, toDisplayFt } = useUnits()
  const { bag } = useUserBag()
  const stacked = useStackedLabels()
  // The bag (DEFAULT_BAG while empty/loading), plus the row's club when it
  // isn't in the bag, so the picker always shows what the player has.
  const clubOptions = useMemo<Opt<string>[]>(() => {
    const source = bag.length > 0 ? bag : DEFAULT_BAG
    const typeCounts = new Map<string, number>()
    for (const c of source) typeCounts.set(c.club_type, (typeCounts.get(c.club_type) ?? 0) + 1)
    const base = source.map((c) => ({
      value: c.club_type,
      label: formatClubLabel(c, { hasDuplicateType: (typeCounts.get(c.club_type) ?? 0) > 1 }),
    }))
    if (row.club && !base.some((o) => o.value === row.club)) {
      return [{ value: row.club, label: String(row.club) }, ...base]
    }
    return base
  }, [bag, row.club])
  // Which field's options are unfolded inline. One at a time.
  const [open, setOpen] = useState<'club' | 'lie' | 'slope' | 'result' | 'break' | 'length' | null>(null)
  const lengthFt = reviewedPuttLengthFt(row)
  const toggle = (f: NonNullable<typeof open>) => setOpen((o) => (o === f ? null : f))
  const rawClubLabel = clubOptions.find((c) => c.value === row.club)?.label ?? String(row.club)
  const clubLabel = clubChipLabel(rawClubLabel)
  const slopeSet = row.lieSlopeForward != null || row.lieSlopeSide != null
  const result: ResultValue = {
    contact: row.contact ?? null,
    shape: row.shape ?? null,
    startLine: row.startLine ?? null,
    penalty: !!row.penalty,
  }
  // OB is set from the map flow, not this picker, but the chip still says so.
  const resultText = resultSummary({ ...result, ob: row.shotResult === 'ob' })
  const slopeText = [row.lieSlopeForward && lieSlopeLabel(row.lieSlopeForward), row.lieSlopeSide && lieSlopeLabel(row.lieSlopeSide)]
    .filter(Boolean)
    .join(' · ')
  const breakSet = row.breakDirectionHorizontal != null || row.breakDirectionVertical != null
  const breakText = [
    BREAK_LINE_OPTIONS.find((o) => o.value === row.breakDirectionHorizontal)?.label,
    BREAK_SLOPE_OPTIONS.find((o) => o.value === row.breakDirectionVertical)?.label,
  ]
    .filter(Boolean)
    .join(' · ')
  const hasRead = row.aimOffsetInches != null && row.aimOffsetInches !== 0
  const headline = isPutt
    ? lengthFt != null ? `${toDisplayFt(lengthFt)} putt` : 'Putt'
    : shotYards != null ? toDisplay(shotYards) : null
  const expand = (children: React.ReactNode) => <View style={{ marginTop: 10, gap: 7 }}>{children}</View>
  // The quiet ✕ goes to ink while held and its row's rule thickens, so the
  // player sees which shot it hits. Brick red is kept for the confirm's Delete.
  const [deleteHeld, setDeleteHeld] = useState(false)

  return (
    <View style={{ paddingVertical: 12, borderBottomWidth: deleteHeld ? 1.5 : 1, borderColor: deleteHeld ? P.lineStrong : P.line }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 9 }}>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.ink, fontSize: 13 }]}>Shot {stroke}</Text>
        {headline != null && (
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 20 }]}>
            {headline}
          </Text>
        )}
        {/* A putt's headline already is its distance to the pin (its putt length). */}
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.ink, fontSize: 13, marginLeft: 'auto' }]}>
          {isPutt ? '' : `${toDisplay(row.distanceToPin)} to pin`}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Delete shot ${stroke}`}
          disabled={deleteDisabled}
          onPress={onDelete}
          onPressIn={() => setDeleteHeld(true)}
          onPressOut={() => setDeleteHeld(false)}
          hitSlop={10}
          style={{ width: 24, height: 24, alignItems: 'center', justifyContent: 'center', opacity: deleteDisabled ? 0.35 : 1 }}
        >
          <Icon.x size={16} color={deleteHeld ? P.ink : P.inkDim} />
        </Pressable>
      </View>

      {isPutt ? (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <Chip label={clubLabel} state="set" onPress={() => toggle('club')} />
            <Chip
              label={row.puttLengthFt != null ? `Length ${toDisplayFt(row.puttLengthFt)}` : '+ length'}
              state={row.puttLengthFt != null ? 'set' : 'empty'}
              accessibilityLabel={`Putt length, shot ${stroke}`}
              onPress={() => toggle('length')}
            />
            <Chip
              label={row.puttMade ? 'Made it ✓' : 'Made it'}
              // Off is the dashed empty chip: a raised "Made it" read as holed.
              state={row.puttMade ? 'on' : 'empty'}
              accessibilityLabel="Made the putt"
              onPress={() =>
                onChange({
                  ...row,
                  puttMade: !row.puttMade,
                  puttDistanceResult: !row.puttMade ? undefined : row.puttDistanceResult,
                  puttDirectionResult: !row.puttMade ? undefined : row.puttDirectionResult,
                })
              }
            />
            <Chip label={breakSet ? breakText : '+ break'} state={breakSet ? 'set' : 'empty'} onPress={() => toggle('break')} />
            <Chip label="Read ›" state={hasRead ? 'set' : 'empty'} onPress={onOpenAimer} />
          </View>
          {open === 'club' &&
            expand(
              <ClubPicker
                clubs={clubOptions}
                value={row.club ?? null}
                onChange={(v) => {
                  if (v) onChange({ ...row, club: v as Club })
                  setOpen(null)
                }}
              />,
            )}
          {open === 'length' &&
            expand(
              <>
                <RockerRows
                  label="Length"
                  options={LENGTH_PICKS_FT.map((ft) => ({ value: String(ft), label: toDisplayFt(ft) }))}
                  value={row.puttLengthFt != null ? String(row.puttLengthFt) : null}
                  onChange={(v) => {
                    onChange({ ...row, puttLengthFt: v ? Number(v) : undefined })
                    setOpen(null)
                  }}
                  stacked={stacked}
                />
                <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12.5 }]}>
                  Pick the closest. Strokes gained is measured at these lengths, so a foot either way barely changes it.
                </Text>
              </>,
            )}
          {open === 'break' &&
            expand(
              <>
                <RockerRows
                  label="Break"
                  options={BREAK_LINE_OPTIONS}
                  value={row.breakDirectionHorizontal ?? null}
                  onChange={(v) => onChange({ ...row, breakDirectionHorizontal: v ?? undefined })}
                  stacked={stacked}
                />
                <RockerRows
                  label="Slope"
                  options={BREAK_SLOPE_OPTIONS}
                  value={row.breakDirectionVertical ?? null}
                  onChange={(v) => onChange({ ...row, breakDirectionVertical: v ?? undefined })}
                  stacked={stacked}
                />
              </>,
            )}
          {/* Putt miss = two independent axes (CLAUDE.md) — never one picker. */}
          {!row.puttMade &&
            expand(
              <PuttMissRows
                distance={row.puttDistanceResult ?? null}
                direction={row.puttDirectionResult ?? null}
                onDistance={(v) => onChange({ ...row, puttDistanceResult: v ?? undefined })}
                onDirection={(v) => onChange({ ...row, puttDirectionResult: v ?? undefined })}
                stacked={stacked}
              />,
            )}
        </>
      ) : (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <Chip label={clubLabel} state="set" onPress={() => toggle('club')} />
            <Chip label={LIE_TYPE_LABELS[row.lieType]} state="set" onPress={() => toggle('lie')} />
            <Chip label={slopeSet ? slopeText : '+ slope'} state={slopeSet ? 'set' : 'empty'} onPress={() => toggle('slope')} />
            <Chip
              label={resultText || '+ result'}
              state={resultText ? 'set' : 'empty'}
              onPress={() => toggle('result')}
            />
          </View>
          {open === 'club' &&
            expand(
              <ClubPicker
                clubs={clubOptions}
                value={row.club ?? null}
                onChange={(v) => {
                  if (v) onChange({ ...row, club: v as Club })
                  setOpen(null)
                }}
              />,
            )}
          {open === 'lie' &&
            expand(
              <RockerRows
                label="Lie"
                options={LIE_TYPES.map((l) => ({ value: l, label: LIE_TYPE_LABELS[l] }))}
                value={row.lieType}
                onChange={(v) => {
                  if (v) onChange({ ...row, lieType: v as LieType })
                  setOpen(null)
                }}
                stacked={stacked}
              />,
            )}
          {open === 'slope' &&
            expand(
              <SlopeGrid
                forward={row.lieSlopeForward ?? null}
                side={row.lieSlopeSide ?? null}
                onForward={(v) => onChange({ ...row, lieSlopeForward: v ?? undefined })}
                onSide={(v) => onChange({ ...row, lieSlopeSide: v ?? undefined })}
              />,
            )}
          {open === 'result' &&
            expand(
              <ResultPicker
                penaltyCountsStroke
                value={result}
                onChange={(v) =>
                  onChange({
                    ...row,
                    ...v,
                    // Keep the legacy value (and the OB stamp) in step.
                    shotResult: legacyShotResult({ ...v, ob: row.shotResult === 'ob' }) ?? undefined,
                  })
                }
              />,
            )}
        </>
      )}
    </View>
  )
}

// The on-demand read tool: a full-screen overlay hosting the draggable green
// aimer. Setting the aim also derives the horizontal break line (aim off the
// pin = the read), mirroring the putting sheet.
function AimerOverlay({
  row,
  stroke,
  onChange,
  onClose,
}: {
  row: ReviewedShotRow
  stroke: number
  onChange: (next: ReviewedShotRow) => void
  onClose: () => void
}) {
  const insets = useSafeAreaInsets()
  const scrollRef = useRef<ScrollView>(null)
  const distanceFt = reviewedPuttLengthFt(row)
  const breakDirection =
    combinedBreakDirection({
      vertical: row.breakDirectionVertical ?? null,
      horizontal: row.breakDirectionHorizontal ?? null,
    }) ?? 'straight'
  return (
    <PaperSurface
      accessibilityViewIsModal
      style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 50, paddingTop: insets.top }}
    >
      <View style={{ paddingHorizontal: 22, paddingTop: 16, paddingBottom: 12, borderBottomWidth: 1, borderColor: P.ink }}>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 26, lineHeight: 30 }]}>Aim & break</Text>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.ink, fontSize: 13, marginTop: 2 }]}>Shot {stroke} · read the green</Text>
      </View>
      {/* iOS: padding keeps "Save read" above the break-inches number pad
          (Android pans). The overlay fills the screen from y=0, so the KAV's
          parent-relative frame matches the keyboard's screen coords. */}
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 22, paddingVertical: 18 }}
        // The inches field is the diagram's last row; once the keyboard
        // shrinks the scroller, bring it back into view.
        onLayout={() => {
          if (TextInput.State.currentlyFocusedInput()) scrollRef.current?.scrollToEnd({ animated: false })
        }}
      >
        <GreenDiagram
          distanceFt={distanceFt}
          aimOffsetInches={row.aimOffsetInches ?? 0}
          breakDirection={breakDirection}
          onAimChange={(n) =>
            onChange({
              ...row,
              aimOffsetInches: n,
              breakDirectionHorizontal: horizontalBreakFromAim(n),
            })
          }
        />
      </ScrollView>
      <View style={{ paddingHorizontal: 12, paddingTop: 10, paddingBottom: insets.bottom + 10, borderTopWidth: 1, borderColor: P.ink }}>
        <Key accessibilityLabel="Save read" tone="primary" onPress={onClose} faceStyle={{ minHeight: 50 }}>
          <KeyText tone="primary" bold size={16}>
            Save read
          </KeyText>
        </Key>
      </View>
      </KeyboardAvoidingView>
    </PaperSurface>
  )
}

// Putt length picks (#1109): the putting baseline steps (3–60 ft), so a pick
// lands on a row strokes gained reads directly (every bracket has the same
// columns). Tapping the set one clears it.
const LENGTH_PICKS_FT = Object.keys(PUTTING_BASELINES[15]).map(Number)
