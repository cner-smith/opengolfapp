import { describe, expect, it } from 'vitest'
import { formatClubName, formatEnumLabel, formatMissLabel, formatShotCount, resultQualityWord } from '../stats-labels'

describe('formatMissLabel', () => {
  it('prints OB in capitals and other results in sentence case', () => {
    expect(['ob', 'push_right', 'fat'].map(formatMissLabel)).toEqual(['OB', 'Push right', 'Fat'])
  })
})

describe('formatEnumLabel', () => {
  it('sentence-cases a stored value', () => {
    expect(['ball_above', 'rough'].map(formatEnumLabel)).toEqual(['Ball above', 'Rough'])
  })
})

describe('formatClubName', () => {
  it('capitalises word names and leaves short codes', () => {
    expect(['driver', '7i', 'sw', '3w'].map(formatClubName)).toEqual(['Driver', '7i', 'sw', '3w'])
  })
})

describe('formatShotCount', () => {
  it('says one shot in the singular', () => {
    expect([1, 0, 13].map(formatShotCount)).toEqual(['1 shot', '0 shots', '13 shots'])
  })
})

describe('resultQualityWord', () => {
  it('says costs most only for the worst losing entry', () => {
    expect(resultQualityWord(-0.6, true)).toBe('costs most')
    expect(resultQualityWord(-0.6, false)).toBe('costs some')
    expect(resultQualityWord(-0.1, true)).toBe('about even')
    expect(resultQualityWord(0.4, false)).toBe('mostly solid')
  })
})
