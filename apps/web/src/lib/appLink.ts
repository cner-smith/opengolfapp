// oga.golf/app?src=<tag>: one link for flyers, cards and posts. Phones go to
// their store; anything else sees both store links. The tag rides along so
// the stores can say where installs came from (Play reads utm_* out of
// `referrer`; App Store Connect reads `ct`, and needs a `pt` provider token
// too before it counts a campaign).

export const APP_STORE_URL = 'https://apps.apple.com/us/app/oga-open-golf-app/id6785314918'
export const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=app.opengolf.oga'

export type Store = 'ios' | 'android'

/** Lowercase a-z, 0-9 and "-", at most 30 chars (Apple's `ct` cap); else no tag. */
export function cleanSource(raw: string | null | undefined): string | null {
  const s = (raw ?? '').trim().toLowerCase()
  return /^[a-z0-9-]{1,30}$/.test(s) ? s : null
}

// iPadOS 13+ Safari asks for desktop pages with a Mac user agent; touch points
// tell it apart from a real Mac.
export function phoneStore(userAgent: string, maxTouchPoints: number): Store | null {
  if (/android/i.test(userAgent)) return 'android'
  if (/iPhone|iPad|iPod/.test(userAgent)) return 'ios'
  if (/Macintosh/.test(userAgent) && maxTouchPoints > 1) return 'ios'
  return null
}

export function storeLinks(source: string | null): Record<Store, string> {
  if (!source) return { ios: APP_STORE_URL, android: PLAY_STORE_URL }
  const referrer = encodeURIComponent(`utm_source=${source}&utm_medium=app_link`)
  return {
    ios: `${APP_STORE_URL}?ct=${source}`,
    android: `${PLAY_STORE_URL}&referrer=${referrer}`,
  }
}
