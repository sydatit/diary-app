import StarterKit from '@tiptap/starter-kit'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Placeholder } from '@tiptap/extensions'
import { Markdown } from '@tiptap/markdown'
import { Paragraph } from '@tiptap/extension-paragraph'
import { Marked } from 'marked'
import type { Editor } from '@tiptap/core'

/**
 * A paragraph that stays a paragraph when its Markdown is read back.
 *
 * The library escapes marks inside a line (`*`, `_`, …) but not what Markdown reads at the start of a
 * line, so a paragraph whose text is "- milk", "# 1", "1. first" or "---" would come back as a list, a
 * heading or a divider. Entries written before the rich editor are full of such lines, and they must
 * not change by being opened and saved.
 */
const LiteralParagraph = Paragraph.extend({
  renderMarkdown(node, helpers, ctx) {
    const text = (this.parent?.(node, helpers, ctx) as string | undefined) ?? ''
    return text ? text.split('\n').map(escapeLineStart).join('\n') : text
  },
})

export function escapeLineStart(line: string): string {
  return (
    line
      // four spaces or a tab would start a code block
      .replace(/^( {4}|\t)/, (ws) => (ws === '\t' ? '&#9;' : '&#32;   '))
      // "- x", "+ x", and lines of only dashes or equals signs (divider, underlined heading)
      .replace(/^(\s*)(?=[-+](\s|$)|[-=]+\s*$|(-\s*){3,}$)/, '$1\\')
      // "1. x", "2) x"
      .replace(/^(\s*\d{1,9})(?=[.)](\s|$))/, '$1\\')
      // "# x"
      .replace(/^(\s*)(?=#{1,6}(\s|$))/, '$1\\')
      // a table row
      .replace(/^(\s*)(?=\|)/, '$1\\')
  )
}

/**
 * The Markdown reader, with one change: a bare web address stays plain text. Links are not part of an
 * entry, and read as a link the address kept the backslashes that escaping puts before its underscores.
 */
const reader = new Marked({ gfm: true, tokenizer: { url: () => undefined } })

/**
 * What a diary entry may contain: paragraphs, headings, bold / italic / strike, bullet, numbered and
 * task lists, quotes and a divider. All of it has a Markdown form, which is what gets stored.
 *
 * Left out on purpose: links (nothing to click in a diary yet, and one less way to smuggle a
 * `javascript:` address in), underline (Markdown has none), inline code and code blocks.
 */
export function editorExtensions(placeholder = '') {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      paragraph: false,
      link: false,
      underline: false,
      code: false,
      codeBlock: false,
    }),
    LiteralParagraph,
    TaskList,
    TaskItem.configure({ nested: true }),
    Placeholder.configure({ placeholder }),
    Markdown.configure({ marked: reader as never }),
  ]
}

/**
 * The Markdown to store. The editor keeps an empty paragraph after a closing list or quote so there is
 * somewhere to put the cursor; that one is not content, so trailing blank lines are dropped.
 */
export function toMarkdown(editor: Editor): string {
  return editor.getMarkdown().replace(/(\s|&nbsp;)+$/, '')
}
