import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { haptic } from '../../lib/haptics'
import { playCup } from '../../lib/sounds'
import { ActivityIndicator, BackHandler, Dimensions, View } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { HoleMap, type LatLng } from './HoleMap'
import type { KeyColumn, OffscreenArrow } from './HoleMap.types'
import { HoleReviewSheet } from './HoleReviewSheet'
import { ShotStepper } from './ShotStepper'
import {
  insertedShotStart,
  isTeeLineShot,
  holeTeeBox,
  liveStrokeNumber,
  playedHoleShotIndex,
  playedHoleStroke,
  standsAtLastStart,
  tapToMarkNearPin,
  type CaptureMode,
  type ScreenBox,
  FEET_PER_YARD,
} from '@oga/core'
import { enqueueHoleScorePatch } from '../../lib/db'
import { syncPendingShots } from '../../lib/sync'
import { useAuth } from '../../hooks/useAuth'
import { useClubDispersion } from './hole/useClubDispersion'
import { useClubWheel } from './hole/useClubWheel'
import { useUserBag } from '../../hooks/useUserBag'
import { useUnits } from '../../hooks/useUnits'
import { useWind } from '../../hooks/useWind'
import { WindKey } from './WindKey'
import { getLeftHand } from '../../lib/leftHand'
import { FALLBACK_CENTER, type ActiveDialog } from './hole/types'
import { useHoleData } from './hole/useHoleData'
import { useHeroReadout } from './hooks/useHeroReadout'
import { useHoleState } from './hole/useHoleState'
import { useShotActions } from './hole/useShotActions'
import { useSummaryRows } from './hole/useSummaryRows'
import { useGreenView } from './green/GreenView'
import { HoleModals } from './hole/HoleModals'
import { LiveRoundDock, RULER_SIDE_CLEAR, useKeysFade } from './LiveRoundDock'
import { BackOnlineTag, useBackOnlineTag } from './BackOnline'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { bothTouchProps, IdleBlackout, useIdleBlackout, useMapKeysIdle } from './IdleBlackout'
import { CoachOverlay, CoachProvider, CoachTarget, useCoach } from '../help/CoachMarks'
import {
  LIVE_AIM_STEPS,
  LIVE_PLACE_STEPS,
  LIVE_PLACE_TOUR,
  LIVE_PLACE_TOUR_NEAR_GREEN,
  LIVE_PUTT_STEPS,
  NEAR_GREEN_YARDS,
  PLAYED_HOLE_STEPS,
} from './coachSteps'
import { LiveRoundHeader, RoundOptionsMenu } from './LiveRoundHeader'
import { APPR_RULER_FEET, TEE_RULER_YARDS, rulerValueAt } from './HoleMapOverlays'
import { LiveRoundError } from './LiveRoundError'
import { PuttDrop, PUTT_DROP_SHEET_DELAY_MS, ROLL_MS } from './markers/PuttDrop'
import Animated, { useReducedMotion } from 'react-native-reanimated'
import { P } from '../paper/tokens'

// Aim framing (#611 §13): the ball sits this far above the dock top, so its
// 44 dp grab disc clears the footer by 12.
const BALL_ABOVE_DOCK = 34

interface LiveRoundSessionProps {
  roundId: string | undefined
  initialHoleNumber: number
  mode: 'live' | 'past'
  // Live capture mode (rounds.capture_mode). 'just_track' saves ball
  // locations only; 'track_patterns' captures an aim per shot. Defaults to
  // 'track_patterns' at the call site.
  captureMode: CaptureMode
  // Called whenever the player navigates to a new hole. The parent uses
  // this to keep the URL in sync (router.setParams) — but never to
  // remount the screen, which is the whole point of this component.
  // Optional so the component can be tested or driven without URL sync.
  onHoleChange?: (next: number) => void
  // The round was finalized — the parent swaps to the summary (#909).
  onRoundCompleted: () => void
}

// Resident live-round screen. Owns the MapView for the full round so
// @rnmapbox/maps doesn't accumulate stranded native peers across 18
// per-hole remounts — see #264. Hole transitions are state changes
// inside this component; the underlying route never re-navigates.
export default function LiveRoundSession({
  roundId,
  initialHoleNumber,
  mode,
  captureMode,
  onHoleChange: syncHoleToUrl,
  onRoundCompleted,
}: LiveRoundSessionProps) {
  const isPastMode = mode === 'past'
  const router = useRouter()
  const { user, offline: authOffline } = useAuth()
  const { unit, toDisplay } = useUnits()

  const [holeNumber, setHoleNumber] = useState(initialHoleNumber)

  // Monotonic high-water mark of the finish-advance frontier — the "active
  // capture hole" signal for editMode below. Deliberately NOT ratcheted off
  // `holeNumber` in a generic effect (fix round 1 did that, and it was still
  // wrong — see fix round 2): peeking `‹`/`›` or jumping via the scorecard
  // moves `holeNumber` freely without this changing, so a forward peek/jump
  // can never advance the frontier either. It only moves in the ONE place a
  // hole is genuinely finished and the round advances — `onAdvanceHole`
  // below, passed to useShotActions and invoked from its `advanceAfterHole`
  // — plus the deliberate synthetic bump in `handleEditHoleOnMap` (edit mode
  // entry from a hole's own summary, not a peek). Initialized to the round's
  // resume point, same seed `holeNumber` uses.
  const [furthestHoleReached, setFurthestHoleReached] = useState(initialHoleNumber)
  // The unfinished hole the player chose to edit on the map (review ✕ / Back).
  const [editHole, setEditHole] = useState<number | null>(null)

  // Per-hole UI state — modal/dialog flags. These are
  // explicitly reset when holeNumber changes (see useEffect below) so
  // a modal left open on hole 5 doesn't reappear on hole 6.
  const [pinPlacementOpen, setPinPlacementOpen] = useState(false)
  const [scorecardOpen, setScorecardOpen] = useState(false)
  // One mutually-exclusive confirm dialog at a time. See ActiveDialog
  // in ./hole/types for the full union + rationale (#293).
  const [activeDialog, setActiveDialog] = useState<ActiveDialog>(null)
  // Confirmed in the paper dialog (a brick Delete beside a plain Cancel).
  const [deleteShotId, setDeleteShotId] = useState<string | null>(null)
  // Left-toolbar dispersion-dots toggle (T2). Drives the single-color
  // historical-shot scatter overlay; the render lands in T4. Off by
  // default — it's a summoned planning aid, not always-on clutter.
  const [dotsVisible, setDotsVisible] = useState(false)
  // Where the most recent shot's marker is when it's off-screen (HoleMap
  // measures it) — picks the OB prompt's form below (#895 B2).
  const [lastShotArrow, setLastShotArrow] = useState<OffscreenArrow | null>(null)
  // The dock footer's measured height — the aim frame keeps the ball above it.
  const [footerHeight, setFooterHeight] = useState(0)
  const [dockHeight, setDockHeight] = useState(0)
  const [rulerDrawer, setRulerDrawer] = useState<{ width: number; top: number } | null>(null)
  const [keyColumns, setKeyColumns] = useState<KeyColumn[]>([])
  const recenterRef = useRef<(() => void) | null>(null)
  // Left-hand layout (§12), device-local; re-read on focus since Profile is
  // a tab away while this screen stays mounted.
  const [lefty, setLefty] = useState(false)
  useFocusEffect(
    useCallback(() => {
      void getLeftHand().then(setLefty)
    }, []),
  )
  // Aim overlay shape + size (T3). Tee → arc band, Appr → circle ring; the
  // rail index sizes each, kept per-mode so switching modes preserves the
  // other's pick. Default Tee, widest rail.
  const [overlayMode, setOverlayMode] = useState<'tee' | 'appr'>('tee')
  const [teeRailIdx, setTeeRailIdx] = useState(0)
  const [apprRailIdx, setApprRailIdx] = useState(0)
  // Round-options overflow menu (⋮) in the header — End / Delete live behind
  // it instead of as always-visible taps, so a destructive Delete can't be
  // mis-fired. A plain absolute popover (not a Modal) so it never collides
  // with the confirm dialogs it opens (#293 one-modal-per-presenter).
  const [menuOpen, setMenuOpen] = useState(false)

  // Per-hole reset. useHoleState resets its own state (the ball,
  // last-saved-shot id) keyed on currentHoleId — we don't
  // duplicate that here. This effect covers the component-owned UI
  // state machine that those hooks can't see.
  useEffect(() => {
    setPinPlacementOpen(false)
    setEditHole(null)
    // Confirm dialogs (delete / leave / end / exit) are session-scoped and
    // stay open across hole navigation.
  }, [holeNumber])

  // External URL change → internal state. The scorecard hole-jump
  // calls router.replace which updates the ?hole= search param;
  // RoundIndex re-renders and passes a new initialHoleNumber. Without
  // this sync, useState's initial-value semantics ignore the new prop
  // and the player is stranded on the previous hole. setHoleNumber
  // bails on no-op so this doesn't loop with the inline urlSync below.
  useEffect(() => {
    setHoleNumber(initialHoleNumber)
  }, [initialHoleNumber])

  const data = useHoleData(roundId, holeNumber)
  // Views of the hole's one shot list for the props that take plain arrays.
  const shotStarts = useMemo(() => data.shots.map((s) => s.start), [data.shots])
  const shotIds = useMemo(() => data.shots.map((s) => s.id), [data.shots])
  const [backTag, closeBackTag] = useBackOnlineTag(data.refreshRound)
  // Deep-link / refresh clamp (#718): ?hole= can name a hole past the
  // round's actual count (e.g. hole=10 on a 9-hole round) — the
  // Resume-banner path (useActiveRound) already clamps to the round's
  // real hole count, this mirrors it here once data.holeCount is known,
  // instead of stranding the player on the "isn't set up" error branch.
  useEffect(() => {
    if (data.loading) return
    if (holeNumber > data.holeCount) {
      setHoleNumber(data.holeCount)
      // furthestHoleReached may have been seeded from the same bad
      // initialHoleNumber (its own useState mirrors holeNumber's initial
      // value) — its ratchet effect only ever raises it, so a downward
      // clamp here needs its own explicit correction, or the just-clamped
      // hole could transiently read as "behind the furthest" (→ editMode)
      // on load, even though it's the round's real current hole.
      setFurthestHoleReached((f) => Math.min(f, data.holeCount))
    }
  }, [data.loading, data.holeCount, holeNumber])
  const autoClubYardsRef = useRef<number | null>(null)
  const finalState = useHoleState({
    roundId,
    autoClubYardsRef,
    currentHoleId: data.currentHole?.id ?? null,
    currentHoleScoreId: data.currentHoleScore?.id ?? null,
    isPastMode,
    storedPin: data.storedPin,
    roundPin: data.roundPin,
    tee: data.tee,
    hasPriorShots: data.shotCount > 0,
  })

  // Played-hole mode (#1115): the stepper (pick, drag, Add, Delete) on any hole
  // with shots the player isn't capturing on. That's a hole revisited without
  // Resume, plus a hole finished past or chosen via editHoleOnMap (cleared on
  // hole change). Those two need the frontier check: the just-finished hole
  // stays current until Save & next moves on. A skipped hole being played live
  // stays live once its first shot is marked (cabdedd4). Indexes into
  // data.shots, so it needs at least one.
  const editMode = data.shots.length > 0 && (finalState.isRevisitingPlayedHole ||
    (holeNumber < furthestHoleReached && (!!data.currentHoleScore?.finished_at || editHole === holeNumber)))

  // Which of this hole's played shots is selected in edit mode: the picked
  // one, else the first, or none on a finished hole (#1875). The pick resets on
  // a hole switch; clamped into bounds whenever the shot count changes (e.g.
  // after a delete shrinks it).
  // Reset in the render that sees the new hole, not an effect after it: the
  // hero's roll key reads the index, and a render with the new hole and the
  // old index turned the hero a second time (LIV-08).
  const [pickedShotIdx, setPickedShotIdx] = useState<number | null>(null)
  const [idxHole, setIdxHole] = useState(holeNumber)
  if (idxHole !== holeNumber) {
    setIdxHole(holeNumber)
    setPickedShotIdx(null)
  }
  useEffect(() => {
    setPickedShotIdx((i) => (i == null ? null : Math.min(i, Math.max(0, data.shots.length - 1))))
  }, [data.shots.length])
  const activeShotIdx = playedHoleShotIndex(pickedShotIdx, !!data.currentHoleScore?.finished_at)
  const activeShot = activeShotIdx == null ? undefined : data.shots[activeShotIdx]

  // A holed putt whose review was never saved (app killed / relaunched with the
  // sheet up) resumes in PLACE_BALL as "next shot". Reopen the review once per
  // hole instead. Decided on the first evaluation where the made putt is
  // known, so closing the sheet in-session never re-pops it.
  const holedReviewCheckedRef = useRef<string | null>(null)
  const holeScoreId = data.currentHoleScore?.id ?? null
  useEffect(() => {
    if (!data.lastShotHoled || !holeScoreId) return
    if (holedReviewCheckedRef.current === holeScoreId) return
    holedReviewCheckedRef.current = holeScoreId
    if (finalState.roundState === 'PLACE_BALL' && !data.currentHoleScore?.finished_at) {
      finalState.setRoundState('SUMMARY')
    }
  }, [data.lastShotHoled, holeScoreId])

  // Camera anchors on the tee box — the player's starting point. Pin/green
  // is intentionally NOT a fallback; it would mis-frame the hole every time.
  // Course centroid is the next-best landing if no per-hole layout exists,
  // and the hard-coded US-center FALLBACK_CENTER is the absolute last
  // resort (course rows missing lat/lng entirely).
  const center: LatLng = useMemo(() => {
    if (data.tee) return data.tee
    // Course centroid beats GPS — without hole data the player may not be
    // at the course yet, so GPS ball position is the wrong anchor.
    if (data.courseCenter) return data.courseCenter
    if (finalState.ball) return finalState.ball
    return FALLBACK_CENTER
  }, [
    data.tee?.lat,
    data.tee?.lng,
    data.courseCenter?.lat,
    data.courseCenter?.lng,
    finalState.ball?.lat,
    finalState.ball?.lng,
  ])
  // Wind (#462): one forecast per round; the key turns with the map.
  const [mapHeading, setMapHeading] = useState(0)
  // The wind key over the map (6 dp of air): the wayfinder and bunker tags keep off it.
  const [windBox, setWindBox] = useState<ScreenBox | null>(null)
  const wind = useWind(user?.id, isPastMode ? undefined : roundId, data.tee ?? data.courseCenter ?? null)

  // Tee box: core holeTeeBox, the same rule as web and the past-round map
  // (#1483). Shot 1 is the saved first shot; before it is saved, the ball and
  // aim being placed (shotNumber 1). `data.tee` is the stored course tee until
  // a first shot exists, never the surveyed tee once one does.
  const teeBox = useMemo<[LatLng, LatLng] | null>(() => {
    const placing = data.shotNumber === 1 && finalState.ball
      ? { start: finalState.ball, aim: finalState.aim }
      : null
    return holeTeeBox(data.shots[0] ?? null, placing, data.tee, data.roundPin ?? data.storedPin)
  }, [
    data.tee?.lat,
    data.tee?.lng,
    data.shotNumber,
    data.shots,
    finalState.ball?.lat,
    finalState.ball?.lng,
    finalState.aim?.lat,
    finalState.aim?.lng,
    data.roundPin?.lat,
    data.roundPin?.lng,
    data.storedPin?.lat,
    data.storedPin?.lng,
  ])

  // Per-club dispersion from the player's whole history (one query/session).
  // The overlay shows the club whose median distance best matches the current
  // ball→aim distance; a tee shot with no aim yet falls back to the longest
  // club. Clubs with too little data simply produce no overlay (null).
  const { selectClub, byClub } = useClubDispersion(user?.id)
  const { bag } = useUserBag({ seedIfEmpty: true })
  // In edit mode the hero reads the selected shot's start (#1115).
  const heroBall = editMode ? activeShot?.start ?? null : finalState.ball

  // Overlay sizing from the ruler. At rest it's the preset; while a finger
  // drags the ruler it's a fractional ruler position for the active mode. Circle radius = diameter-ft ÷ 2 ÷ 3.
  const [scrubPos, setScrubPos] = useState<number | null>(null)
  const railIndex = overlayMode === 'tee' ? teeRailIdx : apprRailIdx
  const railPos = scrubPos ?? railIndex
  const arcWidthYards = rulerValueAt(TEE_RULER_YARDS, overlayMode === 'tee' ? railPos : teeRailIdx)
  const circleRadiusYards =
    rulerValueAt(APPR_RULER_FEET, overlayMode === 'appr' ? railPos : apprRailIdx) / 2 / FEET_PER_YARD
  const selectRail = (i: number) => {
    setScrubPos(null)
    if (overlayMode === 'tee') setTeeRailIdx(i)
    else setApprRailIdx(i)
  }

  // Each new shot opens on the ruler its shot calls for (#964): the Tee arc
  // only for a par 4/5 drive, the Appr circle for everything else — a par-3
  // tee shot included, which strokes gained counts as an approach. A manual
  // switch holds for the rest of that shot.
  // Skipped until the hole loads, so a par 3 is never first guessed as a 4.
  const holePar = data.resolvedHole?.par ?? data.currentHoleScore?.par ?? data.currentHole?.par
  // Live, the shot the player stands at: the last saved one while the GPS ball
  // is still on its start (marked on the tee = still the tee shot), else the next.
  const atLastStart = finalState.roundState === 'PLACE_BALL' &&
    standsAtLastStart(finalState.ballSource, finalState.ball, data.shots[data.shots.length - 1]?.start ?? null, data.lastShotPutt)
  // Penalties left out: the shot (row) number, as SG's off-the-tee rule reads it.
  const teeShot = isTeeLineShot(holePar, editMode ? activeShotIdx === 0 : liveStrokeNumber(data.shotNumber - 1, [], atLastStart) === 1)
  useEffect(() => {
    if (holePar == null) return
    setOverlayMode(teeShot ? 'tee' : 'appr')
  }, [holeNumber, teeShot, holePar, editMode, activeShotIdx])

  // On the green: putting, or walking to the ball after a missed putt.
  const onGreenLive = finalState.roundState === 'PUTTING' ||
    (!editMode && finalState.roundState === 'PLACE_BALL' && data.lastShotPutt && !data.lastShotHoled)
  const { ballToPinYards, puttDistanceFt, hero, heroDistance, handicap } = useHeroReadout({
    userId: user?.id, heroBall, pin: data.roundPin ?? data.storedPin, teeShot, unit, toDisplay,
    editMode, selected: activeShot?.captured, puttingLive: onGreenLive,
  })

  // "Made it" (#611 §15): the ball rolls into the cup over the committed
  // state; the review sheet waits until 100 ms after the drop. Skipped under
  // reduce motion or when the ball / cup can't be put on screen.
  const projectRef = useRef<((pts: LatLng[]) => Promise<[number, number][] | null>) | null>(null)
  const [puttDrop, setPuttDrop] = useState<{ from: [number, number]; to: [number, number] } | null>(null)
  const [sheetHeld, setSheetHeld] = useState(false)
  const reviewOpen = finalState.roundState === 'SUMMARY' && !sheetHeld
  const reduceMotion = useReducedMotion()
  const endPuttDrop = useCallback(() => setPuttDrop(null), [])
  const playPuttDrop = async () => {
    const cup = data.roundPin ?? data.storedPin
    if (reduceMotion || !finalState.ball || !cup) return
    setSheetHeld(true)
    setTimeout(() => setSheetHeld(false), PUTT_DROP_SHEET_DELAY_MS)
    const pts = await projectRef.current?.([finalState.ball, cup]).catch(() => null)
    const { width, height } = Dimensions.get('window')
    const onScreen = (p?: [number, number]) => !!p && p[0] >= 0 && p[0] <= width && p[1] >= 0 && p[1] <= height
    if (onScreen(pts?.[0]) && onScreen(pts?.[1])) setPuttDrop({ from: pts![0]!, to: pts![1]! })
    else setSheetHeld(false)
  }

  const totalShotsThisHole = data.shotCount

  // The dots' club is chosen by the SHOT distance (ball→pin), not ball→aim —
  // so nudging the aim doesn't swap clubs and make the pattern flicker. The
  // dots are still PLACED around the aim (in HoleMap); only WHICH club's
  // pattern shows is pinned to the shot you're facing. Null (no pin / tee
  // shot) → selectClub falls back to the longest club.
  const { wheelRows, autoClub, wheelClub, setClubOverride, wheelOpen, setWheelOpen } =
    useClubWheel({ bag, byClub, selectClub, ballToPinYards, holeNumber, totalShotsThisHole })
  autoClubYardsRef.current = wheelRows.find((r) => r.club === autoClub)?.typicalYards ?? null

  // Near the pin GPS is off by the whole putt: the player taps the ball instead
  // (owner, 2026-11-28). Same radius that makes a Mark a putt.
  const markPin = data.roundPin ?? data.storedPin ?? null
  const tapToMark = !isPastMode && tapToMarkNearPin({
    shotsThisHole: totalShotsThisHole, ballSource: finalState.ballSource, ball: finalState.ball, pin: markPin,
  })
  // Arriving there, close in on the player once per shot, as the GPS key does;
  // a later pinch stays the player's. Keyed so GPS jitter across the 30 yd
  // line doesn't recentre again.
  const tapRecentredRef = useRef<string | null>(null)
  useEffect(() => {
    const key = `${holeNumber}:${totalShotsThisHole}`
    if (!tapToMark || tapRecentredRef.current === key) return
    tapRecentredRef.current = key
    recenterRef.current?.()
  }, [tapToMark, holeNumber, totalShotsThisHole])
  // The Pattern key draws the wheel club's shots around the aim.
  const pattern = useMemo(() => {
    const d = dotsVisible && wheelClub ? byClub.get(wheelClub) : undefined
    return d ? { points: d.points, dispersion: d.dispersion } : null
  }, [dotsVisible, wheelClub, byClub])

  // Manual ball placement: the player's spot holds until the shot is saved
  // (liveBall). The map drag/tap goes through here.
  const placeBallManually = (loc: LatLng, by: 'tap' | 'drag') => finalState.dispatchBall({ type: 'placed', at: loc, by })

  const actions = useShotActions({
    id: roundId,
    user,
    holeNumber,
    captureMode,
    data,
    state: finalState,
    setPinPlacementOpen,
    setActiveDialog,
    // URL sync fires here — only on user-driven navigation (Next /
    // Prev / Finish), not on every render. A reactive useEffect that
    // depended on the parent's onHoleChange prop looped because the
    // prop was a new arrow on every parent render → effect re-fired →
    // setParams → parent re-render → ...
    onHoleChange: (next) => {
      setHoleNumber(next)
      syncHoleToUrl?.(next)
    },
    // Fires ONLY from advanceAfterHole (a genuine finish) — see the prop's
    // own doc comment in useShotActions.ts. This is the one place
    // `furthestHoleReached` is allowed to move off a `holeNumber` change;
    // navigateHole's peeks go through `onHoleChange` above instead, which
    // never touches it (fix round 2, C1 residual).
    onAdvanceHole: (next, rewind) => {
      setFurthestHoleReached((f) => (rewind ? next : Math.max(f, next)))
      setHoleNumber(next)
      syncHoleToUrl?.(next)
    },
    onRoundCompleted,
  })

  // The green view (#1381): the mini green key, the view, and its map layers.
  const green = useGreenView({
    courseId: data.round?.course_id,
    holes: data.holes,
    hole: data.currentHole,
    holeNumber,
    roundId,
    askWhen: true,
    pin: data.roundPin ?? data.storedPin,
    ball: heroBall,
    previousShots: shotStarts,
    tee: data.tee,
    userId: user?.id,
    offline: authOffline,
    unit,
    pinPlacementOpen,
    onSetPin: actions.persistRoundPin,
    onStartPinPlacement: () => setPinPlacementOpen(true),
    onCancelPinPlacement: () => setPinPlacementOpen(false),
  })

  // Coach marks (#900): what's on screen in this state; first-time tips open
  // on their own, "?" shows them all. Nothing while a sheet / dialog / menu
  // is up; a played hole shows its own (#1115).
  const rs = finalState.roundState
  const coachSteps =
    menuOpen || pinPlacementOpen || activeDialog || green.open
      ? null
      : editMode ? PLAYED_HOLE_STEPS : rs === 'PLACE_BALL' ? LIVE_PLACE_STEPS : rs === 'SET_AIM' ? LIVE_AIM_STEPS : rs === 'PUTTING' ? LIVE_PUTT_STEPS : null
  const nearGreen = ballToPinYards != null && ballToPinYards <= NEAR_GREEN_YARDS
  const coach = useCoach(
    coachSteps,
    coachSteps === LIVE_PLACE_STEPS ? (nearGreen ? LIVE_PLACE_TOUR_NEAR_GREEN : LIVE_PLACE_TOUR) : coachSteps,
  )

  const idle = useIdleBlackout({
    paused: activeDialog != null || scorecardOpen || deleteShotId != null,
    reading: rs === 'SET_AIM' || coach.steps != null || green.open,
    draggingRef: finalState.ballDraggingRef,
  })
  const keysIdle = useMapKeysIdle()
  // The tips point at the keys, so the keys stay awake while they're open.
  const keysAwake = keysIdle.awake || coach.steps != null
  const windFade = useKeysFade(keysAwake)

  // Android Back (#915): menu/pin/aim aren't Modals; runs before the router's listener (newest first).
  // Only while this screen is focused: the session stays mounted behind Home
  // after Leave, and its "Leave round?" Modal would show over Home (#1032).
  useFocusEffect(useCallback(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (idle.black) { idle.wake(); return true } // Back only wakes it (#1121)
      if (coach.steps) return false // the tips' own handler closes them
      if (data.loading || data.error || !data.round || !data.currentHole || !data.currentHoleScore) return false
      // The review sheet owns Back while it shows. This effect re-subscribes on
      // most renders, and RN runs the newest listener first, so without this
      // it jumped ahead of the sheet's and asked "Leave round?" (#971).
      if (reviewOpen) return false
      // Editing a hole that isn't saved yet (review ✕ / Back): Back returns
      // to its review rather than asking to leave the round (#938).
      const editingUnsaved = holeNumber < furthestHoleReached && data.shots.length > 0 &&
        !data.currentHoleScore.finished_at && editHole === holeNumber
      if (green.open) green.close()
      else if (wheelOpen) setWheelOpen(false)
      else if (menuOpen) setMenuOpen(false)
      else if (pinPlacementOpen) setPinPlacementOpen(false)
      else if (editingUnsaved && finalState.roundState === 'PLACE_BALL') finalState.setRoundState('SUMMARY')
      else if (finalState.roundState !== 'SET_AIM') setActiveDialog('leave')
      else { finalState.setAim(null); finalState.setRoundState('PLACE_BALL') } // = onRePlaceBall
      return true
    })
    return () => sub.remove()
  }, [wheelOpen, menuOpen, pinPlacementOpen, finalState, data, holeNumber, furthestHoleReached, editHole, sheetHeld, idle.black, green.open, coach.steps]))

  const summaryRows = useSummaryRows(finalState.roundState, data, actions.shotObs, bag, byClub)


  // Live OB prompt (#895 B2) — offered while placing the ball with a shot
  // already on this hole, the states the old bottom-row chip showed in. It
  // rides on the last shot's marker while that's on-screen (HoleMap), and is
  // an edge tab above the CTA while it isn't (MapBottomChrome).
  const obPromptActive =
    finalState.roundState === 'PLACE_BALL' &&
    !pinPlacementOpen &&
    !editMode &&
    !finalState.isRevisitingPlayedHole &&
    totalShotsThisHole > 0 &&
    // A putt can't go out of bounds.
    !data.lastShotPutt &&
    !actions.saving


  // Edit-mode marker drag → reposition via the online-first moveShot. A failed
  // move resolves false, so HoleMap snaps the marker back (#1111).
  // Done waits for an in-flight move (#1113): the review builds its rows once,
  // from the shots loaded when it opens, so opening first showed — and saved —
  // the start from before the move.
  const moveInFlightRef = useRef<Promise<boolean> | null>(null)
  const handleEditModeMove = async (loc: LatLng, by: 'tap' | 'drag') => {
    const shotId = activeShot?.id
    if (!shotId) return false
    moveInFlightRef.current = actions.moveShot(shotId, loc, by)
    return moveInFlightRef.current
  }

  const handleDeleteActiveShot = () => setDeleteShotId(activeShot?.id ?? null)

  // Add inserts a shot after the selected one and selects it, ready to drag into place (#1114).
  const [adding, setAdding] = useState(false)
  const handleAddShot = async () => {
    const after = activeShot
    if (!after || activeShotIdx == null) return
    const start = insertedShotStart(after.start, data.shots[activeShotIdx + 1]?.start ?? null, data.roundPin ?? data.storedPin ?? null)
    setAdding(true)
    if (await actions.insertShot(after.id, start)) setPickedShotIdx(activeShotIdx + 1)
    setAdding(false)
  }

  // "Edit on map" from the summary: the just-finished hole is still ===
  // furthestHoleReached (the player hasn't advanced past it yet), so the
  // editMode predicate above would read false for it — same "furthest hole
  // is always capture mode" invariant that fixes C1, just now working
  // against us for the ONE hole that's simultaneously the furthest AND
  // wants edit mode. Bump the high-water mark past it so
  // `holeNumber < furthestHoleReached` reads true here too.
  // `furthestHoleReached` feeds nothing else (hole-count bounds are
  // separately governed by data.holeCount in navigateHole), so bumping it
  // synthetically is safe. actions.editHoleOnMap() still closes the SUMMARY
  // overlay and clears appendEngaged (suppresses the GPS/aim live-capture
  // aids inside useHoleState via isRevisitingPlayedHole).
  const handleEditHoleOnMap = () => {
    setFurthestHoleReached((f) => Math.max(f, holeNumber + 1))
    setEditHole(holeNumber)
    actions.editHoleOnMap()
  }

  if (data.loading || data.error || !data.round || !data.currentHole || !data.currentHoleScore) {
    return (
      <LiveRoundError
        loading={data.loading}
        error={!!data.error}
        holeNumber={holeNumber}
        onRetry={data.loadAll}
        exitOpen={activeDialog === 'exit'}
        onAskExit={() => setActiveDialog('exit')}
        onCancelExit={() => setActiveDialog(null)}
        onConfirmExit={actions.handleExitFromError}
      />
    )
  }

  return (
    <CoachProvider>
    <View style={{ flex: 1, backgroundColor: P.chrome }} {...bothTouchProps(idle.touchProps, keysIdle.touchProps)}>
      {/* The review sheet covers the round: screen readers can't reach behind it either (#1881). */}
      <View
        style={{ flex: 1 }}
        accessibilityElementsHidden={reviewOpen}
        importantForAccessibility={reviewOpen ? 'no-hide-descendants' : 'auto'}
      >
      <LiveRoundHeader
        onHelp={coach.openHelp}
        holeNumber={holeNumber}
        holeCount={data.holeCount}
        par={data.resolvedHole?.par ?? data.currentHole.par}
        yardsLabel={data.resolvedHole?.yards ? toDisplay(data.resolvedHole.yards) : null}
        // Strokes, not shots: an OB adds its penalty stroke ("hitting 4"). In
        // played-hole mode, the selected shot's stroke. Live, the shot the
        // player stands at; none while a scored hole's shots haven't loaded,
        // which an offline relaunch stretches to ~20 s (#1812).
        shotNumber={editMode
          ? playedHoleStroke(activeShotIdx, actions.shotObs)
          : data.shotsOutOfReach ? null
          : liveStrokeNumber(data.shotNumber - 1, actions.shotObs, atLastStart)}
        distance={heroDistance}
        // LIV-08: the hero rolls over only when a Mark moves the ball (either
        // capture mode), the hole changes or a played shot is picked; never on
        // GPS jitter or the aim's Confirm, which keeps the number. A hole's
        // first state has the bare hole number whichever mode it opens in:
        // a played hole's shots load a render after the hole changes and
        // turn on edit mode, which turned the hero a second time.
        heroRollKey={
          editMode
            ? pickedShotIdx != null ? `${holeNumber}:pick:${pickedShotIdx}` : `${holeNumber}`
            : actions.stamp.hole === holeNumber ? `${holeNumber}:mark:${actions.stamp.n}` : `${holeNumber}`
        }
        noBall={!heroBall && !!(data.roundPin ?? data.storedPin)}
        // A finished hole opened with no shot picked (#1875): its score, no distance.
        score={editMode && activeShotIdx == null ? data.currentHoleScore?.score ?? null : null}
        expected={hero?.expected ?? null}
        handicap={handicap}
        onLeave={() => setActiveDialog('leave')}
        onPrev={() => actions.navigateHole(-1)}
        onNext={() => actions.navigateHole(1)}
        onOpenScorecard={() => setScorecardOpen(true)}
        onOpenMenu={() => setMenuOpen(true)}
      />

      <View style={{ flex: 1 }}>
        <HoleMap
          projectRef={projectRef}
          hideBall={puttDrop != null}
          center={center}
          pin={data.storedPin}
          roundPin={data.roundPin}
          tee={data.tee}
          teeBox={teeBox}
          aim={finalState.aim}
          ball={heroBall}
          overlayMode={overlayMode}
          arcWidthYards={arcWidthYards}
          circleRadiusYards={circleRadiusYards}
          overlayLive={scrubPos != null}
          pattern={pattern}
          obCallout={
            obPromptActive && !actions.lastShotIsOb
              ? { onPress: () => void actions.markLastShotOb(), busy: actions.obBusy }
              : null
          }
          onLastShotOffscreen={setLastShotArrow}
          // Edit mode: only the shots BEFORE the active one form the
          // breadcrumb (mirrors PastRoundMap's review stepper) — the active
          // shot itself is the `ball` above, and shots after it aren't drawn
          // while stepping through an earlier one.
          previousShots={
            editMode ? shotStarts.slice(0, activeShotIdx ?? undefined) : shotStarts
          }
          // Read off `actions.shotObs`, not `data.shots[i].ob`, for the
          // same reason the chip/summary do (see summaryRows above) — our own
          // last OB write outranks the fetched flags until the refetch lands.
          // Sliced identically to the starts so the two stay index-aligned
          // in edit mode too (#839).
          previousShotObs={
            editMode ? actions.shotObs.slice(0, activeShotIdx ?? undefined) : actions.shotObs
          }
          gpsPosition={finalState.gpsPosition}
          courseCenter={data.courseCenter}
          holeNumber={holeNumber}
          phase={
            pinPlacementOpen
              ? 'PIN'
              : editMode
                ? 'PLACE_BALL'
                : finalState.roundState === 'SET_AIM'
                  ? 'SET_AIM'
                  : 'PLACE_BALL'
          }
          // A SET_AIM → PUTTING transition is a real shot commit;
          // SET_AIM → bare PLACE_BALL ("Re-place ball") is a backout. The
          // collapsed `phase` above can't tell them apart, so the aim-ghost
          // promotion reads this raw-roundState signal instead.
          aimCommitted={finalState.roundState === 'PUTTING'}
          putting={finalState.roundState === 'PUTTING'}
          ornamentsTop
          showLocationPuck={
            finalState.roundState !== 'PUTTING' &&
            // Hide the live GPS puck while revisiting a played hole — that hole
            // is in breadcrumb-only review mode until "Add a shot" (#484).
            !finalState.isRevisitingPlayedHole
          }
          tapToPlaceBall={!editMode}
          markStamp={actions.stamp}
          focusOn={editMode ? activeShot?.start ?? null : null}
          recenterRef={recenterRef}
          lefty={lefty}
          aimBallInset={footerHeight + BALL_ABOVE_DOCK}
          tagClearBottom={dockHeight ? dockHeight + 6 : undefined}
          plateClearBottom={footerHeight ? footerHeight + RULER_SIDE_CLEAR : undefined}
          // On the map's edge down to the footer, clear of the key columns (#1471).
          wayfinderBottom={footerHeight ? { clear: footerHeight, columns: keyColumns } : undefined}
          tagClearDrawer={rulerDrawer ? { width: rulerDrawer.width + 6, top: footerHeight + rulerDrawer.top + 6 } : undefined}
          onSetAim={(loc) => {
            // A user drag / long-press is an explicit aim — mark it touched so
            // it persists (an untouched auto-spawn suggestion is dropped on
            // save). All user aim-sets route through this prop.
            finalState.setAim(loc)
            finalState.setAimTouched(true)
          }}
          onSetBall={editMode ? handleEditModeMove : placeBallManually}
          ballDraggingRef={finalState.ballDraggingRef}
          onRecenterBall={(loc) => {
            // Deliberate recenter tap = "put the ball back on me": the
            // inverse of onSetBall above. GPS takes the ball back now.
            if (isPastMode) return
            finalState.ballDraggingRef.current = false
            finalState.dispatchBall({ type: 'recenter', at: loc })
          }}
          onPlacePin={(c) => {
            haptic('confirm')
            return actions.persistRoundPin(c)
          }}
          greenLayers={green.mapLayers}
          chrome={wind && !isPastMode && windBox ? [windBox] : undefined}
          onHeading={setMapHeading}
        />
        {wind && !isPastMode && (
          <Animated.View
            pointerEvents="none"
            style={[{ position: 'absolute', top: 40, right: 10 }, windFade]}
            onLayout={({ nativeEvent: { layout: l } }) => {
              const n = { left: l.x - 6, top: l.y - 6, right: l.x + l.width + 6, bottom: l.y + l.height + 6 }
              // Same box: keep the old object, so nothing re-renders.
              setWindBox((b) => (b && b.left === n.left && b.top === n.top && b.right === n.right && b.bottom === n.bottom ? b : n))
            }}
          >
            <WindKey wind={wind} heading={mapHeading} unit={unit} />
          </Animated.View>
        )}
        {puttDrop && <PuttDrop from={puttDrop.from} to={puttDrop.to} onDone={endPuttDrop} />}
        <LiveRoundDock
          roundState={finalState.roundState}
          pinPlacementOpen={pinPlacementOpen}
          hasPin={(data.roundPin ?? data.storedPin) != null}
          ball={finalState.ball}
          aim={finalState.aim}
          saving={actions.saving}
          hasGps={finalState.gpsPosition != null}
          ballFromGps={
            !isPastMode && finalState.gpsPosition != null && finalState.ball != null && finalState.ballSource === 'gps'
          }
          tapToMark={tapToMark}
          isRevisitingPlayedHole={finalState.isRevisitingPlayedHole}
          totalShotsThisHole={totalShotsThisHole}
          finishesRound={actions.finishesRound}
          lefty={lefty}
          // Played-hole edit surface (Step 3) — in the footer in place of the
          // bottom row. Hole nav is in the header (#901).
          editStepper={
            editMode ? (
              <CoachTarget id="live.played">
                <ShotStepper
                  index={activeShotIdx}
                  count={data.shots.length}
                  onPrev={() => setPickedShotIdx(Math.max(0, (activeShotIdx ?? 0) - 1))}
                  onNext={() => setPickedShotIdx(activeShotIdx == null ? 0 : Math.min(data.shots.length - 1, activeShotIdx + 1))}
                  onDelete={handleDeleteActiveShot}
                  deleteDisabled={data.shots.length === 0 || activeShotIdx == null}
                  onAdd={handleAddShot}
                  addDisabled={adding || activeShotIdx == null}
                  onDone={editHole !== holeNumber || data.currentHoleScore.finished_at ? undefined : async () => {
                    await moveInFlightRef.current
                    finalState.setRoundState('SUMMARY')
                  }}
                  // Back to live capture: Mark my ball and Finish hole (#1115).
                  onResume={editHole === holeNumber || data.currentHoleScore.finished_at ? undefined : async () => {
                    await moveInFlightRef.current
                    finalState.setAppendEngaged(true)
                    finalState.setRoundState('PLACE_BALL')
                  }}
                />
              </CoachTarget>
            ) : null
          }
          patternOn={dotsVisible}
          onTogglePattern={() => setDotsVisible((v) => !v)}
          wheel={{
            rows: wheelRows,
            selected: wheelClub,
            auto: autoClub,
            onPick: (c) => setClubOverride(c === autoClub ? null : c),
            open: wheelOpen,
            onOpenChange: setWheelOpen,
          }}
          greenKey={green.key}
          onGreen={onGreenLive}
          keysAwake={keysAwake}
          onTogglePin={() => setPinPlacementOpen((o) => !o)}
          overlayMode={overlayMode}
          onSetOverlayMode={setOverlayMode}
          rulerIndex={railIndex}
          rulerPos={railPos}
          onSelectRuler={selectRail}
          onScrubRuler={setScrubPos}
          showRecenter={!editMode}
          onRecenter={() => recenterRef.current?.()}
          aimHintVisible={finalState.aimHintVisible}
          onDismissAimHint={() => finalState.setAimHintVisible(false)}
          aimDragHint={finalState.aimDragHint}
          puttDistanceFt={puttDistanceFt}
          // Live OB (#839): label + toggle share one source in useShotActions
          // (the fetched flag, overridden by our own last write until the
          // refetch lands) — reading data.shots[i].ob here would reopen
          // the window where a second tap charges a second penalty.
          obPromptActive={obPromptActive}
          lastShotIsOb={actions.lastShotIsOb}
          obBusy={actions.obBusy}
          obArrow={lastShotArrow}
          lastHit={actions.lastHit}
          onCancelPinPlacement={() => setPinPlacementOpen(false)}
          onConfirmAim={actions.confirmAim}
          onRePlaceBall={() => {
            // Clear the aim when backing out to re-place — otherwise the
            // abandoned aim line lingers (showAim includes PLACE_BALL) and the
            // ghost promotion is suppressed (see AimGhost). markBallHere
            // re-seeds a fresh aim on the next mark.
            finalState.setAim(null)
            finalState.setRoundState('PLACE_BALL')
          }}
          onSkipAim={actions.skipAim}
          // Auto-detect on-green entry lives inside markBallHere itself; "On
          // the green" forces toGreen explicitly as the fallback.
          onMarkBallHere={() => {
            haptic('confirm')
            void actions.markBallHere()
          }}
          onOnGreen={() => {
            haptic('confirm')
            return actions.markBallHere({ toGreen: true })
          }}
          onAddShot={() => {
            // Opt back into the live append flow on a revisited played hole:
            // re-arm the GPS ball + auto-aim and enter PLACE_BALL (#484).
            finalState.setAppendEngaged(true)
            finalState.setRoundState('PLACE_BALL')
          }}
          onMarkLastShotOb={() => {
            // Taking the penalty, not undoing it (the same key toggles).
            if (!actions.lastShotIsOb) haptic('penalty')
            void actions.markLastShotOb()
          }}
          onFinishHole={actions.finishHole}
          onPuttMade={() => {
            void actions.persistPutt({ puttMade: true, puttDistanceFt: puttDistanceFt ?? undefined })
            void playPuttDrop()
            // At the drop frame (§15): success + the cup sound, together.
            setTimeout(() => {
              haptic('success')
              void playCup()
            }, reduceMotion ? 0 : ROLL_MS)
          }}
          onPuttMissed={() =>
            actions.persistPutt({ puttMade: false, puttDistanceFt: puttDistanceFt ?? undefined })
          }
          onNotOnGreen={actions.notOnGreen}
          onFooterHeight={setFooterHeight}
          onDockHeight={setDockHeight}
          onKeyColumns={setKeyColumns}
          onRulerDrawer={setRulerDrawer}
        />
        {green.view}
        {backTag && (
          <BackOnlineTag
            holeNumber={holeNumber}
            anchor={{ top: 12 }}
            onStillHere={closeBackTag}
            onMovedOn={() => {
              closeBackTag()
              setScorecardOpen(true)
            }}
          />
        )}
      </View>
      </View>

      <HoleModals
        scorecardOpen={scorecardOpen}
        holes={data.holes}
        holeScores={data.holeScores}
        resolvedHoleByNumber={data.resolvedHoleByNumber}
        holeNumber={holeNumber}
        routerReplace={(href) => router.replace(href as Parameters<typeof router.replace>[0])}
        id={roundId}
        onChangePar={async (holeId, newPar) => {
          // Par is a per-round override on hole_scores.par (#710) — this
          // round's opinion, not global course curation (holes has no
          // UPDATE policy; the old direct update silently no-op'd). The
          // hole's hole_scores row is batch-created at round start.
          const hs = data.holeScores.find((s) => s.hole_id === holeId)
          if (!hs) return
          // Through the hole-score queue like score and pin, so a par change
          // made with no signal lands once the phone reconnects (#1823).
          const setPar = (par: number | null) =>
            data.setHoleScores((cur) => cur.map((s) => (s.id === hs.id ? { ...s, par } : s)))
          setPar(newPar)
          try {
            await enqueueHoleScorePatch(hs, { par: newPar })
          } catch (e) {
            // Nothing queued: show the par that's stored, not the tap.
            setPar(hs.par)
            // eslint-disable-next-line no-console
            console.warn('[hole/par-queue]', (e as Error).message)
            return
          }
          syncPendingShots().catch(() => undefined)
        }}
        setScorecardOpen={setScorecardOpen}
        activeDialog={activeDialog}
        totalShotsThisHole={totalShotsThisHole}
        ending={actions.ending}
        deleting={actions.deleting}
        onConfirmDelete={actions.handleDeleteRound}
        onCancelDelete={() => setActiveDialog(null)}
        onConfirmLeave={() => {
          setActiveDialog(null)
          router.replace('/(app)')
        }}
        onCancelLeave={() => setActiveDialog(null)}
        onConfirmEnd={actions.handleEndRound}
        unfinished={{ holes: actions.unfinishedOthers, onContinue: actions.continueToHole }}
        onCancelEnd={() => setActiveDialog(null)}
      />

      {/* End-of-hole review — full-screen overlay (zIndex 40). Confirms each
          shot's club / lie / result + putt read for the shots logged
          location-only during play, then writes metadata + hole_scores and
          advances (#791). */}
      <ConfirmDialog
        visible={deleteShotId != null}
        title="Delete this shot?"
        message="This removes the shot and renumbers the rest of the hole."
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (deleteShotId) void actions.deleteShot(deleteShotId)
          setDeleteShotId(null)
        }}
        onCancel={() => setDeleteShotId(null)}
      />
      <HoleReviewSheet
        visible={reviewOpen}
        holeNumber={holeNumber}
        isLastHole={actions.finishesRound}
        par={data.resolvedHole?.par ?? data.currentHole.par}
        initialRows={summaryRows}
        saving={actions.saving}
        onSave={actions.saveHoleSummary}
        onEditOnMap={handleEditHoleOnMap}
        shotIds={shotIds}
        onDeleteShot={actions.deleteShot}
        onUnhole={isPastMode || finalState.isRevisitingPlayedHole ? undefined : actions.unholeLastPutt}
        green={data.currentHoleScore && { holeScore: data.currentHoleScore, courseStimp: data.round?.green_stimp ?? null, onSaved: (v) => data.setHoleScores((p) => p.map((h) => (h.id === data.currentHoleScore?.id ? { ...h, green_stimp: v } : h))) }}
      />

      {menuOpen && (
        <RoundOptionsMenu
          onClose={() => setMenuOpen(false)}
          onEndRound={() => {
            setMenuOpen(false)
            setActiveDialog('end')
          }}
          onDeleteRound={() => {
            setMenuOpen(false)
            setActiveDialog('delete')
          }}
        />
      )}
      <CoachOverlay steps={coach.steps} onClose={coach.close} />
      {idle.black && <IdleBlackout />}
    </View>
    </CoachProvider>
  )
}
