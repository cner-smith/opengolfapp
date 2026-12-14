import { describe, expect, it } from 'vitest'
import {
  learnNeighbours,
  LEARN_SECTIONS,
  READABLE_LEARN_ARTICLES,
  findLearnArticle,
  readingTimeMinutes,
  type LearnArticle,
} from '../learn'

describe('findLearnArticle', () => {
  it('returns the article and its section for a known slug', () => {
    const found = findLearnArticle('strokes-gained')
    expect(found).not.toBeNull()
    expect(found?.article.id).toBe('strokes-gained')
    expect(found?.section.id).toBe('understanding-the-game')
  })

  it('returns null for an unknown slug', () => {
    expect(findLearnArticle('not-a-real-article')).toBeNull()
  })

  it('returns null for the empty string', () => {
    expect(findLearnArticle('')).toBeNull()
  })

  it('finds every article in every section', () => {
    for (const section of LEARN_SECTIONS) {
      for (const article of section.articles) {
        const found = findLearnArticle(article.id)
        expect(found?.section.id).toBe(section.id)
        expect(found?.article.id).toBe(article.id)
      }
    }
  })
})

describe('readingTimeMinutes', () => {
  it('returns null when words is missing (soon articles)', () => {
    const a: LearnArticle = {
      id: 'x',
      title: 't',
      description: 'd',
      status: 'soon',
    }
    expect(readingTimeMinutes(a)).toBeNull()
  })

  it('rounds up partial minutes', () => {
    const a: LearnArticle = {
      id: 'x',
      title: 't',
      description: 'd',
      status: 'published',
      words: 250,
    }
    expect(readingTimeMinutes(a)).toBe(2)
  })

  it('clamps to at least one minute for very short articles', () => {
    const a: LearnArticle = {
      id: 'x',
      title: 't',
      description: 'd',
      status: 'published',
      words: 10,
    }
    expect(readingTimeMinutes(a)).toBe(1)
  })
})

describe('LEARN_SECTIONS', () => {
  it('has unique article ids across all sections', () => {
    const ids = LEARN_SECTIONS.flatMap((s) => s.articles.map((a) => a.id))
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('has unique section ids', () => {
    const ids = LEARN_SECTIONS.map((s) => s.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('READABLE_LEARN_ARTICLES', () => {
  it('holds every article that is not a "soon" stub, and nothing else', () => {
    const all = LEARN_SECTIONS.flatMap((s) => s.articles)
    expect(READABLE_LEARN_ARTICLES.length).toBeGreaterThan(0)
    expect(READABLE_LEARN_ARTICLES.some((a) => a.status === 'soon')).toBe(false)
    expect(READABLE_LEARN_ARTICLES).toHaveLength(all.filter((a) => a.status !== 'soon').length)
  })
})

describe('learnNeighbours', () => {
  const all = READABLE_LEARN_ARTICLES

  it('runs through the whole book, across sections', () => {
    const firstOfSecond = LEARN_SECTIONS[1]!.articles.find((a) => a.status !== 'soon')!
    const lastOfFirst = LEARN_SECTIONS[0]!.articles.filter((a) => a.status !== 'soon').at(-1)!
    expect(learnNeighbours(lastOfFirst.id).next?.id).toBe(firstOfSecond.id)
    expect(learnNeighbours(firstOfSecond.id).prev?.id).toBe(lastOfFirst.id)
  })

  it('is null past either end and for an unknown guide', () => {
    expect(learnNeighbours(all[0]!.id).prev).toBeNull()
    expect(learnNeighbours(all.at(-1)!.id).next).toBeNull()
    expect(learnNeighbours('no-such-guide')).toEqual({ prev: null, next: null })
  })
})
