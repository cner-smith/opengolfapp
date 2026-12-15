import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  bestRound,
  finishedRecently,
  formatHandicapIndex,
  formatSG,
  formatToPar,
  personalBest,
  pickRoundFocus,
  roundBestWorst,
  roundFocusHeadline,
  roundHighlight,
  roundSignOff,
  scoredTotals,
  selectNudgeDrills,
  practiceSkillLevel,
  strokesInWords,
  type RoundFocus,
} from '@oga/core'
import type { Database } from '@oga/supabase'
import { useProfile } from '../../hooks/useProfile'
import { useDrills } from '../../hooks/useDrills'
import { useRounds } from '../../hooks/useRounds'
import { useCountUp } from '../../hooks/useCountUp'
import { PencilUnderline } from '../layout/MobileTabBar'
import '../../pages/dashboard/dashboard.css'
import '../../pages/rounds/rounds.css'

type RoundRow = Database['public']['Tables']['rounds']['Row']

/** One scored hole: its number, the score and the tee-resolved par. */
export interface ScoredHole {
  number: number
  score: number
  par: number
}

const SG_ROWS = [
  { key: 'sg_off_tee', label: 'Off the tee' },
  { key: 'sg_approach', label: 'Approach' },
  { key: 'sg_around_green', label: 'Around the green' },
  { key: 'sg_putting', label: 'Putting' },
] as const

const NEG = '#A33A2A'
const INK35 = 'rgba(28,33,28,.35)'
const sg = (n: number | null | undefined) => (n == null ? '—' : formatSG(n))

// Whether this round's totals were already seen this session: useCountUp
// stores the same key once it has counted (#1721).
const seenThisSession = (key: string) => {
  try {
    return sessionStorage.getItem(key) === '1'
  } catch {
    return true
  }
}

// Round totals, flat on the paper as on the phone (#611 §19.7): the score at
// hero size with to-par beside it and SG on the right, one line on the best
// and worst holes, then the four SG categories as diverging bars.
// The end of a round moves (#1721), once per round a session, with the Home
// dashboard's pieces: the score and SG count up, the bars grow from the zero
// tick 60 ms apart with their figures fading in after, then the pencil
// underlines the hole that cost the most. Reduced motion: all there, the block
// fades in over 120 ms.
export function RoundTotals({
  round,
  course,
  scored,
  holeCount,
  handicap,
}: {
  round: RoundRow
  /** For the sign-off: "Signed for 72 at Lake Hefner North." */
  course: string
  scored: ScoredHole[]
  /** Holes in the round, for "Your best 18 yet." */
  holeCount: number
  handicap: number | null
}) {
  const { score, par } = scoredTotals(scored)
  // The same pick the phone prints (#1701).
  const bestWorst = roundBestWorst(scored)
  const onceKey = `round-${round.id}`
  const [play] = useState(() => !seenThisSession(onceKey))
  const shownScore = useCountUp(par === 0 ? null : score, { duration: 700, delay: 120, onceKey })
  const shownSG = useCountUp(round.sg_total, { duration: 700, delay: 120, onceKey })
  const values = SG_ROWS.map((r) => round[r.key])
  // A measurement, not praise (#1723): the stamp says which rounds it beat.
  const { data: list } = useRounds(500)
  const bestOf = bestRound(list ?? [], 20)
  const max = Math.max(1, ...values.map((v) => Math.abs(v ?? 0)))
  // The end of a round, once (#1705, as on the phone): its best fact.
  const beat = useFinishBeat(round.id, round.completed_at)
  const highlight = beat
    ? roundHighlight({
        personal:
          scored.length === holeCount
            ? personalBest(list ?? [], { id: round.id, courseId: round.course_id, score, length: holeCount })
            : null,
        length: holeCount,
        holes: scored,
      })
    : null

  return (
    <section
      aria-label="Round totals"
      className={`grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]${play ? ' round-totals-in' : ''}`}
      style={{ columnGap: 56, rowGap: 22 }}
    >
      <div>
        <div className="flex items-end">
          <span
            className="font-serif italic tabular"
            style={{
              fontSize: 'clamp(56px, 7vw, 76px)',
              fontWeight: 500,
              lineHeight: 0.95,
              letterSpacing: '-0.03em',
              color: par === 0 ? INK35 : '#1C211C',
            }}
          >
            {par === 0 || shownScore == null ? '—' : Math.round(shownScore)}
          </span>
          <div style={{ flex: 1, paddingLeft: 12, paddingBottom: 6 }}>
            {bestOf?.id === round.id && (
              <div style={{ marginBottom: 10 }}>
                <span className="stamp-tag">Best of your last {bestOf.of}</span>
              </div>
            )}
            {par > 0 && (
              <>
                <div className="font-serif italic tabular text-caddie-ink" style={{ fontSize: 24, fontWeight: 500, lineHeight: 1.1 }}>
                  {formatToPar(score - par)}
                </div>
                <div className="text-caddie-ink" style={{ fontSize: 13 }}>
                  to par · {par}
                </div>
              </>
            )}
          </div>
          <div className="text-right" style={{ paddingBottom: 6 }}>
            <div
              className="font-serif italic tabular"
              style={{
                fontSize: 24,
                fontWeight: 500,
                lineHeight: 1.1,
                color: round.sg_total == null ? INK35 : round.sg_total < 0 ? NEG : '#1C211C',
              }}
            >
              {sg(shownSG)}
            </div>
            <div className="text-caddie-ink" style={{ fontSize: 13, lineHeight: 1.25 }}>
              strokes gained
              {handicap != null && (
                <>
                  <br />
                  vs a {formatHandicapIndex(handicap)} handicap
                </>
              )}
            </div>
          </div>
        </div>
        {/* The signed card (#1655, as on the phone): an ink rule draws under the
            hero once the total has counted, then the sign-off. */}
        {beat && par > 0 && (
          <>
            <svg aria-hidden width="100%" height="8" viewBox="0 0 100 8" preserveAspectRatio="none" style={{ display: 'block', marginTop: 14 }}>
              <path className="round-rule" d="M0.5 4.4 Q35 3.2 70 3.8 T99.5 3.6" pathLength={1} fill="none" stroke="#1C211C" strokeWidth={1.5} />
            </svg>
            <p className="round-sign-in font-serif italic text-caddie-ink" style={{ fontSize: 19, fontWeight: 500, lineHeight: 1.3, marginTop: 8, '--at': '1000ms' } as CSSProperties}>
              {roundSignOff(score, course)}
            </p>
          </>
        )}
        {highlight && (
          <p className="round-sign-in font-serif italic text-caddie-ink" style={{ fontSize: 19, fontWeight: 500, lineHeight: 1.3, marginTop: 10, '--at': '1150ms' } as CSSProperties}>
            <span className="relative inline-block">
              {highlight.text}
              {highlight.best && (
                <svg aria-hidden className="absolute left-0" width="100%" height="8" viewBox="0 0 100 8" preserveAspectRatio="none" style={{ bottom: -7 }}>
                  <path className="round-best-line" d="M1 4.6 Q30 2.6 60 3.4 T99 3" pathLength={1} fill="none" stroke="#353430" strokeWidth={1.5} />
                </svg>
              )}
            </span>
          </p>
        )}
        {bestWorst && (
          <p className="font-serif text-caddie-ink" style={{ fontSize: 18, lineHeight: 1.5, marginTop: 18, maxWidth: 460 }}>
            <em style={{ fontWeight: 500 }}>Hole {bestWorst.best.number}</em> was your best ({formatToPar(bestWorst.best.toPar)});{' '}
            {bestWorst.worst.toPar > 0 ? (
              <>
                <span className="relative whitespace-nowrap">
                  <em style={{ fontWeight: 500 }}>hole {bestWorst.worst.number}</em>
                  {/* Drawn in once the bars have landed (~900 ms). */}
                  <span
                    className={`${play ? 'dash-pencil ' : ''}absolute left-0 right-0`}
                    style={{ bottom: '-0.15em', height: '0.32em', lineHeight: 0, animationDelay: '900ms' }}
                  >
                    <PencilUnderline width="100%" height="100%" />
                  </span>
                </span>{' '}
                cost you {strokesInWords(bestWorst.worst.toPar)}.
              </>
            ) : (
              <>nothing went over par.</>
            )}
          </p>
        )}
      </div>

      {/* One grid shared by the rows, so the figure column grows to the widest
          figure under large text (#1783) and every centre tick stays lined up. */}
      <div
        className="grid grid-cols-[136px_minmax(0,1fr)_minmax(60px,auto)] sm:grid-cols-[150px_minmax(0,1fr)_minmax(64px,auto)]"
        style={{ borderTop: '1px solid #1C211C', columnGap: 12 }}
      >
        {SG_ROWS.map((r, i) => (
          <SGBarRow key={r.key} label={r.label} value={values[i] ?? null} max={max} d={play ? i : null} />
        ))}
      </div>
    </section>
  )
}

// The end of a round is marked once per round a session, as on the phone: on
// the first view when it finished in the last ten minutes (or the link says
// ?ended=1), or when it finishes while the page is open. Later Update strokes
// gained restamp completed_at, so it was finished before.
function useFinishBeat(id: string, completedAt: string | null): boolean {
  const [params] = useSearchParams()
  const key = `signed-${id}`
  const [beat, setBeat] = useState(
    () => !seenThisSession(key) && (params.get('ended') === '1' || finishedRecently(completedAt, Date.now())),
  )
  const was = useRef(completedAt)
  useEffect(() => {
    if (was.current == null && completedAt != null && !seenThisSession(key)) setBeat(true)
    was.current = completedAt
  }, [completedAt, key])
  useEffect(() => {
    if (!beat) return
    try {
      sessionStorage.setItem(key, '1')
    } catch {
      /* private mode */
    }
  }, [beat, key])
  return beat
}

// Diverging SG bar (DESIGN.md): a hairline track with a centre tick, forest
// to the right, brick to the left, the figure in Fraunces italic at the end.
// `d`: the row's place in the grow-in stagger; null when it doesn't play.
function SGBarRow({ label, value, max, d }: { label: string; value: number | null; max: number; d: number | null }) {
  const v = value ?? 0
  const pct = Math.min(Math.abs(v) / max, 1) * 50
  return (
    <div
      className="col-span-3 grid grid-cols-subgrid items-center"
      style={{ minHeight: 46, borderBottom: '1px solid #D9D2BF', '--d': d ?? 0 } as CSSProperties}
    >
      <span className="text-caddie-ink" style={{ fontSize: 15 }}>
        {label}
      </span>
      <div className="relative" style={{ height: 10 }}>
        <div className="absolute inset-x-0" style={{ top: '50%', height: 1, background: '#D9D2BF' }} />
        <div className="absolute" style={{ left: '50%', top: -3, bottom: -3, width: 1, background: '#9F9580' }} />
        {value != null && v !== 0 && (
          <div
            className={d != null ? 'dash-bar absolute' : 'absolute'}
            style={{
              left: v > 0 ? '50%' : `${50 - pct}%`,
              width: `${pct}%`,
              top: 1,
              bottom: 1,
              background: v > 0 ? '#1F3D2C' : NEG,
              // Grows out of the zero tick: a gain rightward, a loss leftward.
              transformOrigin: v > 0 ? 'left center' : 'right center',
            }}
          />
        )}
      </div>
      <span
        className={`${d != null ? 'dash-bar-value ' : ''}font-serif italic tabular text-right`}
        style={{ fontSize: 18, fontWeight: 500, color: value == null ? INK35 : v < 0 ? NEG : '#1C211C' }}
      >
        {sg(value)}
      </span>
    </div>
  )
}

// Beside the card on desktop, under it on a phone: the focus lede and drills,
// the rest of the numbers as a divided list, then the round's actions.
export function RoundSide({
  round,
  girOf,
  totalRoundsLogged,
  children,
}: {
  round: RoundRow
  /** Played holes with GIR recorded: a blank is not a miss. */
  girOf: number
  totalRoundsLogged: number
  children: ReactNode
}) {
  const focus = pickRoundFocus(round)
  const rows: { label: string; value: ReactNode }[] = [
    { label: 'Putts', value: round.total_putts ?? '—' },
    {
      label: 'Fairways',
      value: round.fairways_total ? (
        <>
          {round.fairways_hit ?? 0} <Of n={round.fairways_total} />
        </>
      ) : (
        '—'
      ),
    },
    {
      label: 'Greens in regulation',
      value:
        round.gir != null && girOf > 0 ? (
          <>
            {round.gir} <Of n={girOf} />
          </>
        ) : (
          '—'
        ),
    },
  ]
  return (
    <aside>
      {focus && <RoundNudge focus={focus} />}
      {totalRoundsLogged >= 3 && (
        <div style={{ margin: focus ? '18px 0 28px' : '0 0 28px' }}>
          <Link to="/practice" className="key key-primary">
            Go to Practice <span className="font-serif" style={{ fontStyle: 'italic' }}>→</span>
          </Link>
        </div>
      )}
      <div style={{ borderTop: '1px solid #1C211C', marginTop: focus ? 28 : 0 }}>
        {rows.map((r) => (
          <div
            key={r.label}
            className="flex items-baseline justify-between"
            style={{ minHeight: 46, paddingTop: 12, borderBottom: '1px solid #D9D2BF' }}
          >
            <span className="text-caddie-ink" style={{ fontSize: 15 }}>
              {r.label}
            </span>
            <span className="font-serif italic tabular text-caddie-ink" style={{ fontSize: 20, fontWeight: 500 }}>
              {r.value}
            </span>
          </div>
        ))}
      </div>
      {children}
    </aside>
  )
}

function Of({ n }: { n: number }) {
  return (
    <span className="not-italic font-sans text-caddie-ink-dim" style={{ fontSize: 13 }}>
      of {n}
    </span>
  )
}

function RoundNudge({ focus }: { focus: RoundFocus }) {
  const { data: profile, isLoading: profileLoading } = useProfile()
  // Wait for the profile before fetching drills — otherwise the query fires
  // once with skillLevel undefined, then refetches when the profile resolves.
  const { data: drills, isError: drillsFailed, isPaused: drillsPaused } = useDrills(
    {
      category: focus.category,
      skillLevel: profile?.skill_level ? practiceSkillLevel(profile.skill_level) : undefined,
    },
    { enabled: !!profile },
  )
  const picks = selectNudgeDrills(drills ?? [], profile?.facilities ?? [])
  // Until the drills answer, hold the list's room unseen so what's below
  // doesn't jump down when they land (#1816). A failure, offline, or no profile to
  // fetch them with, drops it.
  const pending = profile ? !drills && !drillsFailed && !drillsPaused : profileLoading

  return (
    <div>
      <p className="font-serif italic text-caddie-ink" style={{ fontSize: 22, lineHeight: 1.3, fontWeight: 500 }}>
        {roundFocusHeadline(focus)}
      </p>
      {pending && (
        <div aria-hidden style={{ visibility: 'hidden' }}>
          <p style={{ fontSize: 14, marginTop: 8, marginBottom: 12 }}>Two drills for your next range session:</p>
          <div className="flex flex-col" style={{ gap: 12 }}>
            <span className="key" style={{ fontSize: 15 }}>Drill</span>
            <span className="key" style={{ fontSize: 15 }}>Drill</span>
          </div>
        </div>
      )}
      {picks.length > 0 && (
        <>
          <p className="text-caddie-ink" style={{ fontSize: 14, marginTop: 8, marginBottom: 12 }}>
            {picks.length === 1 ? 'One drill' : `${picks.length === 2 ? 'Two' : picks.length} drills`} for your
            next range session:
          </p>
          <div className="flex flex-col" style={{ gap: 12 }}>
            {/* No per-drill detail route exists; keys open the library on the focus's category (#1718). */}
            {picks.map((drill) => (
              <Link
                key={drill.id}
                to={`/practice/drills?category=${focus.category}`}
                className="key"
                style={{ justifyContent: 'space-between', fontWeight: 400, fontSize: 15, padding: '0 14px' }}
              >
                <span>
                  {drill.name}
                  {drill.duration_min ? (
                    <span className="text-caddie-ink-dim" style={{ fontSize: 13 }}>
                      {'  ·  '}
                      {drill.duration_min} min
                    </span>
                  ) : null}
                </span>
                <span aria-hidden style={{ fontSize: 17 }}>›</span>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
