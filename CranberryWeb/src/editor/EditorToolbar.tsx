import { useEffect, useRef, type ReactNode } from 'react'
import { useEditorState } from '@tiptap/react'
import type { Command, Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { Bold, Heading, Italic, List, ListChecks, ListOrdered, Quote, Redo2, Strikethrough, Undo2 } from 'lucide-react'
import { useI18n, type TKey } from '../i18n'
import { useKeyboardDock } from './useKeyboardDock'

interface Tool {
  key: string
  title: TKey
  icon: ReactNode
  active?: (e: Editor) => boolean
  enabled?: (e: Editor) => boolean
  run: (e: Editor) => void
}

const SIZE = 18
/** Height of the bar (see RichEditor.css) plus a little air between it and the line being typed. */
const BAR_ROOM = 48 + 12

/**
 * Whether the selection is in a block of this kind (a heading, a list, a quote).
 *
 * The editor's own `isActive` wants every position of the selection covered. After "select all" that
 * never holds for a list or a quote: the editor keeps an empty line after them to put the cursor on,
 * and that line is in the selection. So empty lines are left out of the question here: the answer is
 * yes when every line that has text is in such a block.
 */
function inBlock(editor: Editor, name: string): boolean {
  if (editor.isActive(name)) return true
  const { selection, doc } = editor.state
  if (selection.empty) return false
  let some = false
  let all = true
  doc.nodesBetween(selection.from, selection.to, (node, pos) => {
    if (!node.isTextblock) return true
    if (node.content.size === 0) return false
    const $in = doc.resolve(pos + 1)
    let inside = false
    for (let depth = $in.depth; depth > 0; depth--) if ($in.node(depth).type.name === name) inside = true
    if (inside) some = true
    else all = false
    return false
  })
  return some && all
}

/**
 * Narrows the selection to the lines that have text, before a block is switched on or off.
 *
 * For the same reason as above: with the empty last line selected too, the editor takes a list or a
 * quote for "not one yet" and wraps it a second time instead of undoing it.
 */
const withoutEmptyEnds: Command = ({ tr, dispatch }) => {
  const { selection, doc } = tr
  if (selection.empty) return true
  let from: number | null = null
  let to: number | null = null
  doc.nodesBetween(selection.from, selection.to, (node, pos) => {
    if (!node.isTextblock) return true
    if (node.content.size > 0) {
      from ??= Math.max(selection.from, pos + 1)
      to = Math.min(selection.to, pos + 1 + node.content.size)
    }
    return false
  })
  if (from === null || to === null || (from === selection.from && to === selection.to)) return true
  if (dispatch) tr.setSelection(TextSelection.create(doc, from, to))
  return true
}

const TOOLS: Tool[] = [
  { key: 'heading', title: 'rich.heading', icon: <Heading size={SIZE} />, active: (e) => inBlock(e, 'heading'), run: (e) => e.chain().focus().command(withoutEmptyEnds).toggleHeading({ level: 2 }).run() },
  { key: 'bold', title: 'rich.bold', icon: <Bold size={SIZE} />, active: (e) => e.isActive('bold'), run: (e) => e.chain().focus().toggleBold().run() },
  { key: 'italic', title: 'rich.italic', icon: <Italic size={SIZE} />, active: (e) => e.isActive('italic'), run: (e) => e.chain().focus().toggleItalic().run() },
  { key: 'strike', title: 'rich.strike', icon: <Strikethrough size={SIZE} />, active: (e) => e.isActive('strike'), run: (e) => e.chain().focus().toggleStrike().run() },
  { key: 'bullets', title: 'rich.bullets', icon: <List size={SIZE} />, active: (e) => inBlock(e, 'bulletList'), run: (e) => e.chain().focus().command(withoutEmptyEnds).toggleBulletList().run() },
  { key: 'numbers', title: 'rich.numbers', icon: <ListOrdered size={SIZE} />, active: (e) => inBlock(e, 'orderedList'), run: (e) => e.chain().focus().command(withoutEmptyEnds).toggleOrderedList().run() },
  { key: 'tasks', title: 'rich.tasks', icon: <ListChecks size={SIZE} />, active: (e) => inBlock(e, 'taskList'), run: (e) => e.chain().focus().command(withoutEmptyEnds).toggleTaskList().run() },
  { key: 'quote', title: 'rich.quote', icon: <Quote size={SIZE} />, active: (e) => inBlock(e, 'blockquote'), run: (e) => e.chain().focus().command(withoutEmptyEnds).toggleBlockquote().run() },
  { key: 'undo', title: 'rich.undo', icon: <Undo2 size={SIZE} />, enabled: (e) => e.can().undo(), run: (e) => e.chain().focus().undo().run() },
  { key: 'redo', title: 'rich.redo', icon: <Redo2 size={SIZE} />, enabled: (e) => e.can().redo(), run: (e) => e.chain().focus().redo().run() },
]

// A number per editor, to tell them apart.
const ids = new WeakMap<Editor, number>()
let nextId = 1
function idOf(editor: Editor | null): number {
  if (!editor) return 0
  if (!ids.has(editor)) ids.set(editor, nextId++)
  return ids.get(editor)!
}

/**
 * One formatting bar for whichever editor the cursor is in (`editor`; null before any was used).
 *
 * It normally sticks to the top of the page while the text scrolls. On a phone with the keyboard open
 * (`focused` and the visible area shrunk) it docks right above the keyboard instead, so it is never
 * hidden behind it; the slot it left keeps its height so the text does not jump.
 *
 * Docked, the bar itself covers the strip right above the keyboard, which is exactly where the phone
 * puts the line that was tapped. So when it docks, and whenever the cursor moves while it is docked,
 * the page is scrolled until the cursor's line is above the bar. The page also gets extra room at its
 * end for as long (`--keyboard-room`), or its last lines could never be scrolled that high.
 */
export function EditorToolbar({ editor, focused = false, trailing }: { editor: Editor | null; focused?: boolean; /** Kept at the bar's right end, in view however far the buttons are scrolled. */ trailing?: ReactNode }) {
  const { t } = useI18n()
  const keyboardTop = useKeyboardDock(focused)
  const docked = keyboardTop !== null
  const top = useRef(keyboardTop)
  top.current = keyboardTop

  useEffect(() => {
    if (!docked || !editor) return
    const root = document.documentElement
    const reveal = () => {
      if (top.current === null || editor.isDestroyed) return
      root.style.setProperty('--keyboard-room', `${Math.max(0, window.innerHeight - top.current) + BAR_ROOM}px`)
      try {
        const caret = editor.view.coordsAtPos(editor.state.selection.head)
        const over = caret.bottom - (top.current - BAR_ROOM)
        if (over > 0) window.scrollBy(0, over)
      } catch {
        // No layout to measure (the editor is not on screen): nothing to scroll to.
      }
    }
    reveal()
    editor.on('selectionUpdate', reveal)
    return () => {
      editor.off('selectionUpdate', reveal)
      root.style.removeProperty('--keyboard-room')
    }
  }, [docked, editor])

  return (
    <div className="rich-toolbar-slot">
      <div
        className={`rich-toolbar${docked ? ' is-docked' : ''}`}
        role="toolbar"
        aria-label={t('rich.toolbar')}
        style={docked ? { transform: `translateY(calc(${keyboardTop}px - 100%))` } : undefined}
      >
        {/* Keyed by editor: moving the cursor to another text must show that text's state at once,
            not the previous one's until the next keystroke. */}
        <Buttons key={idOf(editor)} editor={editor} />
        {trailing && <span className="rich-toolbar-end">{trailing}</span>}
      </div>
    </div>
  )
}

function Buttons({ editor }: { editor: Editor | null }) {
  const { t } = useI18n()
  const state = useEditorState({
    editor,
    selector: ({ editor }) =>
      editor && editor.isEditable ? TOOLS.map((tool) => ({ on: !!tool.active?.(editor), can: tool.enabled ? tool.enabled(editor) : true })) : null,
  })
  return (
    <>
      {TOOLS.map((tool, i) => (
        <button
          key={tool.key}
          type="button"
          title={t(tool.title)}
          aria-label={t(tool.title)}
          aria-pressed={tool.active ? !!state?.[i].on : undefined}
          disabled={!editor || !state || !state[i].can}
          // A tap on the bar must not take the cursor (and the phone keyboard) away from the text.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor && tool.run(editor)}
        >
          {tool.icon}
        </button>
      ))}
    </>
  )
}
