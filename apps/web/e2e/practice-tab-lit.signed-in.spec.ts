import { test, expect, type Page } from '@playwright/test'

// #1754: Drills and Learn belong to Practice, so the phone tab bar keeps
// Practice lit there (pencil underline + 600 label), the way the app does.
// Asserts the underline's box and the label's computed weight, not visibility.
async function practiceTab(page: Page, path: string) {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(path)
  const tab = page.locator('nav[aria-label="Primary"] a[aria-label="Practice"]')
  await tab.waitFor({ state: 'attached' })
  return tab.evaluate((el) => ({
    underline: Math.round(el.querySelector('.shell-pencil')?.getBoundingClientRect().width ?? 0),
    weight: getComputedStyle(el.querySelector('span')!).fontWeight,
  }))
}

test.describe('Practice tab lit on its child pages (phone)', () => {
  for (const path of ['/practice', '/practice/drills', '/learn', '/learn/how-to-practice']) {
    test(path, async ({ page }) => {
      const r = await practiceTab(page, path)
      expect(r.underline).toBeGreaterThan(0)
      expect(r.weight).toBe('600')
    })
  }

  test('not lit on Home', async ({ page }) => {
    const r = await practiceTab(page, '/dashboard')
    expect(r.underline).toBe(0)
    expect(r.weight).toBe('500')
  })
})
