import type { SkillLevel } from '../constants.ts'
import type { TargetTemplate, PlayerDigest } from './types.ts'

const SKILL_FALLBACK: SkillLevel = 'developing'

/** The level a player's plan, drill targets and drill list are read at. No
 *  drill, target or baseline cell is written for a professional yet, so one
 *  practises on the competitive ones (#1824). */
export function practiceSkillLevel<S extends string>(skill: S): S | 'competitive' {
  return skill === 'professional' ? 'competitive' : skill
}

/** Resolve a drill's target to a concrete number: skill baseline -> clamp.
 *  v1 does NOT scale by dispersion — the digest exposes only per-club
 *  dispersion, with no per-category aggregate yet, so `target_template.scales_with`
 *  is carried on drills as data and consumed in Phase B once that aggregate
 *  exists. Targets stay deterministic + auditable; the model never emits one. */
export function resolveTarget(tmpl: TargetTemplate, digest: PlayerDigest): number {
  const skill = practiceSkillLevel(digest.profile.skill_level ?? SKILL_FALLBACK)
  const value = tmpl.baseline[skill] ?? tmpl.baseline[SKILL_FALLBACK] ?? tmpl.min
  return Math.max(tmpl.min, Math.min(tmpl.max, value))
}
