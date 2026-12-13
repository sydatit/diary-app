import { describe, expect, it } from 'vitest'
import { mdToPlain, plainText, plainToDoc } from './entryText'
import { firstLine } from './stats'
import type { Journal } from '../types'

const entry = (over: Partial<Journal>): Journal => ({
  journalId: 1,
  date: '2026-12-01',
  mood: 3,
  urgeLevel: 5,
  pickups: 0,
  stressLevel: null,
  dayReflection: null,
  gratitude: null,
  win: null,
  improvement: null,
  userId: 'u1',
  ...over,
})

describe('mdToPlain', () => {
  it.each([
    ['# Tiêu đề', 'Tiêu đề'],
    ['### Nhỏ hơn', 'Nhỏ hơn'],
    ['Một **đậm** và *nghiêng* và ~~gạch~~ và ***cả hai***', 'Một đậm và nghiêng và gạch và cả hai'],
    ['__đậm__ _nghiêng_', 'đậm nghiêng'],
    ['- một\n- hai\n  - con', 'một\nhai\ncon'],
    ['* sao\n+ cộng', 'sao\ncộng'],
    ['1. a\n2. b\n10) c', 'a\nb\nc'],
    ['- [ ] việc\n- [x] xong\n- [X] cũng xong', 'việc\nxong\ncũng xong'],
    ['> trích\n> hai dòng', 'trích\nhai dòng'],
    ['> - [ ] lồng **nhau**', 'lồng nhau'],
    ['trên\n\n---\n\ndưới', 'trên\ndưới'],
    ['dòng một  \ndòng hai\\\ndòng ba', 'dòng một\ndòng hai\ndòng ba'],
    ['đoạn một\n\nđoạn hai', 'đoạn một\nđoạn hai'],
  ])('%j reads as %j', (md, plain) => {
    expect(mdToPlain(md)).toBe(plain)
  })

  it('keeps characters that were escaped because the writer typed them', () => {
    expect(mdToPlain('\\- không phải gạch đầu dòng')).toBe('- không phải gạch đầu dòng')
    expect(mdToPlain('\\# không phải tiêu đề')).toBe('# không phải tiêu đề')
    expect(mdToPlain('1\\. không phải số thứ tự')).toBe('1. không phải số thứ tự')
    expect(mdToPlain('2 \\* 3 = 6, a\\_b, \\[x\\], C:\\\\tmp')).toBe('2 * 3 = 6, a_b, [x], C:\\tmp')
    expect(mdToPlain('\\---')).toBe('---')
  })

  it('turns entities back into the characters', () => {
    expect(mdToPlain('a &lt; b &amp;&amp; c &gt; d')).toBe('a < b && c > d')
    expect(mdToPlain('&lt;script&gt;alert(1)&lt;/script&gt;')).toBe('<script>alert(1)</script>')
    expect(mdToPlain('&#32;   thụt &#x41;')).toBe('    thụt A')
    expect(mdToPlain('&amp;lt; &khong;')).toBe('&lt; &khong;')
  })

  it('an empty paragraph is an empty line', () => {
    expect(mdToPlain('a\n\n\n\nb')).toBe('a\n\nb')
    expect(mdToPlain('a\n\n\n\n&nbsp;\n\nb')).toBe('a\n\n\nb')
  })

  it('leaves Vietnamese alone, composed or not', () => {
    const nfd = 'Tiếng Việt: ngã ba Đồng Lộc'.normalize('NFD')
    expect(mdToPlain(`**${nfd}**`)).toBe(nfd)
    expect(mdToPlain('- Đường về **quê mẹ** ở _Huế_')).toBe('Đường về quê mẹ ở Huế')
  })

  it('nothing in, nothing out', () => {
    expect(mdToPlain('')).toBe('')
    expect(mdToPlain(null)).toBe('')
    expect(mdToPlain(undefined)).toBe('')
    expect(mdToPlain('\n\n')).toBe('')
  })
})

describe('plainToDoc', () => {
  it('makes one paragraph per line and keeps every character', () => {
    expect(plainToDoc('- sữa *tươi*\n\n# 1\r\ncuối  ')).toEqual({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '- sữa *tươi*' }] },
        { type: 'paragraph' },
        { type: 'paragraph', content: [{ type: 'text', text: '# 1' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'cuối' }] },
      ],
    })
  })

  it('an empty text is one empty paragraph', () => {
    expect(plainToDoc('')).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] })
    expect(plainToDoc(null)).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] })
  })
})

describe('plainText', () => {
  it('strips Markdown only from entries stored as Markdown', () => {
    expect(plainText(entry({ win: '**xong** việc', textFormat: 'md' }), 'win')).toBe('xong việc')
    // An old entry: the stars are what the writer typed.
    expect(plainText(entry({ win: '**xong** việc', textFormat: 'plain' }), 'win')).toBe('**xong** việc')
    expect(plainText(entry({ win: '**xong** việc' }), 'win')).toBe('**xong** việc')
    expect(plainText(entry({}), 'win')).toBe('')
  })
})

describe('firstLine (entry cards)', () => {
  it('shows words, not Markdown marks', () => {
    expect(firstLine(entry({ dayReflection: '## Một ngày **yên**\n\n- đi bộ', textFormat: 'md' }))).toBe('Một ngày yên')
    expect(firstLine(entry({ dayReflection: '- [x] gọi cho mẹ\n- [ ] ngủ sớm', textFormat: 'md' }))).toBe('gọi cho mẹ')
  })

  it('skips a divider or empty first line', () => {
    expect(firstLine(entry({ dayReflection: '---\n\nsau vạch', textFormat: 'md' }))).toBe('sau vạch')
    expect(firstLine(entry({ dayReflection: '\n\ndòng ba' }))).toBe('dòng ba')
  })

  it('falls back through the other texts, and leaves an old entry as typed', () => {
    expect(firstLine(entry({ win: '*thắng*', textFormat: 'md' }))).toBe('thắng')
    expect(firstLine(entry({ dayReflection: '- vẫn là gạch\ndòng 2' }))).toBe('- vẫn là gạch')
    expect(firstLine(entry({}))).toBe('')
  })
})
