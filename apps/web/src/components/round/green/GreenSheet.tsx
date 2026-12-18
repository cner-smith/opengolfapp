import { useEffect, useRef, type ReactNode } from 'react'
import { P } from '../map/PaperChrome'

// The phone's green sheet (#1489): a modal over the round. The caller makes
// the round behind it inert; this takes focus in on open, keeps Tab inside
// (the page header above it isn't inert), hands focus back on close and
// closes on Escape (#1904).
export function GreenSheet({ holeNumber, onClose, children }: { holeNumber: number; onClose: () => void; children: ReactNode }) {
  const done = useRef<HTMLButtonElement>(null)
  // Read while rendering, before the round goes inert and drops its focus.
  const back = useRef(document.activeElement as HTMLElement | null)
  useEffect(() => {
    const el = back.current
    done.current?.focus()
    return () => el?.focus()
  }, [])
  const sheet = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'Tab') keepTabIn(sheet.current, e)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div
      ref={sheet}
      role="dialog"
      aria-modal="true"
      aria-label={`Green ${holeNumber}`}
      style={{
        position: 'fixed',
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 40,
        maxHeight: '78dvh',
        overflowY: 'auto',
        background: P.raised,
        borderTop: `1px solid ${P.ink}`,
        borderRadius: '12px 12px 0 0',
        padding: '8px 16px 18px',
      }}
    >
      <div style={{ width: 32, height: 4, borderRadius: 2, background: P.line, margin: '0 auto 12px' }} />
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
        <span className="font-serif" style={{ fontStyle: 'italic', fontWeight: 500, fontSize: 22 }}>
          Green {holeNumber}
        </span>
        <button ref={done} type="button" className="key key-primary" onClick={onClose}>
          Done
        </button>
      </div>
      {children}
    </div>
  )
}

// Tab past the sheet's last control comes round to its first (Shift+Tab the other way).
function keepTabIn(root: HTMLElement | null, e: KeyboardEvent) {
  if (!root) return
  const els = [...root.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(
    (el) => !el.hasAttribute('disabled') && el.offsetParent !== null,
  )
  const first = els[0]
  const last = els[els.length - 1]
  if (!first || !last) return
  const at = document.activeElement
  if (e.shiftKey ? at === first || !root.contains(at) : at === last || !root.contains(at)) {
    e.preventDefault()
    ;(e.shiftKey ? last : first).focus()
  }
}
