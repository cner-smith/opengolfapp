import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { getHelpTopic, type HelpTopicId } from '@oga/core'

// Pull-only contextual help. Renders a small "?" button; clicking toggles a
// disclosure panel under it (no popover lib — matches the app's hand-rolled
// panel precedent). Closes on Escape (focus back on the "?") or outside click.
// topicId is the HelpTopicId union (compile error on an unknown id, not a
// silently-missing "?").
// Below this viewport width the panel spans the viewport less 16px margins,
// still hung under the "?" so it scrolls with the page and never covers it
// (#1937); the anchored width (300) can otherwise run past the right edge.
const NARROW_BREAKPOINT = 480

export function HelpButton({ topicId }: { topicId: HelpTopicId }) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const titleId = useId()
  // Narrow: the panel's left edge relative to the "?" and its width, so it sits
  // 16px in from each side of the viewport. Null = anchored at the button.
  const [narrowBox, setNarrowBox] = useState<{ left: number; width: number } | null>(null)
  const topic = getHelpTopic(topicId)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      buttonRef.current?.focus()
    }
    const onClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onClick)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onClick)
    }
  }, [open])

  // Measured on open and on resize (rotation, a resized window).
  useLayoutEffect(() => {
    if (!open) return
    const measure = () => {
      const left = wrapRef.current?.getBoundingClientRect().left ?? 0
      const vw = document.documentElement.clientWidth
      setNarrowBox(vw < NARROW_BREAKPOINT ? { left: 16 - left, width: vw - 32 } : null)
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [open])

  if (!topic) return null

  return (
    <div ref={wrapRef} style={{ position: 'relative', display: 'inline-block' }}>
      <button
        type="button"
        aria-label={`Help: ${topic.title}`}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        ref={buttonRef}
        onClick={() => setOpen((o) => !o)}
        className="text-caddie-ink-mute hover:text-caddie-ink"
        style={{
          width: 24, height: 24, borderRadius: 999, border: '1px solid #D9D2BF',
          background: 'transparent', fontSize: 14, lineHeight: 1, cursor: 'pointer',
        }}
      >
        ?
      </button>
      {open && (
        <div
          id={panelId}
          role="region"
          aria-labelledby={titleId}
          className="bg-caddie-surface text-caddie-ink"
          style={{
            position: 'absolute', top: 30, zIndex: 40,
            ...(narrowBox
              ? narrowBox
              : // Opens rightward from the button (left:0). The "?" sits
                // just right of the <h1> (left of the header), so a
                // right:0 panel would clip off-screen at desktop widths.
                { left: 0, width: 300, maxWidth: '90vw' }),
            border: '1px solid #D9D2BF', borderRadius: 4, padding: 16,
            boxShadow: '0 6px 24px rgba(0,0,0,0.12)',
          }}
        >
          <div id={titleId} className="font-serif" style={{ fontSize: 16, fontWeight: 500, marginBottom: 8 }}>
            {topic.title}
          </div>
          <p style={{ fontSize: 13, lineHeight: 1.5 }}>{topic.body}</p>
          {topic.articleId && (
            <Link
              to={`/learn/${topic.articleId}`}
              className="text-caddie-accent"
              style={{ fontSize: 13, fontWeight: 500, display: 'inline-block', marginTop: 10 }}
              onClick={() => setOpen(false)}
            >
              Learn more →
            </Link>
          )}
        </div>
      )}
    </div>
  )
}
