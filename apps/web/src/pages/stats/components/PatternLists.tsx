import type {
  ClubAccuracyEntry,
  CostlyLieEntry,
  MissTendencyEntry,
  ScoringDistributionSlice,
  SlopeImpact,
} from '@oga/core'
import { formatClubName, formatEnumLabel, formatMissLabel, formatShotCount, resultQualityWord } from '@oga/core'
import { useUnits } from '../../../hooks/useUnits'
import { Insufficient } from './Section'

// Scoring distribution as one strip in PuttStrip's family (square, 1px
// line-strong), the % under it in serif rather than cream text on the slices,
// which failed contrast on par and eagle (#1638, as mobile).
export function ScoringDistributionBar({
  slices,
  total,
}: {
  slices: ScoringDistributionSlice[]
  total: number
}) {
  if (total === 0) {
    return <Insufficient note="Score a few holes and how they finish shows up here." />
  }
  const visible = slices.filter((s) => s.count > 0)
  return (
    <div>
      <div
        role="img"
        aria-label={visible.map((s) => `${s.label}: ${Math.round(s.pct)}%, ${s.count} holes`).join('; ')}
        style={{ display: 'flex', width: '100%', height: 18, border: '1px solid #9F9580', marginBottom: 14 }}
      >
        {visible.map((s, i) => (
          <div
            key={s.key}
            className="st-grow"
            title={`${s.label} · ${s.count} (${s.pct.toFixed(1)}%)`}
            style={{
              animationDelay: `${i * 40}ms`,
              borderLeft: i === 0 ? 'none' : '1px solid #F2EEE5',
              width: `${s.pct}%`,
              background: s.color,
              transformOrigin: 'left',
            }}
          />
        ))}
      </div>
      <div aria-hidden className="flex flex-wrap" style={{ columnGap: 28, rowGap: 12 }}>
        {slices.map((s) => (
          <div key={s.key}>
            <div className="flex items-center" style={{ gap: 8 }}>
              <span style={{ width: 10, height: 10, background: s.color }} />
              <span className="font-serif tabular text-caddie-ink" style={{ fontSize: 18, fontWeight: 500, lineHeight: 1.1 }}>
                {Math.round(s.pct)}%
              </span>
            </div>
            <div className="text-caddie-ink-dim" style={{ fontSize: 12, marginTop: 2 }}>
              {s.label} · {s.count}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function MissTendencyList({ entries }: { entries: MissTendencyEntry[] }) {
  if (entries.length === 0)
    return <Insufficient note="Log how your shots went and the miss that comes up most shows here." />
  return (
    <div style={{ borderTop: '1px solid #D9D2BF' }}>
      {entries.map((e, i) => (
        <div
          key={e.result}
          className="grid items-center"
          style={{
            gridTemplateColumns: 'minmax(110px, 180px) minmax(0, 1fr) auto',
            gap: 18,
            borderBottom: '1px solid #D9D2BF',
            padding: '12px 0',
          }}
        >
          <span
            className="font-serif text-caddie-ink"
            style={{
              fontSize: 17,
              fontWeight: 500,
            }}
          >
            {formatMissLabel(e.result)}
          </span>
          <div aria-hidden style={{ height: 8, background: '#EBE5D6' }}>
            <div
              className="st-grow"
              style={{ height: 8, width: `${e.pct}%`, background: '#1C211C', transformOrigin: 'left', animationDelay: `${i * 40}ms` }}
            />
          </div>
          <span className="flex items-baseline justify-end" style={{ gap: 14, minWidth: 120 }}>
            <span
              className="tabular text-caddie-ink-mute"
              style={{ fontSize: 12 }}
            >
              {formatShotCount(e.count)}
            </span>
            <span
              className="font-serif tabular text-caddie-ink"
              style={{
                fontSize: 22,
                fontStyle: 'italic',
                fontWeight: 500,
              }}
            >
              {e.pct.toFixed(0)}%
            </span>
          </span>
        </div>
      ))}
    </div>
  )
}

export function CostlyLiesList({ entries }: { entries: CostlyLieEntry[] }) {
  if (entries.length === 0)
    return <Insufficient note="Five shots from a lie and it shows up here." />
  return (
    <div style={{ borderTop: '1px solid #D9D2BF' }}>
      {entries.slice(0, 5).map((e, i) => (
        <QualityRow key={e.lie} label={formatEnumLabel(e.lie)} shots={e.shots} quality={e.avgQuality} worst={i === 0} />
      ))}
    </div>
  )
}

// A lie or slope row: how its shots tend to finish, as a word on a small
// diverging bar (the result-quality average, -1 bad … 1 solid), never a bare
// decimal that reads as strokes gained (#1639, as mobile).
function QualityRow({ label, shots, quality, worst }: { label: string; shots: number; quality: number; worst: boolean }) {
  const half = Math.min(1, Math.abs(quality)) * 50
  const color = quality <= -0.15 ? '#A33A2A' : quality >= 0.15 ? '#1F3D2C' : '#5C6356'
  return (
    <div className="flex items-center justify-between" style={{ gap: 14, borderBottom: '1px solid #D9D2BF', padding: '12px 0' }}>
      <span className="font-serif text-caddie-ink" style={{ fontSize: 17, fontWeight: 500 }}>{label}</span>
      <span className="flex items-center" style={{ gap: 14 }}>
        <span className="tabular text-caddie-ink-mute" style={{ fontSize: 12 }}>{formatShotCount(shots)}</span>
        <span className="font-serif" style={{ fontSize: 18, fontStyle: 'italic', fontWeight: 500, color, minWidth: 104, textAlign: 'right' }}>
          {resultQualityWord(quality, worst)}
        </span>
        <span aria-hidden style={{ position: 'relative', width: 56, height: 8, flexShrink: 0 }}>
          <span style={{ position: 'absolute', left: 0, right: 0, top: 4, height: 1, background: '#D9D2BF' }} />
          <span style={{ position: 'absolute', left: '50%', top: -1, width: 1, height: 10, background: '#1C211C' }} />
          {half > 0 && (
            <span
              style={{
                position: 'absolute',
                top: 1,
                height: 7,
                left: quality >= 0 ? '50%' : `${50 - half}%`,
                width: `${half}%`,
                background: quality >= 0 ? '#1F3D2C' : '#A33A2A',
              }}
            />
          )}
        </span>
      </span>
    </div>
  )
}

export function ClubAccuracyList({ entries }: { entries: ClubAccuracyEntry[] }) {
  if (entries.length === 0)
    return (
      <Insufficient note="Mark where three shots with a club start, aim and finish, and how far off line they go shows here." />
    )
  const top = entries.slice(0, 5)
  const bottom = entries.slice(-5).reverse()
  return (
    <div className="grid grid-cols-1 md:grid-cols-2" style={{ gap: 22 }}>
      <div>
        <div
          className="text-caddie-ink-dim"
          style={{
            fontSize: 13,
            marginBottom: 10,
          }}
        >
          Most accurate
        </div>
        <ClubRows entries={top} />
      </div>
      <div>
        <div
          className="text-caddie-ink-dim"
          style={{
            fontSize: 13,
            marginBottom: 10,
          }}
        >
          Least accurate
        </div>
        <ClubRows entries={bottom} />
      </div>
    </div>
  )
}

function ClubRows({ entries }: { entries: ClubAccuracyEntry[] }) {
  const { toDisplay } = useUnits()
  return (
    <div style={{ borderTop: '1px solid #D9D2BF' }}>
      {entries.map((e) => (
        <div
          key={e.club}
          className="flex items-baseline justify-between"
          style={{ borderBottom: '1px solid #D9D2BF', padding: '12px 0' }}
        >
          <span
            className="font-serif text-caddie-ink"
            style={{
              fontSize: 17,
              fontWeight: 500,
            }}
          >
            {formatClubName(e.club)}
          </span>
          <span className="flex items-baseline" style={{ gap: 14 }}>
            <span
              className="tabular text-caddie-ink-mute"
              style={{ fontSize: 12 }}
            >
              {formatShotCount(e.shots)}
            </span>
            <span
              className="font-serif tabular text-caddie-ink"
              style={{
                fontSize: 22,
                fontStyle: 'italic',
                fontWeight: 500,
              }}
            >
              {toDisplay(e.avgLateralYards, 1)}
            </span>
          </span>
        </div>
      ))}
    </div>
  )
}

export function SlopeImpactBlock({ impact }: { impact: SlopeImpact }) {
  if (impact.forward.length === 0 && impact.side.length === 0) {
    return (
      <Insufficient note="Three shots from a slope and how they finish shows up here." />
    )
  }
  return (
    <div className="grid grid-cols-1 md:grid-cols-2" style={{ gap: 22 }}>
      <SlopeAxisBlock title="Forward" entries={impact.forward} />
      <SlopeAxisBlock title="Side" entries={impact.side} />
    </div>
  )
}

function SlopeAxisBlock({
  title,
  entries,
}: {
  title: string
  entries: SlopeImpact['forward'] | SlopeImpact['side']
}) {
  return (
    <div>
      <div
        className="text-caddie-ink-dim"
        style={{
          fontSize: 13,
          marginBottom: 10,
        }}
      >
        {title}
      </div>
      {entries.length === 0 ? (
        <Insufficient note={`Three shots from a ${title.toLowerCase()} slope and they show up here.`} />
      ) : (
        <div style={{ borderTop: '1px solid #D9D2BF' }}>
          {entries.map((e, i) => (
            <QualityRow key={e.slope} label={formatEnumLabel(e.slope)} shots={e.shots} quality={e.avgQuality} worst={i === 0} />
          ))}
        </div>
      )}
    </div>
  )
}
