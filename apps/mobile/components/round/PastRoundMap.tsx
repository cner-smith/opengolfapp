import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, BackHandler, View } from 'react-native'
import {
  DEFAULT_HANDICAP,
  ballReadout,
  formatClubLabel,
  formatDistance,
  formatPuttDistance,
  isPuttShot,
  isTeeLineShot,
  obCount,
  plateWidth,
  projectShotMove,
  resolveHole,
  savedPuttFt,
  shortClubLabel,
  shotLegReadout,
  summarizeShotStep,
  holeScoreAfterDelete,
  withoutShot,
  PUTTING_RADIUS_YARDS,
  startSourceAfterMove,
  type DistanceUnit,
  FEET_PER_YARD,
} from '@oga/core'
import type { Database } from '@oga/supabase'
import { supabase, userMessage } from '../../lib/supabase'
import { distanceYards } from '../../lib/maps'
import { MARGIN, P } from '../paper/tokens'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { HoleMap, type LatLng } from './HoleMap'
import type { HoleMapPhase, PastCrumbs, PlateSide } from './HoleMap.types'
import { MapCurtain, ModeRocker, PastControls, UndoSlip } from './past/PastFooter'
import { usePendingRemoval } from './past/usePendingRemoval'
import { haptic } from '../../lib/haptics'
import { CoachTarget } from '../help/CoachMarks'
import { PastHoleBlock, type HoleResult } from './past/PastHoleBlock'
import { ShotCallout, type Projector } from './past/ShotCallout'
import { useGreenView } from './green/GreenView'
import { useAuth } from '../../hooks/useAuth'
import { useCountUp } from '../../hooks/useCountUp'

type HoleRow = Database['public']['Tables']['holes']['Row']
type HoleScoreRow = Database['public']['Tables']['hole_scores']['Row']
type HoleTeeRow = Database['public']['Tables']['hole_tees']['Row']
type ShotRow = Database['public']['Tables']['shots']['Row']

// Debounce window for persisting an aim drag. The aim handle fires updates
// at ~25 Hz while dragging (HoleMap throttles to 40ms); we keep the marker
// tracking the finger locally and only write the settled position.
const AIM_PERSIST_DEBOUNCE_MS = 500

// One-line summary of the selected shot for the review stepper (§19.5), from
// @oga/core's summarizeShotStep (shared with web's round map).
function summarizeShot(
  row: ShotRow | null,
  next: ShotRow | null,
  unit: DistanceUnit,
): string {
  const parts = row ? summarizeShotStep(row, next, unit) : []
  return parts.length ? parts.join(' · ') : 'No details yet — tap Edit to add them'
}

// The past-round map has TWO lifecycle-gated modes (#593), driven by
// `completed` (= round.completed_at != null):
//
//  • LOGGING (not completed): you're still entering an old round. Full
//    placement chrome — BALL / AIM / PIN modes (pin-setting included),
//    "+ Shot". Geometry only; shot details are edited on the scorecard.
//
//  • REVIEW (completed): the round is finalized. A shot stepper walks the
//    existing shots, the selected marker drags to reposition, "Edit this
//    shot" opens the shared scorecard sheet, and a new shot can be added
//    only off the last one. No pin chrome — a finalized round has its pins.
//
// Both share the seed / persist / score-sync plumbing below. Reuses HoleMap
// (the renderer) but NOT LiveRoundSession (the live GPS state machine) — #514.
interface PlacedShot {
  id: string | null
  shotNumber: number
  start: LatLng | null
  aim: LatLng | null
  /** Out-of-bounds flag (#839). Optional — fresh drafts (new/unplaced shots)
   *  omit it and read as false; only the seed-from-`shots` site below sets it. */
  ob?: boolean
}

type PlacementMode = Extract<HoleMapPhase, 'PLACE_BALL' | 'SET_AIM' | 'PIN'>

// Mode rocker's bottom over the map: 8 above the footer per §19.4, plus the
// Mapbox logo's strip (bottom-left of the map, which ToS keeps visible).
const ROCKER_BOTTOM = 36

interface PastRoundMapProps {
  roundId: string
  userId: string
  /** round.completed_at != null — finalized → review; null → still logging. */
  completed: boolean
  holes: HoleRow[]
  holeScores: HoleScoreRow[]
  /** Per-tee hole overrides for the whole course — sparse, filtered to
   *  resolvedCourseTeeId below. Yards/par/stroke_index/tee location. */
  holeTees: HoleTeeRow[]
  /** The round's resolved course_tees.id (id-then-tee_color fallback,
   *  already computed by the parent via resolveCourseTee), or null if the
   *  round has no resolvable tee. */
  resolvedCourseTeeId: string | null
  shots: ShotRow[]
  unit: DistanceUnit
  courseCenter: LatLng | null
  holeNumber: number
  onHoleChange: (next: number) => void
  onEditShot: (shotId: string) => void
  onShotUpserted: (shot: ShotRow) => void
  onShotRemoved: (shotId: string) => void
  onHoleScoreChanged: (holeScore: HoleScoreRow) => void
  /** The green view opened or closed (the round's tips wait while it's up). */
  onGreenOpen: (open: boolean) => void
  /** Player handicap index for the hero's expected strokes; null = none set
   *  (or not loaded yet), so DEFAULT_HANDICAP. */
  handicap: number | null
}

const OKC_FALLBACK: LatLng = { lat: 35.5, lng: -97.5 }

export function PastRoundMap({
  roundId,
  userId,
  completed,
  holes,
  holeScores,
  holeTees,
  resolvedCourseTeeId,
  shots: shotsProp,
  unit,
  courseCenter,
  holeNumber,
  onHoleChange,
  onEditShot,
  onShotUpserted,
  onShotRemoved,
  onHoleScoreChanged,
  onGreenOpen,
  handicap,
}: PastRoundMapProps) {

  // Remove waits 5 s for Undo before delete_shot runs (PST-02). Until then the
  // map reads `shots` and the hole score as the RPC will leave them.
  const seededForRef = useRef<string | null>(null)
  const removal = usePendingRemoval<{ placed: PlacedShot[]; activeIdx: number }>(async (shotId, holeScoreId) => {
    const { error } = await supabase.rpc('delete_shot', { p_shot_id: shotId })
    if (error) {
      Alert.alert('Remove failed', userMessage(error))
      seededForRef.current = null // the shot is back: reseed the map from `shots`
      return false
    }
    onShotRemoved(shotId)
    // The RPC re-tallied hole_scores server-side; read the row back.
    const { data } = await supabase.from('hole_scores').select('*').eq('id', holeScoreId).single()
    if (data) onHoleScoreChanged(data as HoleScoreRow)
    return true
  })
  const shots = useMemo(
    () => removal.hidden.reduce((acc, id) => withoutShot(acc, id), shotsProp),
    [shotsProp, removal.hidden],
  )

  const currentHole = useMemo(
    () => holes.find((h) => h.number === holeNumber) ?? null,
    [holes, holeNumber],
  )
  const currentHoleScore = useMemo(() => {
    const hs = currentHole ? holeScores.find((h) => h.hole_id === currentHole.id) ?? null : null
    if (!hs) return null
    let rows = shotsProp.filter((s) => s.hole_score_id === hs.id)
    return removal.hidden.reduce((acc, id) => {
      const row = rows.find((r) => r.id === id)
      if (!row) return acc
      rows = rows.filter((r) => r.id !== id)
      return holeScoreAfterDelete(acc, row, rows.length)
    }, hs)
  }, [holeScores, currentHole, shotsProp, removal.hidden])

  // Tee-resolved par/yards/stroke_index/tee-location — hole_tees override
  // for the round's resolved tee (if any) over the base holes row, with
  // hole_scores.par folded in. Sparse by design; falls through to base
  // values for the common case (no override yet).
  const resolvedHole = useMemo(() => {
    if (!currentHole) return null
    const teeOverride = resolvedCourseTeeId
      ? holeTees.find(
          (ht) => ht.hole_id === currentHole.id && ht.course_tee_id === resolvedCourseTeeId,
        ) ?? null
      : null
    return resolveHole(currentHole, teeOverride, {
      par: currentHoleScore?.par,
      stroke_index: currentHoleScore?.stroke_index,
    })
  }, [currentHole, currentHoleScore?.par, currentHoleScore?.stroke_index, holeTees, resolvedCourseTeeId])

  const storedPin: LatLng | null = useMemo(
    () =>
      currentHole?.pin_lat != null && currentHole?.pin_lng != null
        ? { lat: currentHole.pin_lat, lng: currentHole.pin_lng }
        : null,
    [currentHole],
  )
  const roundPin: LatLng | null = useMemo(
    () =>
      currentHoleScore?.pin_lat != null && currentHoleScore?.pin_lng != null
        ? { lat: currentHoleScore.pin_lat, lng: currentHoleScore.pin_lng }
        : null,
    [currentHoleScore],
  )
  const effectivePin = roundPin ?? storedPin
  const tee: LatLng | null = useMemo(
    () =>
      resolvedHole?.teeLat != null && resolvedHole?.teeLng != null
        ? { lat: resolvedHole.teeLat, lng: resolvedHole.teeLng }
        : null,
    [resolvedHole],
  )
  // Tee-first so the camera orients "up the hole" — useHoleCamera computes
  // heading from center→pin, and centering on the pin (as before) made
  // origin == target, collapsing the bearing to north-up. Pin is deliberately
  // NOT in the fallback chain, matching the live view (LiveRoundSession:
  // tee ?? courseCenter ?? ball): a hole with a round-pin but no surveyed tee
  // would otherwise resolve center == pin and re-collapse the heading. When no
  // tee resolves, courseCenter still gives a non-coincident origin.
  // effectivePin trails as a last resort BEFORE the OKC fallback — for a
  // manually-added course with no tee and null lat/lng, framing on the pin
  // (north-up, but on the hole) beats dropping the camera on Oklahoma. Pin is
  // last, so it never wins over tee/courseCenter and can't recollapse a real hole.
  const center = tee ?? courseCenter ?? effectivePin ?? OKC_FALLBACK

  const [placed, setPlaced] = useState<PlacedShot[]>([])
  const [activeIdx, setActiveIdx] = useState(0)
  // LOGGING placement mode (BALL/AIM/PIN). Ignored in REVIEW (forced
  // PLACE_BALL there so the camera stays flat top-down and the marker drags).
  const [mode, setMode] = useState<PlacementMode>('PLACE_BALL')
  // REVIEW: a fresh trailing draft is awaiting placement (tap drops it).
  const [adding, setAdding] = useState(false)
  // When set (a shot index), the "On the green?" prompt is showing for a ball
  // just placed within putting range (mirrors the live round's prompt). Yes
  // marks it a putt; No leaves it a chip/bunker. Putt DETAILS (made /
  // short-long / left-right / break) are edited on the scorecard sheet.
  const [greenPromptIdx, setGreenPromptIdx] = useState<number | null>(null)
  const aimTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Clear a pending aim-debounce on unmount (e.g. switching to the Scorecard
  // tab mid-drag) so it can't fire a write against a torn-down component.
  useEffect(() => {
    return () => {
      if (aimTimerRef.current) clearTimeout(aimTimerRef.current)
    }
  }, [])

  // Re-seed the placement list whenever the hole changes (NOT on every
  // shots-prop change, which would clobber an in-progress placement). The
  // ref tracks which hole_score we've seeded so a parent shots update from
  // our own persist doesn't reset the user's work.
  useEffect(() => {
    const key = currentHoleScore?.id ?? `none-${holeNumber}`
    const hsId = currentHoleScore?.id
    const existing = hsId
      ? shots
          .filter(
            (s): s is ShotRow & { start_lat: number; start_lng: number } =>
              s.hole_score_id === hsId && s.start_lat != null && s.start_lng != null,
          )
          .sort((a, b) => a.shot_number - b.shot_number)
          .map<PlacedShot>((s) => ({
            id: s.id,
            shotNumber: s.shot_number,
            start: { lat: s.start_lat, lng: s.start_lng },
            aim:
              s.aim_lat != null && s.aim_lng != null
                ? { lat: s.aim_lat, lng: s.aim_lng }
                : null,
            ob: s.ob === true,
          }))
      : []
    if (seededForRef.current === key) {
      // `shots` load AFTER `hole_scores` (parent's useFocusEffect), so the
      // first seed for a hole can land before the real shots arrive → an
      // empty draft. Adopt the real shots when they show up, but ONLY while
      // the user hasn't started placing (every entry still an un-persisted
      // draft) so our own persist writes never clobber in-progress work.
      // Once adopted, `placed` has ids → this branch is a no-op (loop-safe).
      if (existing.length > 0 && placed.every((s) => s.id == null)) {
        setPlaced(existing)
        setActiveIdx(existing.length - 1)
        setMode('PLACE_BALL')
        setAdding(false)
      }
      return
    }
    seededForRef.current = key
    const seeded =
      existing.length > 0
        ? existing
        : [{ id: null, shotNumber: 1, start: null, aim: null }]
    setPlaced(seeded)
    setActiveIdx(seeded.length - 1)
    setMode('PLACE_BALL')
    setAdding(false)
  }, [currentHoleScore?.id, holeNumber, shots, placed])

  const active = placed[activeIdx] ?? null
  const activeShotRow = useMemo(
    () => (active?.id ? shots.find((s) => s.id === active.id) ?? null : null),
    [shots, active?.id],
  )
  // Next shot after the active one — its start is the active shot's end, so
  // core's summarizeShotParts can haversine a distance when
  // distance_to_target is null.
  const activeShotNext = useMemo(
    () =>
      activeShotRow
        ? shots.find(
            (s) =>
              // `shots` is round-wide; shot_number restarts per hole.
              s.hole_score_id === activeShotRow.hole_score_id &&
              s.shot_number === activeShotRow.shot_number + 1,
          ) ?? null
        : null,
    [shots, activeShotRow],
  )

  // The actually-placed shots, paired with their index in `placed`. The
  // review stepper walks this list; an un-placed trailing draft (while
  // adding) is excluded so "Shot N of M" counts only real shots.
  const placedReal = useMemo(
    () => placed.flatMap((s, i) => (s.start ? [{ s, i, start: s.start }] : [])),
    [placed],
  )
  const activePos = placedReal.findIndex((x) => x.i === activeIdx)
  const isLastSelected =
    placedReal.length > 0 && activePos === placedReal.length - 1

  const startedCount = useMemo(
    () => placed.filter((s) => s.start != null).length,
    [placed],
  )

  // Keep hole_scores.score honest with the placed-shot count (a placed shot
  // IS a stroke) plus this hole's penalty strokes — a stroke-and-distance OB
  // has no row of its own, so a raw row count would silently revert it
  // (#839). Scoped to this hole_score_id, never round-wide. Pure score-only
  // entry on the scorecard is untouched — this only fires when the map owns
  // shot creation for the hole.
  // Putts ride the same write (#1051): the hole's green-lie shots, as web's
  // review sheet seeds them. Only once the map has a putt, so putts typed on
  // the scorecard for a hole with none placed are left alone. `fresh` is a row
  // just written that the `shots` prop doesn't reflect yet.
  async function syncScore(count: number, fresh?: ShotRow) {
    if (!currentHoleScore) return
    const holeShots = shots.filter(
      (s) => s.hole_score_id === currentHoleScore.id && s.id !== fresh?.id,
    )
    if (fresh?.hole_score_id === currentHoleScore.id) holeShots.push(fresh)
    const obStrokes = obCount(holeShots)
    const putts = holeShots.filter((s) => isPuttShot(s.lie_type)).length
    const { data, error } = await supabase
      .from('hole_scores')
      .update({ score: count + obStrokes, ...(putts > 0 ? { putts } : {}) })
      .eq('id', currentHoleScore.id)
      .eq('round_id', roundId)
      .select()
      .single()
    if (error) {
      Alert.alert('Save failed', userMessage(error))
      return
    }
    if (data) onHoleScoreChanged(data as HoleScoreRow)
  }

  async function persistShotAt(
    idx: number,
    next: { start?: LatLng | null; aim?: LatLng | null },
  ): Promise<boolean> {
    if (!currentHoleScore) return false
    const shot = placed[idx]
    if (!shot) return false
    // A removal still on its Undo slip is deleted (and the hole renumbered) first.
    await removal.flush()
    const start = next.start !== undefined ? next.start : shot.start
    const aim = next.aim !== undefined ? next.aim : shot.aim
    if (!start) return false
    // A shot only becomes a putt via handleGreenYes's own direct update (lie_type
    // + club) — this move/aim path never sets lie_type, so the existing server
    // row (if any) is the source of truth for whether this is a putt.
    const existingRow = shot.id ? shots.find((s) => s.id === shot.id) ?? null : null
    const proj = projectShotMove({
      newStart: start,
      pin: effectivePin ?? null,
      isPutt: isPuttShot(existingRow?.lie_type ?? null),
    })
    // A recorded shot's start moved after the round was placed by hand; an
    // aim-only save leaves how it was marked alone.
    const startSource = shot.id ? startSourceAfterMove(shot.start, next.start) : undefined
    const row: Database['public']['Tables']['shots']['Insert'] = {
      hole_score_id: currentHoleScore.id,
      user_id: userId,
      shot_number: shot.shotNumber,
      start_lat: proj.startLat,
      start_lng: proj.startLng,
      ...(startSource && { start_source: startSource }),
      aim_lat: aim?.lat ?? null,
      aim_lng: aim?.lng ?? null,
      // #662 guard: undefined (pin-less non-putt) leaves distance_to_target
      // untouched instead of nulling a previously-valid value.
      ...(proj.distanceToTarget !== undefined
        ? { distance_to_target: proj.distanceToTarget }
        : {}),
      // A moved putt's length is its new start → pin (#1096). Only on a move:
      // an aim-only save keeps a length the player chose in the review.
      ...(next.start !== undefined && proj.puttDistanceFt !== undefined
        ? { putt_distance_ft: proj.puttDistanceFt }
        : {}),
    }
    if (shot.id) {
      const { data, error } = await supabase
        .from('shots')
        .update(row)
        .eq('id', shot.id)
        .eq('user_id', userId)
        .select()
        .single()
      if (error) {
        Alert.alert('Save failed', userMessage(error))
        return false
      }
      if (data) onShotUpserted(data as ShotRow)
    } else {
      const { data, error } = await supabase
        .from('shots')
        .insert(row)
        .select()
        .single()
      if (error) {
        Alert.alert('Save failed', userMessage(error))
        return false
      }
      if (data) {
        const saved = data as ShotRow
        setPlaced((prev) =>
          prev.map((s, i) => (i === idx ? { ...s, id: saved.id } : s)),
        )
        onShotUpserted(saved)
        // Count idx as started: the closure `placed` predates this shot's
        // start being set, so filtering it directly under-counts by one
        // (the score off-by-one — every hole read one stroke low). See #514 QA.
        await syncScore(
          placed.filter((s, i) => (i === idx ? true : s.start != null)).length,
          saved,
        )
      }
    }
    return true
  }

  // Map tap (LOGGING, or REVIEW only while adding) OR a marker drag (always,
  // in PLACE_BALL) lands here. A drag on an existing shot just repositions +
  // persists. A FIRST placement may trip the green prompt, then either aims
  // (logging) or drops back to review (completed).
  // A save that fails puts the stored start back and resolves false, so
  // HoleMap snaps the dragged marker back too (#1129, as the live round #1111).
  // One save at a time: `storedStart` is read from optimistic state, so a drag
  // landing mid-save would capture the first drag's unsaved spot as "stored"
  // and a failure would restore it (#1322). Refused drags snap back.
  const savingStartRef = useRef(false)
  async function handleSetBall(loc: LatLng) {
    if (!currentHoleScore || !active) {
      Alert.alert('Save failed', "That shot didn't save.")
      return false
    }
    if (savingStartRef.current) return false
    const idx = activeIdx
    const storedStart = active.start
    const wasInitial = storedStart == null
    setPlaced((prev) =>
      prev.map((s, i) => (i === idx ? { ...s, start: loc } : s)),
    )
    // Await the placement INSERT so the row + id exist before any follow-up
    // (a putt confirmation may update it). Only branch on the FIRST placement.
    savingStartRef.current = true
    let saved: boolean
    try {
      saved = await persistShotAt(idx, { start: loc })
    } finally {
      savingStartRef.current = false
    }
    if (!saved) {
      setPlaced((prev) =>
        prev.map((s, i) => (i === idx ? { ...s, start: storedStart } : s)),
      )
      return false
    }
    if (!wasInitial) return true
    // Within putting range of the pin → ask "On the green?" (mirrors the live
    // prompt) instead of forcing aim. A putt skips aiming entirely.
    if (effectivePin && distanceYards(loc, effectivePin) <= PUTTING_RADIUS_YARDS) {
      setGreenPromptIdx(activeIdx)
    } else if (completed) {
      // Review: the added shot is placed; details on the scorecard. No aim.
      setAdding(false)
    } else {
      // Logging: aim as usual.
      setMode('SET_AIM')
    }
    return true
  }

  // "On the green?" → Yes: it's a putt. Mark lie/club + pre-fill the putt
  // distance (start→pin) so the scorecard's putt editor is ready. Logging
  // auto-advances to the next shot; review drops back to the stepper.
  async function handleGreenYes() {
    const idx = greenPromptIdx
    setGreenPromptIdx(null)
    if (idx == null) return
    const shot = placed[idx]
    if (!shot?.id) {
      // The placement INSERT failed (rare — handleSetBall awaits it). Don't
      // silently advance as if the putt were recorded; surface it so the
      // player can re-place the ball.
      Alert.alert('Save failed', "That shot didn't save — try placing the ball again.")
      return
    }
    const distFt =
      shot.start && effectivePin
        ? Math.round(distanceYards(shot.start, effectivePin) * FEET_PER_YARD)
        : null
    const { data, error } = await supabase
      .from('shots')
      .update({ lie_type: 'green', club: 'putter', putt_distance_ft: distFt })
      .eq('id', shot.id)
      .eq('user_id', userId)
      .select()
      .single()
    if (error) {
      Alert.alert('Save failed', userMessage(error))
      return
    }
    if (data) {
      onShotUpserted(data as ShotRow)
      // The putt count just grew; score is unchanged (same placed shots).
      await syncScore(startedCount, data as ShotRow)
    }
    if (completed) {
      setAdding(false)
    } else {
      // Advance to the next shot (reuses the +Shot path) so you can place the
      // next ball immediately — only after the putt mark persisted.
      handleAddShot()
    }
  }

  // "On the green?" → No: not a putt (chip / bunker / fringe). Logging aims
  // it as usual; review drops back to the stepper (details on the scorecard).
  function handleGreenNo() {
    setGreenPromptIdx(null)
    if (completed) {
      setAdding(false)
    } else {
      setMode('SET_AIM')
    }
  }

  function handleSetAim(loc: LatLng) {
    void removal.flush()
    setPlaced((prev) =>
      prev.map((s, i) => (i === activeIdx ? { ...s, aim: loc } : s)),
    )
    if (aimTimerRef.current) clearTimeout(aimTimerRef.current)
    aimTimerRef.current = setTimeout(() => {
      persistShotAt(activeIdx, { aim: loc })
    }, AIM_PERSIST_DEBOUNCE_MS)
  }

  async function handleSetPin(loc: LatLng) {
    if (!currentHoleScore) return
    if (!Number.isFinite(loc.lat) || !Number.isFinite(loc.lng)) return
    const { data, error } = await supabase
      .from('hole_scores')
      .update({ pin_lat: loc.lat, pin_lng: loc.lng })
      .eq('id', currentHoleScore.id)
      .eq('round_id', roundId)
      .select()
      .single()
    if (error) {
      Alert.alert('Pin save failed', userMessage(error))
      return
    }
    if (data) onHoleScoreChanged(data as HoleScoreRow)
    setMode('PLACE_BALL')
  }

  // LOGGING "+ Shot": append a fresh draft and drop into placing it.
  function handleAddShot() {
    if (!active?.start) return // don't stack two empty drafts
    if (aimTimerRef.current) clearTimeout(aimTimerRef.current)
    void removal.flush()
    setPlaced((prev) => [
      ...prev,
      { id: null, shotNumber: prev.length + 1, start: null, aim: null },
    ])
    setActiveIdx(placed.length)
    setMode('PLACE_BALL')
  }

  function stepTo(pos: number) {
    const target = placedReal[pos]
    if (!target) return
    haptic('tick')
    setActiveIdx(target.i)
  }

  // REVIEW "+ Add shot" — only reachable off the LAST shot (#593). Reuse a
  // trailing empty draft (the empty-hole seed) if one exists; otherwise
  // append a fresh draft and select it for placement.
  function handleStartAddShot() {
    void removal.flush()
    const last = placed[placed.length - 1]
    if (last && last.start == null) {
      setActiveIdx(placed.length - 1)
    } else {
      setPlaced((prev) => [
        ...prev,
        { id: null, shotNumber: prev.length + 1, start: null, aim: null },
      ])
      setActiveIdx(placed.length)
    }
    setMode('PLACE_BALL')
    setAdding(true)
  }

  function handleCancelAdd() {
    // Drop a trailing un-placed draft we appended (but keep the sole
    // empty-hole draft so the map still has a placement target).
    const last = placed[placed.length - 1]
    if (last && last.start == null && placed.length > 1) {
      const trimmed = placed.slice(0, -1)
      setPlaced(trimmed)
      setActiveIdx(trimmed.length - 1)
    }
    setAdding(false)
  }

  // One tap, then a 5 s Undo (PST-02): the delete_shot RPC (delete, renumber,
  // re-tally in one transaction) runs when the slip goes, never before.
  function handleRemoveShot() {
    if (!active) return
    if (aimTimerRef.current) clearTimeout(aimTimerRef.current)
    if (active.id && currentHoleScore) {
      haptic('penalty')
      removal.start({
        shotId: active.id,
        holeScoreId: currentHoleScore.id,
        label: `Shot ${active.shotNumber} removed.`,
        restore: { placed, activeIdx },
      })
    } else {
      haptic('press') // an unsaved draft: nothing to undo
    }
    const nextPlaced = placed.filter((_, i) => i !== activeIdx)
    const ensured =
      nextPlaced.length > 0
        ? nextPlaced.map((s, i) => ({ ...s, shotNumber: i + 1 }))
        : [{ id: null, shotNumber: 1, start: null, aim: null }]
    setPlaced(ensured)
    setActiveIdx(Math.max(0, ensured.length - 1))
    setMode('PLACE_BALL')
    setAdding(false)
  }

  function handleUndoRemove() {
    const back = removal.undo()
    if (!back) return
    haptic('confirm')
    setPlaced(back.placed)
    setActiveIdx(back.activeIdx)
    setMode('PLACE_BALL')
    setAdding(false)
  }

  function goToHole(next: number) {
    if (next < 1 || next > holes.length) return
    if (aimTimerRef.current) clearTimeout(aimTimerRef.current)
    void removal.flush()
    onHoleChange(next)
  }

  const par = resolvedHole?.par ?? currentHole?.par ?? null

  // Hole block hero (§19.2): To Hole from the SELECTED shot's start — the
  // stepper's shot in review, the shot being placed (or else the last one
  // placed) while logging — and expected strokes from there, as the live
  // header computes them.
  const heroShot = active?.start ? active : placedReal[placedReal.length - 1]?.s ?? null
  const heroRow = heroShot?.id ? shots.find((s) => s.id === heroShot.id) ?? null : null
  const heroYards =
    heroShot?.start && effectivePin ? distanceYards(heroShot.start, effectivePin) : null
  const heroTee = isTeeLineShot(par, heroRow ? heroRow.shot_number === 1 : placedReal.length === 0)
  // A putt reads its saved putt length, in putt units, so the hero, the flag
  // callout and the stepper ("Putt · 3 ft") show one number.
  const hero = ballReadout({
    toPinYards: heroYards,
    putt: isPuttShot(heroRow?.lie_type ?? null),
    savedPuttFt: heroRow ? savedPuttFt(heroRow) : null,
    teeShot: heroTee,
    handicap: handicap ?? DEFAULT_HANDICAP,
  })
  // PST-09: the hero ticks from the old value to the new one (260 ms); a step
  // between feet and yards shows the new value at once (snapKey).
  const heroInFeet = hero?.puttFt != null
  const shownHero = useCountUp(heroInFeet ? hero.puttFt : hero?.yards ?? null, {
    duration: 260,
    snapKey: heroInFeet ? 'ft' : 'yd',
  })
  const heroDistance =
    shownHero == null
      ? null
      : splitDisplay(heroInFeet ? formatPuttDistance(shownHero, unit) : formatDistance(shownHero, unit, 1))
  const expected = hero?.expected ?? null

  // Corner (§19.9 A). While logging, the map keeps hole_scores.score equal
  // to the placed shots + penalties (syncScore), so that running tally reads
  // "N shots so far"; a score that differs came from the scorecard and shows.
  const holeScore = currentHoleScore?.score ?? 0
  const tally =
    startedCount +
    (currentHoleScore ? obCount(shots.filter((s) => s.hole_score_id === currentHoleScore.id)) : 0)
  const result: HoleResult =
    holeScore > 0 && (completed || holeScore !== tally)
      ? {
          scored: true,
          score: holeScore,
          toPar: par != null ? holeScore - par : null,
          putts: currentHoleScore?.putts ?? null,
        }
      : { scored: false, shots: startedCount }

  // Breadcrumbs (§19.3): every placed start; the selected one is the ball.
  // Its leg runs to the next start, or to the pin for the last shot unless
  // the aim line already draws that way.
  const nextStart = activePos >= 0 ? placedReal[activePos + 1]?.s.start ?? null : null
  const prevStart = activePos > 0 ? placedReal[activePos - 1]?.s.start ?? null : null
  const segEnd = active?.start ? nextStart ?? (active.aim ? null : effectivePin) : null
  const selectCrumbs = completed && !adding
  // Plate sides from the callout's solve (#1208); it runs per camera frame, so keep the array while unchanged.
  const [plateSides, setPlateSides] = useState<PlateSide[]>([])
  const onPlates = useCallback((s: PlateSide[]) => setPlateSides((o) => (o.join() === s.join() ? o : s)), [])
  const pastCrumbs = useMemo<PastCrumbs>(() => {
    const others = placedReal.filter((x) => x.i !== activeIdx)
    // Each plate names its club (#737); a shot with none shows its number only.
    const clubOf = (id: string | null) => {
      const c = id ? shots.find((r) => r.id === id)?.club : null
      return c ? shortClubLabel({ club_type: c }) : null
    }
    return {
      crumbs: others.map(({ s }, ci) => ({
        at: s.start!,
        n: s.shotNumber,
        ob: s.ob === true,
        club: clubOf(s.id),
        plate: plateSides[ci],
      })),
      path: placedReal.map((x) => x.start),
      segment: active?.start && segEnd ? [active.start, segEnd] : null,
      selectedN: active?.start ? active.shotNumber : null,
      onSelect: selectCrumbs ? (ci) => others[ci] && setActiveIdx(others[ci].i) : undefined,
    }
  }, [placedReal, activeIdx, active?.start, active?.shotNumber, segEnd, selectCrumbs, plateSides, shots])

  // Flag callout (§19.9 C) on the selected start: the aim leg while logging
  // an aimed shot, otherwise the leg to the next shot / the pin.
  const aimLeg = !completed && active?.aim ? active.aim : null
  const legEnd = aimLeg ?? nextStart ?? effectivePin
  const club = activeShotRow?.club ? formatClubLabel({ club_type: activeShotRow.club }) : null
  const legTo = aimLeg ? 'aim' : nextStart ? `to shot ${(active?.shotNumber ?? 0) + 1}` : 'to the pin'
  // A putt's leg to the pin is its putt length: saved first (core shotLegReadout).
  const leg = active?.start && legEnd
    ? shotLegReadout({
        legYards: distanceYards(active.start, legEnd),
        toPin: legTo === 'to the pin',
        putt: isPuttShot(activeShotRow?.lie_type ?? null),
        savedPuttFt: activeShotRow ? savedPuttFt(activeShotRow) : null,
      })
    : null
  const legText = leg ? (leg.puttFt != null ? formatPuttDistance(leg.puttFt, unit) : formatDistance(leg.yards, unit, 1)) : ''
  // The holing stroke (every stroke of the scored hole placed) shows the result,
  // not the hero's distance again (PST-11).
  const holed = completed && isLastSelected && legTo === 'to the pin' && result.scored && result.score === tally
  const callout = !leg
    ? null
    : holed
      ? { value: 'Holed', unit: '', sub: club ? `${club} · ${legText}` : legText }
      : { ...splitDisplay(legText), sub: club ? `${club} · ${legTo}` : legTo }
  const calloutMarkers = useMemo(
    () =>
      [...pastCrumbs.crumbs.map((c) => c.at), effectivePin, active?.aim ?? null].filter(
        (m): m is LatLng => m != null,
      ),
    [pastCrumbs.crumbs, effectivePin, active?.aim],
  )
  const plateWidths = useMemo(() => pastCrumbs.crumbs.map((c) => plateWidth(c.n, c.club)), [pastCrumbs.crumbs])
  const projectRef = useRef<Projector['current']>(null)
  const cameraListenerRef = useRef<(() => void) | null>(null)
  const onCameraChanged = useCallback(() => cameraListenerRef.current?.(), [])

  const n = active?.shotNumber ?? 1
  const [mapLoaded, setMapLoaded] = useState(false)

  // The green view (#1504 follow-up, owner pick A): the live round's key, view
  // and map layers. On a course with green maps it replaces the rocker's Pin.
  const { offline } = useAuth()
  const green = useGreenView({
    courseId: holes[0]?.course_id,
    holes,
    hole: currentHole,
    holeNumber,
    roundId,
    askWhen: false,
    pin: effectivePin,
    ball: active?.start ?? null,
    previousShots: placedReal.slice(0, Math.max(0, activePos)).map((x) => x.start),
    tee,
    userId,
    offline,
    unit,
    pinPlacementOpen: mode === 'PIN',
    onSetPin: handleSetPin,
    onStartPinPlacement: () => setMode('PIN'),
    onCancelPinPlacement: () => setMode('PLACE_BALL'),
  })
  // Android Back closes the green view: it's an overlay, not a Modal, and this
  // screen has no Back handler of its own, so Back left the round page.
  const closeGreen = green.close
  useEffect(() => {
    if (!green.open) return
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      closeGreen()
      return true
    })
    return () => sub.remove()
  }, [green.open, closeGreen])
  useEffect(() => {
    onGreenOpen(green.open)
    return () => onGreenOpen(false)
  }, [green.open, onGreenOpen])
  // Bottom-left over the map: the rocker while logging, the green key above it.
  const keyBottom = completed ? ROCKER_BOTTOM : ROCKER_BOTTOM + 47 + 8
  const cornerH = green.hasGreens ? keyBottom + 103 : ROCKER_BOTTOM + 47
  const cornerW = green.hasGreens ? 124 : 186

  const wayfinderClear = completed && !green.hasGreens ? 36 : cornerH + 4

  return (
    <View style={{ flex: 1, backgroundColor: P.chrome }}>
      {/* The green view covers the hole block, the map and its controls:
          screen readers can't reach behind it either (#1904, as #1899 live). */}
      <View
        style={{ flex: 1 }}
        accessibilityElementsHidden={green.open}
        importantForAccessibility={green.open ? 'no-hide-descendants' : 'auto'}
      >
      <CoachTarget id="past.hole">
      <PastHoleBlock
        holeNumber={holeNumber}
        holeCount={holes.length}
        par={par}
        yardsLabel={resolvedHole?.yards ? formatDistance(resolvedHole.yards, unit) : null}
        result={result}
        distance={heroDistance}
        emptyLabel={effectivePin ? 'no shot\nplaced yet' : undefined}
        expected={expected}
        handicap={handicap}
        onPrev={() => goToHole(holeNumber - 1)}
        onNext={() => goToHole(holeNumber + 1)}
      />
      </CoachTarget>

      <View style={{ flex: 1 }}>
        <HoleMap
          center={center}
          fitHole={(placed[0]?.start ?? tee) && effectivePin ? [(placed[0]?.start ?? tee)!, effectivePin] : null}
          pin={storedPin}
          roundPin={roundPin}
          aim={active?.aim ?? null}
          ball={active?.start ?? null}
          pastCrumbs={pastCrumbs}
          projectRef={projectRef}
          onCameraChanged={onCameraChanged}
          // REVIEW is always flat top-down (PLACE_BALL) so the selected marker
          // drags; LOGGING follows the Ball/Aim/Pin rocker.
          phase={completed && mode !== 'PIN' ? 'PLACE_BALL' : mode}
          // Review: tap-to-place only while adding a new shot (otherwise
          // drag-only so stray taps don't move the selected shot). Logging:
          // always tap-to-place.
          tapToPlaceBall={completed ? adding : true}
          // The rocker "sets what a map tap does" (§19.4): Aim mode taps aim.
          tapToSetAim={!completed}
          gpsPosition={null}
          courseCenter={courseCenter}
          holeNumber={holeNumber}
          onSetAim={handleSetAim}
          onSetBall={handleSetBall}
          onPlacePin={handleSetPin}
          showLocationPuck={false}
          // No GPS here, and nothing floats over this map's bottom edge —
          // its controls are a solid panel below it.
          aimBallInset={50}
          // Clear of the Mapbox logo, and the mode rocker while logging.
          wayfinderBottom={{ clear: wayfinderClear }}
          overlayMode="tee"
          arcWidthYards={0}
          circleRadiusYards={0}
          greenLayers={green.mapLayers}
          onMapLoaded={() => setMapLoaded(true)}
        />
        <MapCurtain lifted={mapLoaded} />
        {callout && active?.start && mode !== 'PIN' && (
          <ShotCallout
            projectRef={projectRef}
            cameraListenerRef={cameraListenerRef}
            anchor={active.start}
            end={legEnd}
            prev={prevStart}
            markers={calloutMarkers}
            crumbCount={pastCrumbs.crumbs.length}
            plateWidths={plateWidths}
            onPlates={onPlates}
            avoidCorner={completed && !green.hasGreens ? undefined : { w: MARGIN + cornerW + 4, h: cornerH + 4 }}
            value={callout.value}
            unit={callout.unit}
            sub={callout.sub}
          />
        )}
        {!completed && (
          // Bottom-left over the map, lifted clear of the Mapbox logo (ToS).
          <View style={{ position: 'absolute', left: MARGIN, bottom: ROCKER_BOTTOM }}>
            <CoachTarget id="past.modes">
              <ModeRocker value={mode} onChange={setMode} aimDisabled={!active?.start} noPin={green.hasGreens} />
            </CoachTarget>
          </View>
        )}
        {green.hasGreens && <View style={{ position: 'absolute', left: MARGIN, bottom: keyBottom }}><CoachTarget id="past.green">{green.key}</CoachTarget></View>}
        <UndoSlip label={removal.slip?.label ?? null} bottom={ROCKER_BOTTOM} onUndo={handleUndoRemove} />
      </View>

      <PastControls
        completed={completed}
        mode={mode}
        hasPin={effectivePin != null}
        n={n}
        placedNow={active?.start != null}
        startedCount={startedCount}
        onlyDraft={placed.length <= 1}
        adding={adding}
        addingNumber={active?.shotNumber ?? placedReal.length + 1}
        count={placedReal.length}
        pos={activePos}
        summary={summarizeShot(activeShotRow, activeShotNext, unit)}
        isLast={isLastSelected}
        canEdit={active?.id != null}
        onMode={setMode}
        onRemove={handleRemoveShot}
        onAdd={handleAddShot}
        onStartAdd={handleStartAddShot}
        onCancelAdd={handleCancelAdd}
        onStep={stepTo}
        onEdit={() => {
          const id = active?.id
          if (id) void removal.flush().then(() => onEditShot(id))
        }}
      />
      </View>

      {/* "On the green?" — mirrors the live round prompt. Yes → it's a putt
          (no aim, details on the scorecard); No → aim as a chip/bunker shot
          (logging) or just place it (review). */}
      <ConfirmDialog
        visible={greenPromptIdx != null}
        title="On the green?"
        message="Within 30 yd of the pin — were you putting, or chipping/in a bunker?"
        confirmLabel="Yes, I'm putting"
        cancelLabel="No"
        onConfirm={handleGreenYes}
        onCancel={handleGreenNo}
      />
      {green.view}
    </View>
  )
}

function splitDisplay(text: string): { value: string; unit: string } {
  const [value = '', unit = ''] = text.split(' ')
  return { value, unit }
}
