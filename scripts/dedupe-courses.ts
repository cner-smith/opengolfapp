// Fold duplicate course rows into one (prod dedupe 2026-12-18, owner pick: soft
// merge). Plan and rules: docs/internal/dedupe-2026-12-18/plan.md.
//
// Reads every course not yet merged plus its holes, finds the same-course groups
// (@oga/core findDuplicateGroups: shared pins/tees with matching names, or the
// same name within 2 km), picks each group's keeper (rankForKeeper) and plans
// the by-number fold (planCourseMerge). Nothing reads groups.csv: the groups are
// rebuilt from the database on every run.
//
// Refused, whatever the flags: groups whose state labels differ (except
// Australian spellings / AU tiles), groups with a facility unit, groups holding
// two rows the pair test calls different courses (joined through a third row),
// a loser with a player-made tee, a loser hole with scores whose same-number
// keeper hole is a different hole (pins over 50 m apart, or a loop repeat), and
// more than MAX_CONFLICTS such holes in all. A group with player rounds or scores
// on any of its rows runs only when named with --group.
//
// Dry run by default. --apply needs --only and/or --group. It first writes every
// row the chosen groups touch (courses, holes, green_maps, hole_tees,
// hole_scores, course_tees, rounds, outlines, reports) to
// docs/internal/data-repair/<date>-dedupe-courses-<time>.jsonl, then folds each
// group in one transaction (merge_duplicate_courses, 0078).
//
//   DOTENV_CONFIG_PATH=apps/web/.env.adminprod.local tsx scripts/dedupe-courses.ts \
//     [--only=empty-stubs,stub+holed,same-holes,split-holes] [--group=G-1a2b3c4d,...] [--apply]
//
// Group ids are G- plus the keeper's first 8 id characters (a full keeper id works too).
import { appendFileSync, mkdirSync } from 'node:fs'
import {
  dedupeGroupKind,
  findDuplicateGroups,
  planCourseMerge,
  rankForKeeper,
  sameRegion,
  type DedupeCourseStats,
  type DedupeKind,
  type MergeHole,
  type MergePlan,
  type MergeTee,
} from '@oga/core'
import { supabase } from './crawl/client'

const argv = process.argv.slice(2)
const apply = argv.includes('--apply')
const listArg = (name: string) =>
  new Set(
    (argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  )
const only = listArg('only') as Set<DedupeKind>
const named = listArg('group')
const KINDS: DedupeKind[] = ['empty-stubs', 'stub+holed', 'same-holes', 'split-holes']
for (const k of only) if (!KINDS.includes(k)) throw new Error(`--only: unknown kind ${k} (${KINDS.join(', ')})`)
if (apply && !only.size && !named.size) throw new Error('--apply needs --only=<kinds> and/or --group=<ids>')
if (!process.env.SUPABASE_URL) throw new Error('SUPABASE_URL is not set (DOTENV_CONFIG_PATH?)')
const host = new URL(process.env.SUPABASE_URL).host

const PAGE = 1000
// A loser hole whose number the keeper has, at another place (or on a loop
// repeat), is dropped. One or two such strays are left behind; more means the
// rows number their holes differently (two loops, or two courses).
const MAX_CONFLICTS = 2
const CHUNK = 200

// Every row of a table, keyset-paged on id (an offset walk over ~200k holes slows down).
// `any`: the PostgREST builder's generic type isn't worth spelling out for a script.
async function allRows<T extends { id: string }>(table: string, cols: string, filter?: (q: any) => any): Promise<T[]> {
  const out: T[] = []
  let last: string | null = null
  for (;;) {
    let q = supabase.from(table).select(cols).order('id').limit(PAGE)
    if (last) q = q.gt('id', last)
    if (filter) q = filter(q)
    const { data, error } = await q
    if (error) throw new Error(`${table} read failed: ${error.message}`)
    const rows = (data ?? []) as unknown as T[]
    out.push(...rows)
    if (rows.length < PAGE) return out
    last = rows[rows.length - 1].id
  }
}

// Rows whose `col` is one of `ids`, chunked (URL length) and paged (1000-row cap).
async function rowsIn<T>(table: string, cols: string, col: string, ids: string[], order = col): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += CHUNK) {
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from(table)
        .select(cols)
        .in(col, ids.slice(i, i + CHUNK))
        .order(order)
        .range(from, from + PAGE - 1)
      if (error) throw new Error(`${table} read failed: ${error.message}`)
      out.push(...((data ?? []) as unknown as T[]))
      if ((data ?? []).length < PAGE) break
    }
  }
  return out
}

interface CourseRow {
  id: string
  name: string
  external_id: string | null
  state: string | null
  lat: number | null
  lng: number | null
  created_at: string
  facility_id: string | null
}
interface HoleRow {
  id: string
  course_id: string
  number: number
  pin_lat: number | null
  pin_lng: number | null
  tee_lat: number | null
  tee_lng: number | null
  loop_of: string | null
}
interface TeeRow {
  id: string
  course_id: string
  tee_color: string
  is_primary: boolean
  created_by: string | null
}

interface Group {
  id: string
  kind: DedupeKind
  keeper: DedupeCourseStats
  losers: DedupeCourseStats[]
  plan: MergePlan
  refused: string[]
  needsName: boolean
  holes: Map<string, MergeHole>
}

const countBy = <T>(rows: T[], key: (r: T) => string | null | undefined) => {
  const m = new Map<string, number>()
  for (const r of rows) {
    const k = key(r)
    if (k) m.set(k, (m.get(k) ?? 0) + 1)
  }
  return m
}

const source = (c: { externalId: string | null }) =>
  (c.externalId ?? '').startsWith('osm_') ? 'osm' : (c.externalId ?? '').startsWith('opengolfapi') ? 'ogapi' : c.externalId ? 'other' : 'manual'
const label = (c: DedupeCourseStats) =>
  `"${c.name}" [${source(c)} ${c.state ?? '-'} ${c.holes}h ${c.grids}g${c.rounds ? ` ${c.rounds}r` : ''}${c.holeScores ? ` ${c.holeScores}hs` : ''}] ${c.id}`

async function buildGroups(): Promise<Group[]> {
  const cols = 'id, name, external_id, state, lat, lng, created_at, facility_id'
  // Before 0078 is pushed there is no merged_into column: a dry run still reads.
  const courses = await allRows<CourseRow>('courses', cols, (q) => q.is('merged_into', null)).catch(async (e: Error) => {
    if (apply || !/merged_into/.test(e.message)) throw e
    console.log('(no courses.merged_into column yet: 0078 not pushed; reading every course)')
    return allRows<CourseRow>('courses', cols)
  })
  const live = new Set(courses.map((c) => c.id))
  const holes = (
    await allRows<HoleRow>('holes', 'id, course_id, number, pin_lat, pin_lng, tee_lat, tee_lng, loop_of')
  ).filter((h) => live.has(h.course_id))
  console.log(`${courses.length} courses, ${holes.length} holes`)

  const found = findDuplicateGroups(
    courses.map((c) => ({ id: c.id, name: c.name, externalId: c.external_id, state: c.state, lat: c.lat, lng: c.lng })),
    holes
      .filter((h) => !h.loop_of)
      .map((h) => ({ courseId: h.course_id, number: h.number, pinLat: h.pin_lat, pinLng: h.pin_lng, teeLat: h.tee_lat, teeLng: h.tee_lng })),
  )
  const memberIds = [...new Set(found.flatMap((g) => g.members))]
  const members = new Set(memberIds)
  const memberHoles = holes.filter((h) => members.has(h.course_id))
  const scores = await allRows<{ id: string; hole_id: string }>('hole_scores', 'id, hole_id')
  const rounds = await allRows<{ id: string; course_id: string }>('rounds', 'id, course_id')
  const outlines = await rowsIn<{ hole_id: string }>('player_green_outlines', 'hole_id', 'hole_id', memberHoles.map((h) => h.id))
  const greens = await rowsIn<{ hole_id: string; grid_lng0: number | null }>(
    'green_maps',
    'hole_id, grid_lng0',
    'hole_id',
    memberHoles.map((h) => h.id),
  )
  const tees = await rowsIn<TeeRow>('course_tees', 'id, course_id, tee_color, is_primary, created_by', 'course_id', memberIds, 'id')

  const scoresByHole = countBy(scores, (s) => s.hole_id)
  const greenHoles = new Set(greens.map((g) => g.hole_id))
  const holeCourse = new Map(memberHoles.map((h) => [h.id, h.course_id]))
  const roundsBy = countBy(rounds, (r) => r.course_id)
  const holesBy = countBy(memberHoles, (h) => h.course_id)
  const gridsBy = countBy(greens.filter((g) => g.grid_lng0 != null), (g) => holeCourse.get(g.hole_id))
  const outlinesBy = countBy(outlines, (o) => holeCourse.get(o.hole_id))
  const scoresBy = countBy(scores, (s) => holeCourse.get(s.hole_id))
  const userTeesBy = countBy(tees.filter((t) => t.created_by), (t) => t.course_id)
  const byId = new Map(courses.map((c) => [c.id, c]))
  const stats = (id: string): DedupeCourseStats => {
    const c = byId.get(id)!
    return {
      id,
      name: c.name,
      externalId: c.external_id,
      state: c.state,
      lat: c.lat,
      lng: c.lng,
      createdAt: c.created_at,
      facilityId: c.facility_id,
      holes: holesBy.get(id) ?? 0,
      rounds: roundsBy.get(id) ?? 0,
      holeScores: scoresBy.get(id) ?? 0,
      userTees: userTeesBy.get(id) ?? 0,
      playerOutlines: outlinesBy.get(id) ?? 0,
      grids: gridsBy.get(id) ?? 0,
    }
  }

  return found.map((g) => {
    const [keeper, ...losers] = rankForKeeper(g.members.map(stats))
    const ids = new Set(g.members)
    const holes = new Map<string, MergeHole>(
      memberHoles
        .filter((h) => ids.has(h.course_id))
        .map((h) => [
          h.id,
          {
            id: h.id,
            courseId: h.course_id,
            number: h.number,
            loopOf: h.loop_of,
            scores: scoresByHole.get(h.id) ?? 0,
            hasGreenMap: greenHoles.has(h.id),
            pinLat: h.pin_lat,
            pinLng: h.pin_lng,
          },
        ]),
    )
    const groupTees: MergeTee[] = tees
      .filter((t) => ids.has(t.course_id))
      .map((t) => ({ id: t.id, courseId: t.course_id, color: t.tee_color, isPrimary: t.is_primary }))
    const plan = planCourseMerge({ keeper: keeper.id, losers: losers.map((c) => c.id), holes: [...holes.values()], tees: groupTees })
    const refused: string[] = []
    if (!sameRegion([keeper, ...losers].map((c) => c.state))) refused.push('cross-state')
    if ([keeper, ...losers].some((c) => c.facilityId)) refused.push('facility-unit')
    if (losers.some((c) => c.userTees > 0)) refused.push('loser-has-player-tees')
    if (g.differentPairs > 0) refused.push('holds-different-courses')
    if (plan.conflicts.some((c) => c.scores > 0)) refused.push('scored-hole-number-conflict')
    if (plan.conflicts.length > MAX_CONFLICTS) refused.push('holes-disagree')
    return {
      id: `G-${keeper.id.slice(0, 8)}`,
      kind: dedupeGroupKind([keeper, ...losers], g.signals),
      keeper,
      losers,
      plan,
      refused,
      needsName: [keeper, ...losers].some((c) => c.rounds > 0 || c.holeScores > 0),
      holes,
    }
  })
}

const pinMetres = (a: MergeHole | undefined, b: MergeHole | undefined) =>
  a?.pinLat != null && a.pinLng != null && b?.pinLat != null && b.pinLng != null
    ? Math.round(111320 * Math.hypot(a.pinLat - b.pinLat, (a.pinLng - b.pinLng) * Math.cos((a.pinLat * Math.PI) / 180)))
    : null

function report(g: Group, selected: boolean) {
  const p = g.plan
  const scored = p.remapHoles.reduce((n, r) => n + (g.holes.get(r.from)?.scores ?? 0), 0)
  // The keeper's hole takes the loser's pin (and tee, yardage) where it has none (0078).
  const pinFills = p.remapHoles.filter((r) => g.holes.get(r.to)?.pinLat == null && g.holes.get(r.from)?.pinLat != null).length
  const tag = g.refused.length ? `REFUSED ${g.refused.join(',')}` : g.needsName && !named.has(g.id) ? 'NEEDS --group' : selected ? 'SELECTED' : 'ok'
  console.log(
    `${g.id} ${g.kind} ${tag}\n  keep ${label(g.keeper)}\n` +
      g.losers.map((c) => `  fold ${label(c)}`).join('\n') +
      `\n  holes: ${p.moveHoles.length} move, ${p.remapHoles.length} by number (${scored} scores, ${p.remapHoles.filter((r) => r.greenMap).length} green maps, ${pinFills} pins filled); ` +
      `tees: ${p.moveTees.length} move, ${p.remapTees.length} by colour; conflicts ${p.conflicts.length}`,
  )
  for (const c of p.conflicts) console.log(`    conflict hole ${c.number} ${c.reason}${c.metres != null ? ` ${c.metres} m` : ''}${c.scores ? ` ${c.scores} scores` : ''}`)
  if (g.needsName) {
    const kept = [...g.holes.values()].filter((h) => h.courseId === g.keeper.id && h.scores > 0)
    if (kept.length)
      console.log(`    keeper's ${kept.length} scored holes (${kept.reduce((n, h) => n + h.scores, 0)} scores) stay as they are`)
    for (const r of p.remapHoles) {
      const from = g.holes.get(r.from)
      const to = g.holes.get(r.to)
      if (from?.scores) console.log(`    hole ${r.number}: ${from.scores} scores -> keeper hole ${to?.number} (pins ${pinMetres(from, to) ?? '?'} m apart)`)
    }
    for (const id of p.moveHoles) {
      const h = g.holes.get(id)
      if (h?.scores) console.log(`    hole ${h.number}: ${h.scores} scores move with the hole (keeper had no hole ${h.number})`)
    }
  }
}

function isSelected(g: Group) {
  if (g.refused.length) return false
  if (named.size && !named.has(g.id) && !named.has(g.keeper.id)) return false
  if (only.size && !only.has(g.kind)) return false
  if (g.needsName && !named.has(g.id) && !named.has(g.keeper.id)) return false
  return true
}

const rpcPlan = (p: MergePlan) => ({
  keeper: p.keeper,
  losers: p.losers,
  move_holes: p.moveHoles,
  remap_holes: p.remapHoles.map((r) => ({ from: r.from, to: r.to, green_map: r.greenMap })),
  move_tees: p.moveTees.map((t) => ({ id: t.id, clear_primary: t.clearPrimary })),
  remap_tees: p.remapTees,
})

// One line per batch of groups: every row the merge can change or cascade away.
async function backup(groups: Group[], file: string) {
  for (let i = 0; i < groups.length; i += 50) {
    const batch = groups.slice(i, i + 50)
    const courseIds = batch.flatMap((g) => [g.keeper.id, ...g.losers.map((c) => c.id)])
    const loserIds = batch.flatMap((g) => g.losers.map((c) => c.id))
    const holes = await rowsIn<{ id: string; course_id: string }>('holes', '*', 'course_id', courseIds, 'id')
    const holeIds = holes.map((h) => h.id)
    const line = {
      groups: batch.map((g) => ({ id: g.id, kind: g.kind, plan: rpcPlan(g.plan) })),
      courses: await rowsIn('courses', '*', 'id', courseIds),
      holes,
      green_maps: await rowsIn('green_maps', '*', 'hole_id', holeIds),
      hole_tees: await rowsIn('hole_tees', '*', 'hole_id', holeIds, 'id'),
      hole_scores: await rowsIn('hole_scores', '*', 'hole_id', holeIds, 'id'),
      course_tees: await rowsIn('course_tees', '*', 'course_id', courseIds, 'id'),
      rounds: await rowsIn('rounds', '*', 'course_id', loserIds, 'id'),
      player_green_outlines: await rowsIn('player_green_outlines', '*', 'hole_id', holeIds),
      shared_green_outlines: await rowsIn('shared_green_outlines', '*', 'hole_id', holeIds),
      green_reports: await rowsIn('green_reports', '*', 'hole_id', holeIds),
      merged_into_losers: await rowsIn('courses', 'id, merged_into', 'merged_into', loserIds, 'id'),
    }
    appendFileSync(file, JSON.stringify(line) + '\n')
  }
}

async function main() {
  console.log(`${apply ? 'APPLY' : 'DRY RUN'} against ${host}\n`)
  const groups = (await buildGroups()).sort(
    (a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || b.losers.length - a.losers.length || a.id.localeCompare(b.id),
  )
  const chosen = groups.filter(isSelected)
  for (const g of groups) report(g, chosen.includes(g))

  console.log('\nkind          groups  rows-to-fold  refused  needs-group  holes-moved  by-number  scores  selected')
  for (const k of KINDS) {
    const gs = groups.filter((g) => g.kind === k)
    const sum = (f: (g: Group) => number) => gs.reduce((n, g) => n + f(g), 0)
    console.log(
      `${k.padEnd(13)} ${String(gs.length).padStart(6)}  ${String(sum((g) => g.losers.length)).padStart(12)}  ` +
        `${String(gs.filter((g) => g.refused.length).length).padStart(7)}  ${String(gs.filter((g) => g.needsName && !g.refused.length).length).padStart(11)}  ` +
        `${String(sum((g) => g.plan.moveHoles.length)).padStart(11)}  ${String(sum((g) => g.plan.remapHoles.length)).padStart(9)}  ` +
        `${String(sum((g) => g.plan.remapHoles.reduce((n, r) => n + (g.holes.get(r.from)?.scores ?? 0), 0))).padStart(6)}  ` +
        `${String(chosen.filter((g) => g.kind === k).length).padStart(8)}`,
    )
  }
  const reasons = countBy(groups.flatMap((g) => g.refused), (r) => r)
  console.log(`refused: ${[...reasons].map(([r, n]) => `${r} ${n}`).join(', ') || 'none'}`)
  const open = groups.filter((g) => !g.refused.length)
  console.log(
    `loser holes dropped as strays (number taken by a different keeper hole), in groups not refused: ` +
      `${open.reduce((n, g) => n + g.plan.conflicts.length, 0)} in ${open.filter((g) => g.plan.conflicts.length).length} groups`,
  )
  for (const id of named) if (!groups.some((g) => g.id === id || g.keeper.id === id)) console.log(`--group ${id}: no such group`)
  console.log(`\n${chosen.length} groups selected (${chosen.reduce((n, g) => n + g.losers.length, 0)} rows to fold)`)
  if (!apply || chosen.length === 0) return

  mkdirSync('docs/internal/data-repair', { recursive: true })
  const file = `docs/internal/data-repair/${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}-dedupe-courses.jsonl`
  await backup(chosen, file)
  console.log(`backup -> ${file}`)
  let done = 0
  let failed = 0
  for (const g of chosen) {
    const { data, error } = await supabase.rpc('merge_duplicate_courses', { p_plan: rpcPlan(g.plan) })
    if (error) {
      failed++
      console.error(`FAILED ${g.id}: ${error.message}`)
      continue
    }
    done++
    if (g.needsName || done % 100 === 0) console.log(`${g.id}: ${JSON.stringify(data)} (${done}/${chosen.length})`)
  }
  console.log(`\nmerged ${done} groups, ${failed} failed`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
