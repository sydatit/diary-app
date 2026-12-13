import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { Bold, Italic, Strikethrough } from 'lucide-react'
import { useI18n, type TKey } from '../i18n'

const MARKS: { name: 'bold' | 'italic' | 'strike'; title: TKey; icon: JSX.Element; run: (e: Editor) => void }[] = [
  { name: 'bold', title: 'rich.bold', icon: <Bold size={17} />, run: (e) => e.chain().focus().toggleBold().run() },
  { name: 'italic', title: 'rich.italic', icon: <Italic size={17} />, run: (e) => e.chain().focus().toggleItalic().run() },
  { name: 'strike', title: 'rich.strike', icon: <Strikethrough size={17} />, run: (e) => e.chain().focus().toggleStrike().run() },
]

const GAP = 8

/**
 * Whether this is a mouse-and-keyboard device.
 *
 * The bar is left out on touch screens on purpose. Selecting text there brings up the system's own menu
 * (copy / paste / look up) in the very place this bar would go, above the selection, or below it when
 * there is no room; a page cannot see that menu, move it, or know which side it took. Two bars fighting
 * for one spot is worse than none, and on a phone the same three buttons are already in the toolbar
 * docked on the keyboard.
 */
export function hasFinePointer(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(hover: hover) and (pointer: fine)').matches
}

interface Shown {
  from: number
  to: number
  on: boolean[]
}

/**
 * A small bar over the selected text: bold, italic, strikethrough. Desktop only, see `hasFinePointer`.
 * Rendered inside the editor's `.rich-wrap`, which it is positioned against.
 */
export function SelectionBar({ editor }: { editor: Editor | null }) {
  const { t } = useI18n()
  const [enabled] = useState(hasFinePointer)
  const [shown, setShown] = useState<Shown | null>(null)
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null)
  const bar = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!editor || !enabled) return
    let dragging = false
    const update = () => {
      if (editor.isDestroyed) return
      const { selection, doc } = editor.state
      const wanted =
        !dragging &&
        editor.isEditable &&
        editor.view.hasFocus() &&
        !selection.empty &&
        doc.textBetween(selection.from, selection.to, ' ').trim() !== ''
      setShown(wanted ? { from: selection.from, to: selection.to, on: MARKS.map((m) => editor.isActive(m.name)) } : null)
    }
    const hide = () => setShown(null)
    // Not while the mouse is still dragging the selection out: the bar would chase the pointer.
    const down = () => {
      dragging = true
      hide()
    }
    const up = () => {
      if (!dragging) return
      dragging = false
      // After the editor has taken the final selection from the browser.
      setTimeout(update)
    }
    const dom = editor.view.dom
    dom.addEventListener('mousedown', down)
    document.addEventListener('mouseup', up)
    editor.on('transaction', update)
    editor.on('focus', update)
    editor.on('blur', hide)
    return () => {
      dom.removeEventListener('mousedown', down)
      document.removeEventListener('mouseup', up)
      editor.off('transaction', update)
      editor.off('focus', update)
      editor.off('blur', hide)
    }
  }, [editor, enabled])

  const from = shown?.from
  const to = shown?.to

  // Centred over the selection; under it when the page's sticky toolbar is in the way above.
  useLayoutEffect(() => {
    if (!editor || from === undefined || to === undefined) {
      setPlace(null)
      return
    }
    const width = bar.current?.offsetWidth ?? 0
    const height = bar.current?.offsetHeight ?? 0
    try {
      const wrap = editor.view.dom.closest('.rich-wrap')?.getBoundingClientRect()
      if (!wrap) throw new Error('not laid out')
      const start = editor.view.coordsAtPos(from)
      const end = editor.view.coordsAtPos(to, -1)
      const oneLine = Math.abs(start.top - end.top) < 4
      const centre = oneLine ? (start.left + end.right) / 2 : wrap.left + wrap.width / 2
      const sticky = document.querySelector('.rich-toolbar-slot')?.getBoundingClientRect()
      const ceiling = sticky && sticky.top < start.top ? sticky.bottom : 0
      const above = start.top - height - GAP
      const top = above >= ceiling + 2 ? above : end.bottom + GAP
      setPlace({ left: Math.max(0, Math.min(centre - wrap.left - width / 2, wrap.width - width)), top: top - wrap.top })
    } catch {
      // No layout to measure (tests): anywhere will do.
      setPlace({ left: 0, top: 0 })
    }
  }, [editor, from, to])

  if (!editor || !shown) return null
  return (
    <div
      ref={bar}
      className="selection-bar"
      role="toolbar"
      aria-label={t('rich.selection')}
      style={place ? { left: place.left, top: place.top } : { visibility: 'hidden' }}
      // A click on the bar must not drop the selection it is about.
      onMouseDown={(e) => e.preventDefault()}
    >
      {MARKS.map((mark, i) => (
        <button key={mark.name} type="button" title={t(mark.title)} aria-label={t(mark.title)} aria-pressed={shown.on[i]} onClick={() => mark.run(editor)}>
          {mark.icon}
        </button>
      ))}
    </div>
  )
}
