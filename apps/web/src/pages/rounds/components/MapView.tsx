import { Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  DEFAULT_HANDICAP,
  ballReadout,
  placedStartIsPutt,
  shotLegReadout,
  greenApproach,
  isTeeLineShot,
  paceLines,
  haversineYards,
  type ShotMarkerCategory,
  FEET_PER_YARD,
} from '@oga/core'
import type { Database } from '@oga/supabase'
import {
  MapBottomChrome,
  type ExistingShot,
  type HoleGeo,
  type PlacedPoint,
} from '../../../components/round/RoundMap'
import {
  AimWidthTile,
  chromeSurface,
  FooterKeys,
  Glyph,
  GreenKey,
  HoleBlock,
  MapKeyStack,
  OverlayRail,
  P,
  PatternKey,
  SquareKey,
  StepperRow,
  type HoleResult,
} from '../../../components/round/map/PaperChrome'
import { PhoneFoot } from '../../../components/round/map/MapBottomChrome'
import { useUnits } from '../../../hooks/useUnits'
import { useCountUp } from '../../../hooks/useCountUp'
import { GolfMark } from './PencilMarks'
import '../../insights/insights.css'
import { useWind } from '../../../hooks/useWind'
import { GreenView } from '../../../components/round/green/GreenView'
import { GreenRedraw } from '../../../components/round/green/GreenRedraw'
import { useGreenMap, type GreenViewMode } from '../../../components/round/green/useGreenMap'
import type { UseClubDispersionResult } from '../hooks/useClubDispersion'

// Lazy-load Mapbox GL JS only when the map tab is opened. Cuts ~2 MB off
// the initial bundle for users who never leave the scorecard.
const RoundMap = lazy(() =>
  import('../../../components/round/RoundMap').then((m) => ({
    default: m.RoundMap,
  })),
)

type HoleRow = Database['public']['Tables']['holes']['Row']

// Distance-rail presets, identical to the mobile shot-pattern rail. Tee = arc
// TOTAL width in yards (half each side of the aim line); Appr = circle DIAMETER
// in feet (greens are a feet game). Fixed golf-standard widths, not a club
// picker — shown in their native unit even on a meters profile (a metric preset
// set is a deferred follow-up, matching mobile).
const TEE_RAIL_YARDS = [95, 85, 75, 65] as const
const APPR_RAIL_FEET = [50, 36, 30, 24] as const

interface MapViewProps {
  holes: HoleRow[]
  /** Current user id — keys the green-view preference. */
  userId: string | undefined
  /** Picks the dispersion-dots overlay's club (the page's useClubDispersion). */
  selectClub: UseClubDispersionResult['selectClub']
  /** Player handicap index — calibrates the live expected-strokes / SG HUD;
   *  null = none set, so DEFAULT_HANDICAP. */
  handicap: number | null
  activeHoleNumber: number
  onSwitchHole: (n: number) => void
  activeHoleGeo: HoleGeo | null
  /** Course-level lat/lng — passed to RoundMap as a direct prop so the
   *  camera can fall back to the course centroid even when activeHoleGeo
   *  is null (course rows with no entries in the holes table). */
  courseLat: number | null
  courseLng: number | null
  existingShots: ExistingShot[]
  placedPoints: PlacedPoint[]
  placedAims: (PlacedPoint | null)[]
  aimMode: boolean
  /** True when the active hole has neither tee nor pin coordinates in
   *  the DB — drives the dismissable notice banner above the map. */
  missingHoleLayout: boolean
  /** True when the session started in live mode. Gates the "Set pin"
   *  placement button off during live-aim (pin stays derived/dragged);
   *  it only appears while logging or editing a past round. */
  isLiveEntry: boolean
  pinOverride: PlacedPoint | null
  /** The round has its own pin here (hole_scores), so the flag draws strong. */
  roundPinSet: boolean
  teeOverride: PlacedPoint | null
  /** Active manual-placement mode for courses missing hole layout. */
  placementMode: 'tee' | 'pin' | null
  handlers: {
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
  saveError: string | null
  editingOnMap: boolean
  /** Drag-end on a saved shot's start marker. Forwarded to RoundMap. */
  onMoveExistingShot: (shotId: string, point: PlacedPoint) => void
  /** Drag-end on a saved shot's aim ghost. */
  onMoveExistingShotAim: (shotId: string, point: PlacedPoint) => void
  /** Label for the most recent saved-shot drag, or null when no recent
   *  edit exists. Drives the Undo affordance on the logged-hole chrome. */
  shotDragUndoLabel: string | null
  onApplyShotDragUndo: () => void
  reviewSheet?: ReactNode
  /** The review sheet covers the map; on a phone the foot's keys step aside. */
  reviewOpen: boolean
  /** The active hole's hole_scores row, for the score corner. */
  holeScore: { score: number | null; putts: number | null } | null
  /** Every hole's score, for the hole grid's mini scorecard (WEB-10). */
  scoresByHoleId: Map<string, { score: number | null }>
  /** A Remove or Add shot is saving. */
  shotBusy: boolean
  onRemoveShot: (shotId: string) => void
  /** A Remove waiting on its 5 s Undo (#1702): "Shot 3 removed." */
  removedLabel?: string | null
  onUndoRemove?: () => void
  /** Resolves to the new shot's id, or null if the save failed. */
  onAddShot: (afterShotId: string, start: PlacedPoint) => Promise<string | null>
  onEditShot: (shotId: string) => void
}


// "142.9 yd" → { value: '142.9', unit: 'yd' }
function splitDisplay(s: string): { value: string; unit: string } {
  const i = s.lastIndexOf(' ')
  return i < 0 ? { value: s, unit: '' } : { value: s.slice(0, i), unit: s.slice(i + 1) }
}

export function MapView({
  holes,
  userId,
  selectClub,
  handicap,
  activeHoleNumber,
  onSwitchHole,
  activeHoleGeo,
  courseLat,
  courseLng,
  existingShots,
  placedPoints,
  placedAims,
  aimMode,
  missingHoleLayout,
  isLiveEntry,
  pinOverride,
  roundPinSet,
  teeOverride,
  placementMode,
  handlers,
  onMoveExistingShot,
  onMoveExistingShotAim,
  shotDragUndoLabel,
  onApplyShotDragUndo,
  saveError,
  editingOnMap,
  reviewSheet,
  reviewOpen,
  holeScore,
  scoresByHoleId,
  shotBusy,
  onRemoveShot,
  removedLabel = null,
  onUndoRemove,
  onAddShot,
  onEditShot,
}: MapViewProps) {
  const { unit, toDisplay, toDisplayFt } = useUnits()
  // Wind only while the round is being played (#462): a finished round's map is history.
  const wind = useWind(isLiveEntry, courseLat, courseLng)
  // Notice banner sits above the map when the active hole has no tee
  // or pin coords. Dismiss state resets on every hole switch so the
  // player isn't surprised by a missing-data hole later in the round.
  const [noticeDismissed, setNoticeDismissed] = useState(false)
  // WEB-10: which way the last hole change went, so the hole block and shot
  // list slide in from that side (next = from the right). None on first show.
  const [turn, setTurn] = useState<{ hole: number; from: 'left' | 'right' | null }>({ hole: activeHoleNumber, from: null })
  if (turn.hole !== activeHoleNumber) setTurn({ hole: activeHoleNumber, from: activeHoleNumber > turn.hole ? 'right' : 'left' })
  const holeTurn = turn.from
  useEffect(() => {
    setNoticeDismissed(false)
  }, [activeHoleNumber])

  // The map is the whole screen on mobile; here the frame is sized to the
  // viewport, so bring it to the top when the Map tab opens.
  const frameRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    frameRef.current?.scrollIntoView({ block: 'start' })
  }, [])

  // Shot-pattern overlay controls (Phase B). The toggle picks the SHAPE (tee
  // arc band / approach circle); the rail SIZES it. Kept per-mode so switching
  // modes preserves the other's pick.
  const [overlayMode, setOverlayMode] = useState<'tee' | 'appr'>('tee')
  const [teeRailIdx, setTeeRailIdx] = useState(0)
  const [apprRailIdx, setApprRailIdx] = useState(0)
  const arcWidthYards = TEE_RAIL_YARDS[teeRailIdx] ?? TEE_RAIL_YARDS[0]
  const circleDiaFeet = APPR_RAIL_FEET[apprRailIdx] ?? APPR_RAIL_FEET[0]
  const circleRadiusYards = circleDiaFeet / 2 / FEET_PER_YARD
  const railIndex = overlayMode === 'tee' ? teeRailIdx : apprRailIdx
  const selectRail = (i: number) =>
    overlayMode === 'tee' ? setTeeRailIdx(i) : setApprRailIdx(i)

  // Pattern key (Phase C dots + the overlay). Off by default so a reviewed
  // hole reads as clean as mobile's; on, it shows the arc/circle and dots.
  const [dotsVisible, setDotsVisible] = useState(false)
  const hasExistingShots = existingShots.some(
    (s) => s.endLat != null && s.endLng != null,
  )
  // The selected saved shot (#1217): the last one until the player picks
  // another, reset on every hole. None while placing new shots.
  const steps = existingShots
    .filter((s) => s.startLat != null && s.startLng != null)
    .sort((a, b) => a.shotNumber - b.shotNumber)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // "+ Add shot": the next map tap is the new shot's start.
  const [adding, setAdding] = useState(false)
  // The green view (#1380). The Green key draws it on the map at green zoom;
  // on desktop the scorecard panel always shows it, at phone width the key
  // opens it as a sheet.
  const { courseHasGreens, green } = useGreenMap(holes, activeHoleGeo?.id)
  const [greenView, setGreenView] = useGreenViewPref(userId)
  const [greenOn, setGreenOn] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [paceLinesOn, setPaceLinesOn] = useState(false)
  const [colourOnMap, setColourOnMap] = useState(false)
  // Greenside bunkers (#457): B on the map on by default, C paces off.
  const [bunkersOnMap, setBunkersOnMap] = useState(true)
  const [bunkerPaces, setBunkerPaces] = useState(false)
  const [pinMovedInView, setPinMovedInView] = useState(0)
  // The green view's flag is held: the map sets its other green effects aside (#1385).
  const [pinHeld, setPinHeld] = useState(false)
  // Fix this green (#1504): the redraw covers the round view while open.
  const [redrawing, setRedrawing] = useState(false)
  const wide = useWide()
  useEffect(() => {
    if (!sheetOpen) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSheetOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sheetOpen])
  useEffect(() => {
    setSelectedId(null)
    setAdding(false)
    setGreenOn(false)
    setSheetOpen(false)
    setRedrawing(false)
  }, [activeHoleNumber])
  const found = steps.findIndex((s) => s.id === selectedId)
  const stepPos = found >= 0 ? found : steps.length - 1
  const selected = placedPoints.length === 0 ? steps[stepPos] ?? null : null
  const step = (d: number) => setSelectedId(steps[stepPos + d]?.id ?? null)
  // Review = a saved hole with a selected shot: the paper footer replaces
  // the logging chrome.
  const review = selected != null && !editingOnMap && placementMode == null
  const placeAdded = (p: PlacedPoint) => {
    const last = steps[steps.length - 1]
    setAdding(false)
    if (last) void onAddShot(last.id, p).then((id) => id && setSelectedId(id))
  }

  const lastPoint = placedPoints[placedPoints.length - 1] ?? null
  const effectivePin =
    pinOverride ??
    (activeHoleGeo?.pinLat != null && activeHoleGeo?.pinLng != null
      ? { lat: activeHoleGeo.pinLat, lng: activeHoleGeo.pinLng }
      : null)
  const effectiveTee =
    teeOverride ??
    (activeHoleGeo?.teeLat != null && activeHoleGeo?.teeLng != null
      ? { lat: activeHoleGeo.teeLat, lng: activeHoleGeo.teeLng }
      : null)
  // The tee is derived from the first shot (not placed manually); this flag
  // is retained only for the existing chrome plumbing.
  const needsTee = activeHoleGeo != null && effectiveTee == null
  // "Set pin" is available while logging or editing a PAST round on a
  // geo-anchored hole — shown even when a pin coord already exists so the
  // player can override a wrong crawled pin. Hidden during live-aim, and on a
  // course with green outlines: the green view sets the pin there (#1385).
  const showPinButton = !isLiveEntry && activeHoleGeo != null && !courseHasGreens
  const lastToPinYards =
    lastPoint && effectivePin
      ? haversineYards(lastPoint.lat, lastPoint.lng, effectivePin.lat, effectivePin.lng)
      : null
  // The ball being placed reads as a putt once the review would call it one
  // (after a missed putt the next ball is on the green: feet, not yards).
  // Placing replaces the hole's shots (placedPoints is never seeded from the
  // saved ones), so the first placed point is always shot 1.
  const placingPutt =
    lastToPinYards != null && placedStartIsPutt(placedPoints.length === 1, lastToPinYards)
  const remainingToPin =
    lastToPinYards == null
      ? null
      : placingPutt
        ? toDisplayFt(lastToPinYards * FEET_PER_YARD)
        : toDisplay(lastToPinYards)

  // Hole block hero (§19.2): To the pin from the SELECTED shot's start (the
  // stepper's shot in review, the last placed ball while logging), and the
  // expected strokes to hole out from there. A putt reads in feet: its saved
  // length, else the map distance.
  const par = activeHoleGeo?.par ?? null
  const heroStart = selected
    ? { lat: selected.startLat!, lng: selected.startLng! }
    : lastPoint
  const heroYards =
    heroStart && effectivePin
      ? haversineYards(heroStart.lat, heroStart.lng, effectivePin.lat, effectivePin.lng)
      : null
  const hero = ballReadout({
    toPinYards: heroYards,
    putt: selected ? selected.category === 'putt' : placingPutt,
    savedPuttFt: selected?.savedPuttFt ?? null,
    teeShot: isTeeLineShot(
      par,
      selected ? selected.shotNumber === 1 : placedPoints.length === 1 && existingShots.length === 0,
    ),
    handicap: handicap ?? DEFAULT_HANDICAP,
  })
  // PST-09: past hero ticks old → new; a feet/yards switch shows at once. Live rolls (LIV-08).
  const heroInFeet = hero?.puttFt != null
  const heroValue = heroInFeet ? hero.puttFt : hero?.yards ?? null
  const ticked = useCountUp(heroValue, { duration: 260, snapKey: heroInFeet ? 'ft' : 'yd' })
  const heroNum = isLiveEntry ? heroValue : ticked
  const heroDistance =
    heroNum == null ? null : splitDisplay(heroInFeet ? toDisplayFt(heroNum) : toDisplay(heroNum, 1))
  const expected = hero?.expected ?? null
  const score = holeScore?.score ?? 0
  const result: HoleResult =
    score > 0
      ? { scored: true, score, toPar: par != null ? score - par : null, putts: holeScore?.putts ?? null }
      : { scored: false, shots: placedPoints.length }

  // Leg of each saved shot: start to next start; a last putt's is its saved length first (core shotLegReadout).
  // The last full shot has none: its finish is never recorded (#1858, the rule of core reviewedShotYards).
  const legOf = (i: number): string | null => {
    const s = steps[i]
    const nx = steps[i + 1]
    if (!s || (!nx && s.category !== 'putt')) return null
    const end = nx ? { lat: nx.startLat!, lng: nx.startLng! } : effectivePin
    if (!end) return null
    const leg = shotLegReadout({
      legYards: haversineYards(s.startLat!, s.startLng!, end.lat, end.lng),
      toPin: !nx,
      putt: s.category === 'putt',
      savedPuttFt: s.savedPuttFt ?? null,
    })
    return leg.puttFt != null ? toDisplayFt(leg.puttFt) : toDisplay(leg.yards, 1)
  }

  // Front and back are set by the approach (core greenApproach): the newest
  // start off the green among the tee, the saved shots up to the selected one
  // (never a putt; steps all have a start) and the balls being placed.
  const approachStarts = [
    ...(effectiveTee ? [effectiveTee] : []),
    ...(selected ? steps.slice(0, stepPos + 1) : steps)
      .filter((s) => s.category !== 'putt')
      .map((s) => ({ lat: s.startLat!, lng: s.startLng! })),
    ...placedPoints,
  ]
  const approachDeg = Math.round((green && greenApproach(green.outline, approachStarts)) ?? 0)
  const pinLat = effectivePin?.lat
  const pinLng = effectivePin?.lng
  const greenPaceLines = useMemo(
    () =>
      paceLinesOn && green && pinLat != null && pinLng != null
        ? paceLines(green.outline, { lat: pinLat, lng: pinLng }, approachDeg)
        : [],
    [paceLinesOn, green, pinLat, pinLng, approachDeg],
  )
  const greenMap = useMemo(
    () => ({ data: green, mode: colourOnMap ? greenView : 'plain', show: greenOn, paceLines: greenPaceLines, approachDeg, held: pinHeld, bunkers: bunkersOnMap, unit }),
    [green, greenView, colourOnMap, greenOn, greenPaceLines, approachDeg, pinHeld, bunkersOnMap, unit],
  )
  const greenPanel = (size: number) => (
    <GreenView
      green={green}
      holeNumber={activeHoleNumber}
      pin={effectivePin}
      approachDeg={approachDeg}
      unit={unit}
      view={greenView}
      onView={setGreenView}
      paceLines={paceLinesOn}
      onPaceLines={setPaceLinesOn}
      colourOnMap={colourOnMap}
      onColourOnMap={setColourOnMap}
      bunkersOnMap={bunkersOnMap}
      onBunkersOnMap={setBunkersOnMap}
      bunkerPaces={bunkerPaces}
      onBunkerPaces={setBunkerPaces}
      onMovePin={(q) => {
        setPinMovedInView((n) => n + 1)
        handlers.onMovePin(q)
      }}
      onSetPinOnMap={() => {
        setSheetOpen(false)
        handlers.onStartPlacePin()
      }}
      onHold={setPinHeld}
      onRedraw={() => {
        setSheetOpen(false)
        setRedrawing(true)
      }}
      size={size}
    />
  )
  const toggleGreen = () => {
    if (wide) setGreenOn((v) => !v)
    else if (greenOn) setGreenOn(false)
    else {
      setGreenOn(true)
      setSheetOpen(true)
    }
  }

  const overlayControlsVisible =
    placementMode == null &&
    (review
      ? dotsVisible && selected?.aimLat != null
      : !placingPutt && placedAims.some((a) => a != null))
  const mapKeysBottom = review ? 34 : 128
  const chromeProps = {
    hasExistingShots,
    editing: editingOnMap,
    shotsPlaced: placedPoints.length,
    remainingToPin,
    pinAvailable: effectivePin != null,
    aimMode,
    aimsSet: placedAims.filter((a) => a != null).length,
    holeNumber: activeHoleNumber,
    needsTee,
    showPinButton,
    placementMode,
    shotDragUndoLabel,
    onApplyShotDragUndo,
    onStartPlaceTee: handlers.onStartPlaceTee,
    onStartPlacePin: handlers.onStartPlacePin,
    onCancelPlacement: handlers.onCancelPlacement,
    onToggleAimMode: handlers.onToggleAimMode,
    onClearLastAim: () => {
      const idx = placedAims.length - 1
      if (idx >= 0) handlers.onSetAim(idx, null)
    },
    onUndo: handlers.onUndoPoint,
    onClear: handlers.onClearPoints,
    onDone: handlers.onDoneWithHole,
    onDoneEditing: handlers.onDoneEditing,
  }
  const overlayValues = overlayMode === 'tee' ? TEE_RAIL_YARDS : APPR_RAIL_FEET
  const overlayUnit = overlayMode === 'tee' ? 'yd' : 'ft'

  return (
    <div>
      {missingHoleLayout && !noticeDismissed && (
        <div
          role="status"
          className="paper-tile"
          style={{ marginBottom: 14, padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 14 }}
        >
          <div style={{ flex: 1, fontSize: 14, lineHeight: 1.4 }}>
            <span className="font-serif" style={{ fontStyle: 'italic', fontSize: 17 }}>
              No hole layout here.
            </span>{' '}
            You can still place shots on the map.
          </div>
          <button type="button" className="key" onClick={() => setNoticeDismissed(true)} style={{ fontWeight: 400 }}>
            Dismiss
          </button>
        </div>
      )}
      <div
        ref={frameRef}
        className={[
          // Edge to edge on a phone, as the app; a framed panel on desktop.
          'grid -mx-4 lg:mx-0 border-y lg:border lg:rounded-[3px] border-caddie-ink scroll-mt-[52px] lg:scroll-mt-6',
          "[grid-template-areas:'hole'_'map'_'foot'] grid-rows-[auto_1fr_auto]",
          "lg:[grid-template-areas:'hole_map'_'list_map'_'foot_map'] lg:grid-cols-[400px_1fr]",
          'h-[calc(100dvh-112px)] min-h-[560px] lg:h-[calc(100vh-48px)] lg:min-h-[640px] lg:max-h-[980px]',
        ].join(' ')}
        style={{ overflow: 'hidden', background: P.chrome, position: 'relative' }}
      >
        {redrawing && green && (
          <GreenRedraw
            holeNumber={activeHoleNumber}
            greenId={green.greenId}
            ours={green.ours}
            gridSource={green.gridSource}
            flownOn={green.flownOn}
            wide={wide}
            onClose={() => setRedrawing(false)}
          />
        )}
        <div
          key={`hole-${activeHoleNumber}`}
          className="hole-turn lg:border-r border-caddie-ink"
          data-animate={holeTurn != null}
          data-from={holeTurn ?? undefined}
          style={{ gridArea: 'hole', ...chromeSurface, borderBottom: `1px solid ${P.ink}` }}
        >
          <HoleBlock
            holeNumber={activeHoleNumber}
            holeCount={holes.length}
            par={par}
            yardsLabel={activeHoleGeo?.yards ? toDisplay(activeHoleGeo.yards) : null}
            result={result}
            distance={heroDistance}
            expected={expected}
            handicap={handicap}
            onPrev={() => onSwitchHole(activeHoleNumber - 1)}
            onNext={() => onSwitchHole(activeHoleNumber + 1)}
            rollKey={isLiveEntry ? selected?.id ?? 'hole' : 'hole'}
          />
        </div>
        <div
          className="hidden lg:flex flex-col lg:border-r border-caddie-ink min-h-0"
          style={{ gridArea: 'list', ...chromeSurface }}
        >
          <div key={`list-${activeHoleNumber}`} className="hole-turn" data-animate={holeTurn != null} data-from={holeTurn ?? undefined}>
            <ShotList
              steps={steps}
              legOf={legOf}
              selectedId={review ? selected?.id ?? null : null}
              onSelect={setSelectedId}
            />
          </div>
          {courseHasGreens ? (
            // Round 6 (#1379): the green takes the hole picker's place; holes
            // stay a ‹ › away in the hole block.
            <>
              <div style={{ flex: 1 }} />
              <div data-testid="green-panel" style={{ flexShrink: 0, borderTop: `1px solid ${P.ink}`, padding: '12px 16px 14px' }}>
                {greenPanel(220)}
              </div>
            </>
          ) : (
            <>
              <HolePicker holes={holes} scores={scoresByHoleId} activeNumber={activeHoleNumber} onSelect={onSwitchHole} />
              <div style={{ flex: 1 }} />
            </>
          )}
        </div>
        <div data-map-area style={{ gridArea: 'map', position: 'relative', minHeight: 0 }}>
          {/* The review sheet covers the map and its keys: inert under it, so Tab and screen readers stay in the sheet (#1899). inert: '' is React 18 (string attr); React 19 needs inert={true}. */}
          <div style={{ display: 'contents' }} {...(reviewOpen ? { inert: '' } : {})}>
          <Suspense fallback={<MapLoading />}>
            <RoundMap
              hole={activeHoleGeo}
              wind={wind}
              courseLat={courseLat}
              courseLng={courseLng}
              existingShots={existingShots}
              placedPoints={placedPoints}
              placedAims={placedAims}
              aimMode={aimMode}
              pinOverride={pinOverride}
              roundPinSet={roundPinSet}
              teeOverride={teeOverride}
              tapToPlaceDisabled={editingOnMap}
              placementMode={placementMode}
              addingShot={adding}
              onPlace={adding ? placeAdded : handlers.onPlace}
              onMovePoint={handlers.onMovePoint}
              onMovePin={handlers.onMovePin}
              onMoveTee={handlers.onMoveTee}
              onSetAim={handlers.onSetAim}
              onMoveExistingShot={onMoveExistingShot}
              onMoveExistingShotAim={onMoveExistingShotAim}
              overlayMode={overlayMode}
              arcWidthYards={arcWidthYards}
              circleRadiusYards={circleRadiusYards}
              dotsVisible={dotsVisible}
              selectClub={selectClub}
              selectedShotId={selected?.id ?? null}
              onSelectShot={setSelectedId}
              green={greenMap}
              pinMovedInView={pinMovedInView}
              ball={heroStart}
            />
          </Suspense>
          {wide ? (
            <>
              {placementMode == null && courseHasGreens && <GreenKey active={greenOn} onToggle={toggleGreen} bottom={mapKeysBottom + 64} />}
              {placementMode == null && <PatternKey active={dotsVisible} onToggle={() => setDotsVisible((v) => !v)} bottom={mapKeysBottom} />}
              {overlayControlsVisible && (
                <OverlayRail
                  mode={overlayMode}
                  onSetMode={setOverlayMode}
                  values={overlayValues}
                  unit={overlayUnit}
                  index={railIndex}
                  onSelect={selectRail}
                  bottom={mapKeysBottom}
                />
              )}
              {!review && <MapBottomChrome {...chromeProps} />}
            </>
          ) : (
            // Phone (owner pick A, #1489): the app's layout. The keys sit in
            // the paper foot; the map keeps small keys in its bottom corners.
            <>
              {placementMode == null && (
                <MapKeyStack>
                  {courseHasGreens && (
                    <SquareKey label="Show the green" pressed={greenOn} onClick={toggleGreen}>
                      {Glyph.green()}
                    </SquareKey>
                  )}
                  {showPinButton && !review && (
                    <SquareKey label="Set pin" onClick={handlers.onStartPlacePin}>
                      {Glyph.flag()}
                    </SquareKey>
                  )}
                  <SquareKey label="Show your shot pattern" pressed={dotsVisible} onClick={() => setDotsVisible((v) => !v)}>
                    {Glyph.pattern()}
                  </SquareKey>
                </MapKeyStack>
              )}
              {overlayControlsVisible && (
                <AimWidthTile
                  key={placedPoints.length}
                  mode={overlayMode}
                  onSetMode={setOverlayMode}
                  values={overlayValues}
                  unit={overlayUnit}
                  index={railIndex}
                  onSelect={selectRail}
                />
              )}
            </>
          )}
          </div>
          {reviewSheet}
        </div>
        <div
          className="lg:border-r border-caddie-ink"
          style={{ gridArea: 'foot', ...chromeSurface, borderTop: `1px solid ${P.ink}`, padding: '0 12px 10px' }}
        >
          {removedLabel && onUndoRemove && (
            <div aria-live="polite" style={{ fontSize: 14, textAlign: 'center', padding: '8px 0' }}>
              {removedLabel}{' '}
              <button
                type="button"
                onClick={onUndoRemove}
                className="font-serif"
                style={{ fontStyle: 'italic', fontSize: 17, textDecoration: 'underline', background: 'none', border: 'none', padding: 0 }}
              >
                Undo
              </button>
            </div>
          )}
          {review && selected ? (
            <>
              <StepperRow
                pos={stepPos}
                count={steps.length}
                summary={selected.summary || 'No details yet. Tap Edit to add them.'}
                onPrev={() => step(-1)}
                onNext={() => step(1)}
              />
              {shotDragUndoLabel && (
                <div style={{ fontSize: 14, textAlign: 'center', paddingBottom: 8 }}>
                  {shotDragUndoLabel} moved.{' '}
                  <button
                    type="button"
                    onClick={onApplyShotDragUndo}
                    className="font-serif"
                    style={{ fontStyle: 'italic', fontSize: 17, textDecoration: 'underline', background: 'none', border: 'none', padding: 0 }}
                  >
                    Undo
                  </button>
                </div>
              )}
              {adding ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, paddingBottom: 3 }}>
                  <span style={{ flex: 1, fontSize: 14 }}>
                    <span className="font-serif" style={{ fontStyle: 'italic', fontSize: 17 }}>
                      Tap the map
                    </span>{' '}
                    where you hit shot {steps.length + 1} from.
                  </span>
                  <button type="button" className="key" onClick={() => setAdding(false)}>
                    Cancel
                  </button>
                </div>
              ) : (
                <FooterKeys
                  n={stepPos + 1}
                  isLast={stepPos === steps.length - 1}
                  busy={shotBusy}
                  onRemove={() => onRemoveShot(selected.id)}
                  onAdd={() => setAdding(true)}
                  onEdit={() => onEditShot(selected.id)}
                />
              )}
            </>
          ) : wide || reviewOpen ? (
            <div style={{ minHeight: 10 }} />
          ) : (
            <PhoneFoot {...chromeProps} lastHasAim={placedAims[placedPoints.length - 1] != null} />
          )}
        </div>
      </div>
      {!wide && sheetOpen && courseHasGreens && (
        <div
          role="dialog"
          aria-label={`Green ${activeHoleNumber}`}
          style={{
            position: 'fixed',
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 40,
            maxHeight: '78dvh',
            overflowY: 'auto',
            background: P.raised,
            borderTop: `1px solid ${P.ink}`,
            borderRadius: '12px 12px 0 0',
            padding: '8px 16px 18px',
          }}
        >
          <div style={{ width: 32, height: 4, borderRadius: 2, background: P.line, margin: '0 auto 12px' }} />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <span className="font-serif" style={{ fontStyle: 'italic', fontWeight: 500, fontSize: 22 }}>
              Green {activeHoleNumber}
            </span>
            <button type="button" className="key key-primary" onClick={() => setSheetOpen(false)}>
              Done
            </button>
          </div>
          {greenPanel(Math.min(340, window.innerWidth - 32))}
        </div>
      )}
      {saveError && (
        <div
          className="text-caddie-neg"
          style={{ border: '1px solid #A33A2A', borderRadius: 3, padding: '12px 14px', fontSize: 13, marginTop: 14 }}
        >
          {saveError}
        </div>
      )}
    </div>
  )
}

function MapLoading() {
  return (
    <div
      className="flex items-center justify-center text-caddie-ink-mute"
      style={{ height: '100%', width: '100%', fontSize: 13 }}
    >
      Loading map…
    </div>
  )
}

const CATEGORY_LABEL: Record<ShotMarkerCategory, string> = {
  tee: 'Tee shot',
  approach: 'Approach',
  'around-green': 'Around the green',
  putt: 'Putt',
}

// Desktop's printed column (MAP-09): the stepper's long form. Each row is the
// map's plate, what the shot was, and how far it went; the selected row sits
// pressed in.
function ShotList({
  steps,
  legOf,
  selectedId,
  onSelect,
}: {
  steps: ExistingShot[]
  legOf: (i: number) => string | null
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  return (
    <div style={{ flex: '0 1 auto', minHeight: 0, overflowY: 'auto', padding: '14px 0 8px' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', padding: '0 16px 8px' }}>
        <span className="font-serif" style={{ fontStyle: 'italic', fontWeight: 500, fontSize: 18 }}>
          Your shots
        </span>
        {steps.length > 0 && (
          <span style={{ fontSize: 12, color: P.inkDim }}>tap one to see it on the map</span>
        )}
      </div>
      {steps.length === 0 ? (
        <div style={{ fontSize: 14, padding: '6px 16px', color: P.inkDim }}>No shots logged for this hole yet.</div>
      ) : (
        <div style={{ borderTop: `1px solid ${P.line}` }}>
          {steps.map((s, i) => {
            const on = s.id === selectedId
            const leg = legOf(i)
            const [v, u] = leg ? [leg.slice(0, leg.lastIndexOf(' ')), leg.slice(leg.lastIndexOf(' ') + 1)] : [null, null]
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => onSelect(s.id)}
                aria-current={on}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  width: '100%',
                  minHeight: 56,
                  padding: '6px 16px 6px 14px',
                  textAlign: 'left',
                  border: 'none',
                  borderBottom: `1px solid ${P.line}`,
                  borderLeft: `2px solid ${on ? P.ink : 'transparent'}`,
                  background: on ? P.well : 'transparent',
                  boxShadow: on ? 'inset 0 2px 0 rgba(28,33,28,.12)' : 'none',
                  cursor: 'pointer',
                  color: P.ink,
                }}
              >
                <span
                  style={{
                    minWidth: 24,
                    height: 24,
                    padding: '0 5px',
                    boxSizing: 'border-box',
                    borderRadius: 3,
                    border: `1px solid ${P.ink}`,
                    background: s.ob ? P.neg : on ? P.ink : P.raised,
                    color: s.ob || on ? P.raised : P.ink,
                    fontFamily: 'var(--caddie-serif)',
                    fontStyle: 'italic',
                    fontSize: 16,
                    lineHeight: '22px',
                    textAlign: 'center',
                    flexShrink: 0,
                  }}
                >
                  {s.shotNumber}
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 15, lineHeight: '19px', fontWeight: on ? 600 : 400 }}>
                    {CATEGORY_LABEL[s.category ?? 'approach']}
                    {s.ob === true && <span style={{ color: P.neg }}> · out of bounds</span>}
                  </span>
                  <span
                    style={{
                      display: 'block',
                      fontSize: 12,
                      lineHeight: '16px',
                      color: P.inkDim,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {s.summary || 'No details yet'}
                  </span>
                </span>
                {v && (
                  <span style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
                    <span className="font-serif" style={{ fontStyle: 'italic', fontWeight: 500, fontSize: 19 }}>
                      {v}
                    </span>
                    <span className="font-mono" style={{ fontSize: 12, marginLeft: 3 }}>
                      {u}
                    </span>
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

// Desktop jump-to-hole grid under the shot list (phones step with ‹ ›).
// Each hole's score sits under its number with its pencil mark (0.6), so the
// grid doubles as a mini scorecard (WEB-10).
function HolePicker({
  holes,
  scores,
  activeNumber,
  onSelect,
}: {
  holes: HoleRow[]
  scores: Map<string, { score: number | null }>
  activeNumber: number
  onSelect: (n: number) => void
}) {
  return (
    <div style={{ padding: '14px 16px' }}>
      <div className="font-serif" style={{ fontStyle: 'italic', fontWeight: 500, fontSize: 16, marginBottom: 8 }}>
        Holes
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(9, 1fr)', gap: 4 }}>
        {holes.map((h) => {
          const on = h.number === activeNumber
          const score = scores.get(h.id)?.score ?? 0
          return (
            <button
              key={h.id}
              type="button"
              onClick={() => onSelect(h.number)}
              aria-pressed={on}
              title={`Hole ${h.number} · Par ${h.par}${score > 0 ? ` · scored ${score}` : ''}`}
              style={{
                height: 48,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 1,
                borderRadius: 3,
                border: on ? `2px solid ${P.ink}` : `1px solid ${P.line}`,
                background: on ? P.well : P.raised,
                fontSize: 13,
                fontWeight: on ? 600 : 400,
                color: P.ink,
                cursor: 'pointer',
              }}
            >
              <span>{h.number}</span>
              <span
                className="font-serif"
                style={{ position: 'relative', fontStyle: 'italic', fontSize: 12, lineHeight: '14px', minHeight: 14, fontWeight: 400 }}
              >
                {score > 0 ? (
                  <>
                    <GolfMark toPar={score - h.par} seed={h.number} scale={0.6} />
                    <span style={{ position: 'relative' }}>{score}</span>
                  </>
                ) : null}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

// Plain | Height | Slope, remembered per player on this device.
function useGreenViewPref(userId: string | undefined): [GreenViewMode, (v: GreenViewMode) => void] {
  const key = `oga.green-view.${userId ?? 'anon'}`
  const read = (): GreenViewMode => {
    try {
      const v = window.localStorage.getItem(key)
      return v === 'plain' || v === 'height' || v === 'slope' ? v : 'slope'
    } catch {
      return 'slope'
    }
  }
  const [view, setView] = useState<GreenViewMode>(read)
  useEffect(() => setView(read()), [key])
  return [
    view,
    (v) => {
      setView(v)
      try {
        window.localStorage.setItem(key, v)
      } catch {
        // Private mode: the pick lasts this visit.
      }
    },
  ]
}

// Tailwind's lg: the scorecard panel shows from here up.
function useWide(): boolean {
  const q = '(min-width: 1024px)'
  const [wide, setWide] = useState(() => window.matchMedia(q).matches)
  useEffect(() => {
    const m = window.matchMedia(q)
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return wide
}
