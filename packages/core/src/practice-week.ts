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
