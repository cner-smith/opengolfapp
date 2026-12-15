import type { HomeSummaryArea } from './home-summary'
import type { StoredSession } from './practice-plan/storage'

// A practice plan's week as both Practice screens show it: each session's
// minutes planned and ticked off, the sessions finished, and the lines that
// say so.

export interface WeekSession {
  title: string
  /** Minutes planned. */
  total: number
  /** Minutes ticked off. */
  done: number
  /** Every block ticked (a session with no blocks is never complete). */
  complete: boolean
}

export interface WeekProgress {
  sessions: WeekSession[]
  totalMin: number
  doneMin: number
  doneSessions: number
  /** Every session complete (never for an empty week). */
  weekDone: boolean
}

export function weekProgress(sessions: readonly StoredSession[], completed: ReadonlySet<string>): WeekProgress {
  const rows = sessions.map((s) => {
    const blocks = s.blocks ?? []
    return {
      title: s.title,
      total: blocks.reduce((m, b) => m + b.minutes, 0),
      done: blocks.filter((b) => completed.has(b.id)).reduce((m, b) => m + b.minutes, 0),
      complete: blocks.length > 0 && blocks.every((b) => completed.has(b.id)),
    }
  })
  const doneSessions = rows.filter((r) => r.complete).length
  return {
    sessions: rows,
    totalMin: rows.reduce((m, r) => m + r.total, 0),
    doneMin: rows.reduce((m, r) => m + r.done, 0),
    doneSessions,
    weekDone: rows.length > 0 && doneSessions === rows.length,
  }
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** A plan past its last day, in the past tense: "You ran 1 of 2 sessions, 40 of 125 min." */
export function pastWeekLine(p: WeekProgress): string {
  return `You ran ${p.doneSessions} of ${plural(p.sessions.length, 'session')}, ${p.doneMin} of ${p.totalMin} min.`
}

/** The week's finish line, once every session is done. */
export function weekDoneLine(p: WeekProgress): string {
  const n = p.sessions.length
  const who = n === 1 ? 'The session is' : n === 2 ? 'Both sessions' : `All ${n} sessions`
  return `${who} done, ${plural(p.totalMin, 'minute')}. Leave a note below and next week’s plan reads it.`
}

// The rounds the plan generator digests (generate-practice-plan's
// DIGEST_ROUND_CAP); keep the two equal.
const PLAN_DIGEST_ROUNDS = 10

/** What the plan generator is doing while the player waits, step by step and
 *  true to the pipeline: the rounds it reads, the weakest part of the game
 *  against the strongest (Home's summary), then the drills. */
export function planWaitLines(sgRounds: number | null, areas: readonly HomeSummaryArea[]): string[] {
  const n = Math.min(sgRounds ?? 0, PLAN_DIGEST_ROUNDS)
  const counted = areas.filter((a) => a.value != null).sort((a, b) => a.value! - b.value!)
  const weakest = counted[0]
  const strongest = counted[counted.length - 1]
  return [
    n > 0 ? `Reading your last ${n === 1 ? 'round' : `${n} rounds`}` : 'Reading your profile answers',
    weakest && strongest && weakest !== strongest
      ? `Weighing ${weakest.label.toLowerCase()} against ${strongest.label.toLowerCase()}`
      : 'Weighing each part of your game',
    'Picking drills for where you practice',
  ]
}
