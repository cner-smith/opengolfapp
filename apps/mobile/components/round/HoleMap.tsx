import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { haptic } from '../../lib/haptics'
import { View } from 'react-native'
import Mapbox from '@rnmapbox/maps'
import {
  aimPlateSpot,
  aimStrokesGained,
  bearingDegrees,
  fanPlates,
  flagCupK,
  wholeDistance,
  NEAR_GREEN_YARDS,
  type ScreenBox,
} from '@oga/core'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import { runOnJS } from 'react-native-reanimated'
import { distanceYards, ensureMapboxInitialized } from '../../lib/maps'
import { useUnits } from '../../hooks/useUnits'
import { Marker } from './markers/Marker'
import { P } from '../paper/tokens'
import { FLAG_ANCHOR, FlagMarker } from './markers/FlagMarker'
import { AimGhostLayers, useAimGhosts } from './markers/AimGhost'
import { BreadcrumbLayers, SelectedCrumb } from './markers/BreadcrumbLayers'
import { AimTag, RemainingTag } from './markers/DistanceTags'
import { DispersionLayers, RING_MIN_SHOTS } from './markers/DispersionLayers'
import { AimCrosshair, AimOverlay, AimReticle } from './markers/AimOverlay'
import { dragPoint, Magnifier, type MagnifierHandle } from './Magnifier'
import { HoldBall, useHoldToMark, type HoldBallHandle } from './HoldToMark'
import { AimPath } from './markers/AimPath'
import { ObCallout, offscreenArrow, WayfinderLayer } from './markers/Callouts'
import { headingUpTheHole, useHoleCamera } from './hooks/useHoleCamera'
import { MapTagsContext, useMapTags, type WayfinderFeed } from './hooks/useWayfinder'
import { TeeBadge } from './HoleMapOverlays'
import type { HoleMapPhase, HoleMapProps, LatLng, MapPlate, OffscreenArrow, PlateSide } from './HoleMap.types'

ensureMapboxInitialized()

export type { HoleMapPhase, LatLng }

function toCoord(l: LatLng): [number, number] {
  return [l.lng, l.lat]
}

// Min gap between aim updates while dragging the handle. The native
// PointAnnotation drag fires onDrag every coalesced frame (≥60 Hz); each
// one calls setAim, which re-renders the controlled handle AND re-serializes
// every overlay ShapeSource across the bridge — the source of mid-tier
// Android drag jank. Gating to ~25 Hz cuts that storm while the readouts
// still track the finger; onDragEnd always applies the final position.
const AIM_DRAG_THROTTLE_MS = 40
// Distance labels are @rnmapbox MarkerViews that capture touches (their content
// wrapper hardcodes the touch responder), so a label sitting at its leg's
// midpoint steals the drag from the aim handle when that leg is short — the
// near-green "can't drag the aim marker" bug (#473). Hide a label once its leg
// is under this many yards; its midpoint is then within the handle's grab zone.
// Tune on-device — the screen overlap is zoom-dependent, this is a geo proxy.
const MIN_LABEL_LEG_YARDS = 20

function extractCoord(feature: unknown): LatLng | null {
  const geom = (feature as { geometry?: { coordinates?: unknown } } | null)?.geometry
  const coords = geom?.coordinates
  if (!Array.isArray(coords) || coords.length < 2) return null
  const [lng, lat] = coords as number[]
  if (typeof lat !== 'number' || typeof lng !== 'number') return null
  // @rnmapbox/maps fires onDragEnd with NaN coords on Android when a
  // PointAnnotation is dragged off the visible map. NaN passes typeof
  // 'number' and then poisons the ball + DB writes downstream.
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  return { lat, lng }
}

// Tee-box dot — small forest-ringed cream circle, rendered as a pair flanking
// the tee shot (see PastRoundMap). Deliberately understated vs the old badge.
const TEE_DOT = {
  width: 12,
  height: 12,
  borderRadius: 6,
  backgroundColor: '#FBF8F1',
  borderWidth: 2,
  borderColor: '#5C6356',
}

export function HoleMap({
  center,
  pin,
  roundPin,
  tee,
  teeBox,
  aim,
  ball,
  handicap,
  previousShots,
  previousShotObs,
  phase = 'PLACE_BALL',
  aimCommitted = false,
  putting = false,
  ornamentsTop = false,
  tagClearBottom,
  plateClearBottom,
  tagClearDrawer,
  wayfinderBottom,
  chrome,
  gpsPosition,
  courseCenter,
  holeNumber,
  onSetAim,
  onSetBall,
  ballDraggingRef,
  onRecenterBall,
  onPlacePin,
  showLocationPuck,
  tapToPlaceBall = true,
  focusOn,
  recenterRef,
  lefty = false,
  fitHole,
  aimBallInset,
  overlayMode,
  arcWidthYards,
  circleRadiusYards,
  overlayLive = false,
  pattern,
  obCallout,
  onLastShotOffscreen,
  pastCrumbs,
  tapToSetAim = false,
  onCameraChanged,
  onHeading,
  projectRef,
  hideBall = false,
  teeShot = false,
  greenLayers,
}: HoleMapProps) {
  const { unit, toDisplay, toDisplayFt } = useUnits()
  const mapViewRef = useRef<Mapbox.MapView>(null)
  // Native side fires "Source X is not in style" when a ShapeSource /
  // LineLayer mounts before the satellite style has finished loading.
  // Gate every source behind this flag so React never renders them
  // before native is ready to accept them.
  const [styleLoaded, setStyleLoaded] = useState(false)

  const isPinMode = phase === 'PIN'
  const isAimPhase = phase === 'SET_AIM'
  const isPlaceBallPhase = phase === 'PLACE_BALL'

  // Is the most recent shot's marker in view (#895 B2)? Measured with
  // getPointInView on each camera settle rather than computed, so heading,
  // pitch and viewport offsets come for free.
  const lastShot = previousShots?.[previousShots.length - 1] ?? null
  const [mapSize, setMapSize] = useState<{ w: number; h: number } | null>(null)
  // Bumped on every camera settle; screen-clamped map tags re-measure on it.
  const [idleTick, setIdleTick] = useState(0)
  // onMapIdle can fail to fire after the aim camera's last move (seen after a
  // hole auto-advance, #1018), which left the aim tag under the ruler. The
  // aim view also re-measures once the camera has been still for a moment.
  // When onMapIdle does fire, both bump the tick; the re-measure is idempotent.
  const camStillTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => clearTimeout(camStillTimer.current ?? undefined), [])
  // Aim tag keeps clear of the dock's stacks (it slid under the ruler at
  // approach zoom): the lowest screen y its box may reach, in map dp.
  const legTagClamp =
    tagClearBottom != null && mapSize
      ? {
          map: mapViewRef, maxY: mapSize.h - tagClearBottom, idleTick,
          drawer: tagClearDrawer && {
            x0: lefty ? 0 : mapSize.w - tagClearDrawer.width,
            x1: lefty ? tagClearDrawer.width : mapSize.w,
            maxY: mapSize.h - tagClearDrawer.top,
          },
        }
      : undefined
  const [lastShotArrow, setLastShotArrow] = useState<OffscreenArrow | null>(null)
  const [ballKey, setBallKey] = useState(0)
  // Measured OB callout width — its label and the font scale both change it.
  const [obPillWidth, setObPillWidth] = useState(120)
  // Camera centre + heading as of the last settle — the only way to tell
  // which way an off-screen point lies (see offscreenArrow).
  const settledCamRef = useRef<{ lng: number; lat: number; heading: number } | null>(null)
  const measureLastShot = useCallback(async () => {
    const map = mapViewRef.current
    if (!lastShot || !mapSize || !map) {
      setLastShotArrow(null)
      return
    }
    try {
      const [x, y] = await map.getPointInView(toCoord(lastShot))
      const cam = settledCamRef.current
      // No settle yet → assume behind the player, the usual case.
      const relBearing = cam
        ? bearingDegrees(cam.lat, cam.lng, lastShot.lat, lastShot.lng) - cam.heading
        : 180
      setLastShotArrow(offscreenArrow(x, y, mapSize.w, mapSize.h, relBearing, obPillWidth / 2 + 4))
    } catch {
      // Map not ready yet — the next onMapIdle re-measures.
    }
  }, [lastShot?.lat, lastShot?.lng, mapSize, obPillWidth])
  useEffect(() => {
    void measureLastShot()
  }, [measureLastShot])
  useEffect(() => {
    onLastShotOffscreen?.(lastShotArrow)
  }, [lastShotArrow, onLastShotOffscreen])

  // The wayfinder renders in its own layer, fed the camera from here.
  const wayfinderFeed = useRef<WayfinderFeed | null>(null)
  const [aimPlate, setAimPlate] = useState<MapPlate | null>(null)
  const mapTags = useMapTags()
  const wayfinderAvoid: ScreenBox[] = [
    ...(legTagClamp?.drawer && mapSize ? [{ left: legTagClamp.drawer.x0, top: legTagClamp.drawer.maxY, right: legTagClamp.drawer.x1, bottom: mapSize.h }] : []),
    ...(chrome ?? []),
  ]

  const userGesturedRef = useRef(false)
  const lastHeadingRef = useRef<number | null>(null)
  const feedHeading = (deg: number) => {
    const last = lastHeadingRef.current
    if (last != null && Math.abs(((deg - last + 540) % 360) - 180) < 1) return
    lastHeadingRef.current = deg
    onHeading?.(deg)
  }
  const cameraRef = useHoleCamera({
    center,
    ball,
    pin,
    roundPin,
    phase,
    styleLoaded,
    gpsPosition,
    courseCenter,
    mapViewRef,
    mapHeight: mapSize?.h ?? null,
    // The caller knows where its bottom controls end (the live dock).
    ballInset: aimBallInset ?? 150,
    userGesturedRef,
    putting,
  })

  // Whole-hole framing for the past-round map (#611 §19.2: "fit tee→pin"):
  // up the hole, both ends inside the map, once per hole. Runs after
  // useHoleCamera's own first frame, so it's the one that sticks.
  const fitKey = fitHole ? `${fitHole[0].lat},${fitHole[0].lng},${fitHole[1].lat},${fitHole[1].lng}` : null
  useEffect(() => {
    if (!fitHole || !styleLoaded || !cameraRef.current) return
    const [a, b] = fitHole
    try {
      cameraRef.current.setCamera({
        bounds: {
          ne: [Math.max(a.lng, b.lng), Math.max(a.lat, b.lat)],
          sw: [Math.min(a.lng, b.lng), Math.min(a.lat, b.lat)],
          paddingTop: 48,
          paddingBottom: 100,
          paddingLeft: 40,
          paddingRight: 40,
        },
        heading: bearingDegrees(a.lat, a.lng, b.lat, b.lng),
        pitch: 0,
        animationDuration: 600,
      })
    } catch {
      // native camera released — the next hole change re-frames
    }
  }, [fitKey, styleLoaded])

  // Explicit camera focus, independent of useHoleCamera's `center`/GPS/phase
  // machinery — those effects are tightly interlocked (auto-center-on-GPS
  // re-fires whenever `center` changes) and re-purposing `center` for this
  // would risk the camera being yanked back to the player's live GPS fix
  // right after snapping to a shot (#484-adjacent GPS-clobber class). A
  // dedicated effect on `focusOn` sidesteps that entirely.
  useEffect(() => {
    if (!focusOn || !cameraRef.current) return
    try {
      cameraRef.current.setCamera({
        centerCoordinate: toCoord(focusOn),
        zoomLevel: 18,
        pitch: 0,
        animationDuration: 500,
      })
    } catch {
      // native camera released — retry on next focus change
    }
  }, [focusOn?.lat, focusOn?.lng])

  const recenterOnGps = useCallback(async () => {
    if (!cameraRef.current) return
    // Recenter on the FRESHEST fix, not the state gpsPosition. That value is
    // throttled by the listener's displacement filter (useHoleState), so
    // "center on me" could land the camera off the live native
    // LocationPuck — the puck ended up off-centre and it read as "the camera
    // moved but the dot didn't." getLastKnownLocation reads the same native
    // engine the puck renders from. Falls back to the state value if it's
    // null / throws.
    let target = gpsPosition
    try {
      const last = await Mapbox.locationManager.getLastKnownLocation()
      if (
        last &&
        Number.isFinite(last.coords.latitude) &&
        Number.isFinite(last.coords.longitude)
      ) {
        target = { lat: last.coords.latitude, lng: last.coords.longitude }
      }
    } catch {
      // fall back to gpsPosition
    }
    // Re-check the ref: the await gives the component a window to unmount.
    if (!target || !cameraRef.current) return
    // Up the hole (#903): without a heading, recenter kept whatever rotation
    // the map had.
    const upHole = roundPin ?? pin ?? null
    try {
      cameraRef.current.setCamera({
        centerCoordinate: toCoord(target),
        // "Show me me": a close-up for marking the ball, never a zoom-out (owner, 2026-11-28).
        zoomLevel: 19,
        pitch: 0,
        ...(upHole ? { heading: headingUpTheHole(target, upHole) } : {}),
        animationDuration: 600,
      })
    } catch {
      // native camera released — the ball snap below still applies
    }
    // During ball placement the tap also snaps the ball onto the player —
    // the way to resume GPS tracking after a manual drag.
    if (isPlaceBallPhase) onRecenterBall?.(target)
  }, [gpsPosition, cameraRef, isPlaceBallPhase, onRecenterBall, roundPin, pin])
  // The recenter key lives in the caller's dock (#611 §5); hand it the action.
  if (recenterRef) recenterRef.current = recenterOnGps
  if (projectRef) {
    projectRef.current = async (pts) => {
      const map = mapViewRef.current
      if (!map) return null
      try {
        return await Promise.all(pts.map((p) => map.getPointInView(toCoord(p)) as Promise<[number, number]>))
      } catch {
        return null
      }
    }
  }

  // The flag's cup follows the camera pitch (§9). Android paints a
  // PointAnnotation into a bitmap that only redraws on a layout change, and
  // neither the cup nor the tone changes layout — so repaint it by hand. The
  // hole number is handled by remounting per hole (key below).
  const [cupK, setCupK] = useState(0.8)
  const flagTone = roundPin ? 'strong' : 'dim'
  const flagRef = useRef<Mapbox.PointAnnotation>(null)
  useEffect(() => {
    const t = setTimeout(() => flagRef.current?.refresh(), 50)
    return () => clearTimeout(t)
  }, [cupK, flagTone])

  const { aimGhosts, aimGhostFeatures } = useAimGhosts({
    ball,
    aim,
    phase,
    aimCommitted,
    holeNumber,
  })

  // Mapbox's onLongPress wasn't firing reliably on Android (single-tap
  // onPress works fine, but long-press never reaches JS). Detect it via
  // react-native-gesture-handler instead, then translate the screen
  // point to lat/lng with the map ref. Long-press is the aim mechanism;
  // gate it to the SET_AIM phase so the ball-placement step isn't noisy.
  const dropAimFromScreenPoint = useCallback(
    async (x: number, y: number) => {
      // Snapshot the ref before the await: if the user long-presses
      // during a hole transition the native MapView can tear down
      // mid-await and the post-await call lands on a released handle.
      // Re-checking ref identity after the await catches that race.
      const mapView = mapViewRef.current
      if (!mapView) return
      if (!isAimPhase) return
      try {
        const coord = await mapView.getCoordinateFromView([x, y])
        if (mapViewRef.current !== mapView) return
        if (coord && coord.length >= 2) {
          const lat = coord[1]
          const lng = coord[0]
          // NaN guard (#275). Long-press near Mapbox projection
          // singularities (extreme zoom, off-tile area) can return
          // non-finite coords; without this, aim flows to buildPayload
          // as aim_lat/aim_lng and the shot save fails on sync.
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return
          onSetAim({ lat, lng })
        }
      } catch {
        // map not ready yet
      }
    },
    [isAimPhase, onSetAim],
  )

  // Long-press is only a CREATE-an-aim fallback now (no-pin holes, before the
  // aim auto-spawns). Gate it to SET_AIM *and* `!aim`: the instant an aim
  // marker exists it turns off, so the wrapping LongPress recognizer can't
  // claim the initial touch and starve the native PointAnnotation drag — the
  // "drag locks up at the start" fight. (Outside SET_AIM it was already off so
  // the ball marker stayed draggable in PLACE_BALL.)
  const longPress = useMemo(
    () =>
      Gesture.LongPress()
        .enabled(isAimPhase && !aim)
        .minDuration(400)
        .onStart((event) => {
          'worklet'
          runOnJS(dropAimFromScreenPoint)(event.x, event.y)
        }),
    [dropAimFromScreenPoint, isAimPhase, aim],
  )

  const effectivePin = roundPin ?? pin ?? null
  const pinDistance = useMemo(() => {
    if (!effectivePin || !ball) return null
    return Math.round(distanceYards(ball, effectivePin))
  }, [effectivePin, ball])

  // Distance from the dragged target to the pin (Dt). Origin→pin is
  // pinDistance (Ds). Both feed the live SG readout.
  const aimToPinYards = useMemo(() => {
    if (!effectivePin || !aim) return null
    return distanceYards(aim, effectivePin)
  }, [effectivePin, aim])

  // The aim pill's strokes gained: the value of reaching the aim if struck
  // clean (aimStrokesGained). Its word says where the aim sits: inside the
  // green radius "green", else "fairway". Null (→ no sublabel) until a pin.
  const aimSg = useMemo(() => {
    if (pinDistance == null || aimToPinYards == null) return { sg: null, lieLabel: null }
    return {
      sg: aimStrokesGained({ startYards: pinDistance, aimToPinYards, teeShot, handicap }),
      lieLabel: aimToPinYards <= NEAR_GREEN_YARDS ? 'green' : 'fairway',
    }
  }, [pinDistance, aimToPinYards, teeShot, handicap])


  const showAim = isAimPhase || isPlaceBallPhase

  // The ring is up: the plate says the spread; the rail's arc steps back to a hairline.
  const patternRing = !!pattern?.dispersion && pattern.dispersion.sampleSize >= RING_MIN_SHOTS

  const aimDistanceYards = useMemo(() => {
    if (!showAim || !ball || !aim) return null
    return distanceYards(ball, aim)
  }, [showAim, ball, aim])

  // The aim plate stands on the aim line, short of the pattern's 95% ring
  // (#1468). With no pattern, a nominal 15 yd ring keeps it where it'd be.
  const ringShort = pattern?.dispersion ? pattern.dispersion.along95 - pattern.dispersion.alongMean : 15
  const aimPlateAt: LatLng | null = useMemo(() => {
    if (!showAim || !ball || !aim) return null
    return aimPlateSpot(ball, aim, ringShort)
  }, [showAim, ball, aim, ringShort])
  const spread = pattern?.dispersion && patternRing
    ? `±${wholeDistance(pattern.dispersion.perp68, unit)} wide · ±${wholeDistance(pattern.dispersion.along68, unit)} long`
    : null

  // @rnmapbox PointAnnotation is a PureComponent that renders its children to a
  // bitmap; it re-renders (and re-bitmaps — dropping the in-flight native drag)
  // whenever ANY prop IDENTITY changes. So every prop must be stable, or an
  // unrelated re-render (e.g. tapping the distance rail → arcWidthYards state)
  // resets the drag. THAT is the "rail tap kills dragging" bug. Stabilize all
  // three moving props: coordinate (memo), the drag handlers (useCallback), and
  // the child handle element (memo). Then a rail tap can't re-render the marker.
  const aimCoordMemo = useMemo<[number, number] | null>(
    () => (aim ? [aim.lng, aim.lat] : null),
    [aim?.lat, aim?.lng],
  )
  const onAimDrag = useCallback(
    (e: unknown) => {
      // Drop intermediate frames closer than the throttle; the native marker
      // still tracks the finger at full rate.
      const now = Date.now()
      if (now - lastAimDragRef.current < AIM_DRAG_THROTTLE_MS) return
      lastAimDragRef.current = now
      const c = extractCoord(e)
      if (c) onSetAim(c)
    },
    [onSetAim],
  )
  const onAimDragEnd = useCallback(
    (e: unknown) => {
      // Final position is authoritative — bypass the throttle gate.
      lastAimDragRef.current = 0
      const c = extractCoord(e)
      if (c) onSetAim(c)
    },
    [onSetAim],
  )
  // Static child — memoized so the PureComponent never re-bitmaps it.
  // @rnmapbox PointAnnotation hit-tests the OPAQUE pixels of the rendered
  // bitmap, NOT the React View frame — so a fully transparent pad is not
  // grabbable and only the tiny dot was draggable. The tinted 48pt disc is the
  // touch target (the old 22% fill was grabbable; this one is 30%); the solid
  // amber ring, ink halo and four grip arrows say it drags (#950). The outer
  // box just centers it. Proper fix is a MarkerView + gesture-handler
  // rewrite — see the tracking issue.
  const aimHandle = useMemo(() => <AimReticle />, [])
  // With the pattern on, the reticle shrinks to a crosshair (#1468): the ring is the target.
  const smallAimHandle = useMemo(() => <AimCrosshair />, [])

  // Midpoint of the aim→pin leg, where the subordinate "remaining" label
  // sits — mirrors the aim pill on the ball→aim leg.
  const remainingMidpoint: LatLng | null = useMemo(() => {
    if (!showAim || !aim || !effectivePin) return null
    return {
      lat: (aim.lat + effectivePin.lat) / 2,
      lng: (aim.lng + effectivePin.lng) / 2,
    }
  }, [showAim, aim?.lat, aim?.lng, effectivePin?.lat, effectivePin?.lng])

  // The live aim drag's magnifier (#1356), also under a live hold-to-mark; the past round's drags come later.
  const loupe = useRef<MagnifierHandle>(null)
  const holdLive = isPlaceBallPhase && tapToPlaceBall && !pastCrumbs
  const loupeLive = (isAimPhase && !pastCrumbs) || holdLive
  const holdBall = useRef<HoldBallHandle>(null)

  // Wall-clock gate for the aim-drag throttle (see AIM_DRAG_THROTTLE_MS).
  const lastAimDragRef = useRef(0)

  // Breadcrumb line through every previous shot start, with a final
  // segment to the current ball so the most recent leg is visible too.
  // Filtered to require at least 2 points so the LineString geometry
  // is valid.
  const previousShotsLine = useMemo(() => {
    const pts: LatLng[] = previousShots ?? []
    const ordered = ball ? [...pts, ball] : pts
    if (ordered.length < 2) return null
    return {
      type: 'Feature' as const,
      properties: {},
      geometry: {
        type: 'LineString' as const,
        coordinates: ordered.map(toCoord),
      },
    }
  }, [previousShots, ball?.lat, ball?.lng])

  // Per-segment midpoint + distance for the small labels rendered along
  // the breadcrumb. Only segments between fully-resolved waypoint pairs
  // are kept (the current ball position is included as the final
  // waypoint so the latest leg also gets a label).
  const previousShotSegments = useMemo(() => {
    const pts: LatLng[] = [...(previousShots ?? [])]
    if (ball) pts.push(ball)
    const out: { id: string; midpoint: LatLng; yards: number }[] = []
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!
      const b = pts[i + 1]!
      out.push({
        id: `seg-${i}`,
        midpoint: { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 },
        yards: Math.round(distanceYards(a, b)),
      })
    }
    return out
  }, [previousShots, ball?.lat, ball?.lng])

  // The live crumbs' plates fan apart like the past round's (#1209), clear
  // of the ball, the aim and the pin; re-solved each time the camera settles.
  const [livePlates, setLivePlates] = useState<PlateSide[]>([])
  const isPast = pastCrumbs != null
  useEffect(() => {
    const map = mapViewRef.current
    const shots = previousShots ?? []
    if (shots.length === 0) setLivePlates((o) => (o.length ? [] : o))
    if (isPast || !map || shots.length === 0) return
    const others = [ball, aim, effectivePin].filter((p): p is LatLng => p != null)
    let current = true
    Promise.all([...shots, ...others].map((p) => map.getPointInView(toCoord(p)) as Promise<[number, number]>))
      .then((scr) => {
        if (!current) return
        const sides = fanPlates(scr.slice(0, shots.length), scr.slice(shots.length), ball ? scr[shots.length] : undefined)
        setLivePlates((o) => (o.join() === sides.join() ? o : sides))
      })
      // The map can go mid-projection (hole change); the plates keep their sides.
      .catch(() => {})
    return () => {
      current = false
    }
  }, [idleTick, isPast, previousShots, ball?.lat, ball?.lng, aim?.lat, aim?.lng, effectivePin?.lat, effectivePin?.lng])

  // Past-round trail (#611 §19.3): every placed start, not just the earlier
  // ones, plus the selected shot's leg as its own solid line.
  const pastPath = pastCrumbs?.path
  const pastPathLine = useMemo(
    () =>
      pastPath && pastPath.length >= 2
        ? {
            type: 'Feature' as const,
            properties: {},
            geometry: { type: 'LineString' as const, coordinates: pastPath.map(toCoord) },
          }
        : null,
    [pastPath],
  )
  const pastSeg = pastCrumbs?.segment
  const pastSegmentLine = useMemo(
    () =>
      pastSeg
        ? {
            type: 'Feature' as const,
            properties: {},
            geometry: { type: 'LineString' as const, coordinates: pastSeg.map(toCoord) },
          }
        : null,
    [pastSeg],
  )
  const pastCrumbPoints = useMemo(() => pastCrumbs?.crumbs.map((c) => c.at), [pastCrumbs?.crumbs])
  const pastCrumbObs = useMemo(() => pastCrumbs?.crumbs.map((c) => c.ob), [pastCrumbs?.crumbs])

  function handleTap(feature: unknown) {
    lastTouchRef.current = null
    const c = extractCoord(feature)
    if (c) applyTap(c)
  }

  // A PointAnnotation (flag, tee, aim disc) swallows the map tap, so marking a
  // ball on one did nothing. Its onSelected/onDeselected carry the marker's own
  // spot, not the finger's, so replay the finger's spot as a map tap. Consumed
  // once: a tap that swaps the selection fires both events.
  const lastTouchRef = useRef<[number, number] | null>(null)
  const tapThrough = async () => {
    const t = lastTouchRef.current
    lastTouchRef.current = null
    if (!t || !mapViewRef.current) return
    try {
      const [lng, lat] = await mapViewRef.current.getCoordinateFromView(t)
      if (Number.isFinite(lat) && Number.isFinite(lng)) applyTap({ lat, lng })
    } catch {
      // map released mid-tap
    }
  }

  function applyTap(c: LatLng) {
    if (isPinMode) {
      onPlacePin?.(c)
      return
    }
    // Tap-to-place-ball is only meaningful in PLACE_BALL. In SET_AIM we
    // don't want stray taps moving the just-confirmed ball position. The
    // past-round review stepper also disables it (tapToPlaceBall=false) so
    // the selected shot is drag-only while reviewing (#593).
    if (isPlaceBallPhase && tapToPlaceBall) {
      onSetBall(c)
    }
    if (isAimPhase && tapToSetAim) onSetAim(c)
  }

  const hold = useHoldToMark({ enabled: holdLive, map: mapViewRef, loupe, ball: holdBall, draggingRef: ballDraggingRef, keepBall: isPlaceBallPhase ? ball : null, onPlace: applyTap })
  const mapGestures = useMemo(() => Gesture.Race(longPress, hold), [longPress, hold])

  return (
    <GestureDetector gesture={mapGestures}>
      <View
        style={{ flex: 1, position: 'relative' }}
        onTouchStart={(e) => {
          // Over a GL marker the touch target is the MapView, which fills this view.
          lastTouchRef.current = [e.nativeEvent.locationX, e.nativeEvent.locationY]
          const warmAt = isAimPhase ? aim : ball ?? center
          if (loupeLive && warmAt) loupe.current?.warm(warmAt)
        }}
        onLayout={(e) =>
          setMapSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })
        }
      >
        <Mapbox.MapView
          ref={mapViewRef}
          style={{ flex: 1 }}
          styleURL={Mapbox.StyleURL.Satellite}
          // Off by default it's on — the scale bar reads like a stray
          // overlay on the satellite HUD and gets mistaken for the
          // dispersion arc. Attribution/logo stay (Mapbox ToS).
          scaleBarEnabled={false}
          logoPosition={ornamentsTop ? { top: 8, left: 8 } : undefined}
          attributionPosition={ornamentsTop ? { top: 8, right: 8 } : undefined}
          onPress={handleTap}
          onDidFinishLoadingStyle={() => setStyleLoaded(true)}
          onMapIdle={(state) => {
            const [lng, lat] = state.properties.center
            if (lng != null && lat != null) {
              settledCamRef.current = { lng, lat, heading: state.properties.heading }
              feedHeading(state.properties.heading)
            }
            void measureLastShot()
            wayfinderFeed.current?.idle(state)
            setCupK(flagCupK(state.properties.pitch))
            setIdleTick((t) => t + 1)
          }}
          // Subscribed only while needed (it fires every frame): the past
          // round's callout, the aim view's gesture latch, the wayfinder, and
          // the wind key's live heading (passed on only when it turns a degree).
          onCameraChanged={
            onCameraChanged || isAimPhase || wayfinderBottom != null
              ? (state) => {
                  feedHeading(state.properties.heading)
                  if (state.gestures.isGestureActive) userGesturedRef.current = true
                  wayfinderFeed.current?.move(state)
                  clearTimeout(camStillTimer.current ?? undefined)
                  camStillTimer.current = setTimeout(() => {
                    if (isAimPhase) setIdleTick((t) => t + 1)
                    wayfinderFeed.current?.settle()
                  }, 200)
                  onCameraChanged?.()
                }
              : onHeading
                ? (state) => feedHeading(state.properties.heading)
                : undefined
          }
        >
          <Mapbox.Camera
            ref={cameraRef}
            defaultSettings={{
              centerCoordinate: toCoord(center),
              zoomLevel: 17,
              pitch: 0,
            }}
            // Past 20 there's no satellite imagery, just the style's plain
            // background — a fit over points a few yards apart (first shot
            // logged at the pin) zoomed there and blanked the map.
            maxZoomLevel={20}
          />

          {/* Bearing intentionally not enabled — drives the magnetometer
              continuously, which costs ~2-4 %/hr over a 4-hour round, and
              the player's facing direction isn't UX-meaningful here (no
              navigation, no panning relative to heading).
              Conditional mount (not visible={...}) is required to actually
              pause the native GPS subscription — see HoleMapProps.showLocationPuck. */}
          {showLocationPuck && <Mapbox.LocationPuck visible />}

          {styleLoaded && !isPinMode && <MapTagsContext.Provider value={mapTags}>{greenLayers}</MapTagsContext.Provider>}

          {pastCrumbs ? (
            <BreadcrumbLayers
              previousShots={pastCrumbPoints ?? []}
              previousShotsLine={pastPathLine}
              segments={[]}
              styleLoaded={styleLoaded}
              isPinMode={isPinMode}
              toDisplay={toDisplay}
              obs={pastCrumbObs}
              numbers={pastCrumbs.crumbs.map((c) => c.n)}
              plates={pastCrumbs.crumbs.map((c) => c.plate)}
              clubs={pastCrumbs.crumbs.map((c) => c.club)}
              segment={pastSegmentLine}
              onSelect={pastCrumbs.onSelect}
            />
          ) : (
            <BreadcrumbLayers
              previousShots={previousShots ?? []}
              previousShotsLine={previousShotsLine}
              segments={previousShotSegments}
              styleLoaded={styleLoaded}
              isPinMode={isPinMode}
              toDisplay={toDisplay}
              obs={previousShotObs}
              numbers={(previousShots ?? []).map((_, i) => i + 1)}
              plates={livePlates}
            />
          )}

          <AimGhostLayers
            aimGhosts={aimGhosts}
            aimGhostFeatures={aimGhostFeatures}
            styleLoaded={styleLoaded}
            isPinMode={isPinMode}
          />

          {/* Ruler overlay (arc / circle), drawn under the aim line. */}
          {styleLoaded && !isPinMode && showAim && ball && aim && (
            <AimOverlay
              ball={ball}
              aim={aim}
              mode={overlayMode}
              arcWidthYards={arcWidthYards}
              circleRadiusYards={circleRadiusYards}
              live={overlayLive}
              dimArc={patternRing}
            />
          )}

          {styleLoaded && !isPinMode && showAim && ball && aim && pattern && (
            <DispersionLayers ball={ball} aim={aim} pattern={pattern} />
          )}

          {styleLoaded && showAim && ball && aim && <AimPath ball={ball} aim={aim} pin={effectivePin} />}

          {/* Past round: the numbered shot-1 crumb marks the tee (§19.3). */}
          {!isPinMode && !pastCrumbs && teeBox && (
            <>
              <Mapbox.PointAnnotation id="teeL" coordinate={toCoord(teeBox[0])} onSelected={tapThrough} onDeselected={tapThrough}>
                <View style={TEE_DOT} />
              </Mapbox.PointAnnotation>
              <Mapbox.PointAnnotation id="teeR" coordinate={toCoord(teeBox[1])} onSelected={tapThrough} onDeselected={tapThrough}>
                <View style={TEE_DOT} />
              </Mapbox.PointAnnotation>
            </>
          )}
          {!isPinMode && !pastCrumbs && !teeBox && tee && (
            <Mapbox.PointAnnotation id="tee" coordinate={toCoord(tee)} onSelected={tapThrough} onDeselected={tapThrough}>
              <TeeBadge />
            </Mapbox.PointAnnotation>
          )}

          {/* Single flag at effectivePin (roundPin > pin). Strong tone
              when this round's pin is set, dim when only the stored
              hole pin is known. In PIN mode the annotation is draggable
              so the player can move it directly; tap-on-map (handled
              below in handleTap) still places a fresh flag if dragging
              isn't ergonomic. */}
          {effectivePin && (
            <Mapbox.PointAnnotation
              // Remount per hole: the snapshot kept the previous hole's number
              // (the 50 ms refresh below can beat the SVG repaint).
              key={`pin-${holeNumber}`}
              id="effectivePin"
              coordinate={toCoord(effectivePin)}
              ref={flagRef}
              anchor={FLAG_ANCHOR}
              draggable={isPinMode}
              onSelected={tapThrough}
              onDeselected={tapThrough}
              onDragStart={() => haptic('grab')}
              onDragEnd={(e: unknown) => {
                if (!isPinMode) return
                const c = extractCoord(e)
                if (c) onPlacePin?.(c)
              }}
            >
              <FlagMarker tone={flagTone} hole={holeNumber} k={cupK} />
            </Mapbox.PointAnnotation>
          )}

          {/* Render whenever an aim exists — NOT gated on showAim — so the
              annotation never unmounts when the player dips into PIN
              placement. @rnmapbox PointAnnotation loses its native drag
              gesture on an unmount→remount under a reused id; keeping it
              mounted (draggable still gated to SET_AIM) preserves the drag
              when the player returns. Only the marker persists here — the
              aim line/arc/pills stay gated on showAim, so the pin-placement
              view stays uncluttered. */}
          {/* A past round's map shows the disc only where it can drag (#1497). */}
          {aim && aimCoordMemo && (isAimPhase || !isPast) && (
            <Mapbox.PointAnnotation
              // It bitmaps its child once: remount it when the handle swaps.
              key={pattern ? 'aim-small' : 'aim-full'}
              id="aim"
              coordinate={aimCoordMemo}
              draggable={isAimPhase}
              onSelected={tapThrough}
              onDeselected={tapThrough}
              onDragStart={(e) => {
                haptic('grab')
                const p = loupeLive ? dragPoint(e) : null
                if (p) loupe.current?.show(p.at, p.x, p.y)
              }}
              onDrag={(e) => {
                const p = loupeLive ? dragPoint(e) : null
                if (p) loupe.current?.move(p.at, p.x, p.y)
                onAimDrag(e)
              }}
              onDragEnd={(e) => {
                loupe.current?.hide()
                onAimDragEnd(e)
              }}
            >
              {pattern ? smallAimHandle : aimHandle}
            </Mapbox.PointAnnotation>
          )}

          {/* The past round's flag callout carries the leg distance instead
              (§19.9 C), so its map shows no leg tags. */}
          {!pastCrumbs &&
            aimPlateAt &&
            aimDistanceYards !== null &&
            aimDistanceYards >= MIN_LABEL_LEG_YARDS && (
            <AimTag
              at={aimPlateAt}
              display={toDisplay(aimDistanceYards, 1)}
              lie={aimSg.lieLabel}
              sg={aimSg.sg}
              spread={spread}
              lefty={lefty}
              toward={aim ?? undefined}
              // Clears only the keys on its own side (the left column stands taller).
              clamp={legTagClamp && plateClearBottom != null && mapSize ? { ...legTagClamp, maxY: mapSize.h - plateClearBottom } : legTagClamp}
              onBox={setAimPlate}
            />
          )}

          {/* Remaining (aim→pin) — subordinate to the hero aim pill. Inside
              the green-radius it reads in feet (greens are a feet game). */}
          {!pastCrumbs &&
            remainingMidpoint &&
            aimToPinYards !== null &&
            aimToPinYards >= MIN_LABEL_LEG_YARDS && (
            <RemainingTag
              at={remainingMidpoint}
              display={
                aimToPinYards <= NEAR_GREEN_YARDS
                  ? toDisplayFt(aimToPinYards * 3)
                  : toDisplay(aimToPinYards, 1)
              }
              lefty={lefty}
            />
          )}

          {/* Render whenever a ball exists — same reasoning as the aim
              annotation above: never unmount during PIN placement, or
              the @rnmapbox drag gesture is lost on remount. draggable stays
              gated to PLACE_BALL so the ball can't be dragged mid-aim. */}
          {ball && !hideBall && (
            <Mapbox.PointAnnotation
              // The selected crumb's numeral is in the same bitmap trap as the flag's
              // (refresh() didn't repaint it), so remount when it changes, as ballKey does.
              key={`ball-${ballKey}-${pastCrumbs?.selectedN ?? ''}`}
              id="ball"
              coordinate={toCoord(ball)}
              draggable={isPlaceBallPhase}
              onDragStart={() => {
                if (ballDraggingRef) ballDraggingRef.current = true
              }}
              onDragEnd={async (e: unknown) => {
                if (ballDraggingRef) ballDraggingRef.current = false
                const c = extractCoord(e)
                // Rejected, or a press without a move (it would stop GPS following): remount at `ball`, since the
                // native marker keeps the dragged spot until its coordinate changes (#1111).
                if (!c || distanceYards(ball, c) < 0.5 || (await onSetBall(c)) === false) setBallKey((k) => k + 1)
              }}
            >
              {/* Translucent 44pt grab disc. PointAnnotation hit-tests the
                  opaque bitmap pixels, not the View frame, so a transparent
                  pad isn't grabbable — the filled disc IS the touch target. */}
              {pastCrumbs ? (
                <SelectedCrumb n={pastCrumbs.selectedN} />
              ) : (
              <View
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  backgroundColor: 'rgba(31,61,44,0.20)',
                  borderWidth: 1.5,
                  borderColor: 'rgba(31,61,44,0.55)',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Marker
                  color="#1F3D2C"
                  border="#FBF8F1"
                  size={isPlaceBallPhase ? 18 : 14}
                />
              </View>
              )}
            </Mapbox.PointAnnotation>
          )}
          {obCallout && lastShot && lastShotArrow == null && (
            <ObCallout at={lastShot} onPress={obCallout.onPress} busy={obCallout.busy} onWidth={setObPillWidth} />
          )}
        </Mapbox.MapView>
        <WayfinderLayer
          feed={wayfinderFeed}
          mapViewRef={mapViewRef}
          mapSize={mapSize}
          bottom={wayfinderBottom}
          ball={ball}
          pin={roundPin ?? pin}
          hidden={isPinMode}
          avoid={wayfinderAvoid}
          plates={aimPlate ? [aimPlate] : []}
          ornamentsTop={ornamentsTop}
          unit={unit}
          tags={mapTags}
        />
        <Magnifier
          ref={loupe}
          live={loupeLive}
          map={mapViewRef}
          heading={() => settledCamRef.current?.heading ?? 0}
          size={mapSize}
          pin={roundPin ?? pin ?? null}
          lefty={lefty}
          ornamentsTop={ornamentsTop}
        />
        <HoldBall ref={holdBall} />
      </View>
    </GestureDetector>
  )
}

