// The green view's pictures during a mode switch (#1829, #1840). `bottom` is
// drawn at full; `top`, when set, fades out over it (or back in, `topIn`, when
// its mode is picked again). Each picture has an id: the view keys a picture's
// native view by it, so a view is only ever reused for the same picture. A
// picture becomes the bottom only when it is new (at full) or was the top and
// its fade in finished (at full), so the bottom is always at full and the paper
// is never bare (#1840: keyed by mode, a top that had faded to 0 came back as
// the bottom, still at 0).
// `fadeN` names the top's current fade: a fade that ends reports it, and only
// the fade still running for that top ends the switch.

export type GreenPicture<M extends string> = { mode: M; id: number }

export type GreenPictures<M extends string> = {
  bottom: GreenPicture<M>
  top: GreenPicture<M> | null
  topIn: boolean
  n: number
  fadeN: number
}

export function firstPictures<M extends string>(mode: M): GreenPictures<M> {
  return { bottom: { mode, id: 0 }, top: null, topIn: false, n: 0, fadeN: 0 }
}

/** The mode the pictures are heading to. */
export function picturesTarget<M extends string>(c: GreenPictures<M>): M {
  return c.top && c.topIn ? c.top.mode : c.bottom.mode
}

/**
 * What a switch does, at the tap, to the fade of the top on screen: head back
 * in (1) or out (0) from where it is, its end reporting `fadeN`; or `hold`:
 * stop where it is. A hold is for a top over a bottom that the switch
 * replaces: the old bottom stays drawn until React commits the new one, so a
 * top fading meanwhile showed the old picture through it, then the new one
 * cut in under it (#1862 chain9d). The top starts its fade out, `fadeN`, once
 * the new bottom is drawn, as a new top does.
 */
export type PictureTurn = { to: 0 | 1 | 'hold'; fadeN: number }

/**
 * A switch to `to`. `topAt` is the top's opacity now (unused without a top).
 * `turn` is what the top at the tap must do now (PictureTurn), or null when it
 * keeps its way or the top is new (its fade starts once the bottom under it is
 * drawn). A top the switch drops is turned out too: it stays drawn until the
 * commit that removes it, and a fade back in left running showed it rising
 * over the rest (fast8b).
 */
export function switchPictures<M extends string>(
  c: GreenPictures<M>,
  to: M,
  topAt: number,
  reduce: boolean,
): { pics: GreenPictures<M>; turn: PictureTurn | null } {
  if (picturesTarget(c) === to) return { pics: c, turn: null }
  const n = c.n + 1
  const fresh = { mode: to, id: n }
  const bottom = c.bottom.mode === to ? c.bottom : fresh
  if (reduce) return { pics: { bottom, top: null, topIn: false, n, fadeN: n }, turn: null }
  // The top is picked again: it fades back in, from where it is, over the
  // bottom, which stays until the top is at full.
  if (c.top && c.top.mode === to) return { pics: { ...c, topIn: true, n, fadeN: n }, turn: { to: 1, fadeN: n } }
  // The top fades out over the bottom picked again.
  if (c.top && c.bottom.mode === to) {
    const pics = { bottom, top: c.top, topIn: false, n, fadeN: c.topIn ? n : c.fadeN }
    return { pics, turn: c.topIn ? { to: 0, fadeN: n } : null }
  }
  // While the top is what shows most, the new mode replaces the bottom under
  // it: the top holds until that is drawn, then fades out over it.
  if (c.top && topAt >= 0.5) return { pics: { bottom, top: c.top, topIn: false, n, fadeN: n }, turn: { to: 'hold', fadeN: n } }
  // The bottom is what shows (most): it becomes the top, at full, over the new
  // one; a faint top is dropped. A dropped top coming back in turns out; its
  // end reports a fadeN that is no longer current, so it ends nothing.
  const pics = { bottom: fresh, top: c.bottom, topIn: false, n, fadeN: n }
  return { pics, turn: c.top && c.topIn ? { to: 0, fadeN: c.fadeN } : null }
}

/** The top's fade `fadeN` finished: a top back in becomes the bottom, a top faded out goes. */
export function endPictures<M extends string>(c: GreenPictures<M>, fadeN: number): GreenPictures<M> {
  if (!c.top || c.fadeN !== fadeN) return c
  return c.topIn ? { ...c, bottom: c.top, top: null, topIn: false } : { ...c, top: null }
}
