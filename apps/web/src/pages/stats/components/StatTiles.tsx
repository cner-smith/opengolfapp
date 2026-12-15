import { formatSG, formatBandLabel, sparkPoints, type ApproachBandStat, type PuttSplit, type RecoveryRateStat } from '@oga/core'
import { useUnits } from '../../../hooks/useUnits'
import { useCountUp } from '../../../hooks/useCountUp'
import { fmtPct } from '../format'

const sgTone = (v: number | null) =>
  v == null || Math.abs(v) < 0.005 ? '#5C6356' : v > 0 ? '#1F3D2C' : '#A33A2A'

// SG headline tile: the category's key, the figure counting in, then a small
// diverging bar on the shared scale so the four compare at a glance. The tile
// is also the trend's selector (#1726): pressed in = that line brought forward.
export function SgTile({
  label,
  color,
  dash = '0',
  value,
  scale = 2,
  index = 0,
  pressed,
  onPress,
}: {
  label: string
  color: string
  dash?: string
  value: number | null
  scale?: number
  index?: number
  pressed: boolean
  onPress: () => void
}) {
  const shown = useCountUp(value, { delay: index * 60 })
  const half = value == null ? 0 : Math.min(1, Math.abs(value) / scale) * 50
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onPress}
      className="paper-tile st-tile st-rise flex flex-col"
      style={{ padding: '16px 18px 18px', animationDelay: `${index * 60}ms` }}
    >
      <div className="flex items-center" style={{ gap: 8, marginBottom: 8 }}>
        <svg width="16" height="8" aria-hidden style={{ flexShrink: 0 }}>
          <line x1="0" y1="4" x2="16" y2="4" stroke={color} strokeWidth="2" strokeDasharray={dash} />
        </svg>
        <span className="text-caddie-ink-dim" style={{ fontSize: 13 }}>{label}</span>
      </div>
      {/* Number and bar sit at the tile's foot, so a label that wraps never
          lifts one bar off its row's line (#1737). */}
      <div style={{ marginTop: 'auto' }}>
        <div
          className="font-serif tabular"
          style={{ fontSize: 'clamp(30px, 2.9vw, 42px)', fontStyle: 'italic', fontWeight: 500, color: sgTone(value), lineHeight: 1.05 }}
        >
          {shown == null ? '—' : formatSG(shown)}
        </div>
        <div aria-hidden style={{ position: 'relative', height: 8, marginTop: 14 }}>
          <div style={{ position: 'absolute', left: 0, right: 0, top: 4, height: 1, background: '#D9D2BF' }} />
          <div style={{ position: 'absolute', left: '50%', top: -1, height: 10, width: 1, background: '#1C211C' }} />
          {value != null && half > 0 && (
            <div
              className="st-grow"
              style={{
                position: 'absolute',
                top: 1,
                height: 7,
                background: value >= 0 ? '#1F3D2C' : '#A33A2A',
                left: value >= 0 ? '50%' : `${50 - half}%`,
                width: `${half}%`,
                transformOrigin: value >= 0 ? 'left' : 'right',
                animationDelay: `${120 + index * 60}ms`,
              }}
            />
          )}
        </div>
      </div>
    </button>
  )
}

export function StatTile({
  label,
  value,
  subtle,
  spark,
  sparkSuffix = '',
}: {
  label: string
  value: string
  subtle?: string
  /** Per-round values, oldest → newest (#1354); empty draws nothing. */
  spark?: number[]
  /** The latest value's unit ('%'), so it reads as the same stat. */
  sparkSuffix?: string
}) {
  return (
    <div className="paper-tile" style={{ padding: '16px 18px' }}>
      <div className="text-caddie-ink-dim" style={{ fontSize: 13, marginBottom: 8 }}>
        {label}
      </div>
      <div className="font-serif tabular text-caddie-ink" style={{ fontSize: 34, fontWeight: 500, lineHeight: 1.05 }}>
        {value}
      </div>
      {subtle && (
        <div className="text-caddie-ink-mute" style={{ fontSize: 11, marginTop: 6, lineHeight: 1.3 }}>
          {subtle}
        </div>
      )}
      {spark && spark.length > 0 && <Sparkline values={spark} suffix={sparkSuffix} />}
    </div>
  )
}

// The last rounds under a tile's number: no axis, a dot and the latest
// round's value, labelled 'last' (#1649, as mobile), no trend words (#1354).
const SPARK_W = 100
const SPARK_H = 22

function Sparkline({ values, suffix }: { values: number[]; suffix: string }) {
  const pts = sparkPoints(values, SPARK_W, SPARK_H)
  const last = pts[pts.length - 1]!
  const latest = Math.round(values[values.length - 1]!)
  return (
    <div
      role="img"
      aria-label={`Last ${values.length} rounds: ${values.map((v) => Math.round(v)).join(', ')}. Latest ${latest}${suffix}.`}
      className="flex items-center"
      style={{ gap: 8, marginTop: 10 }}
    >
      <div style={{ position: 'relative', flex: 1, minWidth: 0, height: SPARK_H + 6 }}>
        <svg
          viewBox={`0 -3 ${SPARK_W} ${SPARK_H + 6}`}
          preserveAspectRatio="none"
          aria-hidden
          style={{ display: 'block', width: '100%', height: '100%', overflow: 'visible' }}
        >
          <polyline
            points={pts.map((p) => `${p.x},${p.y}`).join(' ')}
            fill="none"
            stroke="#5C6356"
            strokeWidth={1.25}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div
          style={{ position: 'absolute', right: -3, top: last.y, width: 6, height: 6, borderRadius: 3, background: '#1C211C' }}
        />
      </div>
      <span
        aria-hidden
        className="text-caddie-ink-dim"
        style={{ fontSize: 11, lineHeight: 1, whiteSpace: 'nowrap', position: 'relative', top: last.y - SPARK_H / 2 }}
      >
        last <span className="font-serif tabular text-caddie-ink" style={{ fontSize: 13 }}>{latest}{suffix}</span>
      </span>
    </div>
  )
}

// One divided row: sentence-case label left, serif number right (DESIGN.md
// Stat tile: tiles for the headline numbers, this for the rest).
export function StatRow({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div
      className="flex items-baseline justify-between"
      style={{ gap: 12, padding: '10px 0', borderBottom: '1px solid #E4DCC8' }}
    >
      <div>
        <div className="text-caddie-ink" style={{ fontSize: 15 }}>{label}</div>
        {note && <div className="text-caddie-ink-dim" style={{ fontSize: 12, marginTop: 2 }}>{note}</div>}
      </div>
      <div className="font-serif tabular text-caddie-ink" style={{ fontSize: 22, fontWeight: 500 }}>{value}</div>
    </div>
  )
}

// Putts per hole as one strip (#1355): 1, 2, 3+ left to right, each told
// apart by position, label and tone (light, mid, ink), never colour alone.
const PUTT_TONE = ['#FBF8F1', 'rgba(92,99,86,.55)', '#1C211C'] as const
const PUTT_WORD = { '1': 'one putt', '2': 'two', '3+': 'three or more' } as const

export function PuttStrip({ split }: { split: PuttSplit | null }) {
  return (
    <div style={{ padding: '10px 0 12px', borderBottom: '1px solid #E4DCC8' }}>
      <div className="flex items-baseline justify-between" style={{ gap: 12 }}>
        <div className="text-caddie-ink" style={{ fontSize: 15 }}>Putts per hole</div>
        {split && <div className="text-caddie-ink-dim" style={{ fontSize: 12 }}>{split.holes} holes</div>}
      </div>
      {split ? (
        <>
          <div
            role="img"
            aria-label={split.buckets.map((b) => `${PUTT_WORD[b.putts]}: ${Math.round(b.pct)}%, ${b.count} holes`).join('; ')}
            className="flex"
            style={{ height: 14, marginTop: 10, border: '1px solid #9F9580' }}
          >
            {split.buckets.map((b, i) => (
              <div
                key={b.putts}
                className="st-grow"
                style={{
                  width: `${b.pct}%`,
                  background: PUTT_TONE[i],
                  borderLeft: i > 0 && b.count > 0 ? '1px solid #F2EEE5' : undefined,
                  transformOrigin: 'left',
                }}
              />
            ))}
          </div>
          <div aria-hidden className="grid grid-cols-3" style={{ marginTop: 8, gap: 8 }}>
            {split.buckets.map((b, i) => (
              <div key={b.putts} style={{ textAlign: (['left', 'center', 'right'] as const)[i] }}>
                <div className="font-serif tabular text-caddie-ink" style={{ fontSize: 18, fontWeight: 500, lineHeight: 1.1 }}>
                  {Math.round(b.pct)}%
                </div>
                <div className="text-caddie-ink-dim" style={{ fontSize: 12, marginTop: 2 }}>
                  {PUTT_WORD[b.putts]} · {b.count}
                </div>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="text-caddie-ink-dim" style={{ fontSize: 12, marginTop: 4 }}>Needs putts logged</div>
      )}
    </div>
  )
}

// Approach band as a diverging bar (DESIGN.md): zero sits where the data
// needs it (the right edge when every band loses strokes), the bar grows
// out of it and the value rides the bar's end in the bar's colour.
export function ApproachBandRow({
  band,
  lo,
  hi,
  index = 0,
}: {
  band: ApproachBandStat
  lo: number
  hi: number
  index?: number
}) {
  const { unit, toDisplay } = useUnits()
  const v = band.avgSg
  const span = hi - lo
  const pct = (x: number) => ((x - lo) / span) * 100
  const zero = pct(0)
  const end = v == null ? zero : pct(v)
  const left = Math.min(zero, end)
  const width = Math.abs(end - zero)
  const valueOnLeft = v != null && v < 0
  return (
    <div
      className="grid items-center"
      style={{
        gridTemplateColumns: 'clamp(84px, 20vw, 150px) minmax(0, 1fr)',
        gap: 18,
        padding: '12px 0',
        borderBottom: '1px solid #E4DCC8',
      }}
    >
      <div>
        <div className="text-caddie-ink" style={{ fontSize: 15 }}>{formatBandLabel(band, unit, toDisplay)}</div>
        <div className="text-caddie-ink-mute" style={{ fontSize: 12 }}>
          {band.shots > 0 ? `${band.shots} shot${band.shots === 1 ? '' : 's'}` : 'No shots yet'}
        </div>
      </div>
      <div style={{ position: 'relative', height: 30, margin: '0 clamp(50px, 5vw, 64px)' }}>
        <div style={{ position: 'absolute', left: `${zero}%`, top: -12, bottom: -12, width: 1, background: '#1C211C' }} />
        {v != null && (
          <>
            <div
              className="st-grow"
              style={{
                position: 'absolute',
                top: 9,
                height: 12,
                background: sgTone(v),
                left: `${left}%`,
                width: `${width}%`,
                transformOrigin: v >= 0 ? 'left' : 'right',
                animationDelay: `${index * 40}ms`,
              }}
            />
            <div
              className="font-serif tabular st-rise"
              style={{
                position: 'absolute',
                top: 0,
                fontSize: 21,
                fontStyle: 'italic',
                fontWeight: 500,
                lineHeight: '30px',
                color: sgTone(v),
                whiteSpace: 'nowrap',
                animationDelay: `${200 + index * 40}ms`,
                ...(valueOnLeft
                  ? { right: `calc(${100 - left}% + 10px)` }
                  : { left: `calc(${left + width}% + 10px)` }),
              }}
            >
              {formatSG(v)}
            </div>
          </>
        )}
        {v == null && (
          <div className="text-caddie-ink-mute" style={{ position: 'absolute', left: `calc(${zero}% + 10px)`, top: 6, fontSize: 13 }}>
            —
          </div>
        )}
      </div>
    </div>
  )
}

export function RecoveryStat({ stat }: { stat: RecoveryRateStat }) {
  const pct = stat.recoveryPct
  return (
    <div className="paper-tile" style={{ padding: '16px 18px', maxWidth: 560 }}>
      <div className="flex items-baseline" style={{ gap: 16 }}>
        <span
          className="font-serif tabular text-caddie-ink"
          style={{ fontSize: 40, fontStyle: 'italic', fontWeight: 500, lineHeight: 1.05 }}
        >
          {fmtPct(pct)}
        </span>
        <span className="font-serif text-caddie-ink-dim" style={{ fontSize: 17, fontStyle: 'italic' }}>
          {stat.totalRoughShots > 0
            ? `of ${stat.totalRoughShots} shot${stat.totalRoughShots === 1 ? '' : 's'} from the rough found the fairway or green next`
            : 'Needs shots logged from the rough'}
        </span>
      </div>
      {pct != null && (
        <div aria-hidden style={{ height: 6, background: '#EBE5D6', marginTop: 14 }}>
          <div className="st-grow" style={{ height: 6, width: `${pct}%`, background: '#1C211C', transformOrigin: 'left' }} />
        </div>
      )}
    </div>
  )
}
