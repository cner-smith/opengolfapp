// The owner's Monday email about green maps (#1506, owner pick 2026-11-30): what
// players did with greens this week, read-only, nothing to act on. Replaces the
// admin review queue (owner rule: no review work for the owner). The share job's
// sibling function (supabase/functions/green-weekly-summary) reads the week and
// sends this text.

export interface WeekGreen {
  course: string
  hole: number
}

export interface GreenWeekInput {
  /** "24 November": the Monday the week started. */
  weekOf: string
  /** "This green looks wrong" reports made this week (#1415). */
  reports: { green: WeekGreen; userId: string; reason: 'slopes' | 'rebuilt' }[]
  /** Greens whose slope map two players' reports hid, with a report this week. */
  hiddenByReports: WeekGreen[]
  /** Player outlines drawn or redrawn this week (#1504). */
  drawings: { green: WeekGreen; userId: string }[]
  /** Shared outlines made or changed this week (#1505). */
  shared: { green: WeekGreen; players: number }[]
  /** Greens with a flagged grid, for any reason: shown outline only. */
  outlineOnlyTotal: number
}

/** A course redrawn this many times in a week, or an account drawing this many, is worth a look. */
export const BUSY_COURSE_DRAWINGS = 3
export const BUSY_ACCOUNT_DRAWINGS = 10

const name = (g: WeekGreen) => `${g.course} ${g.hole}`
const byName = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true })
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

function tally<T>(xs: T[], key: (x: T) => string): Map<string, number> {
  const m = new Map<string, number>()
  for (const x of xs) m.set(key(x), (m.get(key(x)) ?? 0) + 1)
  return m
}

export function greenWeekSummary(i: GreenWeekInput): { subject: string; text: string } {
  const parts: string[] = []
  if (i.reports.length) parts.push(plural(i.reports.length, 'report'))
  if (i.drawings.length) parts.push(plural(i.drawings.length, 'drawing'))
  if (i.shared.length) parts.push(`${i.shared.length} shared`)
  const subject = `OGA greens, week of ${i.weekOf}: ${parts.join(', ') || 'quiet'}`

  const out: string[] = [`Green maps, week of ${i.weekOf}`, '']
  if (!parts.length) out.push('A quiet week: no reports, drawings or shares.', '')

  if (i.reports.length) {
    const slopes = i.reports.filter((r) => r.reason === 'slopes').length
    out.push(`Reports: ${i.reports.length} (${slopes} slopes, ${i.reports.length - slopes} rebuilt)`)
    const lines = tally(i.reports, (r) => `${name(r.green)}: ${r.reason}`)
    for (const l of [...lines.keys()].sort(byName)) out.push(`  ${l}${lines.get(l)! > 1 ? ` ×${lines.get(l)}` : ''}`)
    out.push('')
  }
  if (i.hiddenByReports.length) {
    out.push(`Slope maps now hidden by two reports: ${i.hiddenByReports.length}`)
    for (const g of i.hiddenByReports.map(name).sort(byName)) out.push(`  ${g}`)
    out.push('')
  }
  if (i.drawings.length) {
    out.push(`Outlines drawn: ${i.drawings.length} by ${plural(new Set(i.drawings.map((d) => d.userId)).size, 'player')}`, '')
  }
  if (i.shared.length) {
    out.push(`Shared outlines: ${i.shared.length}`)
    for (const s of [...i.shared].sort((a, b) => byName(name(a.green), name(b.green)))) out.push(`  ${name(s.green)}: ${plural(s.players, 'player')}`)
    out.push('')
  }

  const busy: string[] = []
  for (const [course, n] of [...tally(i.drawings, (d) => d.green.course)].sort((a, b) => b[1] - a[1]))
    if (n >= BUSY_COURSE_DRAWINGS) busy.push(`  ${course}: ${n} outlines drawn this week`)
  for (const [user, n] of tally(i.drawings, (d) => d.userId))
    if (n >= BUSY_ACCOUNT_DRAWINGS) busy.push(`  One account (${user.slice(0, 8)}) drew ${n} outlines`)
  if (busy.length) out.push('Worth a look:', ...busy, '')

  out.push(`${plural(i.outlineOnlyTotal, 'green')} show the outline only.`)
  return { subject, text: out.join('\n') }
}
