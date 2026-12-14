import { test, expect } from '@playwright/test'

// Regression guard for the #815 inline-style override: the bar carried
// `md:hidden` in its class list AND `display:'flex'` inline, and an inline
// display beats a stylesheet media query, so it rendered at every width —
// on desktop, alongside the sidebar.
//
// Asserts computed `display` rather than Playwright's visibility heuristic:
// the heuristic reported this bar as hidden at 1440px even while it was
// painting 1440x58 on screen, so it cannot tell the two versions apart.
async function tabBarDisplay(page: import('@playwright/test').Page, width: number) {
  await page.setViewportSize({ width, height: 900 })
  await page.goto('/learn')
  await page.waitForSelector('nav[aria-label="Primary"]', { state: 'attached' })
  return page.evaluate(() => {
    const el = document.querySelector('nav[aria-label="Primary"]')
    if (!el) return { display: '(absent)', width: 0 }
    return {
      display: getComputedStyle(el).display,
      width: Math.round(el.getBoundingClientRect().width),
    }
  })
}

test.describe('MobileTabBar responsive gate', () => {
  test('display:none on desktop widths', async ({ page }) => {
    const r = await tabBarDisplay(page, 1440)
    expect(r.display).toBe('none')
    expect(r.width).toBe(0)
  })

  test('display:none at the lg breakpoint itself (1024px)', async ({ page }) => {
    expect((await tabBarDisplay(page, 1024)).display).toBe('none')
  })

  // Tablets get the phone shell: the sidebar folds into the menu below 1024px.
  test('display:flex at tablet width (900px)', async ({ page }) => {
    expect((await tabBarDisplay(page, 900)).display).toBe('flex')
  })

  test('display:flex on mobile widths', async ({ page }) => {
    const r = await tabBarDisplay(page, 390)
    expect(r.display).toBe('flex')
    expect(r.width).toBeGreaterThan(300)
  })
})

// #1771: at 200% text-only zoom the labels ran edge to edge
// ("HomeRounds Play InsightsPractice"). Text-only zoom (Firefox's "Zoom text
// only") scales every font size, px ones included; doubling each element's
// computed font size reproduces it in Chromium.
test('tab labels keep a gap at 200% text zoom', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/learn')
  const nav = page.locator('nav[aria-label="Primary"]')
  await expect(nav.getByText('Practice', { exact: true })).toHaveCount(1)
  await page.evaluate(() => {
    const els = [document.documentElement, ...document.querySelectorAll<HTMLElement>('body *')]
    const sizes = els.map((e) => parseFloat(getComputedStyle(e).fontSize))
    els.forEach((e, i) => e.style.setProperty('font-size', `${sizes[i] * 2}px`, 'important'))
  })
  const labels = await nav.evaluate((el) =>
    [...el.querySelectorAll('span')]
      .filter((s) => s.children.length === 0 && /^[A-Z][a-z]+$/.test(s.textContent ?? ''))
      .map((s) => {
        const range = document.createRange()
        range.selectNodeContents(s)
        const r = range.getBoundingClientRect()
        return { name: s.textContent, left: r.left, right: r.right }
      }),
  )
  expect(labels.map((l) => l.name)).toEqual(['Home', 'Rounds', 'Play', 'Insights', 'Practice'])
  expect(labels[0].left).toBeGreaterThanOrEqual(0)
  expect(labels[4].right).toBeLessThanOrEqual(390)
  for (let i = 1; i < labels.length; i++) {
    expect(labels[i].left - labels[i - 1].right, `${labels[i - 1].name} to ${labels[i].name}`).toBeGreaterThanOrEqual(4)
  }
})
