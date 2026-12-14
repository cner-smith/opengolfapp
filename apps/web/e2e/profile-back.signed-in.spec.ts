import { test, expect } from '@playwright/test'

// #1742: on a phone, Profile's header has a way back to Home, as the app's
// does (My bag already goes back to Profile). Measures the link's box, not
// visibility; desktop keeps the sidebar and has no phone header.
test('phone Profile header goes back to Home', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/settings')
  const back = page.locator('header a', { hasText: '← Back' })
  await back.waitFor({ state: 'attached' })
  expect((await back.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
  await back.click()
  await expect(page).toHaveURL(/\/dashboard$/)
})

test('desktop has no phone header back', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/settings')
  await page.waitForSelector('header', { state: 'attached' })
  const display = await page.locator('header').first().evaluate((el) => getComputedStyle(el).display)
  expect(display).toBe('none')
})
