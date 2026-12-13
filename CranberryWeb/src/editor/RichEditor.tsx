import { forwardRef, useEffect, useId, useImperativeHandle, useRef, type ReactNode } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { Editor, JSONContent } from '@tiptap/core'
import { editorExtensions, toMarkdown } from './extensions'
import { SlashMenu } from './SlashMenu'
import { SelectionBar } from './SelectionBar'
import { plainToDoc } from '../lib/entryText'
import type { TextFormat } from '../types'
import './RichEditor.css'

export interface RichEditorHandle {
  /** What to store. */
  markdown(): string
  /** The document as it is now, to put back later with `restore`. */
  snapshot(): JSONContent
  restore(doc: JSONContent): void
  /** Shows `base` followed by one new paragraph per non-empty line of `text` (a voice note being transcribed). */
  showAppended(base: JSONContent, text: string): void
}

interface Props {
  label: string
  placeholder?: string
  /** The stored text and how it is written. Read once, when the editor is created. */
  initial?: string | null
  initialFormat?: TextFormat
  readOnly?: boolean
  /** Rendered beside the label (the voice recorder). */
  addon?: ReactNode
  onFocusChange?: (editor: Editor, focused: boolean) => void
  /** The text changed, by typing or by a command (not: the cursor moved, or the editor was locked). */
  onChange?: () => void
}

const isEmptyParagraph = (node: JSONContent | undefined) => node?.type === 'paragraph' && !node.content?.length

/**
 * One section of the writing sheet, a heading and its rich text: paragraphs, headings, bold, italic, strike, bullet / numbered / task lists and
 * quotes, stored as Markdown. Typing "/" offers the blocks, and selected text gets a small bar of its own (desktop). An entry stored as plain text is opened line by line, never as Markdown.
 *
 * The editor owns its text (it is not a controlled input); read it through the ref when saving.
 * Content only ever becomes editor nodes from a fixed list, so markup in stored text cannot run.
 */
export const RichEditor = forwardRef<RichEditorHandle, Props>(function RichEditor(
  { label, placeholder, initial, initialFormat = 'plain', readOnly = false, addon, onFocusChange, onChange },
  ref,
) {
  const labelId = useId()
  const focusChange = useRef(onFocusChange)
  focusChange.current = onFocusChange
  const change = useRef(onChange)
  change.current = onChange

  const editor = useEditor({
    extensions: editorExtensions(placeholder),
    ...(initialFormat === 'md' ? { content: initial ?? '', contentType: 'markdown' as const } : { content: plainToDoc(initial) }),
    editable: !readOnly,
    // The library would add its base rules in a <style> tag, which the Content-Security-Policy refuses.
    // They are in RichEditor.css instead.
    injectCSS: false,
    editorProps: {
      attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-labelledby': labelId, class: 'rich-input' },
      // Keep the line being typed clear of the sticky bars above and the toolbar docked on the keyboard.
      scrollMargin: { top: 84, bottom: 84, left: 0, right: 0 },
      scrollThreshold: { top: 84, bottom: 84, left: 0, right: 0 },
    },
    onFocus: ({ editor }) => focusChange.current?.(editor, true),
    onBlur: ({ editor }) => focusChange.current?.(editor, false),
    onUpdate: ({ transaction }) => {
      if (transaction.docChanged) change.current?.()
    },
  })

  useEffect(() => {
    if (editor && editor.isEditable === readOnly) editor.setEditable(!readOnly)
  }, [editor, readOnly])

  useImperativeHandle(
    ref,
    () => ({
      markdown: () => (editor ? toMarkdown(editor) : ''),
      snapshot: () => editor?.getJSON() ?? { type: 'doc', content: [] },
      restore: (doc) => {
        editor?.commands.setContent(doc)
      },
      showAppended: (base, text) => {
        if (!editor) return
        const lines = text
          .split(/\r?\n/)
          .map((l) => l.trimEnd())
          .filter((l) => l.trim())
        const kept = [...(base.content ?? [])]
        // New text starts right after what was written, not after trailing empty lines.
        while (lines.length && kept.length && isEmptyParagraph(kept[kept.length - 1])) kept.pop()
        const added = lines.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] }))
        editor.commands.setContent({ type: 'doc', content: [...kept, ...added] })
      },
    }),
    [editor],
  )

  return (
    <div className="field prompt">
      <div className="prompt-head">
        <label id={labelId} onClick={() => editor?.commands.focus()}>
          {label}
        </label>
        {addon && <div className="prompt-addon">{addon}</div>}
      </div>
      <div className="rich-wrap" aria-busy={readOnly || undefined}>
        <EditorContent editor={editor} className="rich-text" />
        <SlashMenu editor={editor} />
        <SelectionBar editor={editor} />
      </div>
    </div>
  )
})
