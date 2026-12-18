import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  barScale,
  focusAreaSG,
  formatSG,
  generateMaySendToAi,
  isAiWrittenPlan,
  homeSummary,
  insightUnderFinding,
  normalizeCategoryProse,
  parseLocalDate,
  shouldPromptPlanRefresh,
  pastWeekLine,
  planWaitLines,
  todayLocalDate,
  weekDoneLine,
  weekProgress,
} from '@oga/core'
import type { StoredBlock, StoredSession, StoredFocusArea, WeekProgress } from '@oga/core'
import {
  useDrillsByIds,
  useGeneratePlan,
  useLatestPracticePlan,
  useRoundsWithSGCount,
  useSaveFeedback,
  useUpdatePlanProgress,
} from '../../hooks/useDrills'
import { useRecentRounds } from '../../hooks/useRounds'
import { toUserMessage } from '../../lib/errors'
import { PencilUnderline } from '../../components/layout/MobileTabBar'
import {
  BLOCK_TYPE_LABEL,
  CATEGORY_LABEL,
  FACILITY_LABEL,
  ModeBar,
  ModeSwatch,
  OpenMark,
  planSessions,
  renderInstructions,
} from './drillDisplay'
import '../dashboard/dashboard.css'

// Resolved drill row from useDrillsByIds (shape mirrors getDrillsByIds' select).
type ResolvedDrill = {
  name: string
  description: string | null
  instructions: string | null
  facility: string[] | null
  source: string | null
  source_url: string | null
}

const LINE = '#D9D2BF'

// True from the render where `done` turns true here (not when it loads true)
// until it turns false: the finish moments play once, as they happen. Set in
// render so a stamp never shows settled for a frame first.
function useFresh(done: boolean): boolean {
  const [was, setWas] = useState(done)
  const [fresh, setFresh] = useState(false)
  if (was !== done) {
    setWas(done)
    setFresh(done)
  }
  return fresh
}

// `valid_until` is a date string (YYYY-MM-DD) compared to today's local date,
// so a plan stays "current" through the whole of its final day.
function formatDate(value: string | null): string {
  if (!value) return ''
  const parsed = parseLocalDate(value)
  if (Number.isNaN(parsed.getTime())) return ''
  return parsed.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function asFocusAreas(value: unknown): StoredFocusArea[] {
  return Array.isArray(value) ? (value as StoredFocusArea[]) : []
}

// Home's strokes-gained summary over the same newest 20 whole rounds (the
// Dashboard's query, so the cache is shared): the plan exists because of that
// leak, so the leak leads, and the focus areas show the same numbers.
function useSummary() {
  const sg = useRecentRounds(40)
  return useMemo(() => (sg.data ? homeSummary(sg.data) : null), [sg.data])
}

// ---------------------------------------------------------------------------
// Shared bits
// ---------------------------------------------------------------------------

function GenerateButton({ label, onGenerate, isPending }: { label: string; onGenerate: () => void; isPending: boolean }) {
  return (
    <button
      type="button"
      onClick={onGenerate}
      disabled={isPending}
      className="key key-primary"
      style={{
        fontSize: 14,
        fontWeight: 600,
        letterSpacing: '0.02em',
        whiteSpace: 'nowrap',
      }}
    >
      {isPending ? (
        'Generating…'
      ) : (
        <>
          {label}{' '}
          <span className="font-serif" style={{ fontStyle: 'italic' }}>
            →
          </span>
        </>
      )}
    </button>
  )
}

// Apple 5.1.2(i): say who gets the data before the press that sends it.
function AiDisclosure() {
  return (
    <p className="text-caddie-ink-dim" data-testid="ai-disclosure" style={{ fontSize: 12, lineHeight: '17px', marginTop: 8, maxWidth: 440 }}>
      Claude, Anthropic&rsquo;s AI, writes your plan. Generating sends it your handicap, skill, goal, how often you play,
      where you practice, strokes gained and plan note. Never your name or email.
    </p>
  )
}

// While the plan is written (10–16 s): the finding is a pencil scrawl, and the
// generator's real steps fade in under it one at a time, 1.2 s apart
// (index.css plan-wait). No progress numbers: there are none to give.
function PlanWait({ lines }: { lines: string[] }) {
  return (
    <div role="status" aria-label="Writing your plan" style={{ maxWidth: 680, marginBottom: 22 }}>
      <svg className="plan-scrawl" aria-hidden width="62%" height="22" viewBox="0 0 300 22" preserveAspectRatio="none">
        <path
          d="M2 13 C 18 4, 30 19, 46 11 S 74 5, 90 12 S 118 18, 134 10 S 160 4, 178 12 S 206 18, 222 9 S 252 5, 268 12 S 288 15, 298 10"
          fill="none"
          stroke="#353430"
          strokeWidth="1.6"
          strokeLinecap="round"
          opacity="0.55"
        />
      </svg>
      <ul style={{ marginTop: 12, display: 'grid', gap: 6 }}>
        {lines.map((line, i) => (
          <li key={line} className="plan-wait-line text-caddie-ink-dim" style={{ fontSize: 14, '--i': i } as React.CSSProperties}>
            {line}…
          </li>
        ))}
      </ul>
    </div>
  )
}

function Title({ sub }: { sub?: string }) {
  return (
    <div style={{ marginBottom: 18 }}>
      <h1 className="font-serif text-caddie-ink" style={{ fontSize: 28, fontWeight: 500, lineHeight: 1.15 }}>
        Practice
      </h1>
      {sub ? (
        <div className="text-caddie-ink-dim" style={{ fontSize: 14, marginTop: 6 }}>
          {sub}
        </div>
      ) : null}
    </div>
  )
}

function Finding({ text }: { text: string }) {
  return (
    <p
      className="font-serif text-caddie-ink"
      style={{ fontSize: 22, fontStyle: 'italic', fontWeight: 500, lineHeight: 1.3, maxWidth: 680, marginBottom: 22 }}
    >
      {text}
    </p>
  )
}

function SideHead({ children }: { children: React.ReactNode }) {
  return (
    <h2
      className="font-serif text-caddie-ink"
      style={{ fontSize: 20, fontStyle: 'italic', fontWeight: 500, lineHeight: 1.2, marginBottom: 10 }}
    >
      {children}
    </h2>
  )
}

// ---------------------------------------------------------------------------
// States
// ---------------------------------------------------------------------------

function LoadingState() {
  return (
    <div>
      <Title />
      <div style={{ height: 22, width: '60%', background: '#EBE5D6', marginBottom: 22 }} />
      <div style={{ height: 40, maxWidth: 680, background: '#EBE5D6', marginBottom: 28, borderRadius: 2 }} />
      {[0, 1].map((i) => (
        <div
          key={i}
          className="bg-caddie-surface"
          style={{ border: `1px solid ${LINE}`, borderRadius: 4, height: 220, marginBottom: 18, maxWidth: 680 }}
        />
      ))}
    </div>
  )
}

function NoPlanState({
  finding,
  onGenerate,
  isPending,
  waitLines,
  aiDisclosure,
  errorNotice,
}: {
  finding: string | null
  onGenerate: () => void
  isPending: boolean
  waitLines: string[]
  aiDisclosure: boolean
  errorNotice: React.ReactNode
}) {
  return (
    <div>
      <Title sub="No plan this week yet" />
      {isPending ? <PlanWait lines={waitLines} /> : finding ? <Finding text={finding} /> : null}
      <div
        className="bg-caddie-surface"
        style={{ border: `1px solid ${LINE}`, borderRadius: 4, padding: '28px 26px', maxWidth: 640, position: 'relative' }}
      >
        <h2 className="font-serif text-caddie-ink" style={{ fontSize: 22, fontWeight: 500, fontStyle: 'italic', lineHeight: 1.2 }}>
          A week built from your own numbers.
        </h2>
        <p className="text-caddie-ink-dim" style={{ fontSize: 15, lineHeight: 1.55, marginTop: 10, maxWidth: 520 }}>
          Sessions sized to your strokes gained and the places you practice: which drills, in what order, and why
          each one is there.
        </p>
        <div style={{ marginTop: 22, display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap' }}>
          <GenerateButton label="Generate this week's plan" onGenerate={onGenerate} isPending={isPending} />
          <Link
            to="/practice/drills"
            className="text-caddie-ink-dim hover:text-caddie-ink underline underline-offset-4"
            style={{ fontSize: 14 }}
          >
            Browse all drills
          </Link>
        </div>
        {aiDisclosure ? <AiDisclosure /> : null}
        {errorNotice}
      </div>
    </div>
  )
}

function ErrorNotice({ error }: { error: unknown }) {
  return (
    <div
      className="text-caddie-neg"
      role="alert"
      style={{
        marginTop: 18,
        marginBottom: 18,
        border: `1px solid ${LINE}`,
        borderRadius: 4,
        padding: '12px 14px',
        fontSize: 13,
        background: '#FBF8F1',
      }}
    >
      {toUserMessage(error)}
    </div>
  )
}

// ---------------------------------------------------------------------------
// The week bar: sessions done of planned and minutes done of planned. One
// segment per session, sized by its minutes, filled by the minutes ticked off.
// ---------------------------------------------------------------------------

function WeekBar({ week, past }: { week: WeekProgress; past: boolean }) {
  const { sessions: rows, totalMin, doneMin, doneSessions } = week
  const done = week.weekDone && !past
  const fresh = useFresh(done)
  if (rows.length === 0) return null
  return (
    <div style={{ maxWidth: 680, marginBottom: 30 }}>
      {done ? (
        <p
          className="prac-done-line font-serif text-caddie-ink"
          data-fresh={fresh}
          data-testid="week-sessions"
          style={{ fontSize: 18, fontStyle: 'italic', fontWeight: 500, lineHeight: 1.35, marginBottom: 10 }}
        >
          {weekDoneLine(week)}
        </p>
      ) : past ? (
        <div className="text-caddie-ink-dim" style={{ fontSize: 15, marginBottom: 8 }} data-testid="week-sessions">
          {pastWeekLine(week)}
        </div>
      ) : (
        <div className="flex items-baseline justify-between" style={{ gap: 12, marginBottom: 8, flexWrap: 'wrap' }}>
          <div className="text-caddie-ink" style={{ fontSize: 15 }} data-testid="week-sessions">
            <span className="font-serif tabular" style={{ fontSize: 22, fontWeight: 500 }}>
              {doneSessions}
            </span>{' '}
            of {rows.length} session{rows.length === 1 ? '' : 's'} done this week
          </div>
          <div className="text-caddie-ink-dim" style={{ fontSize: 13 }} data-testid="week-minutes">
            <span className="font-serif tabular text-caddie-ink" style={{ fontSize: 16 }}>
              {doneMin}
            </span>{' '}
            of {totalMin} min
          </div>
        </div>
      )}
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={totalMin}
        aria-valuenow={doneMin}
        aria-label="Minutes practised this week"
        style={{ display: 'flex', gap: 3, height: 12, opacity: past ? 0.6 : 1, position: 'relative' }}
      >
        {done ? <span aria-hidden className="prac-wipe" data-fresh={fresh} /> : null}
        {rows.map((r, i) => (
          <div key={i} style={{ flex: r.total || 1, background: '#E4DCCA', borderRadius: 1, position: 'relative', overflow: 'hidden' }}>
            <div
              className="prac-fill bg-caddie-accent"
              style={{ position: 'absolute', inset: 0, width: `${r.total ? (r.done / r.total) * 100 : 0}%` }}
            />
          </div>
        ))}
      </div>
      {rows.length > 1 ? (
        <div className="text-caddie-ink-dim" style={{ display: 'flex', gap: 3, fontSize: 12, marginTop: 6 }}>
          {rows.map((r, i) => (
            <div
              key={i}
              className={r.complete ? 'text-caddie-ink' : undefined}
              style={{ flex: r.total || 1, minWidth: 0, lineHeight: 1.3, overflowWrap: 'anywhere' }}
            >
              {r.title}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

// The box is 22 px; the button around it is 44 px, pulled back by its padding
// so the row lays out around the box alone.
function TickBox({ checked, label, onToggle }: { checked: boolean; label: string; onToggle?: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={onToggle}
      disabled={!onToggle}
      style={{ padding: 11, margin: -11, marginTop: -10, background: 'none', border: 'none', cursor: onToggle ? 'pointer' : 'default', flexShrink: 0 }}
    >
      <span
        // Re-keyed on change so the pop replays on every tick.
        key={String(checked)}
        className={checked ? 'prac-tick bg-caddie-accent text-caddie-accent-ink' : 'bg-caddie-surface'}
        style={{
          width: 22,
          height: 22,
          borderRadius: 2,
          border: checked ? '1px solid #1F3D2C' : '1px solid #9F9580',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {checked ? (
          <svg aria-hidden="true" width="13" height="13" viewBox="0 0 12 12" fill="none" style={{ display: 'block' }}>
            <path
              className="prac-check"
              d="M2.5 6.2 5 8.7 9.5 3.5"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        ) : null}
      </span>
    </button>
  )
}

function DrillRow({
  block,
  drill,
  completed,
  onToggleComplete,
}: {
  block: StoredBlock
  drill: ResolvedDrill | undefined
  completed: boolean
  onToggleComplete?: () => void
}) {
  const [open, setOpen] = useState(false)
  const drillName = drill?.name ?? 'Drill'
  const facilities = drill?.facility ?? []
  const instructions = drill?.instructions?.trim() || drill?.description?.trim() || ''
  const meta = [BLOCK_TYPE_LABEL[block.type] ?? block.type, ...facilities.map((f) => FACILITY_LABEL[f] ?? f)].join(' · ')
  const detailId = `drill-detail-${block.id}`

  return (
    <div style={{ borderTop: `1px solid ${LINE}`, padding: '14px 0' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0,1fr) auto', gap: 14, alignItems: 'start' }}>
        <TickBox checked={completed} label={`Mark "${drillName}" done`} onToggle={onToggleComplete} />
        <div style={{ minWidth: 0 }}>
          <div
            className="font-serif"
            style={{
              fontSize: 18,
              fontStyle: 'italic',
              fontWeight: 500,
              lineHeight: 1.25,
              color: completed ? '#8A8B7E' : '#1C211C',
            }}
          >
            <span className="prac-strike" data-done={completed}>
              {drillName}
            </span>
          </div>
          <div
            className="text-caddie-ink-dim"
            style={{ fontSize: 12, marginTop: 4, display: 'flex', alignItems: 'center', gap: 6 }}
          >
            <ModeSwatch type={block.type} />
            <span>
              {meta}
              {block.target != null ? ` · target ${block.target}` : ''}
            </span>
          </div>
        </div>
        <div
          className="font-serif tabular text-caddie-ink"
          style={{ fontSize: 20, fontWeight: 500, lineHeight: 1.1, textAlign: 'right', whiteSpace: 'nowrap' }}
        >
          {block.minutes}
          <span className="font-sans text-caddie-ink-dim" style={{ fontSize: 13, marginLeft: 3 }}>
            min
          </span>
        </div>
      </div>
      <div style={{ marginLeft: 36, maxWidth: 580 }}>
        {block.rationale && !completed ? (
          <p className="text-caddie-ink-dim" style={{ fontSize: 14, lineHeight: 1.5, marginTop: 6 }}>
            {block.rationale}
          </p>
        ) : null}
        {instructions ? (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls={detailId}
            className="text-caddie-ink hover:opacity-80 underline underline-offset-4"
            style={{ fontSize: 13, marginTop: 6, background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
          >
            {open ? 'Hide how to run it' : 'How to run it'} <OpenMark open={open} />
          </button>
        ) : null}
        {instructions && open ? (
          // Grows open from 0fr to 1fr, as the drill library does (index.css .drl-open).
          <div id={detailId} className="drl-open">
            <div style={{ minHeight: 0, overflow: 'hidden' }}>
              <div style={{ marginTop: 10, paddingLeft: 14, borderLeft: `2px solid ${LINE}` }}>
                {renderInstructions(instructions)}
                {drill?.source ? (
                  <div className="text-caddie-ink-dim" style={{ fontSize: 12, marginTop: 12 }}>
                    From{' '}
                    {drill.source_url ? (
                      <a href={drill.source_url} target="_blank" rel="noopener noreferrer" className="text-caddie-ink underline">
                        {drill.source}
                      </a>
                    ) : (
                      drill.source
                    )}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}

function SessionBlock({
  session,
  drillsById,
  completedIds,
  onToggleComplete,
}: {
  session: StoredSession
  drillsById: Record<string, ResolvedDrill>
  completedIds: Set<string>
  /** Absent on a past plan: its boxes show what was ticked but don't tick. */
  onToggleComplete?: (blockId: string) => void
}) {
  const blocks = [...(session.blocks ?? [])].sort((a, b) => a.order - b.order)
  const doneCount = blocks.filter((b) => b.id != null && completedIds.has(b.id)).length
  const allDone = blocks.length > 0 && doneCount === blocks.length
  const fresh = useFresh(allDone)
  return (
    <section
      className="paper-tile"
      style={{
        borderColor: allDone ? '#1F3D2C' : undefined,
        padding: '18px clamp(14px, 3vw, 20px) 6px',
        marginBottom: 18,
        transition: 'border-color 300ms ease',
      }}
    >
      <div className="flex items-start justify-between" style={{ gap: 12, marginBottom: 12 }}>
        <div>
          <h2 className="font-serif text-caddie-ink" style={{ fontSize: 22, fontWeight: 500, lineHeight: 1.2 }}>
            {session.title}
          </h2>
          {/* Done: the title is underlined by hand. */}
          {allDone ? (
            <span style={{ display: 'block', width: 56, height: 13, marginTop: 2 }}>
              <PencilUnderline width="100%" height="100%" />
            </span>
          ) : null}
        </div>
        {allDone ? (
          <span className="prac-stamp font-serif" data-fresh={fresh}>
            Done · {session.total_minutes} min
          </span>
        ) : (
          <div className="text-caddie-ink-dim" style={{ fontSize: 13, whiteSpace: 'nowrap', marginTop: 4 }}>
            {doneCount > 0 ? `${doneCount} of ${blocks.length} done` : `${session.total_minutes} min`}
          </div>
        )}
      </div>
      <div style={{ marginBottom: 14 }}>
        <ModeBar parts={blocks} />
      </div>
      {blocks.map((block, i) => (
        <DrillRow
          key={block.id ?? `${block.drill_id}-${i}`}
          block={block}
          drill={block.drill_id ? drillsById[block.drill_id] : undefined}
          completed={block.id != null && completedIds.has(block.id)}
          onToggleComplete={
            onToggleComplete
              ? () => {
                  if (block.id != null) onToggleComplete(block.id)
                }
              : undefined
          }
        />
      ))}
    </section>
  )
}

// Last week's sessions under one hairline row, closed: ticking an old plan's
// drills does nothing useful, so they are there to read, not to tick.
function PastSessions({ count, children }: { count: number; children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div style={{ maxWidth: 680, marginBottom: 18 }}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls="past-sessions"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center w-full text-left text-caddie-ink hover:opacity-80"
        style={{
          minHeight: 48,
          gap: 8,
          fontSize: 15,
          borderTop: `1px solid ${LINE}`,
          borderBottom: open ? 'none' : `1px solid ${LINE}`,
          background: 'none',
          cursor: 'pointer',
        }}
      >
        <span style={{ flex: 1 }}>Last week&rsquo;s drills ({count})</span>
        <OpenMark open={open} />
      </button>
      {open ? (
        <div id="past-sessions" className="drl-open">
          <div style={{ minHeight: 0, overflow: 'hidden' }}>
            <div style={{ paddingTop: 14 }}>{children}</div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

// ---------------------------------------------------------------------------
// The side column: why this plan, what to work on, the note for next week.
// ---------------------------------------------------------------------------

function WhyThisPlan({
  insight,
  note,
  basis,
  aiWritten,
}: {
  insight: string | null
  note: string | null
  basis: string
  aiWritten: boolean
}) {
  return (
    <section style={{ marginBottom: 28 }}>
      <SideHead>Why this plan</SideHead>
      {insight ? (
        <p className="font-serif text-caddie-ink" style={{ fontSize: 17, lineHeight: 1.45, marginBottom: 10 }}>
          {insight}
        </p>
      ) : null}
      {/* With no insight of its own, the coach's note leads, in the serif. */}
      {note ? (
        insight ? (
          <p className="text-caddie-ink-dim" style={{ fontSize: 14, lineHeight: 1.6 }}>
            {normalizeCategoryProse(note)}
          </p>
        ) : (
          <p className="font-serif text-caddie-ink" style={{ fontSize: 17, lineHeight: 1.45 }}>
            {normalizeCategoryProse(note)}
          </p>
        )
      ) : null}
      <div className="text-caddie-ink-dim" style={{ fontSize: 12, marginTop: 10 }}>
        {basis}
      </div>
      {aiWritten ? (
        <div className="text-caddie-ink-dim" data-testid="ai-written" style={{ fontSize: 12, marginTop: 4 }}>
          Claude wrote this plan from your numbers. Use your judgment.
        </div>
      ) : null}
    </section>
  )
}

// Each focus area as a diverging strokes-gained bar over the finding's window
// (DESIGN.md: hairline track, centre tick, brick left, the value in Fraunces
// italic at the end), growing from the tick 60 ms apart (index.css prac-bar).
// With no number for the area yet (a starter plan), the plan's reason says why.
function FocusAreas({ areas, summary }: { areas: StoredFocusArea[]; summary: ReturnType<typeof homeSummary> | null }) {
  if (areas.length === 0) return null
  const max = barScale(summary?.maxAbs ?? 0)
  return (
    <section style={{ marginBottom: 28 }}>
      <SideHead>What to work on</SideHead>
      {areas.map((area, i) => {
        const sg = summary ? focusAreaSG(summary.areas, area.category) : null
        const label = CATEGORY_LABEL[area.category] ?? area.category
        return (
          <div key={`${area.category}-${i}`} style={{ borderTop: `1px solid ${LINE}`, padding: '12px 0' }}>
            {sg != null ? (
              <FocusBar label={label} value={sg} max={max} d={i} />
            ) : (
              <>
                <div className="text-caddie-ink" style={{ fontSize: 15, fontWeight: 600 }}>
                  {label}
                </div>
                <p className="text-caddie-ink-dim" style={{ fontSize: 14, lineHeight: 1.5, marginTop: 3 }}>
                  {normalizeCategoryProse(area.reason)}
                </p>
              </>
            )}
            {area.article ? (
              <Link
                to={`/learn/${area.article.slug}?from=practice`}
                className="text-caddie-ink underline underline-offset-4 hover:opacity-80"
                style={{ display: 'inline-block', marginTop: 6, fontSize: 13 }}
              >
                Read: {area.article.title}
              </Link>
            ) : null}
          </div>
        )
      })}
    </section>
  )
}

function FocusBar({ label, value, max, d }: { label: string; value: number; max: number; d: number }) {
  const pct = Math.min(Math.abs(value) / max, 1) * 50
  const gain = value > 0
  const color = value > 0 ? '#1F3D2C' : value < 0 ? '#A33A2A' : '#8A8B7E'
  return (
    <div className="flex items-center" style={{ gap: 12 }} role="img" aria-label={`${label} ${formatSG(value)} strokes a round`}>
      <div className="text-caddie-ink" style={{ width: 118, fontSize: 13, flexShrink: 0, whiteSpace: 'nowrap' }}>
        {label}
      </div>
      <div className="relative flex-1" style={{ height: 10 }}>
        <div className="absolute inset-x-0" style={{ top: '50%', height: 1, backgroundColor: LINE }} />
        <div className="absolute" style={{ left: '50%', top: -2, bottom: -2, width: 1, backgroundColor: '#9F9580' }} />
        <div
          className="prac-bar absolute"
          style={
            {
              '--d': d,
              left: gain ? '50%' : `${50 - pct}%`,
              top: 1,
              bottom: 1,
              width: `${pct}%`,
              backgroundColor: color,
              transformOrigin: gain ? 'left center' : 'right center',
            } as React.CSSProperties
          }
        />
      </div>
      <div className="font-serif tabular text-right" style={{ width: 54, fontSize: 17, fontStyle: 'italic', fontWeight: 500, color }}>
        {formatSG(value)}
      </div>
    </div>
  )
}

const FEEDBACK_MAX = 500

function FeedbackSection({ planId, initial, aiReadsNote }: { planId: string; initial: string; aiReadsNote: boolean }) {
  const saveFeedback = useSaveFeedback()
  const [value, setValue] = useState(initial)
  // The last persisted value: blur saves only real edits, and "Saved" clears
  // the moment the user edits again.
  const [savedValue, setSavedValue] = useState(initial)

  const handleBlur = () => {
    const next = value.trim()
    if (next === savedValue.trim()) return
    if (next.length === 0 && savedValue.trim().length === 0) return
    saveFeedback.mutate({ planId, feedback: next }, { onSuccess: () => setSavedValue(next) })
  }

  const showSaved = !saveFeedback.isPending && value.trim() === savedValue.trim() && savedValue.trim().length > 0

  return (
    <section style={{ marginBottom: 28 }}>
      <SideHead>Before next week</SideHead>
      <p className="text-caddie-ink-dim" style={{ fontSize: 14, lineHeight: 1.5, marginBottom: 10 }}>
        One note on how the week went: what worked, what felt off. Next week's plan reads it.
        {aiReadsNote ? ' Claude reads this note too.' : ''}
      </p>
      <textarea
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={handleBlur}
        maxLength={FEEDBACK_MAX}
        rows={4}
        aria-label="Note for next week's plan"
        className="font-sans bg-caddie-surface text-caddie-ink"
        style={{
          width: '100%',
          border: `1px solid ${LINE}`,
          borderRadius: 2,
          padding: '10px 12px',
          fontSize: 14,
          lineHeight: 1.5,
          resize: 'vertical',
        }}
      />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, fontSize: 12 }}>
        <span className={saveFeedback.isError ? 'text-caddie-neg' : 'text-caddie-ink-dim'}>
          {saveFeedback.isError ? "Couldn't save. Try again." : showSaved ? 'Saved' : ''}
        </span>
        <span className="text-caddie-ink-dim tabular">
          {value.length} / {FEEDBACK_MAX}
        </span>
      </div>
    </section>
  )
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function PracticePlanPage() {
  const planQuery = useLatestPracticePlan()
  const roundsWithSG = useRoundsWithSGCount()
  const generate = useGeneratePlan()
  const summary = useSummary()
  const finding = summary?.finding ?? null

  const plan = planQuery.data
  const sessions = planSessions(plan?.drills)
  const focusAreas = asFocusAreas(plan?.focus_areas)

  // Every block's drill UUID → row in one query.
  const drillIds = sessions.flatMap((s) => s.blocks.map((b) => b.drill_id).filter((id): id is string => id !== undefined))
  const drillsByIds = useDrillsByIds(drillIds)
  const drillsById = drillsByIds.data ?? {}

  const updateProgress = useUpdatePlanProgress()
  const completedIds = new Set(plan?.completed_drill_ids ?? [])
  const week = weekProgress(sessions, completedIds)
  // Ticking the week's last drill brings the note for next week into view; a
  // plan that loads finished stays put.
  const ticked = useRef(false)
  const noteRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!week.weekDone || !ticked.current) return
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    noteRef.current?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'center' })
  }, [week.weekDone])

  // Toggle a block's completion off the current set; the optimistic hook flips
  // the cached plan immediately.
  const onToggleComplete = (blockId: string) => {
    if (!plan) return
    ticked.current = true
    const next = new Set(completedIds)
    if (next.has(blockId)) next.delete(blockId)
    else next.add(blockId)
    updateProgress.mutate({ planId: plan.id, completedDrillIds: [...next] })
  }

  const onGenerate = () => generate.mutate()
  // Generate errors and failed completion toggles (#664) share one notice.
  const errorNotice = generate.error ? (
    <ErrorNotice error={generate.error} />
  ) : updateProgress.error ? (
    <ErrorNotice error={updateProgress.error} />
  ) : null

  const mayUseAi = generateMaySendToAi(roundsWithSG.data)
  const waitLines = planWaitLines(roundsWithSG.data ?? null, summary?.areas ?? [])
  // A plan that just arrived: its sessions rise in (dashboard.css dash-rise).
  const arrived = generate.isSuccess

  if (planQuery.isLoading) return <LoadingState />

  if (!plan) {
    return (
      <NoPlanState
        finding={finding}
        onGenerate={onGenerate}
        isPending={generate.isPending}
        waitLines={waitLines}
        aiDisclosure={mayUseAi}
        errorNotice={errorNotice}
      />
    )
  }

  const today = todayLocalDate()
  const isExpired = !!plan.valid_until && plan.valid_until < today
  const isStarter = !plan.based_on_rounds
  const sub = isExpired
    ? `Last week's plan, through ${formatDate(plan.valid_until)}`
    : `Week of ${formatDate(plan.generated_at)}${plan.valid_until ? `, through ${formatDate(plan.valid_until)}` : ''}${isStarter ? ' · starter plan' : ''}`
  const basis = isStarter
    ? 'Built from your profile answers, not your rounds yet.'
    : `Built from your last ${plan.based_on_rounds} round${plan.based_on_rounds === 1 ? '' : 's'}.`

  // Generate only once the plan has expired, or (#1056) right after the
  // 2nd/3rd round when the plan hasn't seen them.
  const promptRefresh =
    roundsWithSG.data != null && shouldPromptPlanRefresh({ planRounds: plan.based_on_rounds, roundsNow: roundsWithSG.data })
  const generateLabel = promptRefresh ? 'Update your plan with your rounds' : isExpired ? "Generate this week's plan" : null

  return (
    <div>
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between" style={{ gap: 12 }}>
        <Title sub={sub} />
        {generateLabel ? (
          <div className="flex flex-col sm:items-end" style={{ maxWidth: 440, marginBottom: 18 }}>
            <GenerateButton label={generateLabel} onGenerate={onGenerate} isPending={generate.isPending} />
            {/* The 2nd/3rd-round update is always built without AI. */}
            {!promptRefresh && mayUseAi ? <AiDisclosure /> : null}
          </div>
        ) : null}
      </div>

      {generate.isPending ? (
        <PlanWait lines={waitLines} />
      ) : (
        <Finding text={finding ?? plan.ai_insight ?? 'Your practice plan'} />
      )}

      <WeekBar week={week} past={isExpired} />

      {errorNotice}

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" style={{ gap: 32 }}>
        <div>
          {isExpired ? (
            <PastSessions count={sessions.reduce((n, s) => n + (s.blocks?.length ?? 0), 0)}>
              {sessions.map((session, i) => (
                <SessionBlock key={`session-${i}`} session={session} drillsById={drillsById} completedIds={completedIds} />
              ))}
            </PastSessions>
          ) : (
            sessions.map((session, i) => (
              <div key={`${plan.id}-${i}`} className={arrived ? 'dash-rise' : undefined} style={{ '--i': i } as React.CSSProperties}>
                <SessionBlock
                  session={session}
                  drillsById={drillsById}
                  completedIds={completedIds}
                  onToggleComplete={onToggleComplete}
                />
              </div>
            ))
          )}
        </div>
        <aside>
          <WhyThisPlan
            insight={insightUnderFinding(finding, plan.ai_insight)}
            note={plan.coach_note}
            basis={basis}
            aiWritten={isAiWrittenPlan(plan.raw_model_output)}
          />
          <FocusAreas areas={focusAreas} summary={summary} />
          <div ref={noteRef}>
            {plan.id ? <FeedbackSection planId={plan.id} initial={plan.feedback ?? ''} aiReadsNote={mayUseAi} /> : null}
          </div>
          <Link to="/practice/drills" className="text-caddie-accent hover:opacity-80" style={{ fontSize: 15, fontWeight: 600 }}>
            Browse all drills{' '}
            <span className="font-serif" style={{ fontStyle: 'italic' }}>
              →
            </span>
          </Link>
        </aside>
      </div>
    </div>
  )
}
