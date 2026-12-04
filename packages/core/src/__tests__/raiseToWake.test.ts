import { describe, expect, it } from 'vitest'
import { initialRaise, raiseToWake, RAISE_TO_WAKE, type MotionSample, type RaiseState } from '../raise-to-wake'

// Samples are the "up" vector in g (Android's sign: flat face up reads z = +1).
const STEP = RAISE_TO_WAKE.sampleIntervalMs
const FLAT = { x: 0, y: 0, z: 1 }
// In a trouser pocket: on its end, screen against the leg, jiggling as the player walks.
const POCKET = [{ x: 0.05, y: 0.95, z: 0.05 }, { x: -0.1, y: 1.15, z: -0.08 }, { x: 0.12, y: 0.8, z: 0.1 }]
// Held up to read: top ~55° above level, screen tilted back toward the face.
const READING = { x: 0.02, y: 0.82, z: 0.57 }
const SWINGING = [{ x: 0.3, y: 0.9, z: 0.6 }, { x: -0.2, y: 0.6, z: 0.9 }]

function feed(vectors: Array<{ x: number; y: number; z: number }>, from: RaiseState = initialRaise, t0 = 0): RaiseState {
  return vectors.reduce<RaiseState>((s, v, i) => raiseToWake(s, { ...v, t: t0 + i * STEP } satisfies MotionSample), from)
}
const hold = (v: { x: number; y: number; z: number }, ms: number) => Array.from({ length: Math.floor(ms / STEP) + 1 }, () => v)
const lastT = (s: RaiseState) => s.at ?? 0

describe('raiseToWake: the blacked-out round wakes when the phone is picked up to read', () => {
  it('flat on the cart seat, then held up to read and kept still: wakes', () => {
    const down = feed(hold(FLAT, 2_000))
    expect(down.wake).toBe(false)
    const up = feed(hold(READING, RAISE_TO_WAKE.holdMs), down, lastT(down) + STEP)
    expect(up.wake).toBe(true)
  })

  it('out of a pocket and held up to read: wakes', () => {
    const pocket = feed([...POCKET, ...POCKET])
    const up = feed(hold(READING, RAISE_TO_WAKE.holdMs), pocket, lastT(pocket) + STEP)
    expect(up.wake).toBe(true)
  })

  it('already upright when it blacked out (a cart holder, a hand) and never lowered: stays black', () => {
    expect(feed(hold(READING, 10_000)).wake).toBe(false)
  })

  it('upright but moving (swung while walking): stays black until it is still for the hold', () => {
    const pocket = feed(POCKET)
    const swing = feed([...SWINGING, ...SWINGING, ...SWINGING], pocket, lastT(pocket) + STEP)
    expect(swing.wake).toBe(false)
    const brief = feed(hold(READING, RAISE_TO_WAKE.holdMs - STEP), swing, lastT(swing) + STEP)
    expect(brief.wake).toBe(false)
    expect(feed([READING], brief, lastT(brief) + STEP).wake).toBe(true)
  })

  it('a phone lowered again restarts the hold', () => {
    const down = feed(hold(FLAT, 1_000))
    const up = feed(hold(READING, RAISE_TO_WAKE.holdMs - STEP), down, lastT(down) + STEP)
    const flatAgain = feed([FLAT, FLAT], up, lastT(up) + STEP)
    expect(feed([READING], flatAgain, lastT(flatAgain) + STEP).wake).toBe(false)
  })
})
