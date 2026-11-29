import { describe, expect, it } from 'vitest'
import { loginPathFor, safeNextPath } from './nextPath'

describe('safeNextPath', () => {
  it('keeps a same-site path', () => {
    expect(safeNextPath('/rounds/abc?view=map')).toBe('/rounds/abc?view=map')
  })
  it('refuses anything a browser reads as another site', () => {
    const bad = [
      '//evil.com', '/\\evil.com', 'https://evil.com', 'evil.com', '', null, undefined,
      // The URL parser drops tabs/newlines, so each of these is "//evil.com".
      '/\t/evil.com', '/\n/evil.com', '/\r\\evil.com', '\t//evil.com',
    ]
    for (const b of bad) expect(safeNextPath(b), JSON.stringify(b)).toBeNull()
    for (const raw of new URLSearchParams('a=/%09/evil.com&b=/%0A/evil.com&c=/%5Cevil.com').values()) {
      expect(safeNextPath(raw), JSON.stringify(raw)).toBeNull()
    }
  })
})

describe('loginPathFor', () => {
  it('carries the path back', () => {
    expect(loginPathFor('/rounds/abc')).toBe('/login?next=%2Frounds%2Fabc')
  })
})
