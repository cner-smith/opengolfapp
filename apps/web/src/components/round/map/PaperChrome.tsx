import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { expectedStrokesCaption } from '@oga/core'
import { Rocker } from '../../ui/Rocker'

// #611 paper chrome for the web round map, ported from mobile's
// components/paper (HeroRow, PastHoleBlock, PastFooter, Rocker, Key). Tokens
// mirror apps/mobile/components/paper/tokens.ts.
export const P = {
  chrome: '#F2EEE5',
  raised: '#FBF8F1',
  glass: 'rgba(251,248,241,0.68)',
  well: '#E4DCCA',
  ink: '#1C211C',
  inkDim: '#5C6356',
  ink35: 'rgba(28,33,28,.35)',
  line: '#D9D2BF',
  neg: '#A33A2A',
  warn: '#A66A1F',
  graphite: '#3A3D38',
}

// The chrome's grain (mobile tiles a 128 px noise PNG at α ≈ .10): fractal
// noise in an inline SVG, so no asset and no request.
const GRAIN =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='128' height='128'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .36 0 0 0 0 .32 0 0 0 0 .26 0 0 0 .55 0'/%3E%3C/filter%3E%3Crect width='128' height='128' filter='url(%23n)' opacity='.22'/%3E%3C/svg%3E\")"

export const chromeSurface: CSSProperties = {
  backgroundColor: P.chrome,
  backgroundImage: GRAIN,
  backgroundSize: '128px 128px',
}

const serif: CSSProperties = { fontFamily: 'var(--caddie-serif)', fontStyle: 'italic', fontWeight: 500 }
const body: CSSProperties = { fontFamily: 'var(--caddie-sans)', fontWeight: 400 }

export const Glyph = {
  prev: (c = P.ink) => (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden>
      <path d="M12.5 4 L6.5 10 L12.5 16" fill="none" stroke={c} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  next: (c = P.ink) => (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden>
      <path d="M7.5 4 L13.5 10 L7.5 16" fill="none" stroke={c} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  plus: () => (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
      <path d="M9 3 V15 M3 9 H15" stroke={P.ink} strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  ),
  green: () => (
    <svg width="24" height="20" viewBox="0 0 24 20" aria-hidden>
      <path
        d="M5 6.5 C7 2.5 16 1.5 19.5 4.5 C22.5 7.5 20 13.5 15 16 C10 18.5 3.5 16.5 2.8 12 C2.4 9.8 3.8 8.4 5 6.5 Z"
        fill="none"
        stroke={P.ink}
        strokeWidth="1.3"
      />
    </svg>
  ),
  flag: () => (
    <svg width="20" height="22" viewBox="0 0 20 22" aria-hidden>
      <path d="M5 2 V20" stroke={P.ink} strokeWidth="1.6" strokeLinecap="round" />
      <path d="M5.8 2.5 H16 L13 6.5 L16 10.5 H5.8 Z" fill={P.neg} />
    </svg>
  ),
  // The Pattern key's dot ring (mobile Icon.pattern): a scatter in an ellipse.
  pattern: () => (
    <svg width="24" height="20" viewBox="0 0 24 20" aria-hidden>
      <ellipse cx="12" cy="10" rx="10" ry="7.5" fill="none" stroke={P.ink} strokeWidth="1.2" strokeDasharray="2 2" />
      {[
        [12, 10],
        [8, 8],
        [15.5, 7.5],
        [9.5, 12.5],
        [14.5, 12.5],
        [12, 5.5],
        [6, 11],
        [18, 10.5],
      ].map(([x, y]) => (
        <circle key={`${x},${y}`} cx={x} cy={y} r="1.3" fill={P.ink} />
      ))}
    </svg>
  ),
}

// ---------------------------------------------------------------------------
// Hole block (§19.2): ‹ Hole 1 › over "Par 4 · 342 yd · scored 4", then the
// hero row: To the pin from the selected shot, expected strokes, the result.
// ---------------------------------------------------------------------------

export type HoleResult =
  | { scored: true; score: number; toPar: number | null; putts: number | null }
  | { scored: false; shots: number }

export function HoleBlock(p: {
  holeNumber: number
  holeCount: number
  par: number | null
  yardsLabel: string | null
  result: HoleResult
  distance: { value: string; unit: string } | null
  expected: number | null
  /** The handicap index `expected` is for; null = none set (DEFAULT_HANDICAP). */
  handicap: number | null
  onPrev: () => void
  onNext: () => void
  /** LIV-08: changes on a discrete event (a picked shot); the hero numbers
   *  roll in then, and update in place otherwise. */
  rollKey?: string
}) {
  const sub = [
    p.par != null ? `Par ${p.par}` : null,
    p.yardsLabel,
    p.result.scored ? `scored ${p.result.score}` : 'no score yet',
  ]
    .filter(Boolean)
    .join(' · ')
  const { caption, label } = expectedStrokesCaption(p.handicap, p.expected)
  const long = (p.distance?.value.split('.')[0]?.length ?? 0) >= 4
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', minHeight: 50, padding: '0 2px' }}>
        <NavKey label="Previous hole" onClick={p.onPrev} disabled={p.holeNumber <= 1}>
          {Glyph.prev(p.holeNumber <= 1 ? P.ink35 : P.inkDim)}
        </NavKey>
        <div style={{ flex: 1, minWidth: 0, textAlign: 'center', padding: '3px 0' }}>
          <div style={{ ...serif, fontSize: 24, lineHeight: '28px', color: P.ink }}>Hole {p.holeNumber}</div>
          <div style={{ ...body, fontSize: 13, lineHeight: '17px', color: P.ink }}>{sub}</div>
        </div>
        <NavKey label="Next hole" onClick={p.onNext} disabled={p.holeNumber >= p.holeCount}>
          {Glyph.next(p.holeNumber >= p.holeCount ? P.ink35 : P.inkDim)}
        </NavKey>
      </div>
      <div style={{ display: 'flex', alignItems: 'flex-end', minHeight: 58, padding: '0 12px 8px' }}>
        <div
          style={{ minWidth: 152, display: 'flex', alignItems: 'flex-end', gap: 6 }}
          aria-label={p.distance ? `${p.distance.value} ${p.distance.unit} to the pin` : 'No pin set yet'}
          role="img"
        >
          <span key={p.rollKey} className="hero-roll" style={{ display: 'flex', alignItems: 'flex-end', gap: 6 }}>
          {p.distance ? (
            <HeroNumber value={p.distance.value} unit={p.distance.unit} />
          ) : (
            <>
              <span style={{ ...serif, fontSize: 54, lineHeight: '48px', letterSpacing: -1.5, color: P.ink35 }}>—</span>
              <span style={{ ...body, fontSize: 12, lineHeight: '15px', color: P.ink, paddingBottom: 4 }}>
                no pin
                <br />
                set yet
              </span>
            </>
          )}
          </span>
        </div>
        {/* "to hole out" sits on the hero's baseline, as "to the pin" does (see
            mobile HeroRow). */}
        <div style={{ flex: 1, minWidth: 0, padding: '0 8px', marginBottom: -1 }} role={label ? 'img' : undefined} aria-label={label ?? undefined}>
          <div key={p.rollKey} className="hero-roll" style={{ ...serif, fontSize: 22, lineHeight: '20px', whiteSpace: 'nowrap', color: p.expected == null ? P.ink35 : P.ink }}>
            {p.expected == null ? '—' : p.expected.toFixed(1)}
            {/* Beside a 4-digit hero the column is too narrow for the word (as mobile). */}
            {p.expected != null && !long && <span style={{ ...body, fontStyle: 'normal', fontSize: 12 }}> strokes</span>}
          </div>
          <div style={{ ...body, fontSize: 12, lineHeight: '15px', color: P.ink, whiteSpace: 'pre-line', textWrap: 'balance' }}>{caption}</div>
        </div>
        <ResultCorner result={p.result} />
      </div>
    </div>
  )
}

// Glyph ascents / em, as mobile's HeroRow measured them on the bundled fonts.
const DIGIT_ASC = 0.66
const DEC_ASC = 0.65
const MONO_ASC = 0.69
const CAP_ASC = 0.69
const S = 54
const DS = 17
const US = 13
const CS = 11
const BASE = 40

// F5g "flush rectangle" hero (§3.1): the number and its [.4 / unit / caption]
// column form one box — the column's top on the digit top, the caption's
// baseline on the digit baseline. SVG text, so every baseline is exact.
function HeroNumber({ value, unit }: { value: string; unit: string }) {
  const [whole = '', dec] = value.split('.')
  const ref = useRef<SVGTextElement>(null)
  const [w, setW] = useState(0)
  useLayoutEffect(() => {
    const measure = () => setW(ref.current?.getComputedTextLength() ?? 0)
    measure()
    void document.fonts?.ready.then(measure)
  }, [whole])
  const top = BASE - DIGIT_ASC * S
  const decY = top + DEC_ASC * DS
  const unitY =
    dec !== undefined
      ? decY + (BASE - CAP_ASC * CS - decY - MONO_ASC * US) / 2 + MONO_ASC * US
      : top + MONO_ASC * US
  const x0 = w + 5
  const width = Math.max(152, Math.ceil(x0 + 56))
  return (
    <svg width={width} height={BASE + 3} style={{ display: 'block', overflow: 'visible', opacity: w ? 1 : 0 }} aria-hidden>
      <text ref={ref} x={0} y={BASE} fill={P.ink} style={{ ...serif, fontSize: S, letterSpacing: -1.5 }}>
        {whole}
      </text>
      {dec !== undefined && (
        <text x={x0} y={decY} fill={P.ink} style={{ ...serif, fontSize: DS }}>
          .{dec}
        </text>
      )}
      <text x={x0} y={unitY} fill={P.ink} style={{ fontFamily: 'var(--caddie-mono)', fontWeight: 500, fontSize: US }}>
        {unit}
      </text>
      <text x={x0} y={BASE} fill={P.ink} style={{ ...body, fontSize: CS }}>
        to the pin
      </text>
    </svg>
  )
}

function ResultCorner({ result }: { result: HoleResult }) {
  const lines = result.scored
    ? [
        result.toPar == null ? null : result.toPar === 0 ? 'E' : result.toPar > 0 ? `+${result.toPar}` : `−${-result.toPar}`,
        result.putts == null ? null : `${result.putts} putt${result.putts === 1 ? '' : 's'}`,
      ].filter(Boolean)
    : [`${result.shots} shot${result.shots === 1 ? '' : 's'}`, 'so far']
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, marginLeft: 6, paddingBottom: 3, flexShrink: 0 }}>
      <div
        style={{
          width: 36,
          height: 36,
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          ...(result.scored ? {} : { border: `1.3px dashed ${P.ink35}` }),
        }}
      >
        <span style={{ ...serif, fontSize: result.scored ? 24 : 20, lineHeight: '30px', color: result.scored ? P.ink : P.ink35 }}>
          {result.scored ? result.score : '—'}
        </span>
        {result.scored && result.toPar != null && <GolfMark toPar={result.toPar} />}
      </div>
      {lines.length > 0 && (
        <div style={{ ...body, fontSize: 12, lineHeight: '15px', color: P.ink, whiteSpace: 'pre' }}>{lines.join('\n')}</div>
      )}
    </div>
  )
}

// Scorecard golf marks (§10): birdie circle, eagle two circles, bogey square,
// double-bogey-or-worse two squares; nothing at par. Graphite, a touch loose,
// like a pencil — a static stand-in for mobile's hand-drawn pencil engine.
function GolfMark({ toPar }: { toPar: number }) {
  if (toPar === 0) return null
  const double = Math.abs(toPar) >= 2
  const stroke = { fill: 'none', stroke: P.graphite, strokeWidth: 1.3, opacity: 0.85 }
  const shapes =
    toPar < 0
      ? [<ellipse key="a" cx="20" cy="19.5" rx="14.5" ry="14" transform="rotate(-8 20 19.5)" {...stroke} />].concat(
          double ? [<ellipse key="b" cx="20" cy="19.5" rx="18" ry="17.6" transform="rotate(6 20 19.5)" {...stroke} />] : [],
        )
      : [<rect key="a" x="6" y="5.5" width="28" height="28" transform="rotate(-2 20 19.5)" {...stroke} />].concat(
          double ? [<rect key="b" x="2.5" y="2" width="35" height="35" transform="rotate(1.5 20 19.5)" {...stroke} />] : [],
        )
  return (
    <svg width="40" height="40" viewBox="0 0 40 40" style={{ position: 'absolute', left: -2, top: -4, overflow: 'visible' }} aria-hidden>
      {shapes}
    </svg>
  )
}

function NavKey({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string
  onClick: () => void
  disabled: boolean
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      style={{
        width: 44,
        height: 44,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'transparent',
        border: 'none',
        cursor: disabled ? 'default' : 'pointer',
      }}
    >
      {children}
    </button>
  )
}

// ---------------------------------------------------------------------------
// Footer (§19.5): [‹] "Shot 2 of 5" / summary [›] over [Remove][+ Add shot]
// [Edit shot 2]. Edit is the forest primary: it's the review's main job.
// ---------------------------------------------------------------------------

export function StepperRow({
  pos,
  count,
  summary,
  onPrev,
  onNext,
}: {
  pos: number
  count: number
  summary: string
  onPrev: () => void
  onNext: () => void
}) {
  const square: CSSProperties = { width: 44, height: 44, padding: 0, flexShrink: 0 }
  return (
    <div style={{ display: 'flex', alignItems: 'center', minHeight: 56, gap: 8, padding: '8px 0 9px' }}>
      <button type="button" className="key" aria-label="Previous shot" onClick={onPrev} disabled={pos <= 0} style={square}>
        {Glyph.prev(pos <= 0 ? P.ink35 : P.ink)}
      </button>
      <div style={{ flex: 1, minWidth: 0, textAlign: 'center' }}>
        <div style={{ ...serif, fontSize: 19, lineHeight: '23px', color: P.ink }}>
          Shot {pos + 1} <span style={{ fontSize: 17 }}>of {count}</span>
        </div>
        <div
          aria-live="polite"
          style={{ ...body, fontSize: 13, lineHeight: '17px', color: P.ink, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
        >
          {summary}
        </div>
      </div>
      <button
        type="button"
        className="key"
        aria-label="Next shot"
        onClick={onNext}
        disabled={pos >= count - 1}
        style={square}
      >
        {Glyph.next(pos >= count - 1 ? P.ink35 : P.ink)}
      </button>
    </div>
  )
}

// Adding is only offered off the last shot, as on mobile (#593).
// Both Add shot faces share one width, so the Edit key beside them holds still.
const ADD_W = 124

export function FooterKeys({
  n,
  isLast,
  busy,
  onRemove,
  onAdd,
  onEdit,
}: {
  n: number
  isLast: boolean
  busy: boolean
  onRemove: () => void
  onAdd: () => void
  onEdit: () => void
}) {
  const label: CSSProperties = { ...body, fontSize: 15, fontWeight: 400, whiteSpace: 'nowrap' }
  return (
    <div style={{ display: 'flex', gap: 8, paddingBottom: 3 }}>
      <button
        type="button"
        className="key"
        onClick={onRemove}
        disabled={busy}
        aria-label="Remove this shot"
        style={{ ...label, color: busy ? undefined : P.neg, padding: '0 12px' }}
      >
        Remove
      </button>
      {/* Adding is only off the last shot (#593); elsewhere the key keeps its
          slot, disabled, so Edit never moves under the pointer (#1711). */}
      {isLast ? (
        <button type="button" className="key" onClick={onAdd} disabled={busy} style={{ ...label, padding: '0 12px 0 8px', gap: 6, minWidth: ADD_W }}>
          {Glyph.plus()}
          Add shot
        </button>
      ) : (
        <button
          type="button"
          className="key"
          disabled
          aria-label="Add shot, from the last shot"
          style={{ ...label, padding: '0 10px', gap: 0, flexDirection: 'column', lineHeight: 1.15, minWidth: ADD_W }}
        >
          Add shot
          <span style={{ fontSize: 11 }}>last shot only</span>
        </button>
      )}
      <button
        type="button"
        className="key key-primary"
        onClick={onEdit}
        disabled={busy}
        style={{ flex: 1, minWidth: 0, padding: '0 10px', ...body, fontWeight: 600, fontSize: 16, whiteSpace: 'nowrap' }}
      >
        Edit shot {n}
      </button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// On-map keys (§4/§5): the Pattern key bottom-left; the Tee/Appr rocker over
// the glass ruler card on the right.
// ---------------------------------------------------------------------------

export function PatternKey({ active, onToggle, bottom }: { active: boolean; onToggle: () => void; bottom: number }) {
  return (
    <button
      type="button"
      className="key"
      data-map-chrome
      aria-pressed={active}
      onClick={onToggle}
      title="Show your shot pattern"
      style={{
        position: 'absolute',
        left: 12,
        bottom,
        zIndex: 5,
        width: 76,
        height: 56,
        padding: 0,
        flexDirection: 'column',
        gap: 3,
        ...body,
        fontSize: 13,
        fontWeight: active ? 600 : 400,
      }}
    >
      {Glyph.pattern()}
      Pattern
    </button>
  )
}

// The Green key (#1380): a plain key above Pattern, like mobile's L1 stack.
export function GreenKey({ active, onToggle, bottom }: { active: boolean; onToggle: () => void; bottom: number }) {
  return (
    <button
      type="button"
      className="key"
      data-map-chrome
      aria-pressed={active}
      onClick={onToggle}
      title="Show the green"
      style={{
        position: 'absolute',
        left: 12,
        bottom,
        zIndex: 5,
        width: 76,
        height: 56,
        padding: 0,
        flexDirection: 'column',
        gap: 3,
        ...body,
        fontSize: 13,
        fontWeight: active ? 600 : 400,
      }}
    >
      {Glyph.green()}
      Green
    </button>
  )
}

export function OverlayRail({
  mode,
  onSetMode,
  values,
  unit,
  index,
  onSelect,
  bottom,
}: {
  bottom: number
  mode: 'tee' | 'appr'
  onSetMode: (m: 'tee' | 'appr') => void
  values: readonly number[]
  unit: string
  index: number
  onSelect: (i: number) => void
}) {
  return (
    <div
      data-map-chrome
      style={{
        position: 'absolute',
        right: 12,
        bottom,
        zIndex: 5,
        width: 112,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      <div
        role="group"
        aria-label={mode === 'tee' ? 'Aim width' : 'Aim circle'}
        style={{
          background: P.glass,
          border: `1px solid ${P.ink}`,
          borderRadius: 3,
          padding: '6px 0 4px',
        }}
      >
        <div style={{ ...body, fontStyle: 'italic', fontSize: 12, color: P.ink, textAlign: 'center', paddingBottom: 2 }}>
          {mode === 'tee' ? 'width' : 'circle'}, {unit}
        </div>
        {values.map((v, i) => {
          const on = i === index
          return (
            <button
              key={v}
              type="button"
              aria-pressed={on}
              onClick={() => onSelect(i)}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                width: '100%',
                height: on ? 36 : 28,
                border: 'none',
                background: 'transparent',
                cursor: 'pointer',
                color: P.ink,
              }}
            >
              {on && (
                <svg width="8" height="12" viewBox="0 0 10 14" aria-hidden>
                  <path d="M0 0 L10 7 L0 14 Z" fill={P.ink} />
                </svg>
              )}
              <span
                style={
                  on
                    ? { ...serif, fontSize: 26, lineHeight: '30px' }
                    : { fontFamily: 'var(--caddie-mono)', fontWeight: 500, fontSize: 14 }
                }
              >
                {v}
              </span>
            </button>
          )
        })}
      </div>
      <Rocker
        label="Overlay"
        options={[
          { value: 'tee', label: 'Tee' },
          { value: 'appr', label: 'Appr' },
        ]}
        value={mode}
        onChange={onSetMode}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Phone map keys (owner pick A, #1489): the app's layout. Small square keys
// stack up the map's bottom-left; the Aim width tile sits bottom-right and
// opens Tee|Appr and the widths above itself, as mobile's drawer.
// ---------------------------------------------------------------------------

const glassFace = { '--key-face': 'rgba(251,248,241,.86)' } as CSSProperties

export function MapKeyStack({ children }: { children: ReactNode }) {
  return (
    <div
      data-map-chrome
      style={{ position: 'absolute', left: 12, bottom: 14, zIndex: 5, display: 'flex', flexDirection: 'column', gap: 10 }}
    >
      {children}
    </div>
  )
}

export function SquareKey({
  label,
  pressed,
  onClick,
  children,
}: {
  label: string
  pressed?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      className="key"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
      style={{ ...glassFace, width: 46, height: 46, minHeight: 46, padding: 0 }}
    >
      {children}
    </button>
  )
}

export function AimWidthTile({
  mode,
  onSetMode,
  values,
  unit,
  index,
  onSelect,
}: {
  mode: 'tee' | 'appr'
  onSetMode: (m: 'tee' | 'appr') => void
  values: readonly number[]
  unit: string
  index: number
  onSelect: (i: number) => void
}) {
  const [open, setOpen] = useState(false)
  const label = mode === 'tee' ? 'Aim width' : 'Aim circle'
  return (
    <div
      data-map-chrome
      style={{ position: 'absolute', right: 12, bottom: 14, zIndex: 5, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8 }}
    >
      {open && (
        <div
          role="group"
          aria-label={label}
          style={{ background: P.raised, border: `1px solid ${P.ink}`, borderRadius: 3, padding: 6, display: 'flex', flexDirection: 'column', gap: 6, width: 112 }}
        >
          <Rocker
            label="Overlay"
            options={[
              { value: 'tee', label: 'Tee' },
              { value: 'appr', label: 'Appr' },
            ]}
            value={mode}
            onChange={onSetMode}
          />
          {values.map((v, i) => {
            const on = i === index
            return (
              <button
                key={v}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  onSelect(i)
                  setOpen(false)
                }}
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, height: on ? 36 : 30, border: 'none', background: 'transparent', color: P.ink, cursor: 'pointer' }}
              >
                {on && (
                  <svg width="8" height="12" viewBox="0 0 10 14" aria-hidden>
                    <path d="M0 0 L10 7 L0 14 Z" fill={P.ink} />
                  </svg>
                )}
                <span style={on ? { ...serif, fontSize: 24 } : { fontFamily: 'var(--caddie-mono)', fontWeight: 500, fontSize: 14 }}>{v}</span>
              </button>
            )
          })}
        </div>
      )}
      <button
        type="button"
        className="key"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        style={{ ...glassFace, width: 96, height: 56, padding: 0, flexDirection: 'column', gap: 0 }}
      >
        <span style={{ ...body, fontSize: 11 }}>{label}</span>
        <span style={{ ...serif, fontSize: 24, lineHeight: '28px' }}>
          {values[index]}
          <span style={{ ...body, fontSize: 12 }}> {unit}</span>
        </span>
      </button>
    </div>
  )
}
