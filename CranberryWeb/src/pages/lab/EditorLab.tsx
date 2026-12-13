import { useEffect, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import { editorExtensions, toMarkdown } from '../../editor/extensions'
import { EditorToolbar } from '../../editor/EditorToolbar'
import '../../editor/RichEditor.css'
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

export default function EditorLab() {
  const [markdown, setMarkdown] = useState(load)
  const [log, setLog] = useState<string[]>([])
  const [showLog, setShowLog] = useState(false)
  const [roundTrip, setRoundTrip] = useState<string | null>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const [focused, setFocused] = useState(false)

  const editor = useEditor({
    extensions: editorExtensions('Gõ thử ở đây…  Thử "- ", "1. ", "# ", "> ", "[ ] "'),
    content: load(),
    contentType: 'markdown',
    onFocus: () => setFocused(true),
    onBlur: () => setFocused(false),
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
        <EditorToolbar editor={editor} focused={focused} />

        <div className="lab-editor rich-text" ref={wrap}>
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
