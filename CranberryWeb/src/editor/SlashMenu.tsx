import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Editor } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Heading, List, ListChecks, ListOrdered, Quote } from 'lucide-react'
import { useI18n } from '../i18n'
import { matchesQuery, nextSlashState, SLASH_BLOCKS, type SlashBlock, type SlashState } from './slash'

const ICONS: Record<SlashBlock['key'], ReactNode> = {
  heading: <Heading size={18} />,
  bullets: <List size={18} />,
  numbers: <ListOrdered size={18} />,
  tasks: <ListChecks size={18} />,
  quote: <Quote size={18} />,
}

const GAP = 6
const keys = new PluginKey('slashMenuKeys')

interface Place {
  left: number
  top?: number
  bottom?: number
  maxHeight: number
}

/**
 * The "/" menu: type a slash at the start of a line or after a space and pick what the line becomes.
 * Typing on narrows the list, the arrow keys and Enter (or a tap) choose, Escape closes it.
 *
 * The cursor never leaves the text. The keys are caught before the editor's own, but never while the
 * keyboard is composing a character (Vietnamese Telex / VNI, or any IME): there Enter belongs to it.
 *
 * Rendered inside the editor's `.rich-wrap`, which it is positioned against.
 */
export function SlashMenu({ editor }: { editor: Editor | null }) {
  const { t } = useI18n()
  const [open, setOpen] = useState<SlashState | null>(null)
  const [index, setIndex] = useState(0)
  const [place, setPlace] = useState<Place | null>(null)
  const list = useRef<HTMLDivElement>(null)

  const items = useMemo(() => (open ? SLASH_BLOCKS.filter((b) => matchesQuery(open.query, [t(b.title), ...b.words])) : []), [open, t])
  const chosen = Math.min(index, Math.max(0, items.length - 1))

  // What the key handler and the transaction listener see: always the latest, without re-registering.
  const live = useRef({ open, items, chosen })
  live.current = { open, items, chosen }

  const set = (next: SlashState | null) => {
    const cur = live.current.open
    if (cur?.pos === next?.pos && cur?.query === next?.query) return
    if (cur?.query !== next?.query) setIndex(0)
    live.current = { ...live.current, open: next }
    setOpen(next)
  }
  const setRef = useRef(set)
  setRef.current = set

  const pick = (block: SlashBlock) => {
    const at = live.current.open
    if (!editor || !at) return
    setRef.current(null)
    block.run(editor, { from: at.pos, to: editor.state.selection.from })
  }
  const pickRef = useRef(pick)
  pickRef.current = pick

  useEffect(() => {
    if (!editor) return
    const onTransaction = ({ transaction }: { transaction: Parameters<typeof nextSlashState>[1] }) => {
      setRef.current(nextSlashState(live.current.open, transaction, editor.isEditable && editor.view.hasFocus()))
    }
    const close = () => setRef.current(null)
    editor.on('transaction', onTransaction)
    editor.on('blur', close)

    const plugin = new Plugin({
      key: keys,
      props: {
        handleKeyDown(_view, event) {
          const { open, items, chosen } = live.current
          if (!open || !items.length) return false
          if (event.isComposing || event.keyCode === 229) return false
          if (event.altKey || event.ctrlKey || event.metaKey) return false
          switch (event.key) {
            case 'ArrowDown':
              setIndex((chosen + 1) % items.length)
              return true
            case 'ArrowUp':
              setIndex((chosen - 1 + items.length) % items.length)
              return true
            case 'Enter':
            case 'Tab':
              pickRef.current(items[chosen])
              return true
            case 'Escape':
              setRef.current(null)
              return true
            default:
              return false
          }
        },
      },
    })
    // First in line, or Enter would split the paragraph before the menu hears of it.
    editor.registerPlugin(plugin, (mine, others) => [mine, ...others])
    return () => {
      editor.off('transaction', onTransaction)
      editor.off('blur', close)
      if (!editor.isDestroyed) editor.unregisterPlugin(keys)
    }
  }, [editor])

  const shown = !!editor && !!open && items.length > 0
  const pos = open?.pos

  // Under the slash; above it when there is more room there (a phone with the keyboard open).
  useLayoutEffect(() => {
    if (!shown || !editor || pos === undefined) {
      setPlace(null)
      return
    }
    const wrap = editor.view.dom.closest('.rich-wrap')?.getBoundingClientRect()
    const height = list.current?.offsetHeight ?? 0
    const width = list.current?.offsetWidth ?? 0
    try {
      const at = editor.view.coordsAtPos(pos)
      if (!wrap) throw new Error('not laid out')
      const vv = window.visualViewport
      const docked = document.querySelector('.rich-toolbar.is-docked')?.getBoundingClientRect()
      const sticky = docked ? undefined : document.querySelector('.rich-toolbar-slot')?.getBoundingClientRect()
      const floor = docked ? docked.top : vv ? vv.offsetTop + vv.height : window.innerHeight
      const ceiling = Math.max(vv?.offsetTop ?? 0, sticky && sticky.top < at.top ? sticky.bottom : 0)
      const below = floor - at.bottom - 2 * GAP
      const above = at.top - ceiling - 2 * GAP
      const left = Math.max(0, Math.min(at.left - wrap.left, wrap.width - width))
      if (height > below && above > below) setPlace({ left, bottom: wrap.bottom - at.top + GAP, maxHeight: Math.max(96, above) })
      else setPlace({ left, top: at.bottom - wrap.top + GAP, maxHeight: Math.max(96, below) })
    } catch {
      // No layout to measure (tests): anywhere will do.
      setPlace({ left: 0, top: 0, maxHeight: 320 })
    }
  }, [shown, editor, pos, items.length])

  useEffect(() => {
    const el = list.current?.children[chosen] as HTMLElement | undefined
    const box = list.current
    if (!el || !box) return
    if (el.offsetTop < box.scrollTop) box.scrollTop = el.offsetTop
    else if (el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = el.offsetTop + el.offsetHeight - box.clientHeight
  }, [chosen, shown])

  if (!shown) return null
  return (
    <div
      ref={list}
      className="slash-menu"
      role="listbox"
      aria-label={t('rich.slash')}
      style={place ? { left: place.left, top: place.top, bottom: place.bottom, maxHeight: place.maxHeight } : { visibility: 'hidden' }}
      // A tap in the menu must not take the cursor (and the phone keyboard) away from the text.
      onMouseDown={(e) => e.preventDefault()}
    >
      {items.map((block, i) => (
        <div
          key={block.key}
          role="option"
          aria-selected={i === chosen}
          className="slash-item"
          onMouseMove={() => i !== chosen && setIndex(i)}
          onClick={() => pick(block)}
        >
          {ICONS[block.key]}
          <span>{t(block.title)}</span>
        </div>
      ))}
    </div>
  )
}
