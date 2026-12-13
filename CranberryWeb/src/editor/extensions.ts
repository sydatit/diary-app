import StarterKit from '@tiptap/starter-kit'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Placeholder } from '@tiptap/extensions'
import { Markdown } from '@tiptap/markdown'
import type { Editor } from '@tiptap/core'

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
      link: false,
      underline: false,
      code: false,
      codeBlock: false,
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Placeholder.configure({ placeholder }),
    Markdown,
  ]
}

/**
 * The Markdown to store. The editor keeps an empty paragraph after a closing list or quote so there is
 * somewhere to put the cursor; that one is not content, so trailing blank lines are dropped.
 */
export function toMarkdown(editor: Editor): string {
  return editor.getMarkdown().replace(/(\s|&nbsp;)+$/, '')
}
