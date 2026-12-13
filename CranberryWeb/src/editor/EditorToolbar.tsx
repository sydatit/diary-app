import type { ReactNode } from 'react'
import { useEditorState } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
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

const TOOLS: Tool[] = [
  { key: 'heading', title: 'rich.heading', icon: <Heading size={SIZE} />, active: (e) => e.isActive('heading'), run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run() },
  { key: 'bold', title: 'rich.bold', icon: <Bold size={SIZE} />, active: (e) => e.isActive('bold'), run: (e) => e.chain().focus().toggleBold().run() },
  { key: 'italic', title: 'rich.italic', icon: <Italic size={SIZE} />, active: (e) => e.isActive('italic'), run: (e) => e.chain().focus().toggleItalic().run() },
  { key: 'strike', title: 'rich.strike', icon: <Strikethrough size={SIZE} />, active: (e) => e.isActive('strike'), run: (e) => e.chain().focus().toggleStrike().run() },
  { key: 'bullets', title: 'rich.bullets', icon: <List size={SIZE} />, active: (e) => e.isActive('bulletList'), run: (e) => e.chain().focus().toggleBulletList().run() },
  { key: 'numbers', title: 'rich.numbers', icon: <ListOrdered size={SIZE} />, active: (e) => e.isActive('orderedList'), run: (e) => e.chain().focus().toggleOrderedList().run() },
  { key: 'tasks', title: 'rich.tasks', icon: <ListChecks size={SIZE} />, active: (e) => e.isActive('taskList'), run: (e) => e.chain().focus().toggleTaskList().run() },
  { key: 'quote', title: 'rich.quote', icon: <Quote size={SIZE} />, active: (e) => e.isActive('blockquote'), run: (e) => e.chain().focus().toggleBlockquote().run() },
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
 */
export function EditorToolbar({ editor, focused = false }: { editor: Editor | null; focused?: boolean }) {
  const { t } = useI18n()
  const keyboardTop = useKeyboardDock(focused)
  const docked = keyboardTop !== null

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
