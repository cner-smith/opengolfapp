import { useCallback, type Dispatch } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import type { User } from '@supabase/supabase-js'
import type { Database } from '@oga/supabase'
import {
  autoAimPoint,
  clubTypicalDistance,
  DEFAULT_HANDICAP,
  haversineYards,
  holedOutByScore,
  inferHoleStats,
  isPuttShot,
  obCount,
  projectShotMove,
  reviewedRowToShotFields,
  startSourceAfterMove,
  type CaptureMode,
} from '@oga/core'
import type { PlacedPoint } from '../../../components/round/RoundMap'
import type { ReviewedShotRow } from '../../../components/round/HoleReviewSheet'
import { useCreateShot, useCreateShots, useUpdateShot } from '../../../hooks/useShots'
import { useUpsertHoleScore } from '../../../hooks/useHoleScores'
import { useCompleteRound } from '../../../hooks/useCompleteRound'
import { useDeleteRound } from '../../../hooks/useRounds'
import { useProfile } from '../../../hooks/useProfile'
import { supabase } from '../../../lib/supabase'
import { toUserMessage } from '../../../lib/errors'
import type { HoleViewAction } from '../state/holeViewReducer'
import type { UseRoundDataResult } from './useRoundData'
import type { UseClubDispersionResult } from './useClubDispersion'

type HoleRow = Database['public']['Tables']['holes']['Row']

const UNSEEN_SHOTS_MESSAGE =
  'This hole has shots logged somewhere else since you opened the page. Reload the page to see them.'

// Last drag-edit on a saved shot. Surfaces the Undo button on the
// bottom chrome for 5s after every drag, then clears itself.
// Holds the previous coords so the undo can restore them via the same
// mutation path the drag took. `field` is the column the drag
// touched ('start' = start_lat/lng + distance_to_target, 'aim' =
// aim_lat/lng).
export type ShotDragUndo = {
  shotId: string
  field: 'start' | 'aim'
  prev: {
    lat: number | null
    lng: number | null
    distanceToTarget?: number | null
    puttDistanceFt?: number | null
  }
  label: string
}

interface UseRoundActionsInput {
  roundId: string | undefined
  user: User | null
  profile: ReturnType<typeof useProfile>
  data: UseRoundDataResult
  /** True when this session was opened as a live round (mode=live / the
   *  map view). Live entry auto-spawns the aim point; past-round review
   *  keeps the explicit aim prompt. Captured once at mount by the page. */
  isLiveEntry: boolean
  /** Live capture mode (rounds.capture_mode). 'track_patterns' auto-spawns an
   *  aim per shot; 'just_track' records location only — no aim. */
  captureMode: CaptureMode
  pinOverride: PlacedPoint | null
  teeOverride: PlacedPoint | null
  /** The club the map picks for a start→pin distance; its typical distance
   *  caps the auto-spawned aim, as on mobile. */
  selectClub: UseClubDispersionResult['selectClub']
  placedAims: (PlacedPoint | null)[]
  /** Parallel to placedAims — true while an aim is still the auto-spawned
   *  suggestion. Auto/untouched aims are NOT persisted on save. */
  placedAimAuto: boolean[]
  shotDragUndo: ShotDragUndo | null
  dispatchHoleView: Dispatch<HoleViewAction>
  setShotDragUndo: (u: ShotDragUndo | null) => void
  setSavingHole: (b: boolean) => void
  setConfirmDelete: (b: boolean) => void
  setCompleteError: (s: string | null) => void
  setAimPromptOpen: (b: boolean) => void
}

export interface UseRoundActionsResult {
  ensureRealHole: (hole: HoleRow) => Promise<string>
  persistRoundPin: (point: PlacedPoint) => Promise<void>
  placeHandlers: {
    onPlace: (p: PlacedPoint) => void
    onMovePoint: (idx: number, p: PlacedPoint) => void
    onMovePin: (p: PlacedPoint) => void
    onMoveTee: (p: PlacedPoint) => void
    onClearPoints: () => void
    onUndoPoint: () => void
    onSetAim: (idx: number, p: PlacedPoint | null) => void
    onToggleAimMode: (on: boolean) => void
    onStartPlaceTee: () => void
    onStartPlacePin: () => void
    onCancelPlacement: () => void
    onDoneWithHole: () => void
    onDoneEditing: () => void
  }
  handleMoveExistingShot: (shotId: string, point: PlacedPoint) => Promise<void>
  handleMoveExistingShotAim: (shotId: string, point: PlacedPoint) => Promise<void>
  applyShotDragUndo: () => Promise<void>
  saveReviewedHole: (
    rows: ReviewedShotRow[],
    summary?: { score: number; putts: number; penalties: number },
    greenStimp?: number | null,
  ) => Promise<void>
  handleDelete: () => Promise<void>
  handleComplete: () => Promise<void>
  completeMutation: ReturnType<typeof useCompleteRound>
  deleteMutation: ReturnType<typeof useDeleteRound>
  upsertHoleScore: ReturnType<typeof useUpsertHoleScore>
  createShot: ReturnType<typeof useCreateShot>
  updateShot: ReturnType<typeof useUpdateShot>
}

export function useRoundActions(input: UseRoundActionsInput): UseRoundActionsResult {
  const {
    roundId,
    user,
    profile,
    data,
    isLiveEntry,
    captureMode,
    pinOverride,
    teeOverride,
    selectClub,
    placedAims,
    placedAimAuto,
    shotDragUndo,
    dispatchHoleView,
    setShotDragUndo,
    setSavingHole,
    setConfirmDelete,
    setCompleteError,
    setAimPromptOpen,
  } = input
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const upsertHoleScore = useUpsertHoleScore(roundId)
  const createShot = useCreateShot(roundId)
  const createShots = useCreateShots(roundId)
  const updateShot = useUpdateShot(roundId)
  const completeMutation = useCompleteRound()
  const deleteMutation = useDeleteRound()

  const {
    round,
    courseId,
    expectedHoleCount,
    activeHole,
    activeHoleScore,
    activeHoleShots,
    effectivePin,
    resolvedPar,
    scoresByHoleId,
    shotsQuery,
  } = data

  // Materialize a synthetic hole into a real `holes` row before any
  // operation that writes to hole_scores. Synthetic ids (prefixed
  // 'synthetic-') come from the no-OSM-data fallback in the `holes`
  // memo; hole_scores.hole_id has a FK to holes.id, so without this an
  // upsert would fail.
  //
  // Routed through the `insert_synthetic_hole` RPC (migration 0026) —
  // the new holes INSERT policy disallows client-side inserts for
  // crawler-imported courses (`created_by IS NULL`), so this path goes
  // through a SECURITY DEFINER function that checks `auth.uid()` owns
  // the round before bypassing RLS. ON CONFLICT inside the RPC is
  // idempotent so concurrent calls converge on the same row.
  const ensureRealHole = useCallback(
    async (hole: HoleRow): Promise<string> => {
      if (!hole.id.startsWith('synthetic-')) return hole.id
      if (!roundId) throw new Error('roundId required to materialize hole')
      // supabase-js's generated types don't yet know about this RPC
      // (regen lands separately). Cast to the narrow shape we use here.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const rpc = (supabase as any).rpc.bind(supabase) as (
        fn: 'insert_synthetic_hole',
        args: {
          p_course_id: string
          p_number: number
          p_par: number
          p_round_id: string
        },
      ) => Promise<{ data: string | null; error: { message: string } | null }>
      const { data: holeId, error } = await rpc('insert_synthetic_hole', {
        p_course_id: hole.course_id,
        p_number: hole.number,
        p_par: hole.par ?? 4,
        p_round_id: roundId,
      })
      if (error || !holeId) {
        throw new Error(error?.message ?? 'insert_synthetic_hole returned no id')
      }
      queryClient.invalidateQueries({ queryKey: ['holes', hole.course_id] })
      return holeId
    },
    [queryClient, roundId],
  )

  // The round-pin write is best-effort — we update local state synchronously
  // so the map + review sheet update immediately, then persist to
  // hole_scores.pin_lat/lng if we have a row to attach it to.
  const persistRoundPin = useCallback(
    async (point: PlacedPoint) => {
      dispatchHoleView({ type: 'PIN_OVERRIDE', point })
      const hs = activeHoleScore
      if (!hs || !roundId) return
      // Belt-and-suspenders: constrain by round_id alongside row id, so a
      // misconfigured RLS policy can't let a stray UUID write another
      // user's pin.
      const { error } = await supabase
        .from('hole_scores')
        .update({ pin_lat: point.lat, pin_lng: point.lng })
        .eq('id', hs.id)
        .eq('round_id', roundId)
      if (error && import.meta.env.DEV) {
        // Don't roll back the local override — the user's intent stays
        // visible while they retry. Surface the error for diagnostics.
        // eslint-disable-next-line no-console
        console.error('[RoundDetailPage/updatePin]', error)
      }
    },
    [activeHoleScore, roundId, dispatchHoleView],
  )

  // Push a placed shot, then either auto-spawn its aim (live entry) or
  // prompt the player to set it (past-round review). The aim seeds on the
  // start→pin line (core autoAimPoint, capped by the picked club as on
  // mobile) so the aim path + aim/remaining render immediately. SET_AIM
  // targets the slot PUSH_POINT just appended (`placedAims.length` before the
  // push), so it always lands on the new shot. Every placement flows through here now — a near-green shot is no
  // longer special-cased; its putt-ness is decided at the end-of-hole review.
  const pushShotWithAim = useCallback(
    (p: PlacedPoint) => {
      dispatchHoleView({ type: 'PUSH_POINT', point: p })
      if (isLiveEntry && captureMode === 'just_track') {
        // Just-track mode records the location only — no aim capture. The
        // end-of-hole review still infers putts and lets the player fill
        // club/lie/result; aim is simply never prompted or spawned.
      } else if (isLiveEntry && effectivePin) {
        // No club until the shot history loads: the plain 0.65, as on mobile.
        const club = selectClub(haversineYards(p.lat, p.lng, effectivePin.lat, effectivePin.lng))
        const clubYards = club ? clubTypicalDistance(club.medianDistanceYards, club.sampleSize, null)?.yards ?? null : null
        dispatchHoleView({
          type: 'SET_AIM',
          index: placedAims.length,
          point: autoAimPoint(p, effectivePin, clubYards),
          // Visual suggestion only — flagged auto so it isn't persisted unless
          // the player drags/sets it (keeps inferred aims out of dispersion).
          auto: true,
        })
      } else {
        setAimPromptOpen(true)
      }
    },
    [isLiveEntry, captureMode, effectivePin, selectClub, placedAims.length, dispatchHoleView, setAimPromptOpen],
  )

  const placeHandlers = {
    // Placing a shot just records its location. Putt-vs-not — and all shot
    // detail — is decided at the end-of-hole review, where the summary infers
    // a putt from the ball's position (green lie) and the club chip overrides
    // it. The old on-green "are you putting?" prompt + inline WebPuttingSheet
    // were redundant with that surface and were dropped for lock-step with
    // mobile (#791).
    onPlace: pushShotWithAim,
    onMovePoint: useCallback(
      (idx: number, p: PlacedPoint) =>
        dispatchHoleView({ type: 'MOVE_POINT', index: idx, point: p }),
      [dispatchHoleView],
    ),
    onMovePin: useCallback(
      (p: PlacedPoint) => {
        void persistRoundPin(p)
      },
      [persistRoundPin],
    ),
    onMoveTee: useCallback(
      (p: PlacedPoint) =>
        dispatchHoleView({ type: 'TEE_OVERRIDE', point: p }),
      [dispatchHoleView],
    ),
    onClearPoints: useCallback(
      () => dispatchHoleView({ type: 'CLEAR_POINTS' }),
      [dispatchHoleView],
    ),
    onUndoPoint: useCallback(
      () => dispatchHoleView({ type: 'POP_POINT' }),
      [dispatchHoleView],
    ),
    onSetAim: useCallback(
      (idx: number, point: PlacedPoint | null) =>
        dispatchHoleView({ type: 'SET_AIM', index: idx, point }),
      [dispatchHoleView],
    ),
    onToggleAimMode: useCallback(
      (on: boolean) => dispatchHoleView({ type: 'AIM_MODE', on }),
      [dispatchHoleView],
    ),
    onStartPlaceTee: useCallback(
      () => dispatchHoleView({ type: 'PLACEMENT_MODE', mode: 'tee' }),
      [dispatchHoleView],
    ),
    onStartPlacePin: useCallback(
      () => dispatchHoleView({ type: 'PLACEMENT_MODE', mode: 'pin' }),
      [dispatchHoleView],
    ),
    onCancelPlacement: useCallback(
      () => dispatchHoleView({ type: 'PLACEMENT_MODE', mode: null }),
      [dispatchHoleView],
    ),
    onDoneWithHole: useCallback(
      () => dispatchHoleView({ type: 'OPEN_REVIEW' }),
      [dispatchHoleView],
    ),
    onDoneEditing: useCallback(() => {
      dispatchHoleView({ type: 'EDIT_ON_MAP', editing: false })
      dispatchHoleView({ type: 'OPEN_REVIEW' })
    }, [dispatchHoleView]),
  }

  // Drag end on a saved shot's start marker. Persists the new coord and
  // recalculates distance_to_target against the current pin (skipped for
  // putts — putt distance lives on putt_distance_ft and tracking start-
  // to-pin yardage there would corrupt it). Stashes prev coords for the
  // 5s undo button.
  const handleMoveExistingShot = useCallback(
    async (shotId: string, point: PlacedPoint) => {
      const shot = activeHoleShots.find((s) => s.id === shotId)
      if (!shot) return
      // distance_to_target / putt_distance_ft live on the raw row — pull them
      // for the undo snapshot. ExistingShot only exposes coords + numbering.
      const rawShot = (shotsQuery.data ?? []).find((s) => s.id === shotId)
      const isPutt = shot.category === 'putt'
      // A full shot gets a new distance_to_target, a putt a new length (#1096);
      // undefined leaves the column alone (no pin, #662).
      const proj = projectShotMove({ newStart: point, pin: effectivePin ?? null, isPutt })
      const newDistance = isPutt ? undefined : proj.distanceToTarget
      // A start moved after it was recorded was placed by hand.
      const prevStart = shot.startLat != null && shot.startLng != null ? { lat: shot.startLat, lng: shot.startLng } : null
      const startSource = startSourceAfterMove(prevStart, point)
      // Stash prev for undo BEFORE the mutation — if the user immediately
      // drags again the second drag's prev should reflect the first
      // drag's end position, not what was on screen before either edit.
      setShotDragUndo({
        shotId,
        field: 'start',
        prev: {
          lat: shot.startLat,
          lng: shot.startLng,
          distanceToTarget:
            newDistance === undefined ? undefined : rawShot?.distance_to_target ?? null,
          puttDistanceFt:
            proj.puttDistanceFt === undefined ? undefined : rawShot?.putt_distance_ft ?? null,
        },
        label: `Shot ${shot.shotNumber} position`,
      })
      try {
        await updateShot.mutateAsync({
          id: shotId,
          updates: {
            start_lat: point.lat,
            start_lng: point.lng,
            ...(startSource ? { start_source: startSource } : {}),
            ...(newDistance !== undefined ? { distance_to_target: newDistance } : {}),
            ...(proj.puttDistanceFt !== undefined
              ? { putt_distance_ft: proj.puttDistanceFt }
              : {}),
          },
        })
      } catch (err) {
        if (import.meta.env.DEV) {
          // eslint-disable-next-line no-console
          console.error('[RoundDetailPage/moveExistingShot]', err)
        }
        setShotDragUndo(null)
      }
    },
    [activeHoleShots, shotsQuery.data, effectivePin, updateShot, setShotDragUndo],
  )

  const handleMoveExistingShotAim = useCallback(
    async (shotId: string, point: PlacedPoint) => {
      const shot = activeHoleShots.find((s) => s.id === shotId)
      if (!shot) return
      setShotDragUndo({
        shotId,
        field: 'aim',
        prev: {
          lat: shot.aimLat ?? null,
          lng: shot.aimLng ?? null,
        },
        label: `Shot ${shot.shotNumber} aim`,
      })
      try {
        await updateShot.mutateAsync({
          id: shotId,
          updates: { aim_lat: point.lat, aim_lng: point.lng },
        })
      } catch (err) {
        if (import.meta.env.DEV) {
          // eslint-disable-next-line no-console
          console.error('[RoundDetailPage/moveExistingShotAim]', err)
        }
        setShotDragUndo(null)
      }
    },
    [activeHoleShots, updateShot, setShotDragUndo],
  )

  const applyShotDragUndo = useCallback(async () => {
    const u = shotDragUndo
    if (!u) return
    setShotDragUndo(null)
    try {
      if (u.field === 'start') {
        await updateShot.mutateAsync({
          id: u.shotId,
          updates: {
            start_lat: u.prev.lat,
            start_lng: u.prev.lng,
            ...(u.prev.distanceToTarget !== undefined
              ? { distance_to_target: u.prev.distanceToTarget }
              : {}),
            ...(u.prev.puttDistanceFt !== undefined
              ? { putt_distance_ft: u.prev.puttDistanceFt }
              : {}),
          },
        })
      } else {
        await updateShot.mutateAsync({
          id: u.shotId,
          updates: { aim_lat: u.prev.lat, aim_lng: u.prev.lng },
        })
      }
    } catch (err) {
      if (import.meta.env.DEV) {
        // eslint-disable-next-line no-console
        console.error('[RoundDetailPage/applyShotDragUndo]', err)
      }
    }
  }, [shotDragUndo, updateShot, setShotDragUndo])

  const handleDelete = useCallback(async () => {
    if (!round.data) return
    try {
      await deleteMutation.mutateAsync(round.data.id)
      setConfirmDelete(false)
      navigate('/rounds')
    } catch (err) {
      setCompleteError(toUserMessage(err))
      setConfirmDelete(false)
    }
  }, [round.data, deleteMutation, navigate, setConfirmDelete, setCompleteError])

  const handleComplete = useCallback(async () => {
    if (!round.data || !courseId || !user) return
    setCompleteError(null)
    try {
      const handicap = profile.data?.handicap_index ?? DEFAULT_HANDICAP
      await completeMutation.mutateAsync({
        roundId: round.data.id,
        courseId,
        handicap,
        courseTeeId: round.data.course_tee_id,
        teeColor: round.data.tee_color,
        userId: user.id,
      })
    } catch (err) {
      setCompleteError(toUserMessage(err))
    }
  }, [round.data, courseId, user, profile.data?.handicap_index, completeMutation, setCompleteError])

  const saveReviewedHole = useCallback(
    async (
      rows: ReviewedShotRow[],
      summary?: { score: number; putts: number; penalties: number },
      greenStimp?: number | null,
    ) => {
      if (!user || !activeHole || !round.data) return
      setSavingHole(true)
      dispatchHoleView({ type: 'SAVE_ERROR', message: null })
      try {
        // Ensure a hole_score row exists; the score equals the placed
        // shot count, which is what the player just confirmed. Putts is
        // derived from the rows so the scorecard reflects what was placed
        // without needing a manual entry.
        const existing = scoresByHoleId.get(activeHole.id)
        // Match HoleReviewSheet's isPutt — putt-ness is the green lie (set
        // when a putt is placed), never club or raw distance (a near-green
        // chip isn't a putt; unmapped rows read 0).
        // Putt tally matches the SG putting engine + putt-count readers
        // (isPuttShot = green lie), so hole_scores.putts stays consistent with
        // stats. The per-row column gate (green lie AND putter) lives in
        // reviewedRowToShotFields. This is only a fallback — the review sheet
        // always passes summary.putts.
        const puttCount = rows.filter((r) => isPuttShot(r.lieType)).length
        // Materialize the synthetic hole if needed before upserting the
        // hole_score (FK to holes.id). The RPC inserts only (course_id,
        // number, par, stroke_index) — per-round tee/pin overrides
        // continue to live on hole_scores.pin_lat/lng (the round-pin
        // path). Course-level tee/pin seeding from the review save was
        // dropped in #220; track re-adding via a separate "course
        // curation from completed rounds" issue.
        const realHoleId = await ensureRealHole(activeHole)
        // Infer fairway_hit + gir from the placed shot lies. Existing
        // manual entries from HoleScoreCard win via the ?? — re-saving
        // the map review never silently overwrites a value the player
        // explicitly toggled on the scorecard.
        // Holed out when the score is exactly the placed shots' strokes (+ OB
        // and penalty strokes): lets aces / holed approaches count as GIR
        // (#669). A higher score has strokes the placed shots lack, so the
        // last one didn't go in (#1909). The sheet's onSave always passes a
        // summary (RoundDetailPage), so the fallback, which skips Penalty
        // strokes, is never what holedOutByScore reads.
        const score = summary?.score ?? rows.length + obCount(rows)
        const inferred = inferHoleStats(
          rows.map((r) => ({
            shot_number: r.shotNumber,
            lie_type: r.lieType,
            // Required: shot_number is not the stroke number on an OB hole, so
            // inferGir needs the penalty strokes to size its thresholds (#839).
            shotResult: r.shotResult,
          })),
          resolvedPar ?? activeHole.par,
          holedOutByScore(rows, score),
        )
        // Replace-all save: the shots on the hole go before the reviewed rows
        // are inserted, or a re-save would duplicate them. They go before the
        // score too: the DB refuses a score below the shot rows still on the
        // hole (0065, #1951). Shots this page hasn't loaded (logged on the
        // phone since) are never replaced unseen: nothing is written.
        const { data: onHole, error: onHoleErr } = await supabase
          .from('shots')
          .select('id, hole_scores!inner(round_id, hole_id)')
          .eq('hole_scores.round_id', round.data.id)
          .eq('hole_scores.hole_id', realHoleId)
        if (onHoleErr) throw onHoleErr
        const loaded = new Set(activeHoleShots.map((s) => s.id))
        if (onHole.some((s) => !loaded.has(s.id))) {
          dispatchHoleView({ type: 'SAVE_ERROR', message: UNSEEN_SHOTS_MESSAGE })
          return
        }
        if (onHole.length > 0) {
          const { error: delErr } = await supabase
            .from('shots')
            .delete()
            .in('id', onHole.map((s) => s.id))
            .eq('user_id', user.id)
          if (delErr) throw delErr
        }

        const hsResult = await upsertHoleScore.mutateAsync({
          id: existing?.id,
          round_id: round.data.id,
          hole_id: realHoleId,
          // A stroke-and-distance OB has no shot row of its own (the re-hit
          // is just the next struck shot number), so the struck-row count
          // alone undercounts the hole by one stroke per OB. `summary.score`
          // is the ticker the player edited on the review sheet, left alone:
          // the sheet seeds it with the stored OB rows and moves it as a
          // row's OB / Penalty flips (core seedReviewTally /
          // applyReviewRowEdit). This fallback term (rows.length +
          // obCount(rows)) only fires when the sheet didn't pass a summary
          // at all.
          score,
          putts: summary?.putts ?? puttCount,
          penalties: summary?.penalties ?? 0,
          fairway_hit: existing?.fairway_hit ?? inferred.fairway,
          gir: existing?.gir ?? inferred.gir,
          // The review closes the hole (CONTEXT.md "Finished hole"), as the
          // mobile end-of-hole review does: stats count it before the round
          // ends, and Resume lands past it. A re-review keeps the first time.
          finished_at: existing?.finished_at ?? new Date().toISOString(),
          // Persist a manually placed pin. On unmapped courses no hole_scores
          // row exists until this upsert, so persistRoundPin's update no-ops
          // and the pin lived only in pinOverride state — lost on reload and
          // then nulling shot distances on drag (#662). This is the write.
          ...(pinOverride
            ? { pin_lat: pinOverride.lat, pin_lng: pinOverride.lng }
            : {}),
          // This green, typed in the sheet before the hole had a row (#1873).
          ...(greenStimp !== undefined ? { green_stimp: greenStimp } : {}),
        })
        const hs = hsResult ?? existing
        if (!hs) throw new Error('hole_score upsert returned no row')

        // Snapshot the penalty flags of the shots about to be replaced,
        // keyed by shot_number, ONLY when the shot count hasn't changed. `rows` (this save's
        // placements) are numbered 1..M purely from THIS session's own
        // taps: placedPoints is never seeded from stored shots
        // (holeViewReducer resets it to [] on SWITCH_HOLE/AFTER_SAVE and
        // only ever appends/moves/pops), so a re-placement that adds or
        // drops even one tap re-numbers every later shot with zero
        // positional correspondence to the stored 1..N it's replacing —
        // keying by shot_number in that case would attach a stored OB flag
        // to a physically different, clean shot (silent SG corruption,
        // worse than the flag-loss bug this fix exists to prevent). Equal
        // counts don't strictly guarantee the same shots in the same order,
        // but "re-review without adding/dropping a tap" is the overwhelming
        // real case, and it's strictly better than the prior always-erase
        // behavior. A count mismatch falls back to the empty map, so
        // reviewedRowToShotFields gets no stored penalty and each row's flags
        // come only from what THIS save's own result picker set — never
        // carrying a stored flag across a renumbering (#797, #839).
        const storedPenalty =
          activeHoleShots.length === rows.length
            ? new Map(activeHoleShots.map((s) => [s.shotNumber, s.penalty ?? false]))
            : new Map<number, boolean>()

        const inserts = rows.map((row) => {
          // Persist the aim only if the player actually set/dragged it — an
          // untouched auto-spawn suggestion is dropped so it can't enter the
          // dispersion dataset (aim must be explicit to count).
          const aimIdx = row.shotNumber - 1
          const aim = placedAimAuto[aimIdx] ? null : placedAims[aimIdx] ?? null
          return {
            hole_score_id: hs.id,
            user_id: user.id,
            aim_lat: aim?.lat ?? null,
            aim_lng: aim?.lng ?? null,
            // The stored penalty is carried through the replace-all rewrite
            // when the result picker's Penalty key wasn't touched. `ob` needs
            // no stored value: the sheet seeds `shotResult: 'ob'` from the
            // stored shots at hydration, so the row is authoritative (#839).
            ...reviewedRowToShotFields(row, storedPenalty.get(row.shotNumber)),
          }
        })

        // One request for the whole hole: either every row is written or
        // none is, so a failure can't leave it half-saved (#1040). If this or
        // the score write fails, the hole has no shots until the next save; the sheet stays
        // open with the player's edits for the retry.
        await createShots.mutateAsync(inserts)
        // Cap auto-advance to the course's expected hole count — passing
        // null on the last hole keeps the player put with a cleared state.
        const nextHole =
          activeHole.number + 1 <= expectedHoleCount
            ? activeHole.number + 1
            : null
        dispatchHoleView({ type: 'AFTER_SAVE', nextHoleNumber: nextHole })
      } catch (err) {
        // The old shots may be gone already: don't keep showing them.
        queryClient.invalidateQueries({ queryKey: ['shots', 'round', round.data.id] })
        dispatchHoleView({ type: 'SAVE_ERROR', message: toUserMessage(err) })
      } finally {
        setSavingHole(false)
      }
    },
    [
      user,
      activeHole,
      activeHoleShots,
      round.data,
      scoresByHoleId,
      resolvedPar,
      ensureRealHole,
      teeOverride,
      pinOverride,
      placedAims,
      placedAimAuto,
      expectedHoleCount,
      upsertHoleScore,
      createShots,
      dispatchHoleView,
      setSavingHole,
      queryClient,
    ],
  )

  return {
    ensureRealHole,
    persistRoundPin,
    placeHandlers,
    handleMoveExistingShot,
    handleMoveExistingShotAim,
    applyShotDragUndo,
    saveReviewedHole,
    handleDelete,
    handleComplete,
    completeMutation,
    deleteMutation,
    upsertHoleScore,
    createShot,
    updateShot,
  }
}
