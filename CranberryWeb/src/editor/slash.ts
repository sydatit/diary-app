import type { Editor } from '@tiptap/core'
import type { Transaction } from '@tiptap/pm/state'
import type { TKey } from '../i18n'

/** The "/" menu being open: where its slash is in the document, and what was typed after it. */
export interface SlashState {
  pos: number
  query: string
}

export interface SlashBlock {
  key: 'heading' | 'bullets' | 'numbers' | 'tasks' | 'quote'
  title: TKey
  /** Other words that find it, in either language. */
  words: string[]
  /** Turns the cursor's line into this block. Not a toggle: picking what the line already is leaves it. */
  run: (editor: Editor, typed: { from: number; to: number }) => void
}

const LONGEST_QUERY = 20

export const SLASH_BLOCKS: SlashBlock[] = [
  {
    key: 'heading',
    title: 'rich.heading',
    words: ['tiêu đề', 'đầu đề', 'heading', 'title', 'h2'],
    run: (e, typed) => {
      const chain = e.chain().focus().deleteRange(typed)
      if (!e.isActive('heading', { level: 2 })) chain.toggleHeading({ level: 2 })
      chain.run()
    },
  },
  {
    key: 'bullets',
    title: 'rich.bullets',
    words: ['gạch đầu dòng', 'danh sách', 'bullet', 'list'],
    run: (e, typed) => {
      const chain = e.chain().focus().deleteRange(typed)
      if (!e.isActive('bulletList')) chain.toggleBulletList()
      chain.run()
    },
  },
  {
    key: 'numbers',
    title: 'rich.numbers',
    words: ['đánh số', 'số thứ tự', 'numbered', 'ordered', 'list'],
    run: (e, typed) => {
      const chain = e.chain().focus().deleteRange(typed)
      if (!e.isActive('orderedList')) chain.toggleOrderedList()
      chain.run()
    },
  },
  {
    key: 'tasks',
    title: 'rich.tasks',
    words: ['checklist', 'việc cần làm', 'todo', 'to-do', 'task'],
    run: (e, typed) => {
      const chain = e.chain().focus().deleteRange(typed)
      if (!e.isActive('taskList')) chain.toggleTaskList()
      chain.run()
    },
  },
  {
    key: 'quote',
    title: 'rich.quote',
    words: ['trích dẫn', 'quote'],
    run: (e, typed) => {
      const chain = e.chain().focus().deleteRange(typed)
      if (!e.isActive('blockquote')) chain.toggleBlockquote()
      chain.run()
    },
  },
]

/** Lower case, without Vietnamese marks: "Tiêu đề" → "tieu de". */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
}

/**
 * Whether a slash that was just typed opens the menu: only at the start of a line or after a space.
 * So "1/2", "km/h", "và/hoặc" and "http://" never do.
 */
export function opensMenu(lineBeforeCursor: string): boolean {
  return /(^|\s)\/$/.test(lineBeforeCursor)
}

/**
 * Whether what was typed after the slash finds a block with these names. Marks are ignored, so that
 * "tieu", "tiêu" and every half-typed state a Telex or VNI keyboard goes through find "Tiêu đề".
 */
export function matchesQuery(query: string, names: string[]): boolean {
  const q = fold(query)
  if (!q) return true
  return names.some((name) => {
    const n = fold(name)
    return n.startsWith(q) || n.replace(/[\s-]/g, '').startsWith(q) || n.split(/[\s-]+/).some((word) => word.startsWith(q))
  })
}

/**
 * The menu's state after a transaction.
 *
 * It opens when the text changed and the cursor now sits right after a slash at the start of a line or
 * after a space; it never opens because the cursor was merely put next to a slash that was already
 * there. It stays open while the cursor is after that same slash with no space in between, and what is
 * between them is the search. Anything else closes it.
 */
export function nextSlashState(current: SlashState | null, tr: Transaction, canOpen: boolean): SlashState | null {
  const { selection, doc } = tr
  if (!canOpen || !selection.empty) return null
  const $cursor = selection.$from
  if (!$cursor.parent.isTextblock) return null

  if (current) {
    const pos = tr.mapping.map(current.pos)
    if (pos >= $cursor.start() && pos < $cursor.pos && doc.textBetween(pos, pos + 1) === '/') {
      const query = doc.textBetween(pos + 1, $cursor.pos, undefined, '\n')
      if (!/\s/.test(query) && query.length <= LONGEST_QUERY) return { pos, query }
    }
  }

  if (!tr.docChanged) return null
  const before = $cursor.parent.textBetween(0, $cursor.parentOffset, undefined, '\n')
  return opensMenu(before) ? { pos: $cursor.pos - 1, query: '' } : null
}
