import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

// Glides its height to its content's whenever the content's height changes
// (a finding that wraps to a third line, a chart that grows once its numbers
// land), so what sits below moves over 260 ms instead of jumping; the app's
// GlideHeight (components/paper/RollSwap.tsx) does the same. The first height
// is taken as is. Clips only while it moves, so focus rings inside aren't cut.
// Reduced motion: the new height at once.
export function GlideHeight({ children }: { children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null)
  const last = useRef<number | null>(null)
  const [height, setHeight] = useState<number | null>(null)
  const [moving, setMoving] = useState(false)
  useLayoutEffect(() => {
    const el = inner.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      const next = el.offsetHeight
      if (next === last.current) return
      if (last.current != null && !reducedMotion()) setMoving(true)
      last.current = next
      setHeight(next)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return (
    <div
      style={{
        height: height ?? undefined,
        overflow: moving ? 'hidden' : undefined,
        transition: moving ? 'height 260ms cubic-bezier(0.22, 1, 0.36, 1)' : undefined,
      }}
      onTransitionEnd={(e) => {
        if (e.target === e.currentTarget) setMoving(false)
      }}
    >
      {/* flow-root keeps the children's margins inside the measured box. */}
      <div ref={inner} style={{ display: 'flow-root' }}>
        {children}
      </div>
    </div>
  )
}
