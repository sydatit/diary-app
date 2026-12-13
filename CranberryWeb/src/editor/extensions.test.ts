import { Editor } from '@tiptap/core'
import { afterEach, describe, expect, it } from 'vitest'
import { editorExtensions, toMarkdown } from './extensions'

let editor: Editor | null = null

function open(markdown = '') {
  editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions(),
    content: markdown,
    contentType: 'markdown',
  })
  return editor
}

afterEach(() => {
  editor?.destroy()
  editor = null
})

const ENTRY = [
  '# Hôm nay',
  '',
  'Một ngày **rất yên** và *nhẹ*, ~~không vội~~.',
  '',
  '- Đi bộ quanh hồ',
  '- Đọc sách',
  '',
  '1. Ngủ sớm',
  '2. Dậy sớm',
  '',
  '- [ ] Gọi cho mẹ',
  '- [x] Để điện thoại ngoài phòng ngủ',
  '',
  '> Chậm lại một chút.',
].join('\n')

describe('diary editor', () => {
  it('reads Markdown into the right blocks', () => {
    const html = open(ENTRY).getHTML()
    expect(html).toContain('<h1>Hôm nay</h1>')
    expect(html).toContain('<strong>rất yên</strong>')
    expect(html).toContain('<em>nhẹ</em>')
    expect(html).toContain('<s>không vội</s>')
    expect(html).toContain('<ul><li><p>Đi bộ quanh hồ</p></li>')
    expect(html).toContain('<ol><li><p>Ngủ sớm</p></li>')
    expect(html).toContain('data-type="taskList"')
    expect(html).toContain('data-checked="true"')
    expect(html).toContain('<blockquote><p>Chậm lại một chút.</p></blockquote>')
  })

  it('writes the same Markdown back, also after a second round', () => {
    const once = toMarkdown(open(ENTRY))
    expect(once).toBe(ENTRY)
    editor!.commands.setContent(once, { contentType: 'markdown' })
    expect(toMarkdown(editor!)).toBe(once)
  })

  it('keeps blank lines and line breaks inside a paragraph', () => {
    const e = open()
    e.commands.setContent('<p>một</p><p></p><p>hai<br>ba</p>')
    const md = toMarkdown(e)
    e.commands.setContent(md, { contentType: 'markdown' })
    expect(e.getHTML()).toBe('<p>một</p><p></p><p>hai<br>ba</p>')
    expect(toMarkdown(e)).toBe(md)
  })

  it.each([
    ['toggleBulletList', '- Việc hôm nay'],
    ['toggleOrderedList', '1. Việc hôm nay'],
    ['toggleTaskList', '- [ ] Việc hôm nay'],
    ['toggleBlockquote', '> Việc hôm nay'],
    ['toggleBold', '**Việc hôm nay**'],
    ['toggleItalic', '*Việc hôm nay*'],
    ['toggleStrike', '~~Việc hôm nay~~'],
  ] as const)('toolbar command %s gives %s', (command, markdown) => {
    const e = open('Việc hôm nay')
    e.chain().selectAll()[command]().run()
    expect(toMarkdown(e)).toBe(markdown)
  })

  it('makes headings', () => {
    const e = open('Việc hôm nay')
    e.chain().selectAll().toggleHeading({ level: 2 }).run()
    expect(toMarkdown(e)).toBe('## Việc hôm nay')
  })

  it('keeps Vietnamese text exactly, in composed form', () => {
    const text = 'Những điều mình biết ơn: ổ, ế, ặ, ữ, ợ'
    expect(open(text).getText()).toBe(text.normalize('NFC'))
  })

  it('drops scripts, event handlers and links from what it is given', () => {
    const html = open(
      'chào <img src=x onerror="window.pwned=1"> <script>window.pwned=2</script> [bấm](javascript:window.pwned=3) <a href="https://example.com">x</a>',
    ).getHTML()
    expect(html).not.toMatch(/<script|onerror|javascript:|<img|<a\b/i)
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined()
  })
})
