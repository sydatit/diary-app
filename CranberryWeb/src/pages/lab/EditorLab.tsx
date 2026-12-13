import { useEffect, useRef, useState } from 'react'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import { editorExtensions, toMarkdown } from '../../editor/extensions'
import './EditorLab.css'

// Trial page for the Notion-style editor (plan step E1). Nothing links here and nothing is sent to the
// server: the text stays in this browser. It exists to try typing Vietnamese on real phones before the
// editor goes into the journal. Vietnamese only, on purpose: it goes away once the trial is done.

const KEY = 'unplug.lab.editor'
const SAMPLE = [
  '## Hôm nay thế nào?',
  '',
  'Sáng dậy sớm đi bộ quanh hồ, **không mang điện thoại**.',
  '',
  '- Đọc được 30 trang sách',
  '- Chiều họp hơi căng',
  '',
  '- [ ] Ngủ trước 23 giờ',
  '',
  '> Chậm lại một chút.',
].join('\n')

function load(): string {
  try {
    return localStorage.getItem(KEY) ?? ''
  } catch {
    return ''
  }
}

type Tool = { label: string; title: string; active?: (e: Editor) => boolean; run: (e: Editor) => void }

const TOOLS: Tool[] = [
  { label: 'H1', title: 'Tiêu đề lớn', active: (e) => e.isActive('heading', { level: 1 }), run: (e) => e.chain().focus().toggleHeading({ level: 1 }).run() },
  { label: 'H2', title: 'Tiêu đề vừa', active: (e) => e.isActive('heading', { level: 2 }), run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run() },
  { label: 'B', title: 'In đậm', active: (e) => e.isActive('bold'), run: (e) => e.chain().focus().toggleBold().run() },
  { label: 'I', title: 'In nghiêng', active: (e) => e.isActive('italic'), run: (e) => e.chain().focus().toggleItalic().run() },
  { label: 'S', title: 'Gạch ngang', active: (e) => e.isActive('strike'), run: (e) => e.chain().focus().toggleStrike().run() },
  { label: '•', title: 'Gạch đầu dòng', active: (e) => e.isActive('bulletList'), run: (e) => e.chain().focus().toggleBulletList().run() },
  { label: '1.', title: 'Đánh số', active: (e) => e.isActive('orderedList'), run: (e) => e.chain().focus().toggleOrderedList().run() },
  { label: '☑', title: 'Việc cần làm', active: (e) => e.isActive('taskList'), run: (e) => e.chain().focus().toggleTaskList().run() },
  { label: '❝', title: 'Trích dẫn', active: (e) => e.isActive('blockquote'), run: (e) => e.chain().focus().toggleBlockquote().run() },
  { label: '↶', title: 'Hoàn tác', run: (e) => e.chain().focus().undo().run() },
  { label: '↷', title: 'Làm lại', run: (e) => e.chain().focus().redo().run() },
]

export default function EditorLab() {
  const [markdown, setMarkdown] = useState(load)
  const [log, setLog] = useState<string[]>([])
  const [showLog, setShowLog] = useState(false)
  const [roundTrip, setRoundTrip] = useState<string | null>(null)
  const wrap = useRef<HTMLDivElement>(null)

  const editor = useEditor({
    extensions: editorExtensions('Gõ thử ở đây…  Thử "- ", "1. ", "# ", "> ", "[ ] "'),
    content: load(),
    contentType: 'markdown',
    onUpdate: ({ editor }) => {
      const md = toMarkdown(editor)
      setMarkdown(md)
      setRoundTrip(null)
      try {
        localStorage.setItem(KEY, md)
      } catch {
        /* storage unavailable: the text just isn't kept across reloads */
      }
    },
  })

  // Which toolbar buttons are lit; re-read on every editor change.
  const active = useEditorState({
    editor,
    selector: ({ editor }) => (editor ? TOOLS.map((t) => !!t.active?.(editor)) : []),
  })

  // What the keyboard actually sent: the thing to look at when Vietnamese typing misbehaves.
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const add = (line: string) => setLog((l) => [...l.slice(-59), line])
    const onBefore = (e: Event) => {
      const ev = e as InputEvent
      add(`beforeinput ${ev.inputType} ${JSON.stringify(ev.data)}${ev.isComposing ? ' (đang ghép)' : ''}`)
    }
    const onComp = (e: Event) => add(`${e.type} ${JSON.stringify((e as CompositionEvent).data)}`)
    el.addEventListener('beforeinput', onBefore, true)
    el.addEventListener('compositionstart', onComp, true)
    el.addEventListener('compositionend', onComp, true)
    return () => {
      el.removeEventListener('beforeinput', onBefore, true)
      el.removeEventListener('compositionstart', onComp, true)
      el.removeEventListener('compositionend', onComp, true)
    }
  }, [])

  if (!editor) return null

  function setContent(md: string) {
    editor!.chain().setContent(md, { contentType: 'markdown' }).focus('end').run()
    const out = toMarkdown(editor!)
    setMarkdown(out)
    try {
      localStorage.setItem(KEY, out)
    } catch {
      /* see above */
    }
  }

  // Save and open again, as the journal will: the text must come back the same.
  function checkRoundTrip() {
    const before = toMarkdown(editor!)
    editor!.commands.setContent(before, { contentType: 'markdown' })
    const after = toMarkdown(editor!)
    setMarkdown(after)
    setRoundTrip(before === after ? 'Giống hệt sau khi lưu và mở lại.' : `KHÁC sau khi lưu và mở lại.\n--- trước ---\n${before}\n--- sau ---\n${after}`)
  }

  return (
    <div className="page narrow">
      <header className="page-head">
        <div>
          <p className="eyebrow">Thử nghiệm · không lưu lên máy chủ</p>
          <h1>Ô soạn thảo mới</h1>
        </div>
      </header>

      <div className="stack">
        <div className="lab-toolbar" role="toolbar" aria-label="Định dạng">
          {TOOLS.map((tool, i) => (
            <button
              key={tool.label}
              type="button"
              title={tool.title}
              aria-label={tool.title}
              aria-pressed={tool.active ? !!active?.[i] : undefined}
              // Keep the keyboard open: a tap on the bar must not take focus from the text.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => tool.run(editor)}
            >
              {tool.label}
            </button>
          ))}
        </div>

        <div className="lab-editor" ref={wrap}>
          <EditorContent editor={editor} />
        </div>

        <div className="row">
          <button type="button" className="btn btn-secondary" onClick={() => setContent(SAMPLE)}>
            Chèn bài mẫu
          </button>
          <button type="button" className="btn btn-secondary" onClick={checkRoundTrip}>
            Lưu rồi mở lại
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => setContent('')}>
            Xoá hết
          </button>
        </div>
        {roundTrip && (
          <pre className="lab-out" data-testid="round-trip">
            {roundTrip}
          </pre>
        )}

        <div>
          <p className="muted small">Markdown sẽ được lưu ({markdown.length} ký tự):</p>
          <pre className="lab-out" data-testid="markdown">
            {markdown || '(trống)'}
          </pre>
        </div>

        <div>
          <button type="button" className="btn btn-ghost" onClick={() => setShowLog((v) => !v)}>
            {showLog ? 'Ẩn' : 'Hiện'} nhật ký bàn phím ({log.length})
          </button>
          {showLog && (
            <>
              <pre className="lab-out lab-log">{log.join('\n') || '(chưa có gì)'}</pre>
              <p className="muted small">{navigator.userAgent}</p>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
