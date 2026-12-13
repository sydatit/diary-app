import { Editor } from '@tiptap/core'
import { describe, expect, it } from 'vitest'
import { editorExtensions, toMarkdown } from './extensions'
import { mdToPlain, plainToDoc } from '../lib/entryText'

/**
 * Entries written before the rich editor are plain text. Opening one and saving it without touching
 * anything must not change a single character the writer sees (plan, section 4.3).
 */
const SAMPLES: Record<string, string> = {
  'several lines': 'Sáng dậy sớm.\nĐi bộ 30 phút.\nTối đọc sách.',
  'blank lines between paragraphs': 'Đoạn một.\n\nĐoạn hai.\n\n\nĐoạn ba sau hai dòng trống.',
  'lines that start with a dash': '- không cầm điện thoại buổi sáng\n- gọi cho mẹ\nrồi một dòng thường ngay sau',
  'stars, underscores and hashes': '2 * 3 = 6, tên_tệp_dài.txt, #hashtag, **không đậm**, _không nghiêng_, ~~không gạch~~',
  'looks like a heading': '# 1 việc hôm nay\n## hai\n#không cách',
  'looks like a numbered list': '1. dậy sớm\n2) tập\n10. ngủ\n1.5 lít nước',
  'looks like a quote or a checkbox': '> mẹ nói vậy\n[ ] chưa làm\n[x] đã làm\n- [ ] gạch và ô',
  'dividers and underlines': 'trên\n---\n***\n___\n===\n- - -\ndưới',
  'plus and table-like': '+ điểm cộng\n| giờ | việc |\n|---|---|\n| 6h | dậy |',
  'indented lines': '  hai cách\n    bốn cách\n        tám cách\n\tmột tab',
  'html and entities': '<b>không đậm</b> <script>alert(1)</script> a < b && c > d &amp; &nbsp; &#32;',
  'backslashes and backticks': 'C:\\Users\\me `mã` \\* \\\\',
  'web and mail addresses': 'xem http://example.com/a_b_c?x=1&y=2 và www.vi_du.vn, thư ten_toi@vi_du.vn',
  'spaces inside a line': 'a  b   c    d',
  'vietnamese, composed': 'Tiếng Việt: ngã ba Đồng Lộc, ở Huế, "nghỉ ngơi", đường về quê mẹ, ưỡn ẹo',
  'vietnamese, stacked marks (decomposed)': 'Tiếng Việt: ngã ba Đồng Lộc, phở tái, ưỡn ẹo, NGUYỄN'.normalize('NFD'),
  'emoji and symbols': 'Hôm nay 😀👍🏽 — “ngoặc cong” … 100% ✓ 3 < 5',
  'one very long line': 'chữ '.repeat(600).trim(),
}

const editor = (content: unknown, markdown = false) =>
  new Editor({ extensions: editorExtensions(), content: content as never, ...(markdown ? { contentType: 'markdown' as const } : {}) })

describe('an old plain-text entry, opened and saved untouched', () => {
  it.each(Object.entries(SAMPLES))('%s', (_name, plain) => {
    const opened = editor(plainToDoc(plain))
    // What the writer sees on opening: the same lines, as paragraphs.
    expect(opened.getText({ blockSeparator: '\n' })).toBe(plain)

    const saved = toMarkdown(opened)
    const reopened = editor(saved, true)

    // Reopened, it is the same document: no line became a list, heading, quote, divider or link.
    expect(reopened.getJSON()).toEqual(plainToDoc(plain))
    expect(reopened.getText({ blockSeparator: '\n' })).toBe(plain)
    // Cards and search show the same words too.
    expect(mdToPlain(saved)).toBe(plain)
    // And saving again changes nothing more.
    expect(toMarkdown(reopened)).toBe(saved)
  })

  it('does not go through the Markdown reader on first opening (that would merge lines and make lists)', () => {
    const plain = '- một\ndòng thường\n# hai'
    const wrong = editor(plain, true).getJSON()
    expect(wrong).not.toEqual(plainToDoc(plain))
  })
})

describe('mdToPlain agrees with the editor about rich entries', () => {
  it.each([
    '# Tiêu đề\n\nĐoạn **đậm** *nghiêng* ~~gạch~~',
    '- một\n- hai\n\n1. a\n2. b',
    '- [ ] việc\n- [x] xong',
    '> trích dẫn **đậm**',
    'trên\n\n---\n\ndưới',
    '## 2 \\* 3 \\_ \\[x\\] &lt;b&gt;',
  ])('%j', (md) => {
    const words = (s: string) => s.split(/\s+/).filter(Boolean).join(' ')
    expect(words(mdToPlain(md))).toBe(words(editor(md, true).getText({ blockSeparator: '\n' })))
  })
})
