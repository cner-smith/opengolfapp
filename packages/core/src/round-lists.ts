import { wholeRoundLength, type WholeRoundInput, type WholeRoundLength } from './whole-round'
import { parseLocalDate } from './units'

// What the round lists (Home, All rounds, the web Dashboard and Rounds page)
// print besides the rows themselves.

type ListRound = WholeRoundInput & {
  id: string
  played_at: string
  total_score: number | null
}

// A whole round of `length` holes with a real score (0 = "no score yet").
// Score numbers never mix lengths (#1926): a 42 over nine holes is no best
// against an 85 over eighteen, nor part of its average.
const isWholeScored = (r: ListRound, length: WholeRoundLength = 18) =>
  (r.total_score ?? 0) > 0 && wholeRoundLength(r) === length

// The best (lowest) score among the newest `window` whole, scored rounds of
// `length` holes (passed newest first, as the lists hold them), for the "your
// best of the last N" beat (#1620, #1723, #1647). A tie goes to the newer
// round. Null under two such rounds: a best of one says nothing.
export interface BestRound {
  id: string
  playedAt: string
  score: number
  course: string | null
  /** How many whole rounds of its length it is the best of. */
  of: number
  /** It is the newest whole round of its length in the window. */
  isNewest: boolean
}

export function bestRound(
  rounds: readonly (ListRound & { courses?: { name: string | null } | null })[],
  window = 20,
  length: WholeRoundLength = 18,
): BestRound | null {
  const whole = rounds.filter((r) => isWholeScored(r, length)).slice(0, window)
  if (whole.length < 2) return null
  const best = whole.reduce((b, r) => (r.total_score! < b.total_score! ? r : b))
  return {
    id: best.id,
    playedAt: best.played_at,
    score: best.total_score!,
    course: best.courses?.name ?? null,
    of: whole.length,
    isNewest: best === whole[0],
  }
}

// Whether a whole round is the player's lowest yet (#1705): 'ever' when it
// beats every other whole round of the same length in `rounds`, else 'course'
// when it beats every other one at its course; null when it doesn't, or there
// is nothing to beat. Strictly lower: a tie is no new best. `round` itself may
// or may not be in the list (the lists load before the round ends).
export function personalBest(
  rounds: readonly (ListRound & { course_id?: string | null })[],
  round: { id: string; courseId: string | null; score: number; length: number },
): 'ever' | 'course' | null {
  const others = rounds.filter((r) => r.id !== round.id && (r.total_score ?? 0) > 0 && wholeRoundLength(r) === round.length)
  const beats = (rs: typeof others) => rs.length > 0 && rs.every((r) => round.score < r.total_score!)
  if (beats(others)) return 'ever'
  if (round.courseId && beats(others.filter((r) => r.course_id === round.courseId))) return 'course'
  return null
}

// The score-by-round chart over the lists (#1624): the newest `window` whole,
// scored 18-hole rounds (#1926), oldest first, each with the three-round
// rolling average (null for the first two), their mean, and a y axis on round
// 5s (10s past a 20-stroke spread) with a stroke of room. Null under two rounds.
export interface ScoreTrend {
  points: { id: string; date: string; score: number; avg3: number | null }[]
  average: number
  axis: { lo: number; hi: number; ticks: number[] }
}

export function scoreTrend(rounds: readonly ListRound[], window = 20): ScoreTrend | null {
  const whole = rounds.filter((r) => isWholeScored(r)).slice(0, window).reverse()
  if (whole.length < 2) return null
  const scores = whole.map((r) => r.total_score!)
  const min = Math.min(...scores)
  const max = Math.max(...scores)
  const step = max - min > 20 ? 10 : 5
  const lo = Math.floor((min - 1) / step) * step
  const hi = Math.ceil((max + 1) / step) * step
  return {
    points: whole.map((r, i) => ({
      id: r.id,
      date: r.played_at,
      score: scores[i]!,
      avg3: i < 2 ? null : (scores[i]! + scores[i - 1]! + scores[i - 2]!) / 3,
    })),
    average: scores.reduce((a, b) => a + b, 0) / scores.length,
    axis: { lo, hi, ticks: Array.from({ length: (hi - lo) / step + 1 }, (_, i) => lo + i * step) },
  }
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

// A long round list broken by month, as a scorebook would be (#1633): rounds
// stay in the order given (newest first), each month titled "November 2026"
// with its count and the average of its whole, scored 18-hole rounds, and of
// its 9-hole rounds apart (#1926); null if none.
export interface RoundMonth<T> {
  key: string
  title: string
  count: number
  average: number | null
  nineAverage: number | null
  data: T[]
}

export function roundsByMonth<T extends ListRound>(rounds: readonly T[]): RoundMonth<T>[] {
  const months: RoundMonth<T>[] = []
  for (const r of rounds) {
    const d = parseLocalDate(r.played_at)
    const key = Number.isNaN(d.getTime()) ? 'undated' : `${d.getFullYear()}-${d.getMonth()}`
    let month = months[months.length - 1]
    if (month?.key !== key) {
      month = { key, title: key === 'undated' ? 'Undated' : `${MONTHS[d.getMonth()]} ${d.getFullYear()}`, count: 0, average: null, nineAverage: null, data: [] }
      months.push(month)
    }
    month.data.push(r)
    month.count++
  }
  const average = (rs: T[], length: WholeRoundLength) => {
    const scores = rs.filter((r) => isWholeScored(r, length)).map((r) => r.total_score!)
    return scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null
  }
  for (const m of months) {
    m.average = average(m.data, 18)
    m.nineAverage = average(m.data, 9)
  }
  return months
}
