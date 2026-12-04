import { test, expect, type Page } from '@playwright/test'

const APP_STORE = 'https://apps.apple.com/us/app/oga-open-golf-app/id6785314918'
const PLAY = 'https://play.google.com/store/apps/details?id=app.opengolf.oga'
const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 15; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'

// Stores are never hit: every request to them is answered locally and the
// URL the page asked for is handed back.
async function storeRequest(page: Page): Promise<{ url: Promise<string> }> {
  let resolve!: (url: string) => void
  const seen = new Promise<string>((r) => (resolve = r))
  await page.route(/^https:\/\/(apps\.apple\.com|play\.google\.com)\//, async (route) => {
    resolve(route.request().url())
    await route.fulfill({ status: 200, contentType: 'text/html', body: 'store' })
  })
  return { url: seen }
}

test.describe('/app store link (signed out)', () => {
  test('a desktop stays on the page with both tagged store links', async ({ page }) => {
    await page.goto('/app?src=Flyer')
    await expect(page.getByRole('heading', { name: /OGA on your phone/i })).toBeVisible()
    await expect(page.getByRole('link', { name: /App Store/i })).toHaveAttribute('href', `${APP_STORE}?ct=flyer`)
    await expect(page.getByRole('link', { name: /Google Play/i })).toHaveAttribute(
      'href',
      `${PLAY}&referrer=utm_source%3Dflyer%26utm_medium%3Dapp_link`,
    )
    await expect(page.getByRole('link', { name: /use it on the web/i })).toHaveAttribute('href', '/')
    await expect(page).toHaveURL(/\/app\?src=Flyer$/)
  })

  test('a bad tag is dropped, not passed to the stores', async ({ page }) => {
    await page.goto('/app?src=x%26utm_source%3Devil')
    await expect(page.getByRole('link', { name: /App Store/i })).toHaveAttribute('href', APP_STORE)
    await expect(page.getByRole('link', { name: /Google Play/i })).toHaveAttribute('href', PLAY)
  })
})

test.describe('/app on an iPhone', () => {
  test.use({ userAgent: IPHONE_UA, hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
  test('goes to the App Store with the tag', async ({ page }) => {
    const store = await storeRequest(page)
    await page.goto('/app?src=card')
    expect(await store.url).toBe(`${APP_STORE}?ct=card`)
  })
})

test.describe('/app on Android', () => {
  test.use({ userAgent: ANDROID_UA, hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
  test('goes to Google Play with the tag in the referrer', async ({ page }) => {
    const store = await storeRequest(page)
    await page.goto('/app?src=email')
    expect(await store.url).toBe(`${PLAY}&referrer=utm_source%3Demail%26utm_medium%3Dapp_link`)
  })
})
