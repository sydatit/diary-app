import type { ReactNode } from 'react'

/*
 * The five mood faces, drawn here so they look the same on every phone and computer (the system's emoji
 * did not). One style: a round outline, two eyes, a mouth, all in the colour of the mood (`.mood-1` … `.mood-5`,
 * see mood.css), from strained to calm like the level colours.
 */

const eyes = (
  <>
    <circle cx="9" cy="10" r="1.15" fill="currentColor" stroke="none" />
    <circle cx="15" cy="10" r="1.15" fill="currentColor" stroke="none" />
  </>
)

const FACES: Record<number, ReactNode> = {
  // brows raised in the middle, mouth well down
  1: (
    <>
      <path d="M7 8.1l2.7-1M17 8.1l-2.7-1" />
      {eyes}
      <path d="M8.2 16.8q3.8-3.9 7.6 0" />
    </>
  ),
  2: (
    <>
      {eyes}
      <path d="M8.6 16.2q3.4-2.3 6.8 0" />
    </>
  ),
  3: (
    <>
      {eyes}
      <path d="M8.6 15.2h6.8" />
    </>
  ),
  4: (
    <>
      {eyes}
      <path d="M8.4 14.2q3.6 3 7.2 0" />
    </>
  ),
  // eyes closed in a smile, mouth open
  5: (
    <>
      <path d="M7.5 10.6q1.5-2 3 0M13.5 10.6q1.5-2 3 0" />
      <path d="M7.6 13.6h8.8q-.4 4.4-4.4 4.4t-4.4-4.4z" fill="currentColor" fillOpacity="0.22" />
    </>
  ),
}

const level = (value: number) => Math.min(5, Math.max(1, Math.round(value)))

/** The drawing alone, in a 24 × 24 box: for use inside another SVG (the chart). */
export function MoodGlyph({ value }: { value: number }) {
  return (
    <g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9.6" className="mood-face-fill" />
      {FACES[level(value)]}
    </g>
  )
}

/**
 * A mood face. With `label` it is an image with that name for screen readers; without, it is decoration
 * next to text that already says the mood, and is hidden from them.
 */
export function MoodFace({ value, size = 20, label, className = '' }: { value: number; size?: number; label?: string; className?: string }) {
  return (
    <svg
      className={`mood-face mood-${level(value)} ${className}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      {label && <title>{label}</title>}
      <MoodGlyph value={value} />
    </svg>
  )
}
