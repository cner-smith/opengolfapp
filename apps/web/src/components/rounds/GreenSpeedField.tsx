import { useEffect, useRef, useState } from 'react'
import { GREEN_SPEED_CAPTION, STIMP_MAX, STIMP_MIN, formatStimp, stepStimp } from '@oga/core'
import { updateRound } from '@oga/supabase'
import { useQueryClient } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import { toUserMessage } from '../../lib/errors'

// Green speed (#1873): optional, at round setup (NewRoundPage) and in the
// round's details (RoundDetailPage); never in the live round. Same control as
// mobile's GreenSpeedField: "Not sure" (the default) beside a − value +
// stepper, 7 to 14 in halves. The value is a live region, so a press is read out.
export function GreenSpeedStepper({
  value,
  onChange,
  disabled = false,
}: {
  value: number | null
  onChange: (v: number | null) => void
  disabled?: boolean
}) {
  const stepKey = (dir: 1 | -1) => (
    <button
      type="button"
      className="key"
      aria-label={dir < 0 ? 'Slower' : 'Faster'}
      disabled={disabled || value === (dir < 0 ? STIMP_MIN : STIMP_MAX)}
      onClick={() => onChange(stepStimp(value, dir))}
      style={{ width: 44, minHeight: 44, padding: 0, fontSize: 20 }}
    >
      {dir < 0 ? '−' : '+'}
    </button>
  )
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div className="flex flex-wrap items-center" style={{ gap: 12 }}>
        <button
          type="button"
          className="key"
          aria-pressed={value == null}
          disabled={disabled}
          onClick={() => onChange(null)}
          style={{ minHeight: 44, padding: '0 14px', fontSize: 14 }}
        >
          Not sure
        </button>
        <div role="group" aria-label="Green speed, stimp in feet" className="flex items-center" style={{ gap: 4 }}>
          {stepKey(-1)}
          <output
            aria-live="polite"
            className={`font-serif tabular ${value == null ? 'text-caddie-ink-mute' : 'text-caddie-ink'}`}
            style={{ minWidth: 52, textAlign: 'center', fontSize: 24, fontWeight: 500 }}
          >
            {value == null ? (
              <>
                <span aria-hidden>–</span>
                <span className="sr-only">Not sure</span>
              </>
            ) : (
              formatStimp(value)
            )}
          </output>
          {stepKey(1)}
        </div>
      </div>
      <span className="text-caddie-ink-dim" style={{ fontSize: 12 }}>
        {GREEN_SPEED_CAPTION}
      </span>
    </div>
  )
}

// The round's details: saves rounds.green_stimp once the presses stop, so a
// run of clicks is one write and can't land out of order. A failed save puts
// the last saved value back and says why. Leaving the page, or closing or
// reloading the tab, sends a pending value at once.
export function RoundGreenSpeed({
  roundId,
  userId,
  value,
}: {
  roundId: string
  userId: string
  value: number | null
}) {
  const qc = useQueryClient()
  const [shown, setShown] = useState(value)
  const [error, setError] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pending = useRef<{ v: number | null } | null>(null)
  // Unmount (in-app navigation) or a reload / tab close (pagehide): send a
  // pending value now. On pagehide it's best effort; supabase-js has no keepalive.
  useEffect(() => {
    const flush = () => {
      if (timer.current) clearTimeout(timer.current)
      const p = pending.current
      if (!p) return
      pending.current = null
      void updateRound(supabase, roundId, { green_stimp: p.v }, userId).then(() =>
        qc.invalidateQueries({ queryKey: ['round', roundId] }),
      )
    }
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [roundId, userId, qc])

  function change(next: number | null) {
    setShown(next)
    setError(null)
    pending.current = { v: next }
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(async () => {
      pending.current = null
      const { error: err } = await updateRound(supabase, roundId, { green_stimp: next }, userId)
      if (err) {
        setShown(value)
        setError(toUserMessage(err))
        return
      }
      void qc.invalidateQueries({ queryKey: ['round', roundId] })
    }, 600)
  }

  return (
    <section aria-label="Green speed" style={{ borderTop: '1px solid #D9D2BF', paddingTop: 14, marginTop: 22 }}>
      <h2 className="font-serif text-caddie-ink" style={{ fontSize: 18, fontWeight: 500, marginBottom: 10 }}>
        Green speed
      </h2>
      <GreenSpeedStepper value={shown} onChange={change} />
      {error && (
        <p role="alert" className="text-caddie-neg" style={{ fontSize: 13, marginTop: 8 }}>
          {error}
        </p>
      )}
    </section>
  )
}
