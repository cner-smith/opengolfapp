import { test, expect } from '@playwright/test'

const FORM = 'https://github.com/cner-smith/opengolfapp/issues/new?template=green-data.yml'

test.describe('/greens green data page (signed out)', () => {
  test('lists the three states and links the issue form', async ({ page }) => {
    await page.goto('/greens')
    await expect(page.getByRole('heading', { level: 1, name: /Bring green maps to your country/i })).toBeVisible()
    await expect(page).toHaveTitle('Green data · OGA')

    const live = page.getByRole('region', { name: 'Live' })
    await expect(live.getByText('United States', { exact: true })).toBeVisible()
    await expect(live.getByText('Australia: NSW, ACT, Tasmania, South Australia', { exact: true })).toBeVisible()

    const found = page.getByRole('region', { name: 'Open data found' })
    await expect(found.getByRole('link', { name: 'IGN LiDAR HD' })).toHaveAttribute('href', 'https://geoservices.ign.fr/lidarhd')
    await expect(found.getByText(/Licence Ouverte 2\.0/)).toBeVisible()

    await expect(page.getByRole('region', { name: 'Help wanted' }).getByText('Ireland', { exact: true })).toBeVisible()

    await expect(page.getByRole('link', { name: /Tell us about a source/i })).toHaveAttribute('href', FORM)
    await expect(page.getByRole('link', { name: 'golf=green' })).toHaveAttribute(
      'href',
      'https://wiki.openstreetmap.org/wiki/Tag:golf%3Dgreen',
    )
  })

  test('fits a phone with no sideways scroll', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 })
    await page.goto('/greens')
    await expect(page.getByRole('heading', { level: 1, name: /Bring green maps/i })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Help wanted' })).toBeVisible()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(0)
  })
})
