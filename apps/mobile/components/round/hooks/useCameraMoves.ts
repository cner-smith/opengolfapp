import { useCallback, useEffect, type RefObject } from 'react'
import Mapbox from '@rnmapbox/maps'
import { bearingDegrees } from '@oga/core'
import { headingUpTheHole } from './useHoleCamera'
import type { LatLng } from '../HoleMap.types'

function toCoord(l: LatLng): [number, number] {
  return [l.lng, l.lat]
}

// The camera moves HoleMap asks for on top of useHoleCamera: frame the whole
// hole (past round), snap to a shot (focusOn), and the recenter key's action.
export function useCameraMoves({
  cameraRef,
  styleLoaded,
  fitHole,
  focusOn,
  gpsPosition,
  roundPin,
  pin,
  isPlaceBallPhase,
  onRecenterBall,
}: {
  cameraRef: RefObject<Mapbox.Camera | null>
  styleLoaded: boolean
  fitHole: [LatLng, LatLng] | null | undefined
  focusOn: LatLng | null | undefined
  gpsPosition: LatLng | null | undefined
  roundPin: LatLng | null | undefined
  pin: LatLng | null | undefined
  isPlaceBallPhase: boolean
  onRecenterBall: ((loc: LatLng) => void) | undefined
}): () => Promise<void> {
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
  return recenterOnGps
}
