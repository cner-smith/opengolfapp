import { test, expect, type Page } from '@playwright/test'

// #1770: at 200% text-only zoom the "Your card" heads ran into each other
// ("HolePar ScorePuttsFwyGreen") because the columns were fixed px.
//
// Text-only zoom (Firefox's "Zoom text only") scales every font size, px ones
// included, and the root's with them; layout lengths in px stay put. Doubling
// each element's computed font size reproduces that in Chromium.
async function zoomTextOnly(page: Page) {
  await page.evaluate(() => {
    const els = [document.documentElement, ...document.querySelectorAll<HTMLElement>('body *')]
    const sizes = els.map((e) => parseFloat(getComputedStyle(e).fontSize))
    els.forEach((e, i) => e.style.setProperty('font-size', `${sizes[i] * 2}px`, 'important'))
  })
}

test('scorecard heads stay apart and aligned with the rows at 200% text', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/rounds')
  const finished = page
    .locator('main li a[href^="/rounds/"]')
    .filter({ has: page.locator('span', { hasText: /^\d+$/ }) })
    .first()
  await page.goto((await finished.getAttribute('href'))!)
  await expect(page.getByLabel('Hole 1 score')).toHaveCount(1)
  await zoomTextOnly(page)

  const m = await page.evaluate(() => {
    const box = (el: Element) => {
      const r = el.getBoundingClientRect()
      return { left: r.left, right: r.right }
    }
    const text = (el: Element) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      return box(range)
    }
    const headRow = [...document.querySelectorAll('div')].find(
      (d) => d.children.length === 7 && d.children[5].textContent?.startsWith('Green'),
    )!
    const holeRow = document.querySelector('[aria-label="Hole 1 score"]')!.closest('.grid')!
    return {
      heads: [...headRow.children].map((c) => ({ name: c.textContent, cell: box(c), text: text(c) })),
      headTracks: getComputedStyle(headRow).gridTemplateColumns,
      rowTracks: getComputedStyle(holeRow).gridTemplateColumns,
      cardRight: document.querySelector('section[aria-label="Your card"]')!.getBoundingClientRect().right,
    }
  })

  for (const h of m.heads) {
    expect(h.text.left, `${h.name} starts inside its column`).toBeGreaterThanOrEqual(h.cell.left - 0.5)
    expect(h.text.right, `${h.name} ends inside its column`).toBeLessThanOrEqual(h.cell.right + 0.5)
  }
  for (let i = 1; i < m.heads.length; i++) {
    expect(m.heads[i].text.left, `${m.heads[i].name} clears ${m.heads[i - 1].name}`).toBeGreaterThan(
      m.heads[i - 1].text.right,
    )
  }
  expect(m.rowTracks, 'rows keep the heads\' columns').toBe(m.headTracks)
  // The card scrolls inside itself rather than widening the page.
  expect(m.cardRight, 'the card stays on the screen').toBeLessThanOrEqual(390)
})

// #1783: the strokes-gained rows above the card sat on a fixed 60px figure
// column, so at 200% text the figure ('+0.5') ran off the right edge.
test('strokes-gained figures stay on the screen at 200% text', async ({ page }) => {
  // Read-only: refuse any write the page might send.
  await page.route('**/rest/v1/**', (r) =>
    ['GET', 'HEAD'].includes(r.request().method()) ? r.continue() : r.abort(),
  )
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/rounds')
  const finished = page
    .locator('main li a[href^="/rounds/"]')
    .filter({ has: page.locator('span', { hasText: /^\d+$/ }) })
    .first()
  await page.goto((await finished.getAttribute('href'))!)
  const totals = page.locator('section[aria-label="Round totals"]')
  await expect(totals.getByText('Putting', { exact: true })).toHaveCount(1)
  await zoomTextOnly(page)

  const rows = await totals.evaluate((section) =>
    [...section.querySelectorAll('span')]
      .filter((s) => /^(Off the tee|Approach|Around the green|Putting)$/.test(s.textContent ?? ''))
      .map((label) => {
        const figure = label.parentElement!.lastElementChild!
        const range = document.createRange()
        range.selectNodeContents(figure)
        const text = range.getBoundingClientRect()
        const cell = figure.getBoundingClientRect()
        return { name: label.textContent, figure: figure.textContent, text, cell }
      }),
  )
  expect(rows).toHaveLength(4)
  for (const r of rows) {
    expect(r.text.right, `${r.name} figure ${r.figure} on screen`).toBeLessThanOrEqual(390)
    expect(r.text.left, `${r.name} figure ${r.figure} inside its column`).toBeGreaterThanOrEqual(r.cell.left - 0.5)
    expect(r.text.right, `${r.name} figure ${r.figure} inside its column`).toBeLessThanOrEqual(r.cell.right + 0.5)
  }
})
