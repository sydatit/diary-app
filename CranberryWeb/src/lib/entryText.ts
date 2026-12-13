import type { Journal } from '../types'

/**
 * Reading entry texts without the editor. An entry's four texts are either plain (written in the old
 * text boxes) or Markdown (saved by the rich editor); `textFormat` says which. Nothing here imports the
 * editor library, so cards, the Today page and search stay light.
 */

export type TextField = 'dayReflection' | 'gratitude' | 'win' | 'improvement'
export const TEXT_FIELDS: TextField[] = ['dayReflection', 'gratitude', 'win', 'improvement']

/** A minimal editor document: just what `plainToDoc` produces. */
export interface PlainDoc {
  type: 'doc'
  content: { type: 'paragraph'; content?: { type: 'text'; text: string }[] }[]
}

/**
 * An old plain-text entry as an editor document: one paragraph per line, every character kept.
 * It is built directly and never read as Markdown, which would merge lines and turn "- x" or "# x"
 * into lists and headings the writer never made.
 */
export function plainToDoc(text: string | null | undefined): PlainDoc {
  const lines = (text ?? '').replace(/\r\n?/g, '\n').replace(/\s+$/, '').split('\n')
  return {
    type: 'doc',
    content: lines.map((line) => (line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' })),
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole
    const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
  })
}

/** Drops `**`, `*`, `__`, `_`, `~~` marks; a backslash-escaped character is kept as itself. */
function stripInline(line: string): string {
  let out = ''
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (c === '\\' && i + 1 < line.length && /[!-/:-@[-`{-~]/.test(line[i + 1])) {
      out += line[++i]
    } else if (c === '*' || c === '_') {
      // emphasis mark: not shown
    } else if (c === '~' && line[i + 1] === '~') {
      i++
    } else {
      out += c
    }
  }
  return decodeEntities(out)
}

function stripLine(raw: string): string | null {
  let line = raw
  if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) return null // a divider
  if (/^\s*(&nbsp;|\u00a0)\s*$/.test(line)) return '' // how the editor writes an empty paragraph
  // Quote, heading, list and checkbox marks, also nested ("> - [ ] x").
  for (;;) {
    const next = line
      .replace(/^\s*>\s?/, '')
      .replace(/^\s*#{1,6}\s+/, '')
      .replace(/^\s*(?:[-+*]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?/, '')
    if (next === line) break
    line = next
  }
  // A line break inside a paragraph is written as two trailing spaces or a trailing backslash.
  line = line.replace(/( {2,}|\\)$/, '')
  return stripInline(line)
}

/**
 * Markdown as the plain words a reader sees: no `#`, `**`, `- `, `[ ]`, `>` or escapes.
 * For previews and search only; the result is always shown as text, never as HTML.
 */
export function mdToPlain(md: string | null | undefined): string {
  if (!md) return ''
  const blocks = md.replace(/\r\n?/g, '\n').split('\n\n')
  const out: string[] = []
  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map(stripLine)
      .filter((l): l is string => l !== null)
    if (lines.length) out.push(lines.join('\n'))
  }
  return out.join('\n').replace(/\s+$/, '')
}

/** One text of an entry as plain words, whichever way it is stored. */
export function plainText(entry: Pick<Journal, TextField | 'textFormat'>, field: TextField): string {
  const value = entry[field] ?? ''
  return entry.textFormat === 'md' ? mdToPlain(value) : value
}

/** Lower case, without Vietnamese tone and vowel marks: "Sáng đẹp" -> "sang dep". */
export function foldText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
}

/**
 * Whether an entry's words contain the search text. Typed without marks ("sang") it finds every
 * marked form ("sáng", "sang", "sảng"); typed with marks it finds only that spelling.
 */
export function matchesQuery(entry: Pick<Journal, TextField | 'textFormat'>, query: string): boolean {
  const q = query.trim().normalize('NFC').toLowerCase()
  if (!q) return true
  const loose = foldText(q) === q
  return TEXT_FIELDS.some((f) => {
    const text = plainText(entry, f)
    return (loose ? foldText(text) : text.normalize('NFC').toLowerCase()).includes(q)
  })
}
