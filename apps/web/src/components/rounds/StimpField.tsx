import { useEffect, useId, useRef, useState } from 'react'
import {
  COURSE_STIMP_CAPTION,
  COURSE_STIMP_LABEL,
  STIMP_DEFAULT,
  STIMP_RANGE_MESSAGE,
  THIS_GREEN_CAPTION,
  THIS_GREEN_LABEL,
  formatStimp,
  parseStimp,
} from '@oga/core'
import { updateHoleScore, updateRound } from '@oga/supabase'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import { toUserMessage } from '../../lib/errors'

// Stimp (#1873): the course stimp at round setup (NewRoundPage) and in the
// round's details (RoundDetailPage), and "This green" in the hole editors.
// Never in the live round. Same control as mobile's StimpField: a typed
// number in feet.

// A typed stimp, prefilled with `stored ?? prefill`. Nothing reaches
// `onChange` until the player edits it, so an untouched prefill stores
// nothing. Then: a number or null (cleared) when it reads, undefined while it
// doesn't (out of 5–16: the inline message shows and nothing is saved).
// Each new `refusals` count (a Save the caller refused over it) shakes the
// box (reduced motion: still), focuses it and reads the message out.
export function StimpInput({
  label,
  caption,
  stored,
  prefill,
  onChange,
  disabled = false,
  refusals = 0,
}: {
  label: string
  caption: string
  stored: number | null
  prefill: number
  onChange: (v: number | null | undefined) => void
  disabled?: boolean
  refusals?: number
}) {
  const id = useId()
  const [text, setText] = useState(() => formatStimp(stored ?? prefill))
  const [touched, setTouched] = useState(false)
  const [bad, setBad] = useState(false)
  // Untouched, it follows what it shows (a round loaded after the page opened).
  useEffect(() => {
    if (!touched) setText(formatStimp(stored ?? prefill))
  }, [stored, prefill, touched])

  const rowRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (refusals === 0) return
    // A head-shake: 6 px each way, settling, 300 ms.
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      rowRef.current?.animate(
        [0, -6, 6, -5, 5, -2, 0].map((x) => ({ transform: `translateX(${x}px)` })),
        { duration: 300, easing: 'ease-out' },
      )
    }
    inputRef.current?.focus()
  }, [refusals])

  // The caption (or the 5–16 message) above the box, as on mobile, where a
  // line under it sat behind the keyboard.
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <span
        id={id}
        aria-live="polite"
        className={bad ? 'text-caddie-neg' : 'text-caddie-ink-dim'}
        style={{ fontSize: 12 }}
      >
        {bad ? STIMP_RANGE_MESSAGE : caption}
      </span>
      {/* Re-keyed per refusal so a screen reader announces it each time. */}
      <span key={refusals} role="alert" className="sr-only">
        {refusals > 0 ? STIMP_RANGE_MESSAGE : ''}
      </span>
      <div ref={rowRef} className="flex items-center" style={{ gap: 8 }}>
        <input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setTouched(true)
            const r = parseStimp(e.target.value)
            setBad(!r.ok)
            onChange(r.ok ? r.value : undefined)
          }}
          disabled={disabled}
          aria-label={label}
          aria-invalid={bad}
          aria-describedby={id}
          maxLength={5}
          className="font-serif tabular text-caddie-ink"
          style={{
            background: '#FBF8F1',
            border: bad ? '2px solid #A33A2A' : '1px solid #1C211C',
            borderRadius: 3,
            minHeight: 44,
            padding: '0 12px',
            fontSize: 17,
            fontWeight: 500,
            width: 80,
          }}
        />
        <span className="text-caddie-ink" style={{ fontSize: 14 }}>
          ft
        </span>
      </div>
    </div>
  )
}

// A stimp that saves itself once typing stops, so a run of keystrokes is one
// write and can't land out of order. A failed save says why. Leaving the page,
// or closing or reloading the tab, sends a pending value at once (best effort
// on pagehide; supabase-js has no keepalive). `onBad` hears whether the box
// holds a value that isn't a stimp, so a caller's Save can refuse it
// (`refusals`, as StimpInput).
function SavedStimp({
  label,
  caption,
  stored,
  prefill,
  save,
  refusals,
  onBad,
}: {
  label: string
  caption: string
  stored: number | null
  prefill: number
  save: (v: number | null) => PromiseLike<{ error: unknown }>
  refusals?: number
  onBad?: (bad: boolean) => void
}) {
  const [error, setError] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pending = useRef<{ v: number | null } | null>(null)
  const latest = useRef(save)
  latest.current = save
  useEffect(() => {
    const flush = () => {
      if (timer.current) clearTimeout(timer.current)
      const p = pending.current
      if (!p) return
      pending.current = null
      void latest.current(p.v)
    }
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [])

  function change(next: number | null | undefined) {
    if (timer.current) clearTimeout(timer.current)
    setError(null)
    onBad?.(next === undefined)
    // Not a stimp yet: nothing is saved.
    if (next === undefined) {
      pending.current = null
      return
    }
    pending.current = { v: next }
    timer.current = setTimeout(async () => {
      pending.current = null
      const { error: err } = await latest.current(next)
      if (err) setError(toUserMessage(err))
    }, 600)
  }

  return (
    <>
      <StimpInput label={label} caption={caption} stored={stored} prefill={prefill} onChange={change} refusals={refusals} />
      {error && (
        <p role="alert" className="text-caddie-neg" style={{ fontSize: 13, marginTop: 8 }}>
          {error}
        </p>
      )}
    </>
  )
}

// The round's details: rounds.green_stimp.
export function RoundCourseStimp({
  roundId,
  userId,
  value,
}: {
  roundId: string
  userId: string
  value: number | null
}) {
  const qc = useQueryClient()
  return (
    <section aria-label="Course stimp" style={{ borderTop: '1px solid #D9D2BF', paddingTop: 14, marginTop: 22 }}>
      <h2 className="font-serif text-caddie-ink" style={{ fontSize: 18, fontWeight: 500, marginBottom: 10 }}>
        Course stimp
      </h2>
      <SavedStimp
        label={COURSE_STIMP_LABEL}
        caption={COURSE_STIMP_CAPTION}
        stored={value}
        prefill={STIMP_DEFAULT}
        save={async (v) => {
          const res = await updateRound(supabase, roundId, { green_stimp: v }, userId)
          if (!res.error) void qc.invalidateQueries({ queryKey: ['round', roundId] })
          return res
        }}
      />
    </section>
  )
}

type HoleScoreStimp = { id: string; round_id: string; green_stimp: number | null }

/** Writes this green's stimp (hole_scores.green_stimp) and refreshes the hole scores. */
export async function saveHoleGreenStimp(qc: QueryClient, holeScore: HoleScoreStimp, v: number | null) {
  const res = await updateHoleScore(supabase, holeScore.id, { green_stimp: v }, holeScore.round_id)
  if (!res.error) void qc.invalidateQueries({ queryKey: ['hole-scores', holeScore.round_id] })
  return res
}

// This green: hole_scores.green_stimp, saved as it's typed (the hole review
// sheet; the shot editor saves it with the shot instead). Prefilled with the
// course stimp, else 10. The caller heads it "This green"; its Save refuses a
// value that isn't a stimp (`onBad`, `refusals`), as the shot editor's does (#1896).
export function HoleGreenStimp({
  holeScore,
  courseStimp,
  refusals,
  onBad,
}: {
  holeScore: HoleScoreStimp
  courseStimp: number | null
  refusals?: number
  onBad?: (bad: boolean) => void
}) {
  const qc = useQueryClient()
  return (
    <SavedStimp
        label={THIS_GREEN_LABEL}
        caption={THIS_GREEN_CAPTION}
        stored={holeScore.green_stimp}
        prefill={courseStimp ?? STIMP_DEFAULT}
        save={(v) => saveHoleGreenStimp(qc, holeScore, v)}
        refusals={refusals}
        onBad={onBad}
      />
  )
}
