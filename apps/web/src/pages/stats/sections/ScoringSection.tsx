import { useState } from 'react'
import { Link } from 'react-router-dom'
import { formatPlayedDate, type BestRound, type DetailedStats, type ScoringStats } from '@oga/core'
import { Section } from '../components/Section'
import { StatRow, StatTile } from '../components/StatTiles'
import { ScoringDistributionBar } from '../components/PatternLists'
import { fmtInt, fmtNumber } from '../format'

export function ScoringSection({ data }: { data: DetailedStats }) {
  const s = data.scoring
  return (
    <Section title="Scoring">
      <div className="grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] items-start" style={{ columnGap: 44, rowGap: 14, marginBottom: 26 }}>
      <div className="grid grid-cols-2" style={{ gap: 16 }}>
        <StatTile label="Average score" value={fmtNumber(s.avgScore, 1)} />
        <BestRoundTile score={fmtInt(s.bestRound)} best={data.best} />
      </div>
      <div className="grid sm:grid-cols-2" style={{ columnGap: 32 }}>
        <div>
          <StatRow label="Worst round" value={fmtInt(s.worstRound)} />
          <NineHoleRows nine={s.nine} best={data.bestNine} />
          <StatRow label="Front nine" value={fmtNumber(s.front9Avg, 1)} note="Per hole" />
          <StatRow label="Back nine" value={fmtNumber(s.back9Avg, 1)} note="Per hole" />
        </div>
        <div>
          <StatRow label="Par 3s" value={fmtNumber(s.avgPar3, 2)} />
          <StatRow label="Par 4s" value={fmtNumber(s.avgPar4, 2)} />
          <StatRow label="Par 5s" value={fmtNumber(s.avgPar5, 2)} />
        </div>
      </div>
      </div>
      <ScoringDistributionBar slices={data.scoringDistribution.slices} total={data.scoringDistribution.total} />
    </Section>
  )
}

// The 9-hole rounds' own numbers under the 18-hole tiles (#1926), only when
// there are any: their average, and their best with when and where once
// there are two to compare. As in the app.
function NineHoleRows({ nine, best }: { nine: ScoringStats['nine']; best: BestRound | null }) {
  if (!nine) return null
  return (
    <>
      <StatRow label="9-hole average" value={nine.avgScore.toFixed(1)} note={`${nine.rounds} round${nine.rounds === 1 ? '' : 's'}`} />
      {best && (
        <StatRow
          label="Best 9 holes"
          value={String(best.score)}
          note={`${formatPlayedDate(best.playedAt)}${best.course ? `, ${best.course}` : ''}`}
        />
      )}
    </>
  )
}

// The Best round tile (#1647), as in the app: the score, when and where, and a
// click opens the round. When the newest whole round is the best, a small
// forest plate stamps on the first time it is seen (once per round).
function BestRoundTile({ score, best }: { score: string; best: BestRound | null }) {
  if (!best) return <StatTile label="Best round" value={score} />
  const note = `${formatPlayedDate(best.playedAt)}${best.course ? `, ${best.course}` : ''}`
  return (
    <Link to={`/rounds/${best.id}`} className="paper-tile block hover:bg-caddie-surface" style={{ padding: '16px 18px' }}>
      <div className="text-caddie-ink-dim" style={{ fontSize: 13, marginBottom: 8 }}>
        Best round
      </div>
      <div className="font-serif tabular text-caddie-ink" style={{ fontSize: 34, fontWeight: 500, lineHeight: 1.05 }}>
        {score}
      </div>
      <div className="text-caddie-ink-dim" style={{ fontSize: 12, marginTop: 4, lineHeight: 1.3 }}>
        {note}
      </div>
      {best.isNewest && <BestPlate id={best.id} of={best.of} />}
    </Link>
  )
}

function BestPlate({ id, of }: { id: string; of: number }) {
  const [fresh] = useState(() => {
    const key = `oga:bestPlate:${id}`
    try {
      if (localStorage.getItem(key) === '1') return false
      localStorage.setItem(key, '1')
    } catch {
      return false
    }
    return true
  })
  return <span className={`st-plate${fresh ? ' st-plate-in' : ''}`}>Best of your last {of}</span>
}
