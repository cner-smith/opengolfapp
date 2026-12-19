import { describe, expect, it } from 'vitest'
import { endPictures, firstPictures, picturesTarget, switchPictures, type GreenPictures } from './picture-switch'

type M = 'plain' | 'height' | 'slope'

// A stand-in for the view: one native picture per id, its opacity, and the
// fade running on it. A fade that finishes reports its fadeN later (on JS), so
// a report can arrive after another switch, or in the same React batch as one.
function view(start: M) {
  let pics: GreenPictures<M> = firstPictures(start)
  const opacity = new Map<number, number>([[0, 1]])
  const fades = new Map<number, { to: 0 | 1; fadeN: number }>()
  const reports: number[] = []
  // The fadeN each picture last started or was turned to, as PictureSlot keeps it.
  const started = new Map<number, number>()
  let topId: number | null = null
  // The bottom React last committed: until the next commit, it is what shows under the top.
  let drawnBottom = pics.bottom.id

  const commit = () => {
    for (const id of [...opacity.keys()]) {
      if (id !== pics.bottom.id && id !== pics.top?.id) {
        opacity.delete(id)
        fades.delete(id)
      }
    }
    if (!opacity.has(pics.bottom.id)) opacity.set(pics.bottom.id, 1)
    // The top starts its own fade for a fadeN it is not already running: when
    // it has just become the top, or stayed the top across a fade end and a
    // switch in one render.
    if (pics.top && started.get(pics.top.id) !== pics.fadeN) {
      fades.set(pics.top.id, { to: pics.topIn ? 1 : 0, fadeN: pics.fadeN })
      started.set(pics.top.id, pics.fadeN)
    }
    topId = pics.top?.id ?? null
    drawnBottom = pics.bottom.id
    // The rule under test: whatever the order, the bottom is drawn at full.
    expect(opacity.get(pics.bottom.id)).toBe(1)
  }
  const tap = (to: M, reduce = false) => {
    // As the view does: only a top already on screen is read and turned; one
    // not drawn yet is at full and starts its fade once it is.
    const top = pics.top && pics.top.id === topId ? pics.top : null
    const { pics: next, turn } = switchPictures(pics, to, top ? opacity.get(top.id)! : 1, reduce)
    if (turn && top) {
      if (turn.to === 'hold') fades.delete(top.id)
      else {
        fades.set(top.id, { to: turn.to, fadeN: turn.fadeN })
        started.set(top.id, turn.fadeN)
      }
    }
    pics = next
  }
  // Every running fade moves `by` toward its end, as on the UI thread: a
  // picture the switch has dropped is still drawn, and its fade still runs,
  // until the commit that unmounts it. At the end a fade reports.
  const run = (by = 1) => {
    for (const [id, fade] of [...fades]) {
      const at = opacity.get(id)!
      const next = fade.to > at ? Math.min(1, at + by) : Math.max(0, at - by)
      // A dropped picture is on its way out: it never shows more (fast8b).
      if (id !== pics.bottom.id && id !== pics.top?.id) expect(next).toBeLessThanOrEqual(at)
      // Nothing fades to show a bottom the switch has dropped and not yet replaced (chain9d).
      if (next < at && drawnBottom !== pics.bottom.id && drawnBottom !== pics.top?.id) {
        throw new Error(`picture ${id} fades over dropped bottom ${drawnBottom}`)
      }
      opacity.set(id, next)
      if (next === fade.to) {
        fades.delete(id)
        reports.push(fade.fadeN)
      }
    }
  }
  const deliver = () => {
    for (const n of reports.splice(0)) pics = endPictures(pics, n)
  }
  const settle = () => {
    for (let i = 0; i < 10; i++) {
      run()
      deliver()
      commit()
    }
    expect(pics.top).toBeNull()
  }
  return {
    get pics() {
      return pics
    },
    opacity,
    tap,
    run,
    deliver,
    commit,
    settle,
  }
}

describe('switchPictures', () => {
  it('a switch with nothing fading: the old picture goes on top at full, the new one under it', () => {
    const { pics, turn } = switchPictures(firstPictures<M>('height'), 'plain', 0, false)
    expect(pics).toEqual({ bottom: { mode: 'plain', id: 1 }, top: { mode: 'height', id: 0 }, topIn: false, n: 1, fadeN: 1 })
    expect(turn).toBeNull()
  })

  it('picking the mode already headed to changes nothing', () => {
    const c = switchPictures(firstPictures<M>('height'), 'plain', 0, false).pics
    expect(switchPictures(c, 'plain', 0.7, false)).toEqual({ pics: c, turn: null })
  })

  it('Reduce Motion: the new picture at once, nothing on top', () => {
    const c = switchPictures(firstPictures<M>('height'), 'plain', 0, false).pics
    const { pics } = switchPictures(c, 'slope', 0.8, true)
    expect(pics.top).toBeNull()
    expect(pics.bottom.mode).toBe('slope')
  })

  it('switch back mid-fade: the top turns back to full from where it is (#1840)', () => {
    const c = switchPictures(firstPictures<M>('height'), 'plain', 0, false).pics
    const { pics, turn } = switchPictures(c, 'height', 0.9, false)
    expect(turn).toEqual({ to: 1, fadeN: pics.fadeN })
    expect(pics.top).toEqual(c.top)
    expect(pics.bottom).toEqual(c.bottom)
    expect(picturesTarget(pics)).toBe('height')
  })

  it('a top coming back, its bottom picked again: the top turns out again', () => {
    let c = switchPictures(firstPictures<M>('plain'), 'height', 0, false).pics
    c = switchPictures(c, 'plain', 0.95, false).pics
    const { pics, turn } = switchPictures(c, 'height', 0.97, false)
    expect(turn).toEqual({ to: 0, fadeN: pics.fadeN })
    expect(pics.topIn).toBe(false)
    expect(pics.bottom).toEqual(c.bottom)
  })

  it('a top coming back, a third mode picked: the top holds, then fades out over the new one', () => {
    let c = switchPictures(firstPictures<M>('slope'), 'height', 0, false).pics
    c = switchPictures(c, 'slope', 0.8, false).pics
    const { pics, turn } = switchPictures(c, 'plain', 0.85, false)
    expect(turn).toEqual({ to: 'hold', fadeN: pics.fadeN })
    expect(pics.topIn).toBe(false)
    expect(pics.top?.mode).toBe('slope')
    expect(pics.bottom.mode).toBe('plain')
  })

  it('a faint top coming back and a third mode: the dropped top turns out, its end ends nothing', () => {
    let c = switchPictures(firstPictures<M>('slope'), 'height', 0, false).pics
    c = switchPictures(c, 'slope', 0.1, false).pics
    const { pics, turn } = switchPictures(c, 'plain', 0.2, false)
    expect(pics.top?.mode).toBe('height')
    expect(turn).toEqual({ to: 0, fadeN: c.fadeN })
    expect(endPictures(pics, turn!.fadeN)).toBe(pics)
  })

  it('a faint top and a third mode: the faint top goes, the bottom fades over the new one', () => {
    const c = switchPictures(firstPictures<M>('height'), 'plain', 0, false).pics
    const { pics, turn } = switchPictures(c, 'slope', 0.3, false)
    expect(turn).toBeNull()
    expect(pics.top).toEqual(c.bottom)
    expect(pics.bottom).toEqual({ mode: 'slope', id: 2 })
  })
})

describe('the bottom is always at full, whatever the order of a fade end and a tap', () => {
  it('chain9d: a third mode while the top fades out shows most: the top holds until the new bottom is drawn', () => {
    const v = view('height')
    v.tap('slope')
    v.commit()
    v.run(0.3)
    // Plain while Height (0.7) still shows most: Slope, drawn under it, is dropped.
    v.tap('plain')
    // JS is late: the frames before the commit must not fade Height over Slope.
    v.run(0.3)
    v.commit()
    v.settle()
    expect(v.pics.bottom.mode).toBe('plain')
  })

  it('chain9d: a top coming back, then a third mode: it holds until the new bottom is drawn', () => {
    const v = view('height')
    v.tap('slope')
    v.commit()
    v.run(0.2)
    v.tap('height')
    v.commit()
    v.tap('plain')
    v.run(0.3)
    v.commit()
    v.settle()
    expect(v.pics.bottom.mode).toBe('plain')
  })

  it('fast8b: a top coming back, then a third mode while it is faint: the dropped top stops rising', () => {
    const v = view('slope')
    v.tap('height')
    v.commit()
    v.run(0.9)
    // Slope, at 0.1, is picked again and turns back in.
    v.tap('slope')
    v.commit()
    // Plain, before Slope is half back: Slope is dropped, Height goes on top.
    v.tap('plain')
    expect(v.pics.top?.mode).toBe('height')
    expect(v.pics.bottom.mode).toBe('plain')
    // JS is late: Slope stays drawn until the commit, and its fade runs on.
    v.run(0.3)
    v.run(0.3)
    v.commit()
    v.settle()
    expect(v.pics.bottom.mode).toBe('plain')
  })

  it('Height, Plain, fade ends, Height in the same batch as the end (#1840 blank)', () => {
    const v = view('height')
    v.tap('plain')
    v.commit()
    v.run()
    // The end and the tap land in one React batch: one commit for both.
    v.deliver()
    v.tap('height')
    v.commit()
    expect(v.pics.bottom).toEqual({ mode: 'height', id: 2 })
    expect(v.pics.top?.mode).toBe('plain')
    v.settle()
    expect(v.pics.bottom.mode).toBe('height')
  })

  it('Height, Plain, fade ends, the end commits, then Height', () => {
    const v = view('height')
    v.tap('plain')
    v.commit()
    v.run()
    v.deliver()
    v.commit()
    v.tap('height')
    v.commit()
    v.settle()
    expect(v.pics.bottom.mode).toBe('height')
  })

  it('Height, Plain, fade ends, Height tapped before the end is delivered', () => {
    const v = view('height')
    v.tap('plain')
    v.commit()
    v.run()
    v.tap('height')
    v.deliver()
    v.commit()
    // The finished fade's report is stale: Height fades back in from 0.
    expect(v.pics.top?.mode).toBe('height')
    expect(v.pics.topIn).toBe(true)
    v.settle()
    expect(v.pics.bottom.mode).toBe('height')
  })

  it('a top back at full, its bottom picked before the end is delivered', () => {
    const v = view('plain')
    v.tap('height')
    v.commit()
    v.run(0.4)
    v.tap('plain')
    v.commit()
    v.run()
    // The fade in ended; Height is picked away before its report lands.
    v.tap('height')
    v.deliver()
    v.commit()
    expect(v.pics.top?.mode).toBe('plain')
    v.settle()
    expect(v.pics.bottom.mode).toBe('height')
  })

  it('a top back at full turns bottom and is picked away in the same batch: it still fades out', () => {
    const v = view('plain')
    v.tap('height')
    v.commit()
    v.run(0.4)
    v.tap('plain')
    v.commit()
    v.run()
    // The end and the next tap land in one React batch: Plain is the top in
    // both renders, so the view never sees it stop being the top.
    v.deliver()
    v.tap('height')
    v.commit()
    v.settle()
    expect(v.pics.bottom.mode).toBe('height')
  })

  it('chains: every order of taps, partial fades and late reports ends on the last pick', () => {
    const modes: M[] = ['plain', 'height', 'slope']
    const steps = ['tap', 'run', 'deliver', 'commit'] as const
    // A fixed pseudo-random walk, so a failure repeats.
    let seed = 7
    const rand = (k: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed % k
    }
    for (let walk = 0; walk < 300; walk++) {
      const v = view('plain')
      let last: M = 'plain'
      for (let i = 0; i < 12; i++) {
        const step = steps[rand(steps.length)]!
        if (step === 'tap') {
          last = modes[rand(3)]!
          v.tap(last)
        } else if (step === 'run') v.run([0.2, 0.5, 1][rand(3)]!)
        else if (step === 'deliver') v.deliver()
        else v.commit()
      }
      v.commit()
      v.settle()
      expect(v.pics.bottom.mode).toBe(last)
    }
  })
})
