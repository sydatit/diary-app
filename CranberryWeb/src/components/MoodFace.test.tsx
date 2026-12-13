import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { MoodFace } from './MoodFace'
import { MoodPicker } from './MoodPicker'
import { renderApp } from '../test/render'

describe('MoodFace', () => {
  it('is an image with a name when it stands alone', () => {
    render(<MoodFace value={4} label="Good" />)
    expect(screen.getByRole('img', { name: 'Good' })).toBeInTheDocument()
  })

  it('is hidden from screen readers when the mood is already said in words beside it', () => {
    const { container } = render(<MoodFace value={4} />)
    expect(screen.queryByRole('img')).toBeNull()
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('draws a different face for each of the five moods, and no emoji', () => {
    const drawings = [1, 2, 3, 4, 5].map((value) => {
      const { container } = render(<MoodFace value={value} />)
      expect(container.textContent).toBe('')
      return container.innerHTML.replace(/mood-\d/, '')
    })
    expect(new Set(drawings).size).toBe(5)
  })

  it('rounds an average and keeps to the scale', () => {
    const cls = (value: number) => render(<MoodFace value={value} />).container.querySelector('svg')!.getAttribute('class')
    expect(cls(3.6)).toContain('mood-4')
    expect(cls(0)).toContain('mood-1')
    expect(cls(9)).toContain('mood-5')
  })
})

describe('MoodPicker', () => {
  it('names each face for screen readers and marks the chosen one', () => {
    renderApp(<MoodPicker value={2} onChange={() => {}} />)
    const radios = screen.getAllByRole('radio')
    expect(radios.map((r) => r.getAttribute('aria-label'))).toEqual(['Rough', 'Low', 'Okay', 'Good', 'Great'])
    expect(radios[1]).toBeChecked()
    expect(radios.every((r) => r.querySelector('svg[aria-hidden="true"]'))).toBe(true)
  })
})
