import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { UrgeSlider } from './UrgeSlider'
import { LanguageProvider } from '../i18n'

function show(value = 4) {
  const onChange = vi.fn()
  const { container } = render(
    <LanguageProvider>
      <UrgeSlider value={value} onChange={onChange} />
    </LanguageProvider>,
  )
  const track = container.querySelector('.level-scale') as HTMLElement
  // jsdom does no layout: a 300 px wide track, 30 px a notch
  track.getBoundingClientRect = () => ({ left: 20, width: 300, top: 0, height: 44, right: 320, bottom: 44, x: 20, y: 0, toJSON: () => ({}) })
  return { onChange, track }
}
// jsdom has no PointerEvent: a mouse event of that name, with the pointer's fields added.
function pointer(el: HTMLElement, type: string, clientX: number, pointerType = 'touch') {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button: 0 })
  Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: pointerType } })
  fireEvent(el, e)
}

describe('LevelSlider', () => {
  it('is a slider from 1 to 10 that says its level in words', () => {
    show(4)
    const slider = screen.getByRole('slider', { name: 'Urge' })
    expect(slider).toHaveValue('4')
    expect(slider).toHaveAttribute('min', '1')
    expect(slider).toHaveAttribute('max', '10')
    expect(slider).toHaveAttribute('aria-valuetext', '4/10 · Mild')
  })

  it('the keyboard and screen readers change it through the range input', () => {
    const { onChange } = show(4)
    fireEvent.change(screen.getByRole('slider'), { target: { value: '5' } })
    expect(onChange).toHaveBeenCalledWith(5)
  })

  it('a tap picks the notch under the finger', () => {
    const { onChange, track } = show(4)
    pointer(track, 'pointerdown', 20 + 30 * 7 + 5) // inside the 8th notch
    expect(onChange).not.toHaveBeenCalled()
    pointer(track, 'pointerup', 20 + 30 * 7 + 5)
    expect(onChange).toHaveBeenCalledWith(8)
  })

  it('a sideways drag slides, and stays within 1 and 10', () => {
    const { onChange, track } = show(4)
    pointer(track, 'pointerdown', 125)
    pointer(track, 'pointermove', 128) // not yet a slide
    expect(onChange).not.toHaveBeenCalled()
    pointer(track, 'pointermove', 200)
    expect(onChange).toHaveBeenLastCalledWith(7)
    pointer(track, 'pointermove', 900)
    expect(onChange).toHaveBeenLastCalledWith(10)
    pointer(track, 'pointermove', -50)
    expect(onChange).toHaveBeenLastCalledWith(1)
  })

  it('a finger that scrolls the page over it changes nothing', () => {
    const { onChange, track } = show(4)
    pointer(track, 'pointerdown', 260)
    pointer(track, 'pointercancel', 262)
    pointer(track, 'pointerup', 262)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('a mouse press picks at once', () => {
    const { onChange, track } = show(4)
    pointer(track, 'pointerdown', 30, 'mouse')
    expect(onChange).toHaveBeenCalledWith(1)
  })
})
