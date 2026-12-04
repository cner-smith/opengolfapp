import { describe, expect, it } from 'vitest'
import { cleanSource, phoneStore, storeLinks } from './appLink'

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
const IPAD_DESKTOP =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'
const ANDROID =
  'Mozilla/5.0 (Linux; Android 15; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
const WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

describe('cleanSource', () => {
  it('keeps a plain tag, lowercased', () => {
    expect(cleanSource('Flyer')).toBe('flyer')
    expect(cleanSource('hn-2026')).toBe('hn-2026')
  })
  it('drops anything with other characters, empty, or over 30', () => {
    expect(cleanSource('a&utm_source=x')).toBeNull()
    expect(cleanSource('two words')).toBeNull()
    expect(cleanSource('')).toBeNull()
    expect(cleanSource(null)).toBeNull()
    expect(cleanSource('a'.repeat(31))).toBeNull()
    expect(cleanSource('a'.repeat(30))).toBe('a'.repeat(30))
  })
})

describe('phoneStore', () => {
  it('sends iPhone and touch Macs (iPads) to the App Store', () => {
    expect(phoneStore(IPHONE, 5)).toBe('ios')
    expect(phoneStore(IPAD_DESKTOP, 5)).toBe('ios')
  })
  it('sends Android to Play', () => {
    expect(phoneStore(ANDROID, 5)).toBe('android')
  })
  it('leaves desktops on the page', () => {
    expect(phoneStore(WINDOWS, 0)).toBeNull()
    expect(phoneStore(IPAD_DESKTOP, 0)).toBeNull()
  })
})

describe('storeLinks', () => {
  it('tags both stores', () => {
    expect(storeLinks('flyer')).toEqual({
      ios: 'https://apps.apple.com/us/app/oga-open-golf-app/id6785314918?ct=flyer',
      android:
        'https://play.google.com/store/apps/details?id=app.opengolf.oga&referrer=utm_source%3Dflyer%26utm_medium%3Dapp_link',
    })
  })
  it('gives the plain listings with no tag', () => {
    expect(storeLinks(null)).toEqual({
      ios: 'https://apps.apple.com/us/app/oga-open-golf-app/id6785314918',
      android: 'https://play.google.com/store/apps/details?id=app.opengolf.oga',
    })
  })
})
