import { createRef, useEffect, useRef, useState } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import type { Editor } from '@tiptap/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RichEditor, type RichEditorHandle } from './RichEditor'
import { EditorToolbar } from './EditorToolbar'
import { LanguageProvider } from '../i18n'
import type { TextFormat } from '../types'

// jsdom cannot type into a contenteditable in a way that means anything, so these tests drive the
// editor through its commands and the toolbar's buttons. Real typing is checked in a real browser.

const handle = createRef<RichEditorHandle>()
let editor: Editor

function Harness(props: { initial?: string; format?: TextFormat; readOnly?: boolean; focused?: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const [bound, setBound] = useState<Editor | null>(null)
  useEffect(() => {
    editor = (box.current!.querySelector('.tiptap') as unknown as { editor: Editor }).editor
    setBound(editor)
  }, [])
  return (
    <LanguageProvider>
      <EditorToolbar editor={bound} focused={props.focused} />
      <div ref={box}>
        <RichEditor ref={handle} label="How was today?" placeholder="Write here…" initial={props.initial} initialFormat={props.format} readOnly={props.readOnly} />
      </div>
    </LanguageProvider>
  )
}

const show = (props: Parameters<typeof Harness>[0] = {}) => render(<Harness {...props} />)
const field = () => screen.getByRole('textbox', { name: 'How was today?' })
const tool = (name: string) => screen.getByRole('button', { name })
const press = (name: string) => act(async () => tool(name).click())

describe('RichEditor', () => {
  it('is a labelled text box with a hint while empty', () => {
    show()
    expect(field()).toHaveAttribute('contenteditable', 'true')
    expect(field()).toHaveAttribute('aria-multiline', 'true')
    expect(field().querySelector('p')).toHaveAttribute('data-placeholder', 'Write here…')
    expect(handle.current!.markdown()).toBe('')
  })

  it('opens a plain-text entry line by line, not as Markdown', () => {
    show({ initial: '- sữa\n# 1 việc\n**không đậm**', format: 'plain' })
    expect([...field().children].map((el) => `${el.tagName}:${el.textContent}`)).toEqual(['P:- sữa', 'P:# 1 việc', 'P:**không đậm**'])
    expect(handle.current!.markdown()).toBe('\\- sữa\n\n\\# 1 việc\n\n\\*\\*không đậm\\*\\*')
  })

  it('opens a Markdown entry with its formatting and stores it unchanged', () => {
    const md = '## Hôm nay\n\nĐi bộ **30 phút**, *không* mang ~~điện thoại~~ máy.\n\n- một\n- hai\n\n1. a\n2. b\n\n- [ ] ngủ sớm\n- [x] gọi cho mẹ\n\n> Chậm lại.'
    show({ initial: md, format: 'md' })
    expect(field().querySelector('h2')).toHaveTextContent('Hôm nay')
    expect(field().querySelector('strong')).toHaveTextContent('30 phút')
    expect(field().querySelector('em')).toHaveTextContent('không')
    expect(field().querySelector('s')).toHaveTextContent('điện thoại')
    expect(field().querySelectorAll('ul:not([data-type]) > li')).toHaveLength(2)
    expect(field().querySelectorAll('ol > li')).toHaveLength(2)
    expect(field().querySelectorAll('ul[data-type="taskList"] > li[data-checked="true"]')).toHaveLength(1)
    expect(field().querySelector('blockquote')).toHaveTextContent('Chậm lại.')
    expect(handle.current!.markdown()).toBe(md)
  })

  it('can be locked while something else writes into it', () => {
    const { rerender } = show({ initial: 'chữ', readOnly: true })
    expect(field()).toHaveAttribute('contenteditable', 'false')
    expect(tool('Bold')).toBeDisabled()
    rerender(<Harness initial="chữ" readOnly={false} />)
    expect(field()).toHaveAttribute('contenteditable', 'true')
    expect(tool('Bold')).toBeEnabled()
  })

  it('shows a voice note after what was written, and can put the old text back', () => {
    show({ initial: '- đã viết\n\n', format: 'md' })
    const before = handle.current!.snapshot()

    act(() => handle.current!.showAppended(before, 'Sáng nay'))
    expect(handle.current!.markdown()).toBe('- đã viết\n\nSáng nay')
    // The next piece replaces the previous one; it does not pile up. Lines that look like Markdown stay text.
    act(() => handle.current!.showAppended(before, 'Sáng nay đi bộ\n\n- không phải gạch đầu dòng  \n'))
    expect(handle.current!.markdown()).toBe('- đã viết\n\nSáng nay đi bộ\n\n\\- không phải gạch đầu dòng')
    expect(field().querySelectorAll('ul > li')).toHaveLength(1)

    act(() => handle.current!.restore(before))
    expect(handle.current!.markdown()).toBe('- đã viết')
  })
})

describe('toolbar', () => {
  it.each([
    ['Heading', '## chữ'],
    ['Bold', '**chữ**'],
    ['Italic', '*chữ*'],
    ['Strikethrough', '~~chữ~~'],
    ['Bullet list', '- chữ'],
    ['Numbered list', '1. chữ'],
    ['To-do list', '- [ ] chữ'],
    ['Quote', '> chữ'],
  ])('%s turns the selected text into %j, and back', async (name, markdown) => {
    show({ initial: 'chữ' })
    act(() => void editor.commands.setTextSelection({ from: 1, to: 4 }))
    expect(tool(name)).toHaveAttribute('aria-pressed', 'false')

    await press(name)
    expect(handle.current!.markdown()).toBe(markdown)
    expect(tool(name)).toHaveAttribute('aria-pressed', 'true')

    await press(name)
    expect(handle.current!.markdown()).toBe('chữ')
    expect(tool(name)).toHaveAttribute('aria-pressed', 'false')
  })

  // After "select all" the selection also holds the empty line the editor keeps after a list or a quote.
  it.each([
    ['Heading', '## một\n\n## hai'],
    ['Bullet list', '- một\n- hai'],
    ['Numbered list', '1. một\n2. hai'],
    ['To-do list', '- [ ] một\n- [ ] hai'],
    ['Quote', '> một\n>\n> hai'],
  ])('%s lights up after select-all, and turns off again (regression)', async (name, markdown) => {
    show({ initial: 'một\nhai' })
    act(() => void editor.commands.selectAll())
    await press(name)
    expect(handle.current!.markdown()).toBe(markdown)
    expect(tool(name)).toHaveAttribute('aria-pressed', 'true')
    for (const other of ['Heading', 'Bullet list', 'Numbered list', 'To-do list', 'Quote'].filter((n) => n !== name)) {
      expect(tool(other), other).toHaveAttribute('aria-pressed', 'false')
    }

    act(() => void editor.commands.selectAll())
    await press(name)
    expect(handle.current!.markdown()).toBe('một\n\nhai')
    expect(tool(name)).toHaveAttribute('aria-pressed', 'false')
  })

  it('a block button stays off when only part of the selected text is in such a block', async () => {
    show({ initial: '- một\n\nhai', format: 'md' })
    act(() => void editor.commands.selectAll())
    expect(tool('Bullet list')).toHaveAttribute('aria-pressed', 'false')
  })

  it('undoes and redoes', async () => {
    show({ initial: 'chữ' })
    expect(tool('Undo')).toBeDisabled()
    expect(tool('Redo')).toBeDisabled()

    act(() => void editor.commands.selectAll())
    await press('Bold')
    expect(tool('Undo')).toBeEnabled()

    await press('Undo')
    expect(handle.current!.markdown()).toBe('chữ')
    await press('Redo')
    expect(handle.current!.markdown()).toBe('**chữ**')
  })

  it('shows the state of the text the cursor moved to, straight away', () => {
    function Two() {
      const [active, setActive] = useState<Editor | null>(null)
      return (
        <LanguageProvider>
          <EditorToolbar editor={active} />
          <RichEditor label="First" initial="**đậm**" initialFormat="md" onFocusChange={(e, focused) => focused && setActive(e)} />
          <RichEditor label="Second" initial="thường" onFocusChange={(e, focused) => focused && setActive(e)} />
        </LanguageProvider>
      )
    }
    render(<Two />)
    expect(tool('Bold')).toBeDisabled()

    fireEvent.focus(screen.getByRole('textbox', { name: 'First' }))
    expect(tool('Bold')).toBeEnabled()
    expect(tool('Bold')).toHaveAttribute('aria-pressed', 'true')

    fireEvent.focus(screen.getByRole('textbox', { name: 'Second' }))
    expect(tool('Bold')).toHaveAttribute('aria-pressed', 'false')
  })

  it('has nothing to act on before an editor is in use', () => {
    render(
      <LanguageProvider>
        <EditorToolbar editor={null} />
      </LanguageProvider>,
    )
    for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled()
  })
})

describe('hostile content', () => {
  const win = window as unknown as { __pwned?: number }
  afterEach(() => delete win.__pwned)

  const HOSTILE = [
    '<img src=x onerror="window.__pwned=1">',
    '<script>window.__pwned=1</script>',
    '<iframe srcdoc="<script>parent.__pwned=1</script>"></iframe>',
    '<svg onload="window.__pwned=1"></svg>',
    '<a href="javascript:window.__pwned=1">bấm</a>',
    '[bấm vào đây](javascript:window.__pwned=1)',
    '![ảnh](x" onerror="window.__pwned=1)',
    '<p style="position:fixed;inset:0" onclick="window.__pwned=1">che màn hình</p>',
    '<input autofocus onfocus="window.__pwned=1">',
  ].join('\n\n')

  it.each(['md', 'plain'] as const)('stored as %s: nothing runs and no foreign element is made', async (format) => {
    show({ initial: HOSTILE, format })
    await act(async () => new Promise((r) => setTimeout(r, 20)))

    expect(win.__pwned).toBeUndefined()
    expect(field().querySelector('script, img, iframe, svg, a, input, [onclick], [onerror], [onload], [onfocus], [style*="position"], [href]')).toBeNull()
    // Only what the editor itself makes: paragraphs (and its own line-break filler).
    const made = new Set([...field().querySelectorAll('*')].map((el) => el.tagName))
    expect([...made].filter((tag) => !['P', 'BR'].includes(tag))).toEqual([])

    // What gets stored carries no live markup either.
    const stored = handle.current!.markdown()
    expect(stored).not.toMatch(/<[a-z]/i)
    // (a link whose brackets are escaped is just text)
    expect(stored).not.toMatch(/(?<!\\)\]\(\s*javascript:/i)
  })

  it('plain text shows the markup as the characters that were typed', () => {
    show({ initial: '<script>alert(1)</script>', format: 'plain' })
    expect(field()).toHaveTextContent('<script>alert(1)</script>')
  })
})

describe('toolbar on a phone keyboard', () => {
  class FakeViewport extends EventTarget {
    height = 800
    offsetTop = 0
    scale = 1
  }
  const original = Object.getOwnPropertyDescriptor(window, 'visualViewport')
  afterEach(() => {
    if (original) Object.defineProperty(window, 'visualViewport', original)
    else delete (window as { visualViewport?: unknown }).visualViewport
  })

  function fakeViewport() {
    const vv = new FakeViewport()
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
    const change = (to: Partial<FakeViewport>) =>
      act(() => {
        Object.assign(vv, to)
        vv.dispatchEvent(new Event('resize'))
      })
    return change
  }

  it('docks on top of the keyboard while typing, and goes back when the keyboard closes', () => {
    const change = fakeViewport()
    show({ focused: true })
    const bar = screen.getByRole('toolbar', { name: 'Formatting' })
    expect(bar).not.toHaveClass('is-docked')

    change({ height: 450 }) // keyboard opens: 350px of the screen is covered
    expect(bar).toHaveClass('is-docked')
    expect(bar.style.transform).toBe('translateY(calc(450px - 100%))')

    change({ offsetTop: 120 }) // the browser slid the page up under the visible area
    expect(bar.style.transform).toBe('translateY(calc(570px - 100%))')

    change({ height: 800, offsetTop: 0 })
    expect(bar).not.toHaveClass('is-docked')
    expect(bar.style.transform).toBe('')
  })

  it('stays in the page when no editor has the cursor, or when the page is only zoomed', () => {
    const change = fakeViewport()
    const { rerender } = show({ focused: false })
    const bar = screen.getByRole('toolbar', { name: 'Formatting' })
    change({ height: 450 })
    expect(bar).not.toHaveClass('is-docked')

    rerender(<Harness focused />)
    expect(bar).toHaveClass('is-docked')
    change({ height: 400, scale: 2 })
    expect(bar).not.toHaveClass('is-docked')
  })

  it('scrolls the line being typed clear of the docked bar, and leaves room at the end of the page', () => {
    const change = fakeViewport()
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    try {
      show({ focused: true, initial: 'một dòng' })
      // The cursor's line sits 20px above the keyboard: under the 52px bar.
      const coords = vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue({ left: 0, right: 0, top: 410, bottom: 430 })
      change({ height: 450 })
      expect(scrollBy).toHaveBeenLastCalledWith(0, 430 - (450 - 64))
      // keyboard (350) + bar and a gap (64)
      expect(document.documentElement.style.getPropertyValue('--keyboard-room')).toBe('414px')

      // Moving the cursor to a line that is in the clear scrolls nothing.
      scrollBy.mockClear()
      coords.mockReturnValue({ left: 0, right: 0, top: 200, bottom: 220 })
      act(() => {
        editor.commands.setTextSelection(1)
      })
      expect(scrollBy).not.toHaveBeenCalled()

      // ...and to one under the bar scrolls again.
      coords.mockReturnValue({ left: 0, right: 0, top: 420, bottom: 440 })
      act(() => {
        editor.commands.setTextSelection(3)
      })
      expect(scrollBy).toHaveBeenLastCalledWith(0, 54)

      change({ height: 800 })
      expect(document.documentElement.style.getPropertyValue('--keyboard-room')).toBe('')
    } finally {
      scrollBy.mockRestore()
    }
  })
})
