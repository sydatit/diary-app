import { useEffect, useState } from 'react'

/** How much shorter the visible area must get before we call it "the keyboard is open". */
const KEYBOARD_MIN = 120

/**
 * Where the bottom of the visible area is while the on-screen keyboard is open, or null when it is not.
 *
 * On phones the keyboard covers the bottom of the page without resizing it, so something pinned to the
 * bottom of the page ends up underneath. The visual viewport says what is really visible; the toolbar
 * uses this to sit right on top of the keyboard. Without a keyboard (desktop, or a phone with the
 * keyboard closed) this stays null and the toolbar keeps its normal place.
 */
export function useKeyboardDock(active: boolean): number | null {
  const [bottom, setBottom] = useState<number | null>(null)

  useEffect(() => {
    const vv = window.visualViewport
    if (!active || !vv) {
      setBottom(null)
      return
    }
    const update = () => {
      // Pinch-zoom also shrinks the visible area; that is not a keyboard.
      const zoomed = Math.abs(vv.scale - 1) > 0.01
      const open = !zoomed && vv.height < window.innerHeight - KEYBOARD_MIN
      setBottom(open ? Math.round(vv.offsetTop + vv.height) : null)
    }
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
    }
  }, [active])

  return bottom
}
