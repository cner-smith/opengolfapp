import { useEffect, useRef, useState } from 'react'
import type { Database } from '@oga/supabase'
import { cardWriteUp, formatToPar, scoredTotals, type ResolvedHole } from '@oga/core'
import { CARD_COLS, HoleScoreCard } from '../../../components/rounds/HoleScoreCard'

type HoleRow = Database['public']['Tables']['holes']['Row']
type HoleScoreRow = Database['public']['Tables']['hole_scores']['Row']

interface ScorecardViewProps {
  holes: HoleRow[]
  scoresByHoleId: Map<string, HoleScoreRow>
  shotCountByHoleScore: Map<string, number>
  resolvedHoleByNumber: Map<number, ResolvedHole>
  roundId: string
  /** Materialize a synthetic-id hole into a real `holes` row before
   *  any hole_scores write. No-op for real holes. */
  ensureRealHole: (hole: HoleRow) => Promise<string>
  onEditShots: (args: {
    holeScoreId: string
    holeNumber: number
    holePar: number
  }) => void
}

export function ScorecardView({
  holes,
  scoresByHoleId,
  shotCountByHoleScore,
  resolvedHoleByNumber,
  roundId,
  ensureRealHole,
  onEditShots,
}: ScorecardViewProps) {
  const hasSyntheticHoles = holes.some(
    (h) => !h.yards && h.tee_lat == null,
  )
  const [hintDismissed, setHintDismissed] = useState(false)
  // The first view of the card this session pencils its marks in, hole by
  // hole, birdies and better last (#1722); later views show them finished.
  const writtenKey = `card-${roundId}`
  const [writeUp] = useState(() => {
    try {
      if (sessionStorage.getItem(writtenKey) === '1') return null
    } catch {
      return null
    }
    return cardWriteUp(
      holes.flatMap((h) => {
        const score = scoresByHoleId.get(h.id)?.score ?? 0
        return score > 0 ? [{ number: h.number, toPar: score - (resolvedHoleByNumber.get(h.number)?.par ?? h.par) }] : []
      }),
    )
  })
  // On a phone the card starts below the summary: the pencil waits for it.
  const cardRef = useRef<HTMLElement>(null)
  const [inView, setInView] = useState(false)
  useEffect(() => {
    const el = cardRef.current
    if (!writeUp || !el || typeof IntersectionObserver === 'undefined') return setInView(true)
    const io = new IntersectionObserver(([e]) => e?.isIntersecting && setInView(true), { rootMargin: '0px 0px -80px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [writeUp])
  useEffect(() => {
    try {
      sessionStorage.setItem(writtenKey, '1')
    } catch {
      /* private mode: written up again next time */
    }
  }, [writtenKey])

  // Per-nine totals for the title's right side, as on the phone's card.
  const nine = (lo: number, hi: number) => {
    const t = scoredTotals(
      holes
        .filter((h) => h.number >= lo && h.number <= hi)
        .map((h) => ({
          score: scoresByHoleId.get(h.id)?.score,
          par: resolvedHoleByNumber.get(h.number)?.par ?? h.par,
        })),
    )
    return t.holesPlayed > 0 ? t : null
  }
  const front = nine(1, 9)
  const back = holes.some((h) => h.number > 9) ? nine(10, 99) : null
  const parts: { label: string; t: { score: number; toPar: number } }[] = []
  if (front) parts.push({ label: holes.length > 9 ? 'Out' : 'Front nine', t: front })
  if (back) parts.push({ label: 'In', t: back })

  const head = 'text-caddie-ink'
  // The columns total themselves, as on the phone (#1707): "Fwy 8/14". A blank
  // is not a miss, so the count is of the holes recorded.
  const tally = (k: 'fairway_hit' | 'gir') => {
    const vs = holes.map((h) => scoresByHoleId.get(h.id)?.[k]).filter((v) => v != null)
    return vs.length ? `${vs.filter(Boolean).length}/${vs.length}` : null
  }
  const count = (k: 'fairway_hit' | 'gir') => {
    const t = tally(k)
    return t && (
      <>
        <br />
        <span className="font-serif italic tabular" style={{ fontSize: 12, fontWeight: 500 }}>
          {t}
        </span>
      </>
    )
  }
  return (
    <section ref={cardRef} aria-label="Your card" className="min-w-0">
      <div className="flex items-baseline justify-between" style={{ gap: 8, flexWrap: 'wrap' }}>
        <h2 className="font-serif italic text-caddie-ink" style={{ fontSize: 26, fontWeight: 500 }}>
          Your card
        </h2>
        <div className="text-caddie-ink" style={{ fontSize: 13 }}>
          {parts.map((p, i) => (
            <span key={p.label}>
              {i > 0 ? '  ·  ' : ''}
              {p.label} ·{' '}
              <span className="font-serif italic tabular" style={{ fontSize: 16, fontWeight: 500 }}>
                {p.t.score}
              </span>{' '}
              ({formatToPar(p.t.toPar)})
            </span>
          ))}
        </div>
      </div>
      {hasSyntheticHoles && !hintDismissed && (
        <div
          role="status"
          className="flex items-start"
          style={{ margin: '10px 0 4px', gap: 14, fontSize: 13, lineHeight: 1.45 }}
        >
          <p className="text-caddie-ink-dim" style={{ flex: 1 }}>
            We don’t have this course’s layout, so every par starts at 4. Select a par to change it.
          </p>
          <button
            type="button"
            onClick={() => setHintDismissed(true)}
            className="text-caddie-ink underline"
            style={{ background: 'transparent', border: 'none', padding: 4, fontSize: 13 }}
          >
            Dismiss
          </button>
        </div>
      )}
      {/* Text zoom can make the card wider than the screen: it scrolls on its own (#1770), with room for the focus rings. */}
      <div className="-mx-1 overflow-x-auto px-1">
        <div className="w-max min-w-full">
        <div
          className={`${CARD_COLS} items-end`}
          style={{ fontSize: 12, paddingTop: 10, paddingBottom: 6, borderBottom: '1px solid #1C211C' }}
        >
          <div className={head}>Hole</div>
          <div className={`${head} text-center`}>Par</div>
          <div className={`${head} text-center`}>Score</div>
          <div className={`${head} text-center`}>Putts</div>
          <div className={`${head} text-center`}>
            Fwy
            {count('fairway_hit')}
          </div>
          <div className={`${head} text-center`}>
            Green
            {count('gir')}
          </div>
          <div className={`${head} text-right`}>Shots</div>
        </div>
        {holes.map((h) => {
          const hs = scoresByHoleId.get(h.id)
          const resolved = resolvedHoleByNumber.get(h.number)
          return (
            <HoleScoreCard
              key={h.id}
              roundId={roundId}
              hole={h}
              holeScore={hs}
              shotCount={hs ? (shotCountByHoleScore.get(hs.id) ?? 0) : 0}
              resolvedPar={resolved?.par ?? hs?.par ?? h.par}
              resolvedYards={resolved?.yards ?? null}
              ensureRealHole={ensureRealHole}
              writeUp={writeUpAt(writeUp, h.number)}
              writeUpGo={inView}
              onEditShots={(holeScoreId) =>
                onEditShots({
                  holeScoreId,
                  holeNumber: h.number,
                  // Per-round par override (#710), then tee-resolved par —
                  // resolvedHoleByNumber already folds the round override in.
                  holePar: resolved?.par ?? hs?.par ?? h.par,
                })
              }
            />
          )
        })}
        </div>
      </div>
    </section>
  )
}

// A hole's slot in the write-up, 300 ms after the card comes into view.
const writeUpAt = (plan: ReturnType<typeof cardWriteUp> | null, n: number) => {
  const at = plan?.get(n)
  return at ? { delay: 300 + at.delay, pace: at.pace } : null
}
