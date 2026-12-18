import { test, expect } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { encodePolyline } from '@oga/core'

const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
})
const E2E_USER_ID = 'd49b00a3-0486-4c47-814f-f4d16bffed0c'

// The phone's green sheet is modal (#1904): the round under it is inert, so
// Tab and screen readers stay in the sheet, and focus comes back to the key.
// A throwaway one-hole course with a green outline and a round on it.
const PIN = { lat: 35.5, lng: -97.5 }
const D = 15 / 111_320
const DX = D / Math.cos((PIN.lat * Math.PI) / 180)
const ring = [
  { lat: PIN.lat - D, lng: PIN.lng - DX },
  { lat: PIN.lat - D, lng: PIN.lng + DX },
  { lat: PIN.lat + D, lng: PIN.lng + DX },
  { lat: PIN.lat + D, lng: PIN.lng - DX },
  { lat: PIN.lat - D, lng: PIN.lng - DX },
]

let courseId: string | null = null

test.use({ viewport: { width: 390, height: 844 } })

test.describe('Phone green sheet (signed in, mutating)', () => {
  test.afterEach(async () => {
    if (!courseId) return
    await admin.from('rounds').delete().eq('course_id', courseId)
    await admin.from('courses').delete().eq('id', courseId)
    courseId = null
  })

  test('is modal: the round behind it is out of reach until Done', async ({ page }) => {
    const { data: c, error } = await admin.from('courses').insert({ name: 'Oga E2e Green Sheet 1904' }).select('id').single()
    if (error || !c) throw error ?? new Error('no course')
    courseId = c.id
    const { data: h, error: he } = await admin
      .from('holes')
      .insert({ course_id: c.id, number: 1, par: 4, pin_lat: PIN.lat, pin_lng: PIN.lng, tee_lat: PIN.lat - 0.003, tee_lng: PIN.lng })
      .select('id')
      .single()
    if (he || !h) throw he ?? new Error('no hole')
    const { error: ge } = await admin
      .from('green_maps')
      .insert({ hole_id: h.id, outline: encodePolyline(ring), area_m2: 900, outline_source: 'osm' })
    if (ge) throw ge
    const { data: r, error: re } = await admin
      .from('rounds')
      .insert({ user_id: E2E_USER_ID, course_id: c.id, played_at: new Date().toISOString().slice(0, 10) })
      .select('id')
      .single()
    if (re || !r) throw re ?? new Error('no round')

    await page.goto(`/rounds/${r.id}?view=map`)
    const key = page.getByRole('button', { name: 'Show the green' })
    await key.click({ timeout: 15_000 })
    const sheet = page.getByRole('dialog', { name: 'Green 1' })
    await expect(sheet).toHaveAttribute('aria-modal', 'true')
    const done = sheet.getByRole('button', { name: 'Done' })
    await expect(done).toBeFocused()

    // Chromium's own accessibility tree: Playwright's role queries don't apply inert.
    const cdp = await page.context().newCDPSession(page)
    const names = async () => {
      const { nodes } = (await cdp.send('Accessibility.getFullAXTree')) as { nodes: { ignored: boolean; name?: { value?: string } }[] }
      return nodes.filter((n) => !n.ignored).map((n) => String(n.name?.value ?? ''))
    }
    const open = await names()
    expect(open).not.toContain('Show your shot pattern')
    expect(open).toContain('Done')
    // Tab from Done never reaches the round's keys.
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab')
      const label = await page.evaluate(() => {
        const a = document.activeElement
        return !a || a === document.body ? '' : a.getAttribute('aria-label') ?? a.textContent ?? ''
      })
      expect(label).not.toMatch(/Show your shot pattern|Show the green|Previous hole|Next hole/)
    }

    await done.click()
    await expect(sheet).toHaveCount(0)
    await expect(key).toBeFocused()
    expect(await names()).toContain('Show your shot pattern')
  })
})
