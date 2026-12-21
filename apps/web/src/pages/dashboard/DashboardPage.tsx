import { lazy, Suspense, useMemo, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { barScale, bestRound, formatHandicapIndex, formatSG, homeSummary, isStaleEmptyRound, nineHoleAverageLine, parseLocalDate, sgCoversPhrase, wholeRoundsPhrase } from '@oga/core'
import { useRecentRounds } from '../../hooks/useRounds'
import { useProfile } from '../../hooks/useProfile'
import { useCountUp } from '../../hooks/useCountUp'
import { PencilUnderline } from '../../components/layout/MobileTabBar'
import { RoundRow } from '../../components/rounds/RoundRow'
import { ResumeRoundBanner, useActiveRound } from './ResumeRound'
import { toUserMessage } from '../../lib/errors'
import './dashboard.css'

// Lazy-load recharts off the dashboard's first-paint chunk. Without this
// the recharts vendor bundle (~150KB gzip) ships alongside the index
// chunk on every authenticated cold start. Suspense fallback matches
// the chart's container height so layout doesn't shift on hydration.
const SGTrendChart = lazy(() =>
  import('./components/SGTrendChart').then((m) => ({ default: m.SGTrendChart })),
)

const POS = '#1F3D2C'
const NEG = '#A33A2A'

export function DashboardPage() {
  const profile = useProfile()
  const sg = useRecentRounds(40)
  const active = useActiveRound()
  const activeRound = active.data ?? null
  // Old rounds with no scored hole stay off, as on mobile Home (#1055).
  const rounds = useMemo(() => (sg.data ?? []).filter((r) => !isStaleEmptyRound(r)), [sg.data])

  const firstName = profile.data?.username?.split(/\s+/)[0] ?? null
  const handicap = profile.data?.handicap_index

  // The newest 20 whole rounds' summary, shared with mobile Home (#1427).
  const summary = useMemo(() => homeSummary(rounds), [rounds])
  const best = useMemo(() => bestRound(rounds, 20), [rounds])

  if (sg.isLoading) return <DashboardSkeleton />

  const { areas, totalSG, finding } = summary
  const wholeCount = summary.whole.length
  // "14 rounds and 2 nines": 9-hole rounds count, apart from 18s (#1926).
  const covers = wholeRoundsPhrase(summary.whole)
  const maxAbs = barScale(summary.maxAbs)
  const avgScore = summary.avgScore ?? 0
  const trendData = summary.trend.map((t) => ({
    date: parseLocalDate(t.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    sg: t.sg,
  }))
  // The masthead counts whole rounds, as mobile does (SHL-18); the SG caption
  // only those with SG, as the bars read (#1933).
  const subtitle = [
    // No full rounds: the empty card says it (#1937).
    wholeCount === 0 ? null : `Last ${covers}`,
    handicap != null ? `Handicap ${formatHandicapIndex(handicap)}` : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const recent = rounds.filter((r) => r.id !== activeRound?.id).slice(0, 5)

  return (
    <div
      className="flex flex-col lg:grid lg:items-start"
      style={{ gridTemplateColumns: 'minmax(0, 2fr) minmax(300px, 1fr)', columnGap: 'clamp(40px, 5vw, 64px)' }}
    >
      {/* Story column on lg; on phone both columns dissolve (`contents`) and
          the blocks take mobile Home's order. */}
      <div className="contents lg:flex lg:flex-col">
        <Block order={1} i={0}>
          <Masthead greeting={firstName} subtitle={subtitle} />
        </Block>
        {/* With no full rounds the card below says so once (#1937). */}
        <Block order={2} i={1}>
          {finding && <Lede text={finding} />}
        </Block>
        <Block order={5} i={3}>
          {/* A failed fetch with nothing to show is not "no rounds" (#1389). */}
          {sg.isError && !sg.data ? (
            <LoadError error={sg.error} />
          ) : wholeCount === 0 ? (
            <EmptyState hasRounds={rounds.length > 0} />
          ) : (
            <section style={{ marginBottom: 36 }}>
              <SectionHead i={3} title="Strokes gained" caption={`Per 18 holes, ${sgCoversPhrase(summary.whole)}.`} />
              <div className="flex flex-col" style={{ gap: 16 }}>
                {areas.map((a, d) => (
                  <SGBar key={a.key} label={a.label} value={a.value} max={maxAbs} d={d} />
                ))}
              </div>
              <h3
                className="font-serif text-caddie-ink"
                style={{ fontSize: 18, fontStyle: 'italic', fontWeight: 500, marginTop: 34, marginBottom: 6 }}
              >
                Round by round
              </h3>
              <div style={{ height: 210 }}>
                <Suspense fallback={<div className="dash-skel" style={{ height: '100%' }} />}>
                  <SGTrendChart data={trendData} />
                </Suspense>
              </div>
              <div className="text-caddie-ink-mute" style={{ fontSize: 12, marginTop: 6 }}>
                Strokes gained each round, per 18 holes, oldest to newest.
              </div>
            </section>
          )}
        </Block>
      </div>

      <div className="contents lg:flex lg:flex-col" style={{ paddingTop: 10 }}>
        <Block order={3} i={2}>
          {activeRound ? <ResumeRoundBanner round={activeRound} /> : <StartLiveRound />}
          <Link
            to="/rounds/new?mode=past"
            className="flex items-center justify-center text-caddie-accent hover:underline underline-offset-4"
            style={{ minHeight: 44, fontSize: 15, fontWeight: 700, marginBottom: 18 }}
          >
            + Log past round
          </Link>
        </Block>
        {wholeCount > 0 && (
          <Block order={4} i={2}>
            <div className="grid grid-cols-2" style={{ gap: 12, marginBottom: summary.nine ? 8 : 34 }}>
              <StatTile label="Average score" value={avgScore} format={(v) => (v > 0 ? v.toFixed(1) : '—')} />
              <StatTile
                label="Strokes gained"
                value={totalSG ?? 0}
                format={(v) => (totalSG == null ? '—' : formatSG(v))}
                color={totalSG == null ? '#1C211C' : totalSG > 0 ? POS : totalSG < 0 ? NEG : '#1C211C'}
              />
            </div>
            {/* 18-hole rounds only in the tile; the 9s' own average beside it (#1926). */}
            {summary.nine && (
              <p className="text-caddie-ink-dim" style={{ fontSize: 13, marginBottom: 34 }}>
                {nineHoleAverageLine(summary.nine)}
              </p>
            )}
          </Block>
        )}
        {recent.length > 0 && (
          <Block order={6} i={4}>
            <section style={{ marginBottom: 28 }}>
              <SectionHead
                i={4}
                title="Recent rounds"
                action={
                  <Link
                    to="/rounds"
                    className="text-caddie-ink-dim hover:text-caddie-ink underline underline-offset-4"
                    style={{ fontSize: 13 }}
                  >
                    See all
                  </Link>
                }
              />
              <ul style={{ marginTop: -6 }}>
                {recent.map((r, idx) => (
                  <li key={r.id} className="flex" style={{ borderTop: idx === 0 ? 'none' : '1px solid #D9D2BF' }}>
                    <RoundRow round={r} bestOf={r.id === best?.id ? best.of : undefined} />
                  </li>
                ))}
              </ul>
            </section>
          </Block>
        )}
      </div>
    </div>
  )
}

// One entrance-animated block. `order` = its place in the phone column.
function Block({ order, i, children }: { order: number; i: number; children: ReactNode }) {
  return (
    <div className="dash-rise lg:!order-none" style={{ order, '--i': i } as CSSProperties}>
      {children}
    </div>
  )
}

function Masthead({ greeting, subtitle }: { greeting: string | null; subtitle: string }) {
  const now = new Date()
  const hour = now.getHours()
  const hello = `Good ${hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'}`
  const today = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
  return (
    <div style={{ marginBottom: 22 }}>
      <div className="text-caddie-ink-mute" style={{ fontSize: 13, marginBottom: 6 }}>
        {today}
      </div>
      <h1
        className="font-serif text-caddie-ink text-[32px] lg:text-[46px]"
        style={{ fontWeight: 500, fontStyle: 'italic', letterSpacing: '-0.025em', lineHeight: 1.05 }}
      >
        {greeting ? `${hello}, ${greeting}.` : `${hello}.`}
      </h1>
      <div className="text-caddie-ink-dim" style={{ fontSize: 15, marginTop: 10 }}>
        {subtitle}
      </div>
    </div>
  )
}

// The coach's line, the screen's hero. When a part of the game costs strokes,
// the pencil underlines that figure, drawn in after the page settles.
function Lede({ text }: { text: string }) {
  const m = /^(.*? costs you )(\d+(?:\.\d+)? strokes a round)(.*)$/.exec(text)
  return (
    <p
      className="font-serif text-caddie-ink text-[20px] lg:text-[31px] lg:[text-wrap:balance]"
      style={{ fontStyle: 'italic', fontWeight: 500, lineHeight: 1.28, letterSpacing: '-0.012em', maxWidth: 660, marginBottom: 26 }}
    >
      {m ? (
        <>
          {m[1]}
          <span className="relative whitespace-nowrap">
            {m[2]}
            <span className="dash-pencil absolute left-0 right-0" style={{ bottom: '-0.2em', height: '0.32em', lineHeight: 0 }}>
              <PencilUnderline width="100%" height="100%" />
            </span>
          </span>
          {m[3]}
        </>
      ) : (
        text
      )}
    </p>
  )
}

function SectionHead({ title, caption, action, i }: { title: string; caption?: string; action?: ReactNode; i: number }) {
  return (
    <div style={{ marginBottom: 16 }}>
      <div className="dash-rule" style={{ '--i': i } as CSSProperties} />
      <div className="flex items-baseline justify-between" style={{ paddingTop: 12 }}>
        <h2 className="font-serif text-caddie-ink text-[22px] lg:text-[24px]" style={{ fontStyle: 'italic', fontWeight: 500, lineHeight: 1.2 }}>
          {title}
        </h2>
        {action}
      </div>
      {caption && (
        <div className="text-caddie-ink-dim" style={{ fontSize: 13, marginTop: 4 }}>
          {caption}
        </div>
      )}
    </div>
  )
}

function StartLiveRound() {
  return (
    <div style={{ marginBottom: 2 }}>
      <Link to="/rounds/new?mode=live" className="key key-primary w-full" style={{ minHeight: 54, fontSize: 16, fontWeight: 700 }}>
        Start live round
      </Link>
      <div className="text-caddie-ink-dim text-center" style={{ fontSize: 12, marginTop: 9 }}>
        Track shots in real time with GPS
      </div>
    </div>
  )
}

function StatTile({
  label,
  value,
  format,
  color = '#1C211C',
}: {
  label: string
  value: number
  format: (v: number) => string
  color?: string
}) {
  const shown = useCountUp(value, { delay: 240, onceKey: 'oga-dash-counted' })
  return (
    <div className="paper-tile" style={{ padding: '14px 16px 16px' }}>
      <div className="text-caddie-ink-dim" style={{ fontSize: 12, marginBottom: 8 }}>
        {label}
      </div>
      <div
        className="font-serif tabular"
        style={{ fontSize: 32, fontStyle: 'italic', fontWeight: 500, color, lineHeight: 1.05, letterSpacing: '-0.02em' }}
        role="img"
        aria-label={format(value)}
      >
        {format(shown)}
      </div>
    </div>
  )
}

// value null = no round in the window has this category: no bar, "—".
function SGBar({ label, value, max, d }: { label: string; value: number | null; max: number; d: number }) {
  const v = value ?? 0
  const pct = Math.min(Math.abs(v) / max, 1) * 50
  const isPositive = v > 0
  const color = v > 0 ? POS : v < 0 ? NEG : '#8A8B7E'
  return (
    <div className="flex items-center" style={{ gap: 14, '--d': d } as CSSProperties}>
      <div className="text-caddie-ink" style={{ width: 128, fontSize: 14, flexShrink: 0 }}>
        {label}
      </div>
      <div className="relative flex-1" style={{ height: 10 }}>
        <div className="absolute inset-x-0" style={{ top: '50%', height: 1, backgroundColor: '#D9D2BF' }} />
        <div className="absolute" style={{ left: '50%', top: -2, bottom: -2, width: 1, backgroundColor: '#9F9580' }} />
        <div
          className="dash-bar absolute"
          style={{
            left: isPositive ? '50%' : `${50 - pct}%`,
            top: 1,
            bottom: 1,
            width: `${pct}%`,
            backgroundColor: color,
            transformOrigin: isPositive ? 'left center' : 'right center',
          }}
        />
      </div>
      <div
        className="dash-bar-value font-serif tabular text-right"
        style={{ width: 58, fontSize: 18, fontStyle: 'italic', fontWeight: 500, color }}
      >
        {value == null ? '—' : formatSG(value)}
      </div>
    </div>
  )
}

// A fetch that never reached the server (supabase-js passes the browser's
// "Failed to fetch" / "NetworkError" / Safari's "Load failed" through).
function isNetworkFailure(error: unknown): boolean {
  const msg = (error as { message?: unknown } | null)?.message
  return !navigator.onLine || (typeof msg === 'string' && /failed to fetch|networkerror|load failed/i.test(msg))
}

// Offline: mobile Home's no-signal card, in the same words. Any other error
// says so plainly rather than blaming the connection.
function LoadError({ error }: { error: unknown }) {
  const offline = isNetworkFailure(error)
  return (
    <div role="status" className="paper-tile" style={{ padding: '24px 22px', marginBottom: 28 }}>
      <div className="font-serif text-caddie-ink" style={{ fontSize: 24, fontStyle: 'italic', fontWeight: 500 }}>
        {offline ? 'No connection.' : 'Couldn’t load your rounds.'}
      </div>
      <div className="text-caddie-ink-dim" style={{ fontSize: 15, marginTop: 8, maxWidth: 420, lineHeight: 1.45 }}>
        {offline
          ? "Your rounds and strokes gained show here once you're back online. You can still start a round."
          : `${toUserMessage(error)} Reload the page to try again.`}
      </div>
    </div>
  )
}

function EmptyState({ hasRounds }: { hasRounds: boolean }) {
  return (
    <div className="paper-tile" style={{ padding: '24px 22px', marginBottom: 28 }}>
      <div className="font-serif text-caddie-ink" style={{ fontSize: 24, fontStyle: 'italic', fontWeight: 500 }}>
        {hasRounds ? 'No full rounds yet.' : 'No rounds logged yet.'}
      </div>
      <div className="text-caddie-ink-dim" style={{ fontSize: 15, marginTop: 8, maxWidth: 420, lineHeight: 1.45 }}>
        {hasRounds
          ? 'Finish a full round to see your strokes gained.'
          : 'Log your first round, or bring your history from another app, to start tracking strokes gained.'}
      </div>
      {/* The start-round keys sit beside this card; the import is the other
          way in for a player switching apps, as on mobile (#1937). */}
      {!hasRounds && (
        <Link
          to="/rounds/import"
          className="inline-flex items-center text-caddie-accent hover:underline underline-offset-4"
          style={{ minHeight: 44, marginTop: 6, fontSize: 15, fontWeight: 700 }}
        >
          Import your history
        </Link>
      )}
    </div>
  )
}

// Paper skeleton in the final layout instead of a bare "Loading…" (SHL-20).
function DashboardSkeleton() {
  return (
    <div
      className="flex flex-col lg:grid"
      style={{ gridTemplateColumns: 'minmax(0, 2fr) minmax(300px, 1fr)', columnGap: 'clamp(40px, 5vw, 64px)', gap: 18 }}
      aria-busy="true"
      aria-label="Loading"
    >
      <div className="flex flex-col" style={{ gap: 14 }}>
        <div className="dash-skel" style={{ height: 14, width: 140 }} />
        <div className="dash-skel" style={{ height: 42, width: '70%' }} />
        <div className="dash-skel" style={{ height: 16, width: 220 }} />
        <div className="dash-skel" style={{ height: 30, width: '90%', marginTop: 12 }} />
      </div>
      <div className="flex flex-col" style={{ gap: 14 }}>
        <div className="dash-skel" style={{ height: 54 }} />
        <div className="grid grid-cols-2" style={{ gap: 12 }}>
          <div className="dash-skel" style={{ height: 84 }} />
          <div className="dash-skel" style={{ height: 84 }} />
        </div>
      </div>
    </div>
  )
}
