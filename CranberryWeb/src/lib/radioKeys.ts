import type { KeyboardEvent } from 'react'

/**
 * Arrow keys for a row of radio buttons that stand for the numbers `min`..`max`, in order, as the
 * children of one element. Tab stops once on the row (the chosen button); the arrows, Home and End
 * choose another and take the focus along.
 */
export function radioKeys(e: KeyboardEvent<HTMLElement>, value: number, min: number, max: number, onChange: (n: number) => void) {
  const next =
    e.key === 'ArrowRight' || e.key === 'ArrowUp'
      ? value + 1
      : e.key === 'ArrowLeft' || e.key === 'ArrowDown'
        ? value - 1
        : e.key === 'Home'
          ? min
          : e.key === 'End'
            ? max
            : null
  if (next === null) return
  e.preventDefault()
  const n = Math.min(max, Math.max(min, next))
  if (n !== value) onChange(n)
  ;(e.currentTarget.parentElement?.children[n - min] as HTMLElement | undefined)?.focus()
}
