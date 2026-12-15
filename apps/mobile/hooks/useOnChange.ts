import { useEffect, useRef } from 'react'

// Runs `onChange` when `value` changes after mount, never for the first value:
// a thing that loads already done shows as done, it doesn't play its moment.
export function useOnChange<T>(value: T, onChange: (value: T) => void) {
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    onChange(value)
    // onChange is a fresh closure each render; only the value drives it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])
}
