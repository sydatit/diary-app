import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// WCAG 2.x contrast, worked out from tokens.css itself so a colour change that makes text hard to read fails here.

type Tokens = Record<string, string>

function parse(block: string): Tokens {
  const out: Tokens = {}
  for (const m of block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\s*;/gi)) out[m[1]] = m[2]
  return out
}

const css = readFileSync('src/styles/tokens.css', 'utf8')
const [lightBlock, darkBlock] = css.split(":root[data-theme='dark']")
const light = parse(lightBlock)
const themes: Record<string, Tokens> = { light, dark: { ...light, ...parse(darkBlock) } }

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => {
    const v = c / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** `color-mix(in srgb, top 12%, transparent)` painted over `under`: how the level chips are drawn. */
function tint(top: string, under: string, share = 0.12): string {
  const [t, u] = [rgb(top), rgb(under)]
  return '#' + t.map((c, i) => Math.round(c * share + u[i] * (1 - share)).toString(16).padStart(2, '0')).join('')
}

const AA = 4.5
const PAGE = ['bg', 'bg-soft', 'surface', 'surface-2']
const LEVELS = ['sage', 'olive', 'amber', 'coral', 'rose']

describe.each(Object.entries(themes))('%s theme colours', (_name, t) => {
  it('defines every token both themes need', () => {
    expect(Object.keys(t).sort()).toEqual(Object.keys(light).sort())
  })

  it.each(['text', 'text-2', 'muted', 'accent'])('%s is readable on every page background', (fg) => {
    for (const bg of PAGE) expect(contrast(t[fg], t[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(AA)
  })

  it('accent is readable on its soft background, and button text on the accent', () => {
    expect(contrast(t.accent, t['accent-soft'])).toBeGreaterThanOrEqual(AA)
    expect(contrast(t['accent-text'], t.accent)).toBeGreaterThanOrEqual(AA)
    expect(contrast(t['accent-text'], t['accent-hover'])).toBeGreaterThanOrEqual(AA)
  })

  it('danger is readable as text, and as a button', () => {
    for (const bg of ['bg', 'surface', 'danger-soft']) {
      expect(contrast(t.danger, t[bg]), `danger on ${bg}`).toBeGreaterThanOrEqual(AA)
    }
    expect(contrast(t['danger-text'], t.danger)).toBeGreaterThanOrEqual(AA)
  })

  it('the "good" pill is readable', () => {
    expect(contrast(t.sage, t['good-soft'])).toBeGreaterThanOrEqual(AA)
  })

  it.each(LEVELS)('level colour %s is readable on its own tint (entry chips)', (level) => {
    for (const under of ['surface', 'surface-2']) {
      expect(contrast(t[level], tint(t[level], t[under])), `${level} chip on ${under}`).toBeGreaterThanOrEqual(AA)
    }
  })

  it('the toast (inverted colours) is readable', () => {
    expect(contrast(t.bg, t.text)).toBeGreaterThanOrEqual(AA)
  })
})
