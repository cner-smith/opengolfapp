// Recompute the strokes gained stamped on completed rounds (rounds.sg_* and
// hole_scores.sg_*) with the current engine — after a baseline change such as
// #632 (around-green seam) or #998 (tee lines + approach table to 600 yd), or an
// engine fix such as #1094 (OB re-tee / drop).
//
// Also repairs putt lengths the end-of-hole review saved as how far the putt
// rolled (#1092): a putt's putt_distance_ft is rewritten to start → pin only
// when it carries that bug's signature — it equals the rolled distance (start →
// next shot's start, with the review's rounding, ±1 ft) and differs from start →
// pin. Typed or imported lengths don't match and are left alone. The stored SG
// is checked against the ORIGINAL rows; the new SG is computed from the repaired
// ones.
// Mirrors the SG step of the finish flow (core finishRoundPlan): each hole's par
// as played (hole_scores.par, else the round tee's hole_tees.par, #1456; a round
// finished on holes.par before that won't reproduce and is left alone), a
// category with no valued shot stored as null (#1436; per hole #1450), the
// player's handicap (DEFAULT_HANDICAP when unset).
// Rounds don't record the handicap SG was first computed with, so the current
// profile value is used.
//
// A round is rewritten only when one of the PREVIOUS engines (loaded from git
// history, see PREVIOUS) reproduces its stored SG to the cent — proof the stored
// numbers came from this engine with this handicap, so the baseline change is
// the only difference. Prod never got the #632 recompute, so its rounds match
// the pre-#632 engine; dev's #632-recomputed rounds match pre-#998. Rounds
// without shots (scorecard-only, imported, seeded) and any other mismatch are
// reported and left alone.
//
// --current-handicap (#1541): rounds no previous engine reproduces (mostly a
// handicap that moved since, which snapped brackets can't recover) are
// recomputed outright at the player's current handicap, every hole with shots
// stamped as the finish flow would. Putt-length repairs stay proven-only.
//
// Dry run by default: prints each round whose SG would change and logs old +
// new values to docs/internal/data-repair/ (the rollback).
//
//   DOTENV_CONFIG_PATH=apps/web/.env.test.local tsx scripts/recompute-round-sg.ts [--current-handicap] [--apply]
import { execSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  DEFAULT_HANDICAP,
  holesAsPlayed,
  computeRoundSG,
  haversineYards,
  resolveCourseTee,
  roundSGPatch,
  sgCategoryColumns,
} from '@oga/core'
import type { Database } from '@oga/supabase'
import { supabase } from './crawl/client'

type HoleRow = Database['public']['Tables']['holes']['Row']
type HoleScoreRow = Database['public']['Tables']['hole_scores']['Row']
type ShotRow = Database['public']['Tables']['shots']['Row']
type CourseTeeRow = Database['public']['Tables']['course_tees']['Row']
type HoleTeeRow = Database['public']['Tables']['hole_tees']['Row']
const SG = ['sg_off_tee', 'sg_approach', 'sg_around_green', 'sg_putting'] as const

const apply = process.argv.includes('--apply')
const atCurrentHandicap = process.argv.includes('--current-handicap')
const host = new URL(process.env.SUPABASE_URL ?? '').host
const round2 = (n: number) => Math.round(n * 100) / 100
const stamp = (b: { offTee: number; approach: number; aroundGreen: number; putting: number; total: number }) => ({
  sg_off_tee: round2(b.offTee),
  sg_approach: round2(b.approach),
  sg_around_green: round2(b.aroundGreen),
  sg_putting: round2(b.putting),
  sg_total: round2(b.total),
})

// Engines stored SG may have been computed with, newest first: the commit
// before each baseline change. Each is @oga/core's src extracted from git.
const PREVIOUS = [
  { label: 'pre-#1541', rev: '2b3d6aca' },
  { label: 'pre-#1148', rev: '62efc123' },
  { label: 'pre-#1097', rev: '61c34e78' },
  { label: 'pre-#1094', rev: '484cb9b5' },
  { label: 'pre-#998', rev: 'a19a508^' },
  { label: 'pre-#632', rev: 'abb25c3^' },
]
type Engine = { label: string; computeRoundSG: typeof computeRoundSG }
async function loadEngines(): Promise<Engine[]> {
  return Promise.all(
    PREVIOUS.map(async ({ label, rev }) => {
      const dir = mkdtempSync(join(tmpdir(), 'oga-sg-'))
      execSync(`git archive ${rev} packages/core/src | tar -x -C ${dir}`)
      const mod = await import(pathToFileURL(join(dir, 'packages/core/src/sg.ts')).href)
      rmSync(dir, { recursive: true })
      return { label, computeRoundSG: mod.computeRoundSG as typeof computeRoundSG }
    }),
  )
}

type PuttFix = { id: string; old: number; next: number }

// The review rounded twice: round1 yards (inferShot), then whole feet.
const reviewFeet = (yards: number) => Math.round((Math.round(yards * 10) / 10) * 3)

function repairPutts(shots: ShotRow[], holeScores: HoleScoreRow[], holes: HoleRow[]) {
  const fixes: PuttFix[] = []
  const byId = new Map(shots.map((s) => [s.id, s]))
  for (const hs of holeScores) {
    const hole = holes.find((h) => h.id === hs.hole_id)
    const pinLat = hs.pin_lat ?? hole?.pin_lat
    const pinLng = hs.pin_lng ?? hole?.pin_lng
    if (pinLat == null || pinLng == null) continue
    const own = shots.filter((s) => s.hole_score_id === hs.id).sort((a, b) => a.shot_number - b.shot_number)
    own.forEach((s, i) => {
      const next = own[i + 1]
      if (!next || s.lie_type !== 'green' || s.club !== 'putter' || s.putt_distance_ft == null) return
      if (s.start_lat == null || s.start_lng == null || next.start_lat == null || next.start_lng == null) return
      const stored = Number(s.putt_distance_ft)
      const rolled = reviewFeet(haversineYards(s.start_lat, s.start_lng, next.start_lat, next.start_lng))
      const fromHole = reviewFeet(haversineYards(s.start_lat, s.start_lng, pinLat, pinLng))
      // Over 999 ft from the hole is corrupt coordinates, not a putt: leave the
      // row (and so the round's SG) alone rather than null its length.
      if (fromHole > 999 || Math.abs(stored - rolled) > 1 || fromHole === stored) return
      fixes.push({ id: s.id, old: stored, next: fromHole })
      byId.set(s.id, { ...s, putt_distance_ft: fromHole })
    })
  }
  return { fixes, shots: shots.map((s) => byId.get(s.id)!) }
}

async function main() {
  console.log(`target ${host} · ${apply ? 'APPLY' : 'dry run'}`)
  const engines = await loadEngines()
  const { data: rounds, error } = await supabase
    .from('rounds')
    .select('id, user_id, course_id, course_tee_id, tee_color, sg_off_tee, sg_approach, sg_around_green, sg_putting, sg_total')
    .not('completed_at', 'is', null)
    .range(0, 9999)
  if (error) throw error

  const changes: unknown[] = []
  const skipped = { noShots: 0, notReproduced: [] as unknown[], holesNotReproduced: 0 }
  let puttFixCount = 0
  for (const r of rounds ?? []) {
    const [holesRes, hsRes, profRes, teesRes] = await Promise.all([
      supabase.from('holes').select('*').eq('course_id', r.course_id),
      supabase.from('hole_scores').select('*').eq('round_id', r.id),
      supabase.from('profiles').select('handicap_index').eq('id', r.user_id).maybeSingle(),
      supabase.from('course_tees').select('*').eq('course_id', r.course_id),
    ])
    if (holesRes.error || hsRes.error || profRes.error || teesRes.error) {
      throw holesRes.error ?? hsRes.error ?? profRes.error ?? teesRes.error
    }
    const tee = resolveCourseTee((teesRes.data ?? []) as CourseTeeRow[], r.course_tee_id, r.tee_color)
    const teeRowsRes = tee
      ? await supabase.from('hole_tees').select('*').eq('course_tee_id', tee.id)
      : { data: [], error: null }
    if (teeRowsRes.error) throw teeRowsRes.error
    const holeScores = (hsRes.data ?? []) as HoleScoreRow[]
    const shotsRes = await supabase
      .from('shots')
      .select('*')
      .in('hole_score_id', holeScores.map((h) => h.id))
    if (shotsRes.error) throw shotsRes.error
    const holes = holesAsPlayed((holesRes.data ?? []) as HoleRow[], holeScores, (teeRowsRes.data ?? []) as HoleTeeRow[])
    const shots = (shotsRes.data ?? []) as ShotRow[]
    if (shots.length === 0) {
      skipped.noShots++
      continue
    }
    const input = { holes, holeScores, shots, handicap: profRes.data?.handicap_index ?? DEFAULT_HANDICAP }
    // A stored null is a category with no valued shot (#1436): the engine's 0 there.
    const matches = (b: ReturnType<typeof computeRoundSG>) => {
      const was = stamp(b.round)
      return (Object.keys(was) as (keyof typeof was)[]).every((k) => was[k] === (r[k] ?? 0))
    }
    const runs = engines.map((e) => ({ e, out: e.computeRoundSG(input) }))
    // Strict: the round's stored SG reproduces to the cent. Else, holes-only:
    // every hole with stored SG reproduces (a shot synced after the finish onto
    // a never-stamped hole moves the round total but not any stamped hole); the
    // round total then moves by the stamped holes' changes alone.
    // A stamped hole has SG in at least one category; its nulls are the engine's 0 (#1450).
    const stamped = holeScores.filter((h) => SG.some((k) => h[k] != null))
    const holesFit = (out: ReturnType<typeof computeRoundSG>) =>
      stamped.length > 0 &&
      stamped.every((h) => {
        const sg = out.perHoleScore[h.id]
        if (!sg) return false
        const { sg_total: _t, ...old } = stamp(sg)
        return SG.every((k) => Number(h[k]) === old[k])
      })
    const strict = runs.find(({ out }) => matches(out))
    const found = strict ?? runs.find(({ out }) => holesFit(out))
    if (!found && atCurrentHandicap) {
      const out = computeRoundSG(input)
      const next = roundSGPatch({ counted: out.counted, round: out.round })
      const holes = Object.entries(out.perHoleScore).flatMap(([id, sg]) => {
        const stored = holeScores.find((h) => h.id === id)
        if (!stored) return []
        const nextHole = sgCategoryColumns(sg, out.perHoleCounted[id]!)
        const was = Object.fromEntries(SG.map((k) => [k, stored[k]]))
        return SG.some((k) => stored[k] !== nextHole[k]) ? [{ id, old: was, next: nextHole }] : []
      })
      const roundChanged = (Object.keys(next) as (keyof typeof next)[]).some((k) => r[k] !== next[k])
      if (!roundChanged && holes.length === 0) continue
      console.log(`${r.id}  [current-handicap ${input.handicap}]  sg_total ${r.sg_total} → ${next.sg_total}  (${holes.length} holes)`)
      changes.push({ round: r.id, engine: 'current-handicap', handicap: input.handicap, old: r, next, holes, putts: [] })
      if (apply) {
        const u = await supabase.from('rounds').update(next).eq('id', r.id)
        if (u.error) throw u.error
        for (const h of holes) {
          const hu = await supabase.from('hole_scores').update(h.next).eq('id', h.id)
          if (hu.error) throw hu.error
        }
      }
      continue
    }
    if (!found) {
      skipped.notReproduced.push({ round: r.id, stored: r })
      continue
    }
    const before = found.out
    // Putt repairs are written only for rounds whose SG we restamp, so the two
    // never disagree; rounds left alone are reported above and keep both.
    const repaired = repairPutts(shots, holeScores, holes)
    const result = computeRoundSG({ ...input, shots: repaired.shots })
    const stampedIds = new Set(stamped.map((h) => h.id))
    const roundDelta = (key: (typeof SG)[number], field: 'offTee' | 'approach' | 'aroundGreen' | 'putting') =>
      Object.entries(result.perHoleScore)
        .filter(([id]) => stampedIds.has(id))
        .reduce((sum, [id, sg]) => sum + sg[field] - before.perHoleScore[id]![field], Number(r[key]))
    const next = roundSGPatch({
      counted: result.counted,
      round: strict
        ? result.round
        : {
            offTee: roundDelta('sg_off_tee', 'offTee'),
            approach: roundDelta('sg_approach', 'approach'),
            aroundGreen: roundDelta('sg_around_green', 'aroundGreen'),
            putting: roundDelta('sg_putting', 'putting'),
            total:
              roundDelta('sg_off_tee', 'offTee') +
              roundDelta('sg_approach', 'approach') +
              roundDelta('sg_around_green', 'aroundGreen') +
              roundDelta('sg_putting', 'putting'),
          },
    })
    const roundChanged = (Object.keys(next) as (keyof typeof next)[]).some((k) => r[k] !== next[k])
    // A hole is rewritten only when the same previous engine reproduces its stored values too.
    const holesChanged = Object.entries(result.perHoleScore).flatMap(([id, sg]) => {
      const stored = holeScores.find((h) => h.id === id)
      const prev = before.perHoleScore[id]
      if (!stored || !prev || !stampedIds.has(id)) return []
      const { sg_total: _p, ...old } = stamp(prev)
      if (SG.some((k) => (stored[k] ?? 0) !== old[k])) {
        skipped.holesNotReproduced++
        return []
      }
      const nextHole = sgCategoryColumns(sg, result.perHoleCounted[id]!)
      const was = Object.fromEntries(SG.map((k) => [k, stored[k]]))
      return SG.some((k) => stored[k] !== nextHole[k]) ? [{ id, old: was, next: nextHole }] : []
    })
    if (!roundChanged && holesChanged.length === 0 && repaired.fixes.length === 0) continue
    puttFixCount += repaired.fixes.length
    console.log(
      `${r.id}  [${found.e.label}${strict ? '' : ', holes only'}]  sg_total ${r.sg_total} → ${next.sg_total}` +
        `  (${holesChanged.length} holes, ${repaired.fixes.length} putt lengths)`,
    )
    changes.push({ round: r.id, engine: found.e.label, holesOnly: !strict, old: r, next, holes: holesChanged, putts: repaired.fixes })

    if (apply) {
      const u = await supabase.from('rounds').update(next).eq('id', r.id)
      if (u.error) throw u.error
      for (const h of holesChanged) {
        const hu = await supabase.from('hole_scores').update(h.next).eq('id', h.id)
        if (hu.error) throw hu.error
      }
      for (const f of repaired.fixes) {
        const su = await supabase.from('shots').update({ putt_distance_ft: f.next }).eq('id', f.id)
        if (su.error) throw su.error
      }
    }
  }

  mkdirSync('docs/internal/data-repair', { recursive: true })
  const log = `docs/internal/data-repair/round-sg-${host.split('.')[0]}-${Date.now()}.json`
  writeFileSync(log, JSON.stringify({ host, apply, changes, skipped }, null, 1))
  console.log(
    `\n${changes.length}/${rounds?.length ?? 0} completed rounds ${apply ? 'updated' : 'would change'}` +
      ` · ${puttFixCount} putt lengths` +
      ` · skipped: ${skipped.noShots} without shots, ${skipped.notReproduced.length} not reproduced` +
      ` (+${skipped.holesNotReproduced} holes) · log: ${log}`,
  )
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
