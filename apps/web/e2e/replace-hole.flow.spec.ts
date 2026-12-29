import { test, expect, type Page } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'

const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
})
const E2E_USER_ID = 'd49b00a3-0486-4c47-814f-f4d16bffed0c'

// Placing a hole on the map over shots that have no position (imported or
// typed in), in fewer strokes than before (#1951).
const PIN = { lat: 35.5, lng: -97.5 }
let courseId: string | null = null

async function seedHole() {
  const { data: c, error } = await admin.from('courses').insert({ name: 'Oga E2e Replace Hole 1951' }).select('id').single()
  if (error || !c) throw error ?? new Error('no course')
  courseId = c.id
  const { data: h, error: he } = await admin
    .from('holes')
    .insert({ course_id: c.id, number: 1, par: 4, pin_lat: PIN.lat, pin_lng: PIN.lng, tee_lat: PIN.lat - 0.003, tee_lng: PIN.lng })
    .select('id')
    .single()
  if (he || !h) throw he ?? new Error('no hole')
  const { data: r, error: re } = await admin
    .from('rounds')
    .insert({ user_id: E2E_USER_ID, course_id: c.id, played_at: new Date().toISOString().slice(0, 10) })
    .select('id')
    .single()
  if (re || !r) throw re ?? new Error('no round')
  const { data: hs, error: hse } = await admin
    .from('hole_scores')
    .insert({ round_id: r.id, hole_id: h.id, score: 6, putts: 2 })
    .select('id')
    .single()
  if (hse || !hs) throw hse ?? new Error('no hole score')
  return { roundId: r.id as string, holeScoreId: hs.id as string }
}

async function addSixShots(holeScoreId: string) {
  const { error } = await admin.from('shots').insert(
    [1, 2, 3, 4, 5, 6].map((n) => ({ hole_score_id: holeScoreId, user_id: E2E_USER_ID, shot_number: n, club: 'pw' })),
  )
  if (error) throw error
}

async function stored(holeScoreId: string) {
  const { data: hs } = await admin.from('hole_scores').select('score').eq('id', holeScoreId).single()
  const { data: shots } = await admin.from('shots').select('shot_number, start_lat').eq('hole_score_id', holeScoreId).order('shot_number')
  return { score: hs!.score, numbers: shots!.map((s) => s.shot_number), placed: shots!.filter((s) => s.start_lat != null).length }
}

async function openMap(page: Page, roundId: string) {
  await page.goto(`/rounds/${roundId}?view=map`)
  await expect(page.locator('canvas.mapboxgl-canvas').first()).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('Tap where you hit shot 1 from')).toBeVisible({ timeout: 15_000 })
  await page.waitForTimeout(2500)
}

// Four clicks up the middle of the map, the last on the pin side.
async function placeFourAndSave(page: Page) {
  const box = (await page.locator('canvas.mapboxgl-canvas').first().boundingBox())!
  for (const [i, dy] of [90, 30, -30, -70].entries()) {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2 + dy)
    await expect(page.getByText(`Tap where you hit shot ${i + 2} from`)).toBeVisible()
  }
  await page.getByRole('button', { name: 'Finish hole' }).click()
  await page.getByRole('button', { name: 'Save & next hole' }).click()
}

test.describe('Placing a hole again on the map (signed in, mutating)', () => {
  test.afterEach(async () => {
    if (!courseId) return
    await admin.from('rounds').delete().eq('course_id', courseId)
    await admin.from('courses').delete().eq('id', courseId)
    courseId = null
  })

  test('fewer shots and a lower score replace the old ones', async ({ page }) => {
    const { roundId, holeScoreId } = await seedHole()
    await addSixShots(holeScoreId)
    await openMap(page, roundId)
    await placeFourAndSave(page)
    await expect.poll(() => stored(holeScoreId), { timeout: 15_000 }).toEqual({ score: 4, numbers: [1, 2, 3, 4], placed: 4 })
  })

  test('shots logged elsewhere after the page opened are not wiped by a lower score', async ({ page }) => {
    const { roundId, holeScoreId } = await seedHole()
    await openMap(page, roundId)
    await addSixShots(holeScoreId)
    const refused = page.waitForResponse((r) => r.url().includes('/hole_scores') && r.request().method() === 'POST')
    await placeFourAndSave(page)
    expect((await refused).ok()).toBe(false)
    await expect(page.getByRole('button', { name: 'Save & next hole' })).toBeEnabled()
    expect(await stored(holeScoreId)).toEqual({ score: 6, numbers: [1, 2, 3, 4, 5, 6], placed: 0 })
  })
})
