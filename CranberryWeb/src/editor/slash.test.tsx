import { createRef, useEffect, useRef } from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { Editor } from '@tiptap/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RichEditor, type RichEditorHandle } from './RichEditor'
import { fold, matchesQuery, opensMenu } from './slash'
import { LanguageProvider } from '../i18n'
import type { TextFormat } from '../types'

// As in RichEditor.test: jsdom cannot type into the editor, so text goes in through its commands, one
// character at a time where the order of keystrokes matters. Keys are real keydown events on the editor.
// Typing with a real keyboard and a real IME composition is checked in headless Chrome (scripts/).

const handle = createRef<RichEditorHandle>()
let editor: Editor

function Harness(props: { initial?: string; format?: TextFormat }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    editor = (box.current!.querySelector('.tiptap') as unknown as { editor: Editor }).editor
  }, [])
  return (
    <LanguageProvider>
      <div ref={box}>
        <RichEditor ref={handle} label="Today" initial={props.initial} initialFormat={props.format} />
      </div>
    </LanguageProvider>
  )
}

function show(props: Parameters<typeof Harness>[0] = {}) {
  render(<Harness {...props} />)
  // The editor's own focus command waits for the next frame; the element's does it now.
  act(() => {
    editor.view.dom.focus()
    editor.commands.setTextSelection(editor.state.doc.content.size)
  })
}
const type = (text: string) => {
  for (const ch of text) act(() => void editor.commands.insertContent(ch))
}
const key = (k: string, init: KeyboardEventInit = {}) => act(() => void fireEvent.keyDown(editor.view.dom, { key: k, ...init }))
const menu = () => screen.queryByRole('listbox', { name: 'Insert a block' })
const options = () => within(menu()!).getAllByRole('option').map((o) => o.textContent)
const selected = () => within(menu()!).getByRole('option', { selected: true }).textContent
const markdown = () => handle.current!.markdown()

describe('what opens the menu', () => {
  it.each(['/', 'đi bộ /', 'một\n/', '\t/'])('%j does', (line) => expect(opensMenu(line)).toBe(true))
  it.each(['1/', 'km/', 'và/', 'http:/', 'http://', '13/12/', '/ ', '/tiêu', ''])('%j does not', (line) => expect(opensMenu(line)).toBe(false))
})

describe('what the typed words find', () => {
  it('ignores Vietnamese marks and case', () => {
    expect(fold('Tiêu ĐỀ')).toBe('tieu de')
    expect(fold('Gạch đầu dòng')).toBe('gach dau dong')
  })

  // Every state a Telex ("tieeu", "ddef") or VNI ("tie6u", "d9e62") keyboard shows on the way to the word.
  it.each(['t', 'ti', 'tie', 'tiê', 'tiêu', 'tieu', 'TIEU', 'đ', 'đe', 'đê', 'đề', 'de', 'tiêuđề', 'tieude'])('%j finds "Tiêu đề"', (q) => {
    expect(matchesQuery(q, ['Tiêu đề'])).toBe(true)
  })
  it.each(['x', 'tieux', 'ieu', 'tiêu đề nữa'])('%j does not', (q) => expect(matchesQuery(q, ['Tiêu đề'])).toBe(false))
  it('an empty search finds everything', () => expect(matchesQuery('', ['Quote'])).toBe(true))
})

describe('"/" menu', () => {
  it('opens on a slash at the start of a line, with every block', () => {
    show()
    expect(menu()).toBeNull()
    type('/')
    expect(options()).toEqual(['Heading', 'Bullet list', 'Numbered list', 'To-do list', 'Quote'])
    expect(selected()).toBe('Heading')
  })

  it('opens after a space, not in the middle of a word', () => {
    show({ initial: 'km' })
    type('/')
    expect(menu()).toBeNull()
    type('h /')
    expect(menu()).not.toBeNull()
  })

  it.each(['1/2', 'và/hoặc', 'http://a.vn', '13/12/2026'])('stays shut while typing %j', (text) => {
    show()
    for (const ch of text) {
      type(ch)
      expect(menu(), `after "${ch}"`).toBeNull()
    }
  })

  // Telex and VNI spell the marks with letters and digits. None of those keystrokes is a slash.
  it.each(['tieengs Vieetj', 'tie61ng Vie65t', 'ddi booj', 'Hoom nay tooi vui', 'a/s/d/f'])('stays shut while typing %j (Telex / VNI keystrokes)', (text) => {
    show()
    for (const ch of text) {
      type(ch)
      expect(menu(), `after "${ch}"`).toBeNull()
    }
  })

  it('does not open because the cursor was put next to a slash already there', () => {
    show({ initial: 'a /' })
    expect(menu()).toBeNull()
    act(() => void editor.commands.setTextSelection(2))
    act(() => void editor.commands.setTextSelection(4))
    expect(menu()).toBeNull()
  })

  it('narrows as you type, without marks or with them', () => {
    show()
    type('/tie')
    expect(options()).toEqual(['Heading'])
    type('u')
    expect(options()).toEqual(['Heading'])
    act(() => void editor.commands.deleteRange({ from: 2, to: 6 }))
    type('trích')
    expect(options()).toEqual(['Quote'])
  })

  it('finds a block by its name in the other language too', () => {
    show()
    type('/todo')
    expect(options()).toEqual(['To-do list'])
  })

  it('hides when nothing matches, and a space ends it', () => {
    show()
    type('/xyz')
    expect(menu()).toBeNull()
    act(() => void editor.commands.deleteRange({ from: 2, to: 5 }))
    expect(menu()).not.toBeNull()
    type('q ')
    expect(menu()).toBeNull()
    act(() => void editor.commands.deleteRange({ from: 3, to: 4 }))
    expect(menu()).toBeNull()
  })

  it.each([
    ['Heading', 0, '## chữ'],
    ['Bullet list', 1, '- chữ'],
    ['Numbered list', 2, '1. chữ'],
    ['To-do list', 3, '- [ ] chữ'],
    ['Quote', 4, '> chữ'],
  ])('arrow keys and Enter choose %s', (name, downs, expected) => {
    show()
    type('/')
    for (let i = 0; i < downs; i++) key('ArrowDown')
    expect(selected()).toBe(name)
    key('Enter')
    expect(menu()).toBeNull()
    expect(editor.getText().trim()).toBe('')
    type('chữ')
    expect(markdown()).toBe(expected)
  })

  it('the arrows wrap around', () => {
    show()
    type('/')
    key('ArrowUp')
    expect(selected()).toBe('Quote')
    key('ArrowDown')
    expect(selected()).toBe('Heading')
  })

  it('a tap chooses, and takes only the slash and the search out of the line', () => {
    show({ initial: 'đi bộ' })
    type(' /gach')
    fireEvent.click(within(menu()!).getByRole('option', { name: 'Bullet list' }))
    expect(menu()).toBeNull()
    expect(markdown()).toBe('- đi bộ')
  })

  it('pressing in the menu does not take the cursor out of the text', () => {
    show()
    type('/')
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    within(menu()!).getByRole('option', { name: 'Quote' }).dispatchEvent(press)
    expect(press.defaultPrevented).toBe(true)
  })

  it('Escape closes it and leaves the text; typing on does not bring it back', () => {
    show()
    type('/ti')
    key('Escape')
    expect(menu()).toBeNull()
    type('m')
    expect(menu()).toBeNull()
    expect(markdown()).toBe('/tim')
  })

  it('leaves Enter to the keyboard while it is composing a character', () => {
    show()
    type('/tie')
    // What a Telex / VNI keyboard that composes sends when Enter confirms the word.
    act(() => void fireEvent.compositionStart(editor.view.dom))
    key('Enter', { isComposing: true, keyCode: 229 })
    expect(menu()).not.toBeNull()
    act(() => void fireEvent.compositionEnd(editor.view.dom))
    expect(markdown()).toBe('/tie')
  })

  it('choosing what the line already is changes nothing but the typed search', () => {
    show({ initial: '- một', format: 'md' })
    // In the list item, not on the empty line the editor keeps after the list.
    act(() => void editor.commands.setTextSelection(6))
    type(' /')
    key('ArrowDown')
    key('Enter')
    expect(markdown()).toBe('- một')
  })

  it('closes when the cursor leaves the text', () => {
    show()
    type('/')
    act(() => void editor.view.dom.blur())
    expect(menu()).toBeNull()
  })

  it('keys go to the editor as usual when the menu is shut', () => {
    show({ initial: 'chữ' })
    const down = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    act(() => void editor.view.dom.dispatchEvent(down))
    expect(down.defaultPrevented).toBe(false)
  })
})

describe('bar over selected text', () => {
  const bar = () => screen.queryByRole('toolbar', { name: 'Format the selected text' })
  const fine = (matches: boolean) =>
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ ...({} as MediaQueryList), matches: matches && query.includes('pointer: fine'), media: query, addEventListener: () => {}, removeEventListener: () => {} }))
  afterEach(() => vi.restoreAllMocks())

  it('shows over a selection on a mouse-and-keyboard device, and formats it', () => {
    fine(true)
    show({ initial: 'đi bộ' })
    expect(bar()).toBeNull()
    act(() => void editor.commands.setTextSelection({ from: 1, to: 3 }))
    const bold = within(bar()!).getByRole('button', { name: 'Bold' })
    expect(bold).toHaveAttribute('aria-pressed', 'false')

    act(() => bold.click())
    expect(markdown()).toBe('**đi** bộ')
    expect(within(bar()!).getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'true')
    act(() => within(bar()!).getByRole('button', { name: 'Italic' }).click())
    act(() => within(bar()!).getByRole('button', { name: 'Strikethrough' }).click())
    expect(markdown()).toBe('***~~đi~~*** bộ')

    act(() => void editor.commands.setTextSelection(1))
    expect(bar()).toBeNull()
  })

  it('pressing a button does not drop the selection', () => {
    fine(true)
    show({ initial: 'đi bộ' })
    act(() => void editor.commands.selectAll())
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    within(bar()!).getByRole('button', { name: 'Bold' }).dispatchEvent(press)
    expect(press.defaultPrevented).toBe(true)
  })

  it('waits for the mouse to finish dragging', () => {
    vi.useFakeTimers()
    fine(true)
    show({ initial: 'đi bộ' })
    fireEvent.mouseDown(editor.view.dom)
    act(() => void editor.commands.setTextSelection({ from: 1, to: 3 }))
    expect(bar()).toBeNull()
    fireEvent.mouseUp(document)
    act(() => void vi.runAllTimers())
    expect(bar()).not.toBeNull()
  })

  it('goes away when the cursor leaves the text', () => {
    fine(true)
    show({ initial: 'đi bộ' })
    act(() => void editor.commands.selectAll())
    expect(bar()).not.toBeNull()
    act(() => void editor.view.dom.blur())
    expect(bar()).toBeNull()
  })

  // The phone's own copy / paste menu appears in the same place; see SelectionBar.
  it('is not there on a touch screen', () => {
    fine(false)
    show({ initial: 'đi bộ' })
    act(() => void editor.commands.selectAll())
    expect(bar()).toBeNull()
  })
})
