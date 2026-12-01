import { useContext, useEffect, useMemo, useSyncExternalStore } from 'react'
import { Text, View } from 'react-native'
import Mapbox from '@rnmapbox/maps'
import { G, Line, Path, Rect, Text as SvgText } from 'react-native-svg'
import { bunkerSpan, bunkerTagSize, bunkerTagSpot, pinToBunkers, sandStipple, tagBox, type DistanceUnit, type GeoPoint, type TagSide } from '@oga/core'
import { FONT, TYPE } from '../../../lib/typography'
import { HardShadow } from '../../paper/Paper'
import { P, R } from '../../paper/tokens'
import type { ScreenFrame } from './GreenDrawing'
import { BELOW } from './GreenMapLayers'
import { MapTagsContext } from '../hooks/useWayfinder'

// Greenside bunkers (#457, owner picks on #457): A, sand on the green view's
// paper; B, the bunkers on the live map with near–far from the ball; C (off by
// default), paces from the pin to each bunker's nearest edge. The rings come
// softened (greenData). Measurements only, never advice.

export const SAND = '#EADCB8'
type XY = [number, number]
const r3 = (n: number) => Math.round(n * 1000) / 1000
const pathOf = (ring: XY[]) => `M${ring.map(([x, y]) => `${r3(x)} ${r3(y)}`).join(' L')} Z`

/** The frame with its box grown to take in the bunkers, so the view zooms out to fit them. */
export function withSand(frame: ScreenFrame, bunkers: GeoPoint[][]): ScreenFrame {
  if (!bunkers.length) return frame
  const pts = bunkers.flat().map(frame.to)
  const xs = pts.map((q) => q[0])
  const ys = pts.map((q) => q[1])
  const b = frame.box
  return {
    ...frame,
    box: { x0: Math.min(b.x0, ...xs), y0: Math.min(b.y0, ...ys), x1: Math.max(b.x1, ...xs), y1: Math.max(b.y1, ...ys) },
  }
}

/** A: the sand under the green, in the drawing's metre space (u = metres per px). No stipple on the mini. */
export function SandOnPaper({ frame, bunkers, u, mini }: { frame: ScreenFrame; bunkers: GeoPoint[][]; u: number; mini: boolean }) {
  const rings = useMemo(
    () =>
      bunkers.map((b) => {
        const xy = b.map(frame.to)
        return { d: pathOf(xy), dots: mini ? null : sandStipple(xy, 3.7 * u, 0.5 * u) }
      }),
    [frame.to, bunkers, u, mini],
  )
  return (
    <G>
      {rings.map((r, i) => (
        <G key={i}>
          <Path d={r.d} fill={SAND} />
          {r.dots && <Path d={r.dots} fill={P.graphite} fillOpacity={0.55} />}
          <Path d={r.d} fill="none" stroke={P.ink} strokeOpacity={0.75} strokeWidth={(mini ? 0.8 : 1) * u} strokeLinejoin="round" />
        </G>
      ))}
    </G>
  )
}

/** C: a dashed leg from the pin to the nearest edge of each bunker within 30 paces, live as the flag moves. */
export function PinToSand({ frame, bunkers, pin, u }: { frame: ScreenFrame; bunkers: GeoPoint[][]; pin: GeoPoint; u: number }) {
  const [px, py] = frame.to(pin)
  return (
    <G>
      {pinToBunkers(pin, bunkers).map(({ to, paces }, i) => {
        const [qx, qy] = frame.to(to)
        const len = Math.hypot(qx - px, qy - py) || 1
        const [nx, ny] = [(qx - px) / len, (qy - py) / len]
        // The figure on a paper plate past the leg's middle, clear of the flag.
        const lx = px + (qx - px) * 0.72
        const ly = py + (qy - py) * 0.72
        const label = String(paces)
        const w = (label.length > 1 ? 24 : 16) * u
        return (
          <G key={i}>
            <Line x1={px} y1={py} x2={qx} y2={qy} stroke={P.raised} strokeOpacity={0.85} strokeWidth={2.8 * u} strokeLinecap="round" />
            <Line x1={px} y1={py} x2={qx} y2={qy} stroke={P.ink} strokeWidth={0.9 * u} strokeDasharray={`${r3(2.5 * u)} ${r3(2 * u)}`} />
            <Line x1={qx - ny * 4 * u} y1={qy + nx * 4 * u} x2={qx + ny * 4 * u} y2={qy - nx * 4 * u} stroke={P.ink} strokeWidth={1.4 * u} />
            <Rect x={lx - w / 2} y={ly - 9 * u} width={w} height={17 * u} rx={2 * u} fill={P.raised} stroke={P.ink} strokeWidth={u} />
            <SvgText x={lx} y={ly + 4.5 * u} textAnchor="middle" fontSize={13 * u} fill={P.ink} fontFamily={FONT.serifItalic}>
              {label}
            </SvgText>
          </G>
        )
      })}
    </G>
  )
}

const coord = (p: GeoPoint): [number, number] => [p.lng, p.lat]
// A tag's MarkerView: core tagBox's box (the one the wayfinder avoids, the gap
// web's marker offsets give), moved by any push inside the map. The view spans
// the bunker point and the tag, the gap as transparent padding, so the anchor
// (the point) stays within 0..1, as rnmapbox wants.
function tagFrame(side: TagSide, size: { width: number; height: number }, shift: { dx: number; dy: number }) {
  const b = tagBox([shift.dx, shift.dy], side, size)
  const x0 = Math.min(0, b.left)
  const x1 = Math.max(0, b.right)
  const y0 = Math.min(0, b.top)
  const y1 = Math.max(0, b.bottom)
  return {
    anchor: { x: x1 > x0 ? -x0 / (x1 - x0) : 0.5, y: y1 > y0 ? -y0 / (y1 - y0) : 0.5 },
    pad: { paddingLeft: b.left - x0, paddingRight: x1 - b.right, paddingTop: b.top - y0, paddingBottom: y1 - b.bottom },
  }
}

const noSub = () => () => {}
const NO_PLACES = () => null

/**
 * B: the bunkers on the live map; each gets a near–far tag from the ball when there is one.
 * The live map's wayfinder places the tags (MapTagsContext): pushed back inside the map,
 * hidden on chrome or under its arrow (the outline stays).
 * `held`: the green view's flag is held, so they hide like the other green layers (#1385); hidden, not unmounted.
 */
export function BunkersOnMap({
  bunkers,
  ball,
  greenMiddle,
  unit,
  held,
}: {
  bunkers: GeoPoint[][]
  ball: GeoPoint | null
  greenMiddle: GeoPoint
  unit: DistanceUnit
  held: boolean
}) {
  const shape = useMemo(
    (): GeoJSON.FeatureCollection => ({
      type: 'FeatureCollection',
      features: bunkers.map((b) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [...b, b[0]!].map(coord) } })),
    }),
    [bunkers],
  )
  const tags = useMemo(
    () =>
      ball && !held
        ? bunkers.map((b) => {
            const span = bunkerSpan(ball, b, unit)
            return { ...span, ...bunkerTagSpot(ball, greenMiddle, b), size: bunkerTagSize(span.near, span.far) }
          })
        : [],
    [bunkers, ball?.lat, ball?.lng, greenMiddle.lat, greenMiddle.lng, unit, held],
  )
  const store = useContext(MapTagsContext)
  useEffect(() => {
    store?.setTags(tags.map((t) => ({ at: t.at, side: t.side, size: t.size })))
  }, [store, tags])
  useEffect(() => () => store?.setTags([]), [store])
  const places = useSyncExternalStore(store?.subscribePlaces ?? noSub, store?.getPlaces ?? NO_PLACES)
  const visibility = held ? ('none' as const) : ('visible' as const)
  return (
    <>
      <Mapbox.ShapeSource id="green-bunkers" shape={shape}>
        <Mapbox.LineLayer id="green-bunkers-halo" belowLayerID={BELOW} style={{ lineColor: P.ink, lineOpacity: 0.55, lineWidth: 3.4, lineJoin: 'round', visibility }} />
        <Mapbox.LineLayer id="green-bunkers-line" belowLayerID={BELOW} style={{ lineColor: SAND, lineWidth: 1.8, lineJoin: 'round', visibility }} />
      </Mapbox.ShapeSource>
      {tags.map((t, i) => {
        // Placed for these tags: hidden, or its anchor moved by the push inside.
        const place = places && places.length === tags.length ? places[i] : undefined
        if (place === null) return null
        const { anchor, pad } = tagFrame(t.side, t.size, place ?? { dx: 0, dy: 0 })
        return (
          <Mapbox.MarkerView key={i} id={`green-bunker-tag-${i}`} coordinate={coord(t.at)} anchor={anchor} allowOverlap>
            <View style={pad} pointerEvents="none">
              <View style={{ paddingRight: 2, paddingBottom: 2 }}>
                <HardShadow>
                  <View style={{ backgroundColor: P.raised, borderWidth: 1, borderColor: P.ink, borderRadius: R, paddingHorizontal: 5, paddingBottom: 1 }}>
                    {/* The trailing space keeps Android from clipping the italic's last figure. */}
                    <Text allowFontScaling={false} style={[TYPE.serif, { fontSize: 13, lineHeight: 17, color: P.ink }]}>
                      {t.near}
                      <Text style={{ color: P.inkDim }}>–</Text>
                      {t.far}{' '}
                    </Text>
                  </View>
                </HardShadow>
              </View>
            </View>
          </Mapbox.MarkerView>
        )
      })}
    </>
  )
}
