import { useEffect, useRef, type RefObject } from 'react'

// A modal's keyboard contract (#1904, #1937). On open focus moves to the dialog
// itself, so a reader says its name and no first control (a stepper, a Delete)
// is one keypress from firing; it needs tabIndex={-1}. Tab and Shift+Tab stay
// inside, Escape calls onEscape, and on close focus goes back to whatever had
// it. Keys are heard on the dialog, not the window, so a dialog opened inside
// another one takes Escape first.
export function useDialogFocus(open: boolean, root: RefObject<HTMLElement | null>, onEscape: () => void) {
  const escape = useRef(onEscape)
  escape.current = onEscape
  useEffect(() => {
    const el = root.current
    if (!open || !el) return
    const back = document.activeElement as HTMLElement | null
    el.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        escape.current()
      }
      if (e.key === 'Tab') keepTabIn(el, e)
    }
    el.addEventListener('keydown', onKey)
    return () => {
      el.removeEventListener('keydown', onKey)
      back?.focus()
    }
  }, [open, root])
}

function focusables(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(
    (el) => !el.hasAttribute('disabled') && el.offsetParent !== null,
  )
}

// Tab past the last control comes round to the first (Shift+Tab the other way).
export function keepTabIn(root: HTMLElement | null, e: KeyboardEvent) {
  if (!root) return
  const els = focusables(root)
  const first = els[0]
  const last = els[els.length - 1]
  if (!first || !last) return
  const at = document.activeElement
  if (e.shiftKey ? at === first || at === root || !root.contains(at) : at === last || !root.contains(at)) {
    e.preventDefault()
    ;(e.shiftKey ? last : first).focus()
  }
}
