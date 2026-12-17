import { useMemo } from 'react'
import { clubDistanceStats, isPartialRound } from '@oga/core'
import { useDetailedStats } from '../../hooks/useDetailedStats'
import { Skeleton } from './components/Section'
import { StatsPreview } from './components/StatsPreview'
import { StrokesGainedSection } from './sections/StrokesGainedSection'
import { ScoringSection } from './sections/ScoringSection'
import { BallStrikingSection } from './sections/BallStrikingSection'
import { ShortGameSection } from './sections/ShortGameSection'
import { PatternsSection } from './sections/PatternsSection'
import { ClubDistancesSection } from './sections/ClubDistancesSection'
import { ClubHistorySection } from './sections/ClubHistorySection'
import './stats.css'

// The Scoring side of Insights (#1535). The Last N rocker sits in the
// Insights header (StatsHeaderControls), so the page owns `n`.
export function StatsPanel({ n }: { n: number }) {
  const stats = useDetailedStats(n)
  // No rounds, or only partial ones (#1078): the sample page instead (#1076).
  const wholeCount = stats.rounds.filter((r) => !isPartialRound(r.hole_scores, r.hole_count)).length
  const preview = !stats.data || wholeCount === 0
  // Per-club total distance, from every tracked shot's start→end across the
  // loaded rounds (same flatten the mobile Stats screen feeds clubDistanceStats).
  const clubDistances = useMemo(
    () =>
      clubDistanceStats(
        stats.rounds.flatMap((r) =>
          (r.hole_scores ?? []).flatMap((hs) => hs.shots ?? []),
        ),
      ),
    [stats.rounds],
  )

  return (
    <div>
      <p className="text-caddie-ink-dim" style={{ fontSize: 15, marginBottom: 32, maxWidth: 560 }}>
        {stats.isLoading || stats.failed
          ? 'Per-category strokes vs. the bracket baseline.'
          : preview || !stats.data
            ? 'No full rounds yet. Here’s what this page shows once you have some.'
            : `Across the last ${wholeCount} round${wholeCount === 1 ? '' : 's'} · ${stats.data.holesPlayed} holes scored.`}
      </p>

      {stats.isLoading ? (
        <Skeleton />
      ) : stats.failed ? (
        <div className="flex flex-col items-start text-caddie-neg" style={{ fontSize: 14, gap: 14 }}>
          Couldn&rsquo;t load your rounds. Check your connection and try again.
          <button type="button" className="key" onClick={stats.retry}>
            Try again
          </button>
        </div>
      ) : preview || !stats.data ? (
        <StatsPreview />
      ) : (
        <>
          <StrokesGainedSection data={stats.data} wholeCount={wholeCount} />
          <ScoringSection data={stats.data} />
          <BallStrikingSection data={stats.data} />
          <ShortGameSection data={stats.data} />
          <PatternsSection data={stats.data} />
          <ClubDistancesSection clubDistances={clubDistances} />
          <ClubHistorySection clubDistances={clubDistances} />
        </>
      )}
    </div>
  )
}
