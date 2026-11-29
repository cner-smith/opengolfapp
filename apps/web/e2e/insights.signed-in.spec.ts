import { test, expect } from '@playwright/test'

// Insights (#1535): Stats and Shot patterns behind one Scoring | Patterns
// switch; the old routes redirect to the matching side.
test.describe('Insights (signed in)', () => {
  test('/patterns redirects to the Patterns side', async ({ page }) => {
    await page.goto('/patterns')
    await expect(page).toHaveURL(/\/insights\?view=patterns$/)
    await expect(page.getByRole('tab', { name: 'Patterns' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('radiogroup', { name: 'Club' })).toBeVisible()
  })

  test('the switch changes side, keeps it in the URL, and hides Scoring-only controls', async ({ page }) => {
    await page.goto('/insights?view=scoring')
    // A CSS locator: once hidden, the rocker leaves the accessibility tree.
    // The header copy (a phone shows its own copy inside the Scoring side).
    const lastFive = page.locator('[role="radio"]', { hasText: /^Last 5$/ }).first()
    await expect(lastFive).toBeVisible()
    await page.getByRole('tab', { name: 'Patterns' }).click()
    await expect(page).toHaveURL(/view=patterns/)
    await expect(page.getByRole('radiogroup', { name: 'Club' })).toBeVisible()
    // Visibility, not opacity: the hidden rocker must leave the tab order.
    await expect.poll(() => lastFive.evaluate((el) => getComputedStyle(el).visibility)).toBe('hidden')
    await page.getByRole('tab', { name: 'Scoring' }).click()
    await expect(page).toHaveURL(/view=scoring/)
    await expect.poll(() => lastFive.evaluate((el) => getComputedStyle(el).visibility)).toBe('visible')
  })

  test('with no side in the URL, the last side shown opens', async ({ page }) => {
    await page.goto('/insights?view=patterns')
    await expect(page.getByRole('tab', { name: 'Patterns' })).toHaveAttribute('aria-selected', 'true')
    await page.goto('/insights')
    await expect(page.getByRole('tab', { name: 'Patterns' })).toHaveAttribute('aria-selected', 'true')
  })
})

test.describe('Phone tab bar (signed in)', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('Home · Rounds · Play · Insights · Practice; Profile stays in the menu', async ({ page }) => {
    await page.goto('/dashboard')
    const bar = page.getByRole('navigation', { name: 'Primary' })
    await expect(bar.getByRole('link', { name: 'Insights' })).toBeVisible()
    const names = await bar.getByRole('link').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
    expect(names).toHaveLength(5)
    expect(names[0]).toBe('Home')
    expect(names[1]).toBe('Rounds')
    expect(names[2]).toMatch(/^(Play a round|Resume round at .+, hole \d+)$/)
    expect(names.slice(3)).toEqual(['Insights', 'Practice'])
    await page.getByRole('button', { name: 'Open menu' }).click()
    await expect(page.getByRole('dialog', { name: 'Menu' }).getByRole('link', { name: 'Profile', exact: true })).toBeVisible()
  })
})
