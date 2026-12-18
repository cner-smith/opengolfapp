import { test, expect, type Page } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'

const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
})
const E2E_USER_ID = 'd49b00a3-0486-4c47-814f-f4d16bffed0c'
const COURSE = 'Oga E2e Scores Only Nine 1922'

let courseId: string | null = null

// A whole 9 on a 9-hole course, scores only: no shots, so no strokes gained.
async function logScoresOnlyRound() {
  const { data: c, error } = await admin
    .from('courses')
    .insert({ name: COURSE, approved_at: new Date().toISOString() })
    .select('id')
    .single()
  if (error || !c) throw error ?? new Error('no course')
  courseId = c.id
  const { data: holes, error: he } = await admin
    .from('holes')
    .insert(Array.from({ length: 9 }, (_, i) => ({ course_id: c.id, number: i + 1, par: 4 })))
    .select('id')
  if (he || !holes) throw he ?? new Error('no holes')
  const { data: r, error: re } = await admin
    .from('rounds')
    .insert({
      user_id: E2E_USER_ID,
      course_id: c.id,
      played_at: new Date().toISOString().slice(0, 10),
      hole_count: 9,
      total_score: 45,
      completed_at: new Date().toISOString(),
    })
    .select('id')
    .single()
  if (re || !r) throw re ?? new Error('no round')
  const { error: se } = await admin.from('hole_scores').insert(holes.map((h) => ({ round_id: r.id, hole_id: h.id, score: 5 })))
  if (se) throw se
}

async function lastCount(page: Page): Promise<number> {
  await page.goto('/dashboard')
  const text = await page.getByText(/^Last \d+ rounds?/).first().textContent({ timeout: 15_000 })
  return Number(text!.match(/Last (\d+)/)![1])
}

test.describe('Dashboard counts scores-only rounds (signed in, mutating)', () => {
  test.afterEach(async () => {
    if (courseId) {
      // rounds.course_id has no cascade: drop the round (→ hole_scores) first.
      await admin.from('rounds').delete().eq('course_id', courseId)
      await admin.from('courses').delete().eq('id', courseId)
      courseId = null
    }
  })

  // #1922: the Dashboard read only rounds with strokes gained, so a round with
  // scores and no shots never reached "Last N" or the average (mobile Home did).
  test('a whole round with scores and no shots counts and shows in Recent rounds', async ({ page }) => {
    const before = await lastCount(page)
    await logScoresOnlyRound()
    expect(await lastCount(page)).toBe(Math.min(before + 1, 20))
    await expect(page.getByRole('link', { name: new RegExp(COURSE) })).toBeVisible()
  })
})
