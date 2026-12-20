import { memo, useEffect, useMemo } from 'react'
import Animated, { Easing, useAnimatedProps, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'
import { View } from 'react-native'
import Svg, { Circle, G, Image as SvgImage, Line, Path, Rect, Text as SvgText } from 'react-native-svg'
import { ballOnCard, gridCorners, gridPointGeo, greenFrame, greenMiddle, hachureTriangle, placeHeightPlates, slideToShow, type GeoPoint, type PinSheet } from '@oga/core'
import { FONT } from '../../../lib/typography'
import { P } from '../../paper/tokens'
import { FlagSvg } from '../markers/FlagMarker'
import type { PreparedGreen } from './greenData'
import { PinToSand, SandOnPaper } from './Bunkers'

// The green drawn for the mini key and the green view (#1381, design locked on
// #1379): Plain fill, the Slope or Height picture, marks, contours, the flag
// and the pin-sheet bars, turned so the player's line runs up the screen.

export type GreenMode = 'plain' | 'height' | 'slope'

/** Plain's fill: a pale turf the outline reads on. */
const PLAIN = '#E3E8D6'
const PACE_M = 0.9144
/** The flag's pin point in its 38×48 box. */
const FLAG_X = 9 / 38
const FLAG_Y = 42 / 48

// The native path parser rejects long float tails (see FlagMarker).
const r3 = (n: number) => Math.round(n * 1000) / 1000

const AnimatedPath = Animated.createAnimatedComponent(Path)
// Greens whose Height contours have drawn in once (LIV-18): later visits show them at once.
const contoursDrawn = new WeakSet<object>()

// Height's contour lines draw in (300 ms) the first time per green. Each
// segment is its own subpath and the dash pattern restarts on each, so one
// dash a segment long, offset from its length to 0, draws them all together.
function Contours({ d, maxSeg, u, drawKey }: { d: string; maxSeg: number; u: number; drawKey: object }) {
  const reduce = useReducedMotion()
  const first = !reduce && !contoursDrawn.has(drawKey)
  const off = useSharedValue(first ? maxSeg : 0)
  useEffect(() => {
    contoursDrawn.add(drawKey)
    if (first) off.value = withTiming(0, { duration: 300, easing: Easing.out(Easing.cubic) })
    // Once per mount: `first` is read as it was then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawKey])
  const props = useAnimatedProps(() => ({ strokeDashoffset: off.value }))
  return (
    <AnimatedPath
      d={d}
      fill="none"
      stroke={P.ink}
      strokeOpacity={0.35}
      strokeWidth={u}
      strokeDasharray={[maxSeg, maxSeg]}
      animatedProps={props}
    />
  )
}

/** Core's turned frame (#1380) as screen metres: x right, y down the screen (toward the player). */
export interface ScreenFrame {
  to: (p: GeoPoint) => [number, number]
  from: (xy: [number, number]) => GeoPoint
  /** Screen direction of a compass bearing. */
  dir: (deg: number) => [number, number]
  /** The outline's box in the frame. */
  box: { x0: number; y0: number; x1: number; y1: number }
  ring: [number, number][]
}

export function screenFrame(ring: GeoPoint[], approachDeg: number): ScreenFrame {
  const f = greenFrame(greenMiddle(ring), approachDeg)
  const to = (p: GeoPoint): [number, number] => {
    const q = f.toLocal(p)
    return [q.x, -q.y]
  }
  const dir = (deg: number): [number, number] => {
    const a = ((deg - approachDeg) * Math.PI) / 180
    return [Math.sin(a), -Math.cos(a)]
  }
  const pts = ring.map(to)
  const xs = pts.map((q) => q[0])
  const ys = pts.map((q) => q[1])
  return {
    to,
    from: ([x, y]) => f.toGeo(x, -y),
    dir,
    ring: pts,
    box: { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) },
  }
}

export interface GreenLayout {
  /** px per metre */
  s: number
  /** viewBox origin, metres */
  vx: number
  vy: number
}

/** Fits the outline's box into `w`×`h` by both axes, at `fit` of each. */
export function fitGreen(frame: ScreenFrame, w: number, h: number, fit: number): GreenLayout {
  const { x0, x1, y0, y1 } = frame.box
  const s = Math.min((w * fit) / Math.max(x1 - x0, 1), (h * fit) / Math.max(y1 - y0, 1))
  return { s, vx: (x0 + x1) / 2 - w / (2 * s), vy: (y0 + y1) / 2 - h / (2 * s) }
}

/** Where the pin-sheet bars sit: the front bar left of the box, the side bar above it. */
function barsAt(box: ScreenFrame['box']) {
  const span = Math.max(box.x1 - box.x0, box.y1 - box.y0)
  return { xB: box.x0 - 0.1 * span, yB: box.y0 - 0.08 * span }
}
// The bar labels' reach past their bar, px: gap + two digits of 15 px italic, and gap + cap height.
const LABEL_LEFT_PX = 6 + 20
const LABEL_TOP_PX = 6 + 14

/**
 * fitGreen, then slid so the bars' labels stay inside the drawing: a bunker
 * widening the box left the front bar's "20" past the left edge as "ʼ0".
 */
export function fitGreenWithBars(frame: ScreenFrame, w: number, h: number, fit: number): GreenLayout {
  const l = fitGreen(frame, w, h, fit)
  const { xB, yB } = barsAt(frame.box)
  return {
    s: l.s,
    vx: slideToShow(l.vx, w / l.s, xB - LABEL_LEFT_PX / l.s, frame.box.x1),
    vy: slideToShow(l.vy, h / l.s, yB - LABEL_TOP_PX / l.s, frame.box.y1),
  }
}

export const GreenDrawing = memo(function GreenDrawing({
  green,
  frame,
  layout,
  width,
  height,
  mode,
  pin,
  sheet,
  holeNumber,
  flagHeight,
  mini = false,
  dashed = false,
  rails = false,
  pinToSand = false,
  ball = null,
  ballLabel,
}: {
  green: PreparedGreen
  frame: ScreenFrame
  layout: GreenLayout
  width: number
  height: number
  mode: GreenMode
  pin: GeoPoint | null
  sheet: PinSheet | null
  holeNumber: number
  flagHeight: number
  mini?: boolean
  /** The grid is still being read. */
  dashed?: boolean
  /** The flag is held: draw the rails to the edges (#1385). */
  rails?: boolean
  /** C (#457): paces from the pin to each bunker. Never on the mini. */
  pinToSand?: boolean
  /** The ball the card is read from (the selected shot's start, or the live ball). */
  ball?: GeoPoint | null
  /** Its distance to the pin, shown when it sits off the card. Never on the mini. */
  ballLabel?: string
}) {
  const { s, vx, vy } = layout
  const u = 1 / s
  const lidar = typeof green.lidar === 'object' ? green.lidar : null
  const shown = lidar ? mode : 'plain'
  const outline = useMemo(() => `M${frame.ring.map(([x, y]) => `${r3(x)} ${r3(y)}`).join(' L')} Z`, [frame])

  const marks = useMemo(() => {
    if (!lidar || mini || shown !== 'slope') return null
    return lidar.hachures
      .map((m) => {
        const w = hachureTriangle(m).map(([e, so]) => frame.to(gridPointGeo(lidar.lng0, lidar.lat0, e, so)))
        return `M${w.map(([x, y]) => `${r3(x)} ${r3(y)}`).join(' L')} Z`
      })
      .join(' ')
  }, [lidar, frame, shown, mini])

  const contours = useMemo(() => {
    if (!lidar || mini || shown !== 'height') return null
    const to = (e: number, so: number) => frame.to(gridPointGeo(lidar.lng0, lidar.lat0, e, so)).map(r3).join(' ')
    let maxSeg = 0
    const d = lidar.contours.levels
      .flatMap((l) =>
        l.segments.map(([e1, s1, e2, s2]) => {
          maxSeg = Math.max(maxSeg, Math.hypot(e2 - e1, s2 - s1))
          return `M${to(e1, s1)} L${to(e2, s2)}`
        }),
      )
      .join(' ')
    return { d, maxSeg: maxSeg * 1.05 + 0.01 }
  }, [lidar, frame, shown, mini])

  // The picture's north-west corner (the cells' outer edge), turned with the frame.
  const picture = useMemo(() => {
    if (!lidar || shown === 'plain') return null
    const [w, so] = gridCorners(lidar.grid.width, lidar.grid.height)[0]!
    const nw = frame.to(gridPointGeo(lidar.lng0, lidar.lat0, w, so))
    const [dx, dy] = frame.dir(0)
    const turn = (Math.atan2(dx, -dy) * 180) / Math.PI
    return {
      transform: `translate(${r3(nw[0])} ${r3(nw[1])}) rotate(${r3(turn)})`,
      w: gridCorners(lidar.grid.width, lidar.grid.height)[2]![0] - w,
      h: gridCorners(lidar.grid.width, lidar.grid.height)[2]![1] - so,
      uri: shown === 'slope' ? lidar.slopeUri : lidar.heightUri,
    }
  }, [lidar, frame, shown])

  const pinXY = pin ? frame.to(pin) : null
  const ballAt = ball ? ballOnCard(frame.to(ball), { x: vx, y: vy, w: width / s, h: height / s }, (mini ? 5 : 12) * u) : null
  const flagPx = pinXY ? [(pinXY[0] - vx) * s, (pinXY[1] - vy) * s] : null
  const flagW = (38 * flagHeight) / 48

  // The low and high plates, kept off the flag drawn over them (#1747).
  const plates = (() => {
    if (!lidar || mini || shown !== 'height') return null
    const keys = (['low', 'high'] as const).flatMap((k) => {
      const at = lidar.contours[k]
      if (!at) return []
      const [x, y] = frame.to(gridPointGeo(lidar.lng0, lidar.lat0, at.eastM, at.southM))
      return [{ k, x, y, w: k === 'low' ? 32 : 38 }]
    })
    const flag = flagPx
      ? { left: flagPx[0]! - FLAG_X * flagW, top: flagPx[1]! - FLAG_Y * flagHeight, right: flagPx[0]! + (1 - FLAG_X) * flagW, bottom: flagPx[1]! + (1 - FLAG_Y) * flagHeight }
      : null
    const boxes = keys.map(({ x, y, w }) => {
      const [px, py] = [(x - vx) * s, (y - vy) * s]
      return { left: px - w / 2, top: py - 8, right: px + w / 2, bottom: py + 7 }
    })
    const placed = placeHeightPlates(boxes, flag, { left: 0, top: 0, right: width, bottom: height })
    return keys.flatMap((p, i) => {
      const at = placed[i]
      return at ? [{ ...p, x: p.x + at.dx * u, y: p.y + at.dy * u }] : []
    })
  })()

  return (
    <View style={{ width, height }} pointerEvents="none">
      <Svg width={width} height={height} viewBox={`${r3(vx)} ${r3(vy)} ${r3(width / s)} ${r3(height / s)}`}>
        {green.bunkers.length > 0 && <SandOnPaper frame={frame} bunkers={green.bunkers} u={u} mini={mini} />}
        <Path d={outline} fill={PLAIN} />
        {/* Not clipped to the outline: react-native-svg drops an Image inside a
            clipPath on Android. The picture is transparent off the green anyway. */}
        {picture && (
          <G transform={picture.transform}>
            <SvgImage href={picture.uri} x={0} y={0} width={picture.w} height={picture.h} preserveAspectRatio="none" />
          </G>
        )}
        {contours && <Contours d={contours.d} maxSeg={contours.maxSeg} u={u} drawKey={lidar!} />}
        {marks && <Path d={marks} fill={P.raised} stroke="rgba(28,33,28,.65)" strokeWidth={u} strokeLinejoin="round" />}
        <Path
          d={outline}
          fill="none"
          stroke={P.ink}
          strokeWidth={(mini ? 1 : 1.5) * u}
          strokeLinejoin="round"
          strokeDasharray={dashed ? `${r3(4 * u)} ${r3(3 * u)}` : undefined}
        />
        {plates &&
          plates.map(({ k, x, y, w: wPx }) => {
            const w = wPx * u
            return (
              <G key={k}>
                <Rect x={x - w / 2} y={y - 8 * u} width={w} height={15 * u} rx={2 * u} fill={P.raised} stroke={P.ink} strokeWidth={u} />
                <SvgText x={x} y={y + 4 * u} textAnchor="middle" fontSize={11 * u} fill={P.ink} fontFamily={FONT.serifItalic}>
                  {k}
                </SvgText>
              </G>
            )
          })}
        {pinToSand && !mini && pin && green.bunkers.length > 0 && <PinToSand frame={frame} bunkers={green.bunkers} pin={pin} u={u} />}
        {!mini && pinXY && sheet && <MarginBars frame={frame} pin={pinXY} sheet={sheet} u={u} />}
        {rails && !mini && pinXY && sheet && <Rails pin={pinXY} sheet={sheet} u={u} />}
        {ballAt && <BallMark at={ballAt} label={mini ? undefined : ballLabel} view={{ x: vx, y: vy, w: width / s, h: height / s }} u={u} r={mini ? 2.5 : 4.5} />}
      </Svg>
      {flagPx && (
        <FlagSvg
          tone={sheet || !mini ? 'strong' : 'dim'}
          hole={holeNumber}
          k={0.8}
          height={flagHeight}
          style={{
            position: 'absolute',
            left: flagPx[0]! - FLAG_X * flagW,
            top: flagPx[1]! - FLAG_Y * flagHeight,
          }}
        />
      )}
    </View>
  )
})

// The ball: white with an ink ring, like the map's ball. Off the card it
// sits hollow on the edge with its distance to the pin under it (above it at
// the bottom), kept inside the card.
function BallMark({ at, label, view, u, r }: { at: { x: number; y: number; off: boolean }; label?: string; view: { x: number; y: number; w: number; h: number }; u: number; r: number }) {
  const cx = view.x + view.w / 2
  const right = at.x > cx + view.w * 0.3
  const left = at.x < cx - view.w * 0.3
  const below = at.y > view.y + view.h / 2
  return (
    <G>
      <Circle cx={at.x} cy={at.y} r={r * u} fill={at.off ? P.raised : '#FFFFFF'} stroke={P.ink} strokeWidth={1.3 * u} strokeDasharray={at.off ? `${r3(2 * u)} ${r3(1.5 * u)}` : undefined} />
      {at.off && label && (
        <SvgText
          x={at.x + (right ? r : left ? -r : 0) * u}
          y={at.y + (below ? -9 : 18) * u}
          textAnchor={right ? 'end' : left ? 'start' : 'middle'}
          fontSize={13 * u}
          fill={P.ink}
          fontFamily={FONT.serifItalic}
        >
          {label}
        </SvgText>
      )}
    </G>
  )
}

// The rails (#1385): while the flag is held, dashed cream lines with an ink
// halo from the pin to the front edge along the player's line and to the
// nearer side edge, where pinSheet measured. They guide the eye; the pin goes
// only where the finger puts it.
function Rails({ pin, sheet, u }: { pin: [number, number]; sheet: PinSheet; u: number }) {
  const [px, py] = pin
  const ends: [number, number][] = [
    [px, py + sheet.onPaces * PACE_M],
    [px + (sheet.side === 'left' ? -1 : 1) * sheet.sidePaces * PACE_M, py],
  ]
  return (
    <G>
      {ends.map(([x, y], i) => (
        <G key={i}>
          <Line x1={px} y1={py} x2={x} y2={y} stroke={P.ink} strokeOpacity={0.75} strokeWidth={3.4 * u} strokeLinecap="round" />
          <Line x1={px} y1={py} x2={x} y2={y} stroke={P.raised} strokeWidth={1.6 * u} strokeDasharray={`${r3(5 * u)} ${r3(3.5 * u)}`} />
        </G>
      ))}
    </G>
  )
}

// Pin-sheet dimension bars in the margin, like a yardage book: paces on from
// the front edge (left margin) and from the nearer side edge (top margin).
function MarginBars({ frame, pin, sheet, u }: { frame: ScreenFrame; pin: [number, number]; sheet: PinSheet; u: number }) {
  const [px, py] = pin
  const yFront = py + sheet.onPaces * PACE_M
  const xEdge = px + (sheet.side === 'left' ? -1 : 1) * sheet.sidePaces * PACE_M
  const { xB, yB } = barsAt(frame.box)
  const ext = { stroke: P.ink, strokeWidth: 0.8 * u, strokeOpacity: 0.7, strokeDasharray: `${r3(2.5 * u)} ${r3(2.5 * u)}` }
  const ticks = (from: number, to: number) => {
    const out: { at: number; big: boolean }[] = []
    const sign = to >= from ? 1 : -1
    for (let k = 1; k < 80 && k * PACE_M <= Math.abs(to - from) + 0.01; k++) out.push({ at: from + sign * k * PACE_M, big: k % 5 === 0 })
    return out
  }
  const label = (n: number) => String(Math.round(n))
  return (
    <G>
      <Line x1={px} y1={yFront} x2={xB - 3 * u} y2={yFront} {...ext} />
      <Line x1={px} y1={py} x2={xB - 3 * u} y2={py} {...ext} />
      <Line x1={xB} y1={yFront} x2={xB} y2={py} stroke={P.ink} strokeWidth={1.3 * u} />
      {ticks(yFront, py).map((t) => (
        <Line key={t.at} x1={xB} x2={xB + (t.big ? 7 : 3.5) * u} y1={t.at} y2={t.at} stroke={P.ink} strokeWidth={u} />
      ))}
      <Line x1={xB - 4 * u} x2={xB + 4 * u} y1={yFront} y2={yFront} stroke={P.ink} strokeWidth={1.5 * u} />
      <Line x1={xB - 4 * u} x2={xB + 4 * u} y1={py} y2={py} stroke={P.ink} strokeWidth={1.5 * u} />
      <SvgText x={xB - 6 * u} y={(yFront + py) / 2 + 5 * u} textAnchor="end" fontSize={15 * u} fill={P.ink} fontFamily={FONT.serifItalic}>
        {label(sheet.onPaces)}
      </SvgText>
      <Line x1={px} y1={py} x2={px} y2={yB - 3 * u} {...ext} />
      <Line x1={xEdge} y1={py} x2={xEdge} y2={yB - 3 * u} {...ext} />
      <Line x1={xEdge} y1={yB} x2={px} y2={yB} stroke={P.ink} strokeWidth={1.3 * u} />
      {ticks(xEdge, px).map((t) => (
        <Line key={t.at} x1={t.at} x2={t.at} y1={yB} y2={yB + (t.big ? 7 : 3.5) * u} stroke={P.ink} strokeWidth={u} />
      ))}
      <Line x1={xEdge} x2={xEdge} y1={yB - 4 * u} y2={yB + 4 * u} stroke={P.ink} strokeWidth={1.5 * u} />
      <Line x1={px} x2={px} y1={yB - 4 * u} y2={yB + 4 * u} stroke={P.ink} strokeWidth={1.5 * u} />
      <SvgText x={(px + xEdge) / 2} y={yB - 6 * u} textAnchor="middle" fontSize={15 * u} fill={P.ink} fontFamily={FONT.serifItalic}>
        {label(sheet.sidePaces)}
      </SvgText>
    </G>
  )
}
