import { describe, expect, it } from 'vitest'
import { loginPathFor, safeNextPath } from './nextPath'

describe('safeNextPath', () => {
  it('keeps a same-site path', () => {
    expect(safeNextPath('/rounds/abc?view=map')).toBe('/rounds/abc?view=map')
  })
  it('refuses anything a browser reads as another site', () => {
    for (const bad of ['//evil.com', '/\\evil.com', 'https://evil.com', 'evil.com', '', null, undefined]) {
      expect(safeNextPath(bad)).toBeNull()
    }
  })
})

describe('loginPathFor', () => {
  it('carries the path back', () => {
    expect(loginPathFor('/rounds/abc')).toBe('/login?next=%2Frounds%2Fabc')
  })
})
