import { describe, expect, it } from 'vitest'
import { GREEN_COVERAGE, greenCoverageGroups, greenDataHelpShown, type GreenCoverageRegion } from './green-coverage'

describe('greenCoverageGroups', () => {
  const r = (name: string, state: GreenCoverageRegion['state']): GreenCoverageRegion => ({ name, state })

  it('puts coming regions under Live, after the live ones, and sorts each list by name', () => {
    const g = greenCoverageGroups([
      r('Zed', 'coming'),
      r('Spain', 'open-data'),
      r('Bravo', 'live'),
      r('Ireland', 'help-wanted'),
      r('Alpha', 'coming'),
      r('France', 'open-data'),
      r('Charlie', 'live'),
    ])
    expect(g.live.map((x) => x.name)).toEqual(['Bravo', 'Charlie', 'Alpha', 'Zed'])
    expect(g.openData.map((x) => x.name)).toEqual(['France', 'Spain'])
    expect(g.helpWanted.map((x) => x.name)).toEqual(['Ireland'])
  })

  it('names a source and licence for every live, coming and open-data region', () => {
    const g = greenCoverageGroups(GREEN_COVERAGE)
    for (const x of [...g.live, ...g.openData]) {
      expect(x.source?.licence, x.name).toBeTruthy()
      expect(x.source?.url, x.name).toMatch(/^https:\/\//)
    }
  })
})

describe('greenDataHelpShown', () => {
  it('shows only when no survey covers the green', () => {
    expect(greenDataHelpShown('none', null)).toBe(true)
    expect(greenDataHelpShown('none', 'The slope survey doesn’t reach all of this outline.')).toBe(false)
    expect(greenDataHelpShown('loading', null)).toBe(false)
    expect(greenDataHelpShown('error', null)).toBe(false)
  })
})
