import { useEffect, useId, useRef, type ReactNode } from 'react'

interface Props {
  open: boolean
  title: string
  children?: ReactNode
  onClose: () => void
  actions?: ReactNode
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * A dialog over the page. While it is open the keyboard stays inside it: it takes the focus when it
 * opens, Tab goes round its own controls, Escape closes it, and closing hands the focus back to
 * whatever had it before (the button that opened it).
 */
export function Modal({ open, title, children, onClose, actions }: Props) {
  const titleId = useId()
  const box = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose

  useEffect(() => {
    if (!open) return
    const before = document.activeElement as HTMLElement | null
    // The box itself, not its first button: Enter right after opening must not confirm anything.
    box.current?.focus()

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close.current()
        return
      }
      if (e.key !== 'Tab' || !box.current) return
      const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)]
      if (!items.length) {
        e.preventDefault()
        return
      }
      const [first, last] = [items[0], items[items.length - 1]]
      const at = document.activeElement
      const inside = box.current.contains(at) && at !== box.current
      if (e.shiftKey && (!inside || at === first)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (!inside || at === last)) {
        e.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      // Only if the focus is still ours to give back (the page may have moved on, e.g. after a delete).
      if (before?.isConnected && (!document.activeElement || document.activeElement === document.body || box.current?.contains(document.activeElement))) {
        before.focus()
      }
    }
  }, [open])

  if (!open) return null
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div ref={box} className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onMouseDown={(e) => e.stopPropagation()}>
        <h3 id={titleId}>{title}</h3>
        {children && <div className="modal-body">{children}</div>}
        {actions && <div className="modal-actions">{actions}</div>}
      </div>
    </div>
  )
}
