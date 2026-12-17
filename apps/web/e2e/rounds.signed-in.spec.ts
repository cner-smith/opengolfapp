import { test, expect } from '@playwright/test'

test.describe('Rounds list (signed in)', () => {
  test('renders Rounds heading + at least one row from seed', async ({
    page,
  }) => {
    await page.goto('/rounds')
    await expect(
      page.getByRole('heading', { name: /^Rounds$/i }),
    ).toBeVisible()
    // Seed inserts 15 rounds. Asserting ≥1 covers data-rendered without
    // making the test brittle to the exact count.
    const deleteButtons = page.getByRole('button', { name: /Delete round/i })
    await expect(deleteButtons.first()).toBeVisible()
    // Dates read in sentence case, the way Home's recent rounds do; the year
    // shows only for a round from another year (#1732).
    await expect(page.locator('main li').first()).toContainText(/[A-Z][a-z]{2} \d{1,2}(?:, \d{4})?(?!\d)/)
  })

  // #1195: the list (and its "N rounds logged") used to stop at the newest 20.
  test('asks for every round, not just the newest 20', async ({ page }) => {
    const limits: number[] = []
    page.on('request', (r) => {
      const u = new URL(r.url())
      if (r.method() === 'GET' && u.pathname.endsWith('/rest/v1/rounds') && u.searchParams.has('limit')) {
        limits.push(Number(u.searchParams.get('limit')))
      }
    })
    await page.goto('/rounds')
    await expect(page.getByRole('heading', { name: /^Rounds$/i })).toBeVisible()
    await expect.poll(() => Math.max(0, ...limits)).toBeGreaterThanOrEqual(500)
  })

  test('offers Import rounds and New round', async ({ page }) => {
    await page.goto('/rounds')
    await expect(page.getByRole('link', { name: 'Import rounds' })).toHaveAttribute('href', '/rounds/import')
    await expect(page.getByRole('link', { name: /^New round/ })).toHaveAttribute('href', '/rounds/new')
  })

  // #1837: a round that won't load says so with a retry; only a real
  // not-found (PGRST116) says "Round not found."
  test.describe('round that will not load', () => {
    const missing = '00000000-0000-4000-8000-000000001837'
    const roundGet = (id: string) => (u: URL) =>
      u.pathname.endsWith('/rest/v1/rounds') && u.searchParams.get('id') === `eq.${id}`

    test('a failed load offers Try again, not "Round not found."', async ({ page }) => {
      await page.route(roundGet(missing), (route) =>
        route.fulfill({ status: 500, json: { code: 'XX000', message: 'boom', details: null, hint: null } }),
      )
      await page.goto(`/rounds/${missing}`)
      await expect(page.getByRole('alert')).toContainText('Couldn’t load this round.')
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
      await expect(page.getByText('Round not found.')).toHaveCount(0)
    })

    test('offline, the round says it could not load, not "Round not found."', async ({ page, context }) => {
      const other = '00000000-0000-4000-8000-000000001838'
      // A real not-found first, which also loads the lazy page chunk while online.
      await page.goto(`/rounds/${missing}`)
      await expect(page.getByText('Round not found.')).toBeVisible()
      await context.setOffline(true)
      await page.evaluate((id) => {
        window.history.pushState({}, '', `/rounds/${id}`)
        window.dispatchEvent(new PopStateEvent('popstate'))
      }, other)
      await expect(page.getByRole('alert')).toContainText('Couldn’t load this round.')
      await expect(page.getByText('Round not found.')).toHaveCount(0)
      // Back online, the paused fetch resumes and lands on the real answer.
      await context.setOffline(false)
      await expect(page.getByText('Round not found.')).toBeVisible()
    })
  })

  // The e2e user has rounds, so the empty list is served here.
  test('with no rounds, Rounds and Home offer Log a round and Import your history', async ({ page }) => {
    await page.route('**/rest/v1/rounds*', (route) =>
      route.request().method() === 'GET' ? route.fulfill({ json: [] }) : route.fallback(),
    )
    for (const path of ['/rounds', '/dashboard']) {
      await page.goto(path)
      await expect(page.getByText('No rounds logged yet')).toBeVisible()
      await expect(page.getByRole('link', { name: /^Log a round/ })).toHaveAttribute('href', '/rounds/new')
      await expect(page.getByRole('link', { name: 'Import your history' })).toHaveAttribute('href', '/rounds/import')
    }
  })
})

// #1230: ?view=map used to mark any round live, so the shot editor hid its
// mini-map on a finished round.
test('a finished round opened on the map keeps the shot editor mini-map', async ({ page }) => {
  // The mini-map renders only with a Mapbox token; without one the editor shows "Map unavailable".
  test.skip(!process.env.VITE_MAPBOX_TOKEN, 'needs VITE_MAPBOX_TOKEN in apps/web/.env.test.local')
  await page.goto('/rounds')
  // A row shows a score only when total_score > 0, which isFinishedRound counts as finished.
  const finished = page
    .locator('main li a[href^="/rounds/"]')
    .filter({ has: page.locator('span', { hasText: /^\d+$/ }) })
    .first()
  const href = await finished.getAttribute('href')
  await page.goto(`${href}?view=map`)
  await page.getByRole('tab', { name: 'Scorecard' }).click()
  await page.getByRole('button', { name: /^Hole 1, \d+ shots?, edit$/ }).click()
  // The paper shot editor (#1251) opens straight into shot 1, with its mini-map.
  const editor = page.locator('.fixed.inset-0.z-50')
  await expect(editor.locator('.mapboxgl-map')).toHaveCount(1, { timeout: 15_000 })
})

// #1437: Share opens the chooser; a style and a paper can be picked.
test('Share opens the card chooser and switches styles', async ({ page }) => {
  await page.goto('/rounds')
  const finished = page
    .locator('main li a[href^="/rounds/"]')
    .filter({ has: page.locator('span', { hasText: /^\d+$/ }) })
    .first()
  await page.goto((await finished.getAttribute('href'))!)
  await page.getByRole('button', { name: /^Share$/ }).click()
  const chooser = page.getByRole('dialog', { name: 'Share your card' })
  await expect(chooser.getByRole('button', { name: 'Big number', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await chooser.getByRole('button', { name: 'Par line', exact: true }).click()
  await expect(chooser.getByRole('button', { name: 'Par line', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(chooser.getByRole('img', { name: 'Par line, light' })).toHaveCount(1)
  await chooser.getByRole('radio', { name: 'Dark' }).click()
  await expect(chooser.getByRole('img', { name: 'Par line, dark' })).toHaveCount(1)
  // ← → step the styles (#1720), but not from inside the paper switch.
  await page.keyboard.press('ArrowLeft')
  await expect(chooser.getByRole('radio', { name: 'Light' })).toHaveAttribute('aria-checked', 'true')
  await expect(chooser.getByRole('button', { name: 'Par line', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await chooser.getByRole('button', { name: 'Par line', exact: true }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(chooser.getByRole('button', { name: 'Big number', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(chooser.locator('[aria-live="polite"]')).toHaveText('Big number')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await expect(chooser.getByRole('button', { name: 'Yardage book', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(chooser.getByRole('button', { name: /^(Share|Download) image$/ })).toBeEnabled({ timeout: 30_000 })
  await chooser.getByRole('button', { name: 'Cancel' }).click()
  await expect(chooser).toHaveCount(0)
})
