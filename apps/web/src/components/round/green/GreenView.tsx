import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import {
  ballOnCard,
  bothEndsWords,
  falseFront,
  formatDistance,
  greenFrame,
  greenHeightWords,
  greenMiddle,
  gridCorners,
  greenLayersVisible,
  gridPointGeo,
  hachureTriangle,
  haversineYards,
  pinSheet,
  placeHeightPlates,
  shapePhrase,
  slopeKey,
  steepnessTerm,
  YARDS_TO_METERS,
  type DistanceUnit,
  type GeoPoint,
  type PinSheet,
  greenDepthPaces,
  greenReadLines,
  greenSourceLine,
  outlineOnlyWords,
  GREEN_DATA_HELP_LINE,
  GREEN_DATA_URL,
  greenDataHelpShown,
} from '@oga/core'
import { reportGreen } from '@oga/supabase'
import { Rocker } from '../../ui/Rocker'
import { supabase } from '../../../lib/supabase'
import { toUserMessage } from '../../../lib/errors'
import { P } from '../map/PaperChrome'
import { FLAG_OFFSET, makeFlagMarker } from '../map/markerFactories'
import {
  HEIGHT_STOPS,
  paintGreen,
  ramp,
  SLOPE_FULL_PCT,
  SLOPE_STOPS,
  type GreenData,
  type GreenViewMode,
} from './useGreenMap'
import { PinToSand, SandOnPaper } from './Bunkers'

// The green view (#1379 design, #1380): the green on paper, turned to the
// player's line, Plain | Height | Slope, pin-sheet bars in the margin, the
// app's flag. Measurements only, never advice. The desktop scorecard panel
// and the phone-width sheet both render this.

const serif: CSSProperties = { fontFamily: 'var(--caddie-serif)', fontStyle: 'italic', fontWeight: 500 }
const sans: CSSProperties = { fontFamily: 'var(--caddie-sans)' }
const PLAIN = '#E3E8D6'
/** 1 pace = 1 yd (#1379); a personal stride waits for #1387. */
const PACE_M = YARDS_TO_METERS

const VIEWS = [
  { value: 'plain', label: 'Plain' },
  { value: 'height', label: 'Height' },
  { value: 'slope', label: 'Slope' },
] as const

export interface GreenViewProps {
  /** Null: the hole has no green outline. */
  green: GreenData | null
  holeNumber: number
  pin: GeoPoint | null
  /** The ball the green is read from: the selected shot's start, or the ball being placed. */
  ball: GeoPoint | null
  /** Compass bearing the player travels toward the green. */
  approachDeg: number
  unit: DistanceUnit
  view: GreenViewMode
  onView: (v: GreenViewMode) => void
  /** The view's colours on the live map too (off by default, as on the phone). */
  colourOnMap: boolean
  onColourOnMap: (on: boolean) => void
  paceLines: boolean
  onPaceLines: (on: boolean) => void
  /** B (#457): bunkers on the map, on by default. */
  bunkersOnMap: boolean
  onBunkersOnMap: (on: boolean) => void
  /** C (#457): paces from the pin to the bunkers, off by default. */
  bunkerPaces: boolean
  onBunkerPaces: (on: boolean) => void
  /** Saves the round's pin, as the map's flag drag does. */
  onMovePin: (p: GeoPoint) => void
  /** The map's pin placement mode (tap where the cup is). */
  onSetPinOnMap: () => void
  /** True while the flag is held, so the map can set its other green effects aside too (#1385). */
  onHold?: (held: boolean) => void
  /** Fix this green (#1504): opens the redraw. */
  onRedraw: () => void
  size: number
}

export function GreenView(p: GreenViewProps) {
  const [dragPin, setDragPin] = useState<GeoPoint | null>(null)
  const held = dragPin != null
  const { onHold } = p
  useEffect(() => {
    if (!held) return
    onHold?.(true)
    // Released, or the view closed mid-drag.
    return () => onHold?.(false)
  }, [held, onHold])
  if (!p.green) {
    return (
      <div style={{ display: 'grid', gap: 12 }}>
        <div style={{ ...serif, fontSize: 19 }}>No green outline for this hole.</div>
        <div style={{ ...sans, fontSize: 13.5, lineHeight: 1.45, color: P.inkDim }}>
          There&rsquo;s no green to draw, so set the pin straight on the map: tap where the cup is.
        </div>
        <button type="button" className="key key-primary" onClick={p.onSetPinOnMap} style={{ justifySelf: 'start' }}>
          Set pin on the map <span style={{ ...serif, marginLeft: 6 }}>&rarr;</span>
        </button>
      </div>
    )
  }
  const green = p.green
  const pin = dragPin ?? p.pin
  const sheet = pin ? pinSheet(green.outline, pin, p.approachDeg, PACE_M) : null
  const mode: GreenViewMode = green.lidar === 'ready' ? p.view : 'plain'
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ ...serif, fontSize: 21 }}>Green &middot; {greenDepthPaces(green.outline, p.approachDeg)} paces deep</div>
      <Rocker
        label="Green view"
        className="rocker-tight"
        options={VIEWS.map((v) => ({ ...v, disabled: v.value !== 'plain' && green.lidar !== 'ready' }))}
        value={mode}
        onChange={p.onView}
      />
      <div style={{ justifySelf: 'center' }}>
        <GreenDrawing
          green={green}
          mode={mode}
          holeNumber={p.holeNumber}
          pin={pin}
          ball={p.ball}
          ballLabel={p.ball && pin ? formatDistance(haversineYards(p.ball.lat, p.ball.lng, pin.lat, pin.lng), p.unit) : undefined}
          sheet={sheet}
          held={held}
          bunkerPaces={p.bunkerPaces}
          approachDeg={p.approachDeg}
          size={p.size}
          onDrag={setDragPin}
          onCancel={() => setDragPin(null)}
          onDrop={(q) => {
            setDragPin(null)
            p.onMovePin(q)
          }}
        />
      </div>
      {sheet ? (
        <div data-testid="green-pin-sheet" style={{ ...serif, fontSize: 17 }}>
          Pin {Math.round(sheet.onPaces)} paces on &middot; {Math.round(sheet.sidePaces)} from the {sheet.side} edge
        </div>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button type="button" className="key" onClick={p.onSetPinOnMap}>
            Set pin
          </button>
          <span style={{ ...sans, fontSize: 13, color: P.inkDim }}>
            {p.pin ? 'The pin is off the green.' : 'No pin for this hole yet.'}
          </span>
        </div>
      )}
      <ReadLine green={green} approachDeg={p.approachDeg} unit={p.unit} onRedraw={p.onRedraw} />
      {mode !== 'plain' && <Legend green={green} mode={mode} unit={p.unit} />}
      <div style={{ display: 'grid', gap: 6 }}>
          {mode !== 'plain' && (
            <Check label={`${mode === 'slope' ? 'Slope' : 'Height'} on the map`} on={p.colourOnMap} onChange={p.onColourOnMap} />
          )}
          <Check label="Pace lines on the map" on={p.paceLines} onChange={p.onPaceLines} />
          {green.bunkers.length > 0 && (
            <>
              <Check label="Bunkers on the map" on={p.bunkersOnMap} onChange={p.onBunkersOnMap} />
              <Check label="Paces to bunkers" on={p.bunkerPaces} onChange={p.onBunkerPaces} />
            </>
          )}
      </div>
      <div style={{ ...sans, fontSize: 11.5, lineHeight: 1.45, color: P.inkDim }}>
        {p.pin && sheet ? 'Drag the flag to set this round’s pin. ' : ''}
        {greenSourceLine({ ...green, gridSource: green.lidar === 'ready' ? green.gridSource : null, bunkers: green.bunkers.length > 0 }, p.unit)}
      </div>
      <LookOff greenId={green.greenId} holeNumber={p.holeNumber} onRedraw={p.onRedraw} />
    </div>
  )
}

function Check({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 8, ...sans, fontSize: 13, cursor: 'pointer' }}>
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} style={{ accentColor: P.ink }} />
      {label}
    </label>
  )
}

const linkStyle: CSSProperties = { ...sans, alignSelf: 'flex-start', justifySelf: 'start', background: 'none', border: 'none', padding: 0, fontSize: 14, fontWeight: 600, color: 'var(--caddie-accent)', cursor: 'pointer' }

/** "Look off?" (#1415, as the app): the outline goes to the redraw; the slopes or a rebuilt green are one click. */
function LookOff({ greenId, holeNumber, onRedraw }: { greenId: string; holeNumber: number; onRedraw: () => void }) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  // The trigger and the choices swap places, so focus would fall to the page
  // each way: it goes to the choices on open and back to the trigger after.
  const trigger = useRef<HTMLButtonElement>(null)
  const choices = useRef<HTMLDivElement>(null)
  const opened = useRef(false)
  useEffect(() => {
    if (open) choices.current?.querySelector('button')?.focus()
    else if (opened.current) trigger.current?.focus()
    opened.current ||= open
  }, [open])
  const report = async (reason: 'slopes' | 'rebuilt') => {
    setOpen(false)
    const { error } = await reportGreen(supabase, greenId, reason)
    setNote(error ? toUserMessage(error) : 'Thanks. If another player says the same, the slope map comes off this green.')
  }
  if (!open)
    return (
      <div>
        <div role="status" style={{ ...sans, fontSize: 13, color: P.ink, marginBottom: note ? 6 : 0 }}>{note}</div>
        <button ref={trigger} type="button" onClick={() => { setNote(null); setOpen(true) }} style={linkStyle}>
          Look off? Fix it ›
        </button>
      </div>
    )
  const row = (title: string, sub: string, onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      style={{ ...sans, textAlign: 'left', background: P.raised, border: `1px solid ${P.ink}`, borderRadius: 3, padding: '8px 12px', cursor: 'pointer', color: P.ink }}
    >
      <div style={{ fontSize: 14, fontWeight: 600 }}>{title}</div>
      <div style={{ fontSize: 12.5, color: P.inkDim }}>{sub}</div>
    </button>
  )
  return (
    <div ref={choices} role="group" aria-label={`What looks off on hole ${holeNumber}?`} style={{ display: 'grid', gap: 8 }}>
      <div style={{ ...serif, fontSize: 18, color: P.ink }}>What looks off on hole {holeNumber}?</div>
      {row('The outline', 'Redraw it', () => { opened.current = false; setOpen(false); onRedraw() })}
      {row('The slopes', 'They don’t match the green you see', () => void report('slopes'))}
      {row('The green’s been rebuilt', 'New shape or new slopes since the survey', () => void report('rebuilt'))}
      <button type="button" onClick={() => setOpen(false)} style={{ ...linkStyle, fontWeight: 400, color: P.inkDim }}>
        Cancel
      </button>
    </div>
  )
}

function ReadLine({ green, approachDeg, unit, onRedraw }: { green: GreenData; approachDeg: number; unit: DistanceUnit; onRedraw: () => void }) {
  const [pct, setPct] = useState(false)
  const pctHintId = useId()
  const s = green.survey
  if (green.lidar !== 'ready' || !s || !s.tilt) {
    const state = green.lidar === 'ready' ? 'none' : green.lidar
    const [head, sub] = outlineOnlyWords(state, green.gridNote)
    return (
      <div>
        <div style={{ ...sans, fontSize: 15, lineHeight: 1.35 }}>{head}</div>
        <div style={{ ...sans, fontSize: 13, color: P.inkDim }}>{sub}</div>
        {greenDataHelpShown(state, green.gridNote) && (
          <a href={GREEN_DATA_URL} target="_blank" rel="noreferrer noopener" style={{ ...sans, fontSize: 13, color: P.inkDim, textDecoration: 'underline', textUnderlineOffset: 3 }}>
            {GREEN_DATA_HELP_LINE}
          </a>
        )}
        {/* Our check hid the heat map: the fix is one button here (#1504). */}
        {green.lidar === 'none' && green.gridNote && !green.mine && (
          <button type="button" className="key key-primary" onClick={onRedraw} style={{ marginTop: 8 }}>
            Redraw the green <span style={{ fontWeight: 400, opacity: 0.85 }}>· about 30 seconds</span>
          </button>
        )}
      </div>
    )
  }
  const ff = falseFront(s.g, s.field, approachDeg)
  // The shape first; a false front gets its own line rather than hiding it (#1402).
  const shapeWords = s.shape ? shapePhrase(s.shape, approachDeg, unit) : null
  const lines = greenReadLines(shapeWords, ff, unit)
  return (
    <div>
      <div style={{ ...sans, fontSize: 15, lineHeight: 1.35 }}>
        {bothEndsWords(s.tilt.downhillDeg, s.tilt.tiltPct, approachDeg)} &middot;{' '}
        <button
          type="button"
          onClick={() => setPct((v) => !v)}
          title="Show the word or the %"
          aria-describedby={pctHintId}
          style={{
            ...sans,
            fontSize: 15,
            fontWeight: 600,
            background: 'none',
            border: 'none',
            padding: 0,
            color: P.ink,
            textDecoration: 'underline dotted',
            textUnderlineOffset: 4,
            cursor: 'pointer',
          }}
        >
          {pct ? `${s.tilt.tiltPct.toFixed(1)}%` : steepnessTerm(s.tilt.tiltPct)}
        </button>
        <span id={pctHintId} hidden>Show the word or the %</span>
      </div>
      {lines.map((l) => l && <div key={l} style={{ ...sans, fontSize: 13, color: P.inkDim }}>{l}</div>)}
    </div>
  )
}

// The key for the picture: Slope is stepped, one band per steepness word on the
// same 1 % edges as the readout (core slopeKey), as in the app; Height runs low
// to high over this green's own relief. Measurements only.
function Legend({ green, mode, unit }: { green: GreenData; mode: 'height' | 'slope'; unit: DistanceUnit }) {
  if (mode === 'slope') {
    return (
      <span
        role="img"
        aria-label="Slope key: Flat under 1 percent, Gentle 1 to 2, Moderate 2 to 3, Steep 3 to 4, Severe 4 and up"
        style={{ display: 'flex', border: `1px solid ${P.ink}`, height: 18, width: 260 }}
      >
        {slopeKey(SLOPE_FULL_PCT).map((b, i) => {
          const [r, g, bl] = ramp(SLOPE_STOPS, b.t)
          return (
            <span
              key={b.label}
              title={b.term}
              style={{
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                ...sans,
                fontSize: 10.5,
                color: b.t >= 0.5 ? '#F2EEE5' : P.ink,
                background: `rgb(${Math.round(r)},${Math.round(g)},${Math.round(bl)})`,
                borderLeft: i ? `1px solid ${P.ink}` : undefined,
              }}
            >
              {b.label}%
            </span>
          )
        })}
      </span>
    )
  }
  const relief = green.survey?.contours.reliefCm ?? 0
  return (
    <span style={{ ...sans, fontSize: 11, color: P.inkDim, display: 'flex', alignItems: 'center', gap: 6 }}>
      Low
      <span style={{ width: 90, height: 6, border: `1px solid ${P.ink}`, background: `linear-gradient(90deg, ${HEIGHT_STOPS.join(',')})` }} />
      +{greenHeightWords(relief, unit)}
    </span>
  )
}

function GreenDrawing({
  green,
  mode,
  holeNumber,
  pin,
  ball,
  ballLabel,
  sheet,
  held,
  bunkerPaces,
  approachDeg,
  size,
  onDrag,
  onDrop,
  onCancel,
}: {
  green: GreenData
  mode: GreenViewMode
  holeNumber: number
  pin: GeoPoint | null
  ball: GeoPoint | null
  /** The ball's distance to the pin, shown when it sits off the drawing. */
  ballLabel?: string
  sheet: PinSheet | null
  /** The flag is held: everything but the outline, the pin, the rails and the bars is set aside (#1385). */
  held: boolean
  bunkerPaces: boolean
  approachDeg: number
  size: number
  onDrag: (p: GeoPoint) => void
  onDrop: (p: GeoPoint) => void
  onCancel: () => void
}) {
  const svgRef = useRef<SVGSVGElement>(null)
  const dragging = useRef(false)
  // Pointer moves can outrun the screen: the pin (and its paces) move at most once a frame.
  const pending = useRef<GeoPoint | null>(null)
  const frameReq = useRef(0)
  const endDrag = () => {
    dragging.current = false
    cancelAnimationFrame(frameReq.current)
    frameReq.current = 0
  }
  const { outline, survey } = green
  // The frame turns on the green's middle, so dragging the pin never turns the drawing.
  const frame = useMemo(() => greenFrame(greenMiddle(outline), approachDeg), [outline, approachDeg])
  // SVG units are metres: x right, y down the page (toward the player).
  const svg = (q: GeoPoint): [number, number] => {
    const l = frame.toLocal(q)
    return [l.x, -l.y]
  }
  const ring = outline.map(svg)
  const sand = green.bunkers.map((b) => b.map(svg))
  // The view zooms out to take in the bunkers (the app's fit 0.64 → 0.7 with sand).
  const xs = [...ring, ...sand.flat()].map((q) => q[0])
  const ys = [...ring, ...sand.flat()].map((q) => q[1])
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const span = Math.max(maxX - minX, maxY - minY) * (sand.length ? 1.26 : 1.38)
  /** One screen pixel in drawing units. */
  const px = span / size
  const vbx = (minX + maxX) / 2 - span / 2 - span * 0.04
  const vby = (minY + maxY) / 2 - span / 2 + span * 0.01
  const u = span / 100
  const pts = ring.map((q) => q.join(',')).join(' ')
  const clipId = `green-clip-${holeNumber}-${size}`

  const image = useMemo(() => {
    if (!survey || mode === 'plain') return null
    const canvas = document.createElement('canvas')
    paintGreen(canvas, survey, mode)
    return canvas.toDataURL()
  }, [survey, mode])
  const origin = survey ? svg({ lat: survey.lat0, lng: survey.lng0 }) : [0, 0]
  const gridGroup = `translate(${origin[0]} ${origin[1]}) rotate(${-approachDeg})`

  // Memoised so a drag frame re-renders the pin, not every mark.
  const effects = useMemo(() => {
    if (!survey) return null
    const [c0, , c2] = gridCorners(survey.g.width, survey.g.height)
    const [x0, y0] = c0!
    const [x2, y2] = c2!
    return {
      image: image && (
        <image href={image} x={x0} y={y0} width={x2 - x0} height={y2 - y0} preserveAspectRatio="none" />
      ),
      contours:
        mode === 'height' &&
        survey.contours.levels.map((l) => (
          <path
            key={l.mm}
            d={l.segments.map(([a, b, c, d]) => `M${a},${b}L${c},${d}`).join('')}
            fill="none"
            stroke={P.ink}
            strokeOpacity={0.35}
            strokeWidth={0.2 * u}
            strokeLinecap="round"
          />
        )),
      hachures:
        mode === 'slope' &&
        survey.hachures.map((h, i) => (
          <polygon
            key={i}
            points={hachureTriangle(h).map((q) => q.join(',')).join(' ')}
            fill={P.raised}
            stroke="rgba(28,33,28,.65)"
            strokeWidth={0.18 * u}
            strokeLinejoin="round"
          />
        )),
    }
    // svg() reads only frame.
  }, [survey, mode, image, u, frame])
  // Hidden, not unmounted, while the flag is held: release brings them back with no repaint.
  const layers = greenLayersVisible({ held, view: mode, lidar: survey != null, paceLines: false })
  const shownIf = (on: boolean) => (on ? undefined : 'none')

  const pinXY = pin ? svg(pin) : null
  const ballAt = ball ? ballOnCard(svg(ball), { x: vbx, y: vby, w: span, h: span }, 4 * u) : null
  const ballRight = ballAt != null && ballAt.x > vbx + span * 0.8
  const ballLeft = ballAt != null && ballAt.x < vbx + span * 0.2
  const ballBelow = ballAt != null && ballAt.y > vby + span / 2
  const barX = minX - 7 * u
  const barY = minY - 7 * u
  const flagHtml = useMemo(() => makeFlagMarker({ hole: holeNumber, strong: true }).content.innerHTML, [holeNumber])
  const flagScale = size < 260 ? 0.75 : 0.9

  // The low and high labels, kept off the flag drawn over them (#1747). Screen px here.
  const tags = (() => {
    if (!survey || mode !== 'height') return null
    const toPx = ([x, y]: [number, number]): [number, number] => [((x - vbx) / span) * size, ((y - vby) / span) * size]
    const fontPx = (3.6 * size) / 100
    const keys = (['low', 'high'] as const).flatMap((k) => {
      const at = survey.contours[k]
      return at ? [{ k, xy: svg(gridPointGeo(survey.lng0, survey.lat0, at.eastM, at.southM)) }] : []
    })
    const flagAt = pinXY ? toPx(pinXY) : null
    const flag = flagAt
      ? {
          left: flagAt[0] + FLAG_OFFSET[0] * flagScale,
          top: flagAt[1] + FLAG_OFFSET[1] * flagScale,
          right: flagAt[0] + (FLAG_OFFSET[0] + 30.08) * flagScale,
          bottom: flagAt[1] + (FLAG_OFFSET[1] + 38) * flagScale,
        }
      : null
    // The text's rendered box (measured in Chromium: 'high' 2.5 em wide, 1.2 em over the
    // baseline at y + 1.2u and 0.4 under it), so a moved label clears the flag outright.
    const boxes = keys.map(({ k, xy }) => {
      const [cx, cy] = toPx(xy)
      const half = (k.length * 0.63 * fontPx) / 2
      const base = cy + (1.2 * u * size) / span
      return { left: cx - half, top: base - 1.2 * fontPx, right: cx + half, bottom: base + 0.4 * fontPx }
    })
    const placed = placeHeightPlates(boxes, flag, { left: 0, top: 0, right: size, bottom: size })
    return keys.map(({ k, xy: [x, y] }, i) => {
      const at = placed[i]
      if (!at) return null
      return (
        <text
          key={k}
          x={x + at.dx * px}
          y={y + 1.2 * u + at.dy * px}
          textAnchor="middle"
          style={{ ...serif, fontSize: 3.6 * u }}
          fill={P.ink}
          stroke={P.raised}
          strokeWidth={0.6 * u}
          paintOrder="stroke"
        >
          {k}
        </text>
      )
    })
  })()

  const toGeo = (e: PointerEvent): GeoPoint | null => {
    const s = svgRef.current
    const m = s?.getScreenCTM()
    if (!s || !m) return null
    const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse())
    return frame.toGeo(q.x, -q.y)
  }

  return (
    <div style={{ position: 'relative', width: size, height: size, userSelect: 'none' }} data-testid="green-drawing">
      <svg
        ref={svgRef}
        width={size}
        height={size}
        viewBox={`${vbx} ${vby} ${span} ${span}`}
        style={{ display: 'block', touchAction: 'none' }}
        onPointerMove={(e) => {
          if (!dragging.current) return
          pending.current = toGeo(e)
          if (frameReq.current) return
          frameReq.current = requestAnimationFrame(() => {
            frameReq.current = 0
            if (pending.current) onDrag(pending.current)
          })
        }}
        onPointerCancel={() => {
          // A cancelled drag (touch interrupted, capture lost) saves nothing.
          if (!dragging.current) return
          endDrag()
          onCancel()
        }}
        onLostPointerCapture={() => {
          if (!dragging.current) return
          endDrag()
          onCancel()
        }}
        onPointerUp={(e) => {
          if (!dragging.current) return
          endDrag()
          const q = toGeo(e)
          if (q) onDrop(q)
          else onCancel()
        }}
      >
        <defs>
          <clipPath id={clipId}>
            <polygon points={pts} />
          </clipPath>
        </defs>
        {sand.length > 0 && <SandOnPaper rings={sand} px={px} />}
        <polygon points={pts} fill={PLAIN} />
        {effects && mode !== 'plain' && (
          <g clipPath={`url(#${clipId})`}>
            <g transform={gridGroup}>
              <g display={shownIf(layers.colour)}>{effects.image}</g>
              <g display={shownIf(layers.contours)}>{effects.contours}</g>
              <g display={shownIf(layers.hachures)}>{effects.hachures}</g>
            </g>
          </g>
        )}
        <g display={shownIf(layers.tags)}>{tags}</g>
        <polygon
          points={pts}
          fill="none"
          stroke={P.ink}
          strokeWidth={0.35 * u}
          strokeLinejoin="round"
          strokeDasharray={green.lidar === 'loading' ? `${1.6 * u} ${1.2 * u}` : undefined}
        />
        {bunkerPaces && pin && sand.length > 0 && <PinToSand pin={pin} bunkers={green.bunkers} svg={svg} px={px} />}
        {sheet && pinXY && (
          <PinSheetBars sheet={sheet} pin={pinXY} barX={barX} barY={barY} u={u} />
        )}
        {layers.rails && sheet && pinXY && <Rails sheet={sheet} pin={pinXY} u={u} />}
        {/* You play from the bottom. */}
        <path
          d={`M${(minX + maxX) / 2},${maxY + 6 * u} l${-1.8 * u},${2.8 * u} M${(minX + maxX) / 2},${maxY + 6 * u} l${1.8 * u},${2.8 * u} M${(minX + maxX) / 2},${maxY + 6 * u} v${6 * u}`}
          stroke={P.inkDim}
          strokeWidth={0.3 * u}
          fill="none"
        />
        {ballAt && (
          // The ball: white with an ink ring; off the drawing, hollow on its edge with its distance.
          <g data-testid="green-ball" data-off={ballAt.off ? 'true' : 'false'}>
            <circle
              cx={ballAt.x}
              cy={ballAt.y}
              r={1.6 * u}
              fill={ballAt.off ? P.raised : '#FFFFFF'}
              stroke={P.ink}
              strokeWidth={0.4 * u}
              strokeDasharray={ballAt.off ? `${0.7 * u} ${0.5 * u}` : undefined}
            />
            {ballAt.off && ballLabel && (
              <text
                x={ballAt.x + (ballRight ? 1.6 : ballLeft ? -1.6 : 0) * u}
                y={ballAt.y + (ballBelow ? -3 : 6) * u}
                textAnchor={ballRight ? 'end' : ballLeft ? 'start' : 'middle'}
                style={{ ...serif, fontStyle: 'italic', fontSize: 4.2 * u }}
                fill={P.ink}
              >
                {ballLabel}
              </text>
            )}
          </g>
        )}
        {pinXY && (
          <circle
            cx={pinXY[0]}
            cy={pinXY[1]}
            r={4 * u}
            fill="transparent"
            style={{ cursor: 'grab' }}
            data-testid="green-pin-handle"
            onPointerDown={(e) => {
              dragging.current = true
              svgRef.current?.setPointerCapture(e.pointerId)
              // Held from the press: the other effects step aside before the first move.
              if (pin) onDrag(pin)
            }}
          />
        )}
      </svg>
      {pinXY && (
        // The app's G4 flag, the same glyph as the map's.
        <div
          aria-hidden
          style={{
            position: 'absolute',
            left: ((pinXY[0] - vbx) / span) * size + FLAG_OFFSET[0],
            top: ((pinXY[1] - vby) / span) * size + FLAG_OFFSET[1],
            pointerEvents: 'none',
            transform: `scale(${flagScale})`,
            transformOrigin: `${-FLAG_OFFSET[0]}px ${-FLAG_OFFSET[1]}px`,
          }}
          dangerouslySetInnerHTML={{ __html: flagHtml }}
        />
      )}
    </div>
  )
}

// The rails (#1385): while the flag is held, dashed cream lines with an ink
// halo from the pin to the front edge along the player's line and to the
// nearer side edge, where pinSheet measured. They guide the eye; the pin
// goes only where the finger puts it.
function Rails({ sheet, pin, u }: { sheet: PinSheet; pin: [number, number]; u: number }) {
  const [x, y] = pin
  const ends: [number, number][] = [
    [x, y + sheet.onPaces * PACE_M],
    [x + (sheet.side === 'left' ? -1 : 1) * sheet.sidePaces * PACE_M, y],
  ]
  return (
    <g data-testid="green-pin-rails" fill="none" strokeLinecap="round">
      {ends.map(([ex, ey], i) => (
        <g key={i}>
          <line x1={x} y1={y} x2={ex} y2={ey} stroke={P.ink} strokeOpacity={0.8} strokeWidth={1.5 * u} />
          <line x1={x} y1={y} x2={ex} y2={ey} stroke={P.raised} strokeWidth={0.75 * u} strokeDasharray={`${2 * u} ${1.4 * u}`} />
        </g>
      ))}
    </g>
  )
}

// Pin-sheet dimension bars (#1379 reading 2): paces on from the front edge in
// the left margin, paces from the side edge across the top, a tick per pace.
function PinSheetBars({
  sheet,
  pin,
  barX,
  barY,
  u,
}: {
  sheet: PinSheet
  pin: [number, number]
  barX: number
  barY: number
  u: number
}) {
  const front = pin[1] + sheet.onPaces * PACE_M
  const dir = sheet.side === 'left' ? 1 : -1
  const sideX = pin[0] - dir * sheet.sidePaces * PACE_M
  const ticks = (n: number) => Array.from({ length: Math.floor(n + 1e-9) + 1 }, (_, i) => i)
  const tick = (i: number) => (i % 5 === 0 ? 1.4 : 0.7) * u
  return (
    <g>
      <g stroke={P.ink} fill="none">
        <g strokeWidth={0.18 * u} strokeDasharray={`${0.8 * u} ${0.8 * u}`} opacity={0.7}>
          <line x1={barX} x2={pin[0]} y1={front} y2={front} />
          <line x1={barX} x2={pin[0]} y1={pin[1]} y2={pin[1]} />
          <line x1={sideX} x2={sideX} y1={barY} y2={pin[1]} />
          <line x1={pin[0]} x2={pin[0]} y1={barY} y2={pin[1]} />
        </g>
        <line x1={barX} x2={barX} y1={front} y2={pin[1]} strokeWidth={0.32 * u} />
        {ticks(sheet.onPaces).map((i) => (
          <line key={i} x1={barX - tick(i)} x2={barX + tick(i)} y1={front - i * PACE_M} y2={front - i * PACE_M} strokeWidth={0.22 * u} />
        ))}
        <line x1={sideX} x2={pin[0]} y1={barY} y2={barY} strokeWidth={0.32 * u} />
        {ticks(sheet.sidePaces).map((i) => {
          const x = sideX + dir * i * PACE_M
          return <line key={i} x1={x} x2={x} y1={barY - tick(i)} y2={barY + tick(i)} strokeWidth={0.22 * u} />
        })}
      </g>
      <g style={{ ...serif, fontSize: 4.6 * u }} fill={P.ink}>
        <text x={barX - 2.4 * u} y={(front + pin[1]) / 2 + 1.6 * u} textAnchor="end">
          {Math.round(sheet.onPaces)}
        </text>
        <text x={(sideX + pin[0]) / 2} y={barY - 2.4 * u} textAnchor="middle">
          {Math.round(sheet.sidePaces)}
        </text>
      </g>
    </g>
  )
}
