import { test, expect } from '@playwright/test'

test.describe('Privacy page (signed out)', () => {
  test('renders policy heading', async ({ page }) => {
    await page.goto('/privacy')
    await expect(
      page.getByRole('heading', { level: 1, name: 'Privacy policy' }),
    ).toBeVisible()
    await expect(page.getByText('What we collect, and why.')).toBeVisible()
    await expect(page).toHaveTitle('Privacy policy · OGA')
  })
})
