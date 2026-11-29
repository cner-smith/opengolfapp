import { test, expect } from '@playwright/test'

test.describe('Stats / Strokes Gained (signed in)', () => {
  test('renders heading + segmented control', async ({ page }) => {
    // /stats opens the Scoring side of Insights (#1535).
    await page.goto('/stats')
    await expect(page).toHaveURL(/\/insights\?view=scoring$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Insights' })).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Scoring' })).toHaveAttribute('aria-selected', 'true')
    // The Last N rocker is a radio group.
    await expect(
      page.getByRole('radio', { name: /^Last 5$/i }),
    ).toBeVisible()
  })
})
