import { useState } from 'react'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import type { Editor } from '@tiptap/core'
import { Link, Route } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import EntryEditor from './EntryEditor'
import { journalsApi } from '../api/journals'
import { usersApi } from '../api/users'
import { toISODate } from '../lib/date'
import { renderApp, signedIn } from '../test/render'
import type { Journal } from '../types'

vi.mock('../api/users', () => ({ usersApi: { profile: vi.fn() } }))
vi.mock('../api/journals', () => ({ journalsApi: { list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() } }))

// The recorder needs a microphone; a stub lets tests play its part: busy, text arriving, done, cancelled.
// One is rendered per text, in the order of the form.
interface RecorderProps {
  disabled?: boolean
  onBusyChange?: (b: boolean) => void
  onPartial?: (text: string) => void
  onSummary: (text: string) => void
  onAbort?: () => void
}
let recorders: RecorderProps[] = []
let mounted = 0
vi.mock('../components/VoiceRecorder', () => ({
  VoiceRecorder: (props: RecorderProps) => {
    const [slot] = useState(() => mounted++)
    recorders[slot] = props
    return null
  },
}))

const journals = vi.mocked(journalsApi)

const entry = (id: number, date: string): Journal => ({
  journalId: id,
  date,
  mood: 4,
  urgeLevel: 3,
  pickups: 0,
  stressLevel: 2,
  dayReflection: 'Good day',
  gratitude: null,
  win: null,
  improvement: null,
  userId: 'u1',
})

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

describe('EntryEditor', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    recorders = []
    mounted = 0
    signedIn()
    vi.mocked(usersApi.profile).mockResolvedValue({ userId: 'u1', userName: 'An', email: 'a@x.com', detoxStartDate: null })
  })
  afterEach(() => vi.useRealTimers())

  it("opens today's entry instead of starting a second one", async () => {
    journals.list.mockResolvedValue([entry(7, toISODate())])
    journals.get.mockResolvedValue(entry(7, toISODate()))
    renderApp(<EntryEditor />, {
      route: '/journal/new',
      path: '/journal/new',
      extraRoutes: <Route path="/journal/:id" element={<p>editing</p>} />,
    })
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/journal/7'))
  })

  it('does not pull the user back after they navigated away (regression)', async () => {
    const list = deferred<Journal[]>()
    journals.list.mockReturnValue(list.promise)
    renderApp(
      <>
        <EntryEditor />
        <Link to="/settings">go to settings</Link>
      </>,
      {
        route: '/journal/new',
        path: '/journal/new',
        extraRoutes: (
          <>
            <Route path="/settings" element={<p>settings page</p>} />
            <Route path="/journal/:id" element={<p>editing</p>} />
          </>
        ),
      },
    )

    // The user leaves before the list arrives; then the list says today's entry exists.
    await act(async () => screen.getByText('go to settings').click())
    expect(screen.getByTestId('location')).toHaveTextContent('/settings')
    await act(async () => list.resolve([entry(7, toISODate())]))

    expect(screen.getByTestId('location')).toHaveTextContent('/settings')
  })

  // The four texts are rich editors. jsdom cannot type into them, so tests use the editor's own commands.
  const box = (name: string) => screen.findByRole('textbox', { name })
  const editorOf = (el: HTMLElement) => (el as unknown as { editor: Editor }).editor
  const sent = (call: unknown[] | undefined) => call?.[call.length - 1] as Record<string, unknown>

  it('loads an existing entry into the form', async () => {
    journals.get.mockResolvedValue(entry(3, '2026-11-10'))
    renderApp(<EntryEditor />, { route: '/journal/3', path: '/journal/:id' })
    expect(await box('How was today?')).toHaveTextContent('Good day')
    expect(journals.get).toHaveBeenCalledWith('u1', 3)
    expect(screen.getByRole('textbox', { name: 'What am I grateful for?' })).toHaveTextContent('')
  })

  it('cannot be saved while a recording is in progress (regression)', async () => {
    journals.list.mockResolvedValue([])
    renderApp(<EntryEditor />, { route: '/journal/new', path: '/journal/new' })
    const save = await screen.findByRole('button', { name: 'Save reflection' })
    expect(save).toBeEnabled()

    await act(async () => recorders[0].onBusyChange?.(true))
    expect(save).toBeDisabled()
    await act(async () => recorders[0].onBusyChange?.(false))
    expect(save).toBeEnabled()
  })

  describe('rich text', () => {
    it('saves a new entry as Markdown', async () => {
      journals.list.mockResolvedValue([])
      journals.create.mockResolvedValue(entry(9, toISODate()))
      renderApp(<EntryEditor />, { route: '/journal/new', path: '/journal/new', extraRoutes: <Route path="/journal" element={<p>the journal</p>} /> })

      const day = editorOf(await box('How was today?'))
      const win = editorOf(screen.getByRole('textbox', { name: 'What did I do well?' }))
      act(() => {
        day.commands.setContent('Sáng đi bộ')
        day.commands.setTextSelection({ from: 6, to: 11 })
      })
      // The toolbar acts on the text the cursor is in.
      expect(screen.getByRole('button', { name: 'Bold' })).toBeDisabled() // no text has the cursor yet
      // jsdom does not give a contenteditable the focus by itself; say it the way a browser would.
      fireEvent.focus(day.view.dom)
      await waitFor(() => expect(screen.getByRole('button', { name: 'Bold' })).toBeEnabled())
      await act(async () => screen.getByRole('button', { name: 'Bold' }).click())

      fireEvent.blur(day.view.dom)
      fireEvent.focus(win.view.dom)
      act(() => void win.commands.focus('end'))
      await waitFor(() => expect(screen.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'false'))
      act(() => void win.commands.insertContent('không mở điện thoại'))
      await act(async () => screen.getByRole('button', { name: 'To-do list' }).click())

      await act(async () => screen.getByRole('button', { name: 'Save reflection' }).click())

      expect(journals.create).toHaveBeenCalledTimes(1)
      expect(sent(journals.create.mock.calls[0])).toMatchObject({
        date: toISODate(),
        textFormat: 'md',
        dayReflection: 'Sáng **đi bộ**',
        gratitude: '',
        win: '- [ ] không mở điện thoại',
        improvement: '',
      })
      await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/journal'))
    })

    it('opens an old plain-text entry line by line, and only saving turns it into Markdown', async () => {
      const old = { ...entry(3, '2026-11-10'), dayReflection: '- dậy sớm\n# 1 việc *quan trọng*\ndòng thường', win: 'a_b', textFormat: 'plain' as const }
      journals.get.mockResolvedValue(old)
      renderApp(<EntryEditor />, { route: '/journal/3', path: '/journal/:id', extraRoutes: <Route path="/journal" element={<p>the journal</p>} /> })

      const day = await box('How was today?')
      // Three lines, three paragraphs: no list, no heading, no italics were made up.
      expect([...day.children].map((el) => `${el.tagName}:${el.textContent}`)).toEqual(['P:- dậy sớm', 'P:# 1 việc *quan trọng*', 'P:dòng thường'])
      expect(journals.update).not.toHaveBeenCalled()

      await act(async () => screen.getByRole('button', { name: 'Save changes' }).click())

      expect(journals.update).toHaveBeenCalledTimes(1)
      expect(sent(journals.update.mock.calls[0])).toMatchObject({
        textFormat: 'md',
        dayReflection: '\\- dậy sớm\n\n\\# 1 việc \\*quan trọng\\*\n\ndòng thường',
        win: 'a\\_b',
        gratitude: '',
        mood: 4,
        urgeLevel: 3,
      })
    })

    it('opens a Markdown entry with its formatting and saves it unchanged', async () => {
      const md = '## Tốt\n\n- [x] gọi cho mẹ\n- [ ] ngủ sớm\n\n> **Chậm** lại.'
      journals.get.mockResolvedValue({ ...entry(3, '2026-11-10'), dayReflection: md, textFormat: 'md' })
      renderApp(<EntryEditor />, { route: '/journal/3', path: '/journal/:id', extraRoutes: <Route path="/journal" element={<p>the journal</p>} /> })

      const day = await box('How was today?')
      expect(day.querySelector('h2')).toHaveTextContent('Tốt')
      expect(day.querySelectorAll('ul[data-type="taskList"] > li')).toHaveLength(2)
      expect(day.querySelector('blockquote strong')).toHaveTextContent('Chậm')

      await act(async () => screen.getByRole('button', { name: 'Save changes' }).click())
      expect(sent(journals.update.mock.calls[0])).toMatchObject({ textFormat: 'md', dayReflection: md })
    })

    it('refuses a text longer than the server accepts, and says which one', async () => {
      journals.get.mockResolvedValue({ ...entry(3, '2026-11-10'), gratitude: 'x'.repeat(6001), textFormat: 'md' })
      renderApp(<EntryEditor />, { route: '/journal/3', path: '/journal/:id' })
      await box('How was today?')

      await act(async () => screen.getByRole('button', { name: 'Save changes' }).click())
      expect(await screen.findByText('"What am I grateful for?" is too long. Please shorten it and save again.')).toBeInTheDocument()
      expect(journals.update).not.toHaveBeenCalled()
    })
  })

  describe('voice notes', () => {
    async function openWithText() {
      journals.get.mockResolvedValue({ ...entry(3, '2026-11-10'), dayReflection: '- đã viết', textFormat: 'md' })
      renderApp(<EntryEditor />, { route: '/journal/3', path: '/journal/:id', extraRoutes: <Route path="/journal" element={<p>the journal</p>} /> })
      return box('How was today?')
    }

    it('adds the recording as new paragraphs after what was written', async () => {
      const day = await openWithText()
      await act(async () => recorders[0].onSummary('Sáng nay đi bộ\ncha mẹ gọi'))

      expect(day.querySelectorAll('ul > li')).toHaveLength(1)
      expect([...day.querySelectorAll(':scope > p')].map((p) => p.textContent)).toEqual(['Sáng nay đi bộ', 'Cha Mẹ gọi'])
      expect(await screen.findByText('Added text from your recording')).toBeInTheDocument()

      await act(async () => screen.getByRole('button', { name: 'Save changes' }).click())
      expect(sent(journals.update.mock.calls[0])).toMatchObject({ dayReflection: '- đã viết\n\nSáng nay đi bộ\n\nCha Mẹ gọi' })
    })

    it('shows the text while it is being transcribed, with the box locked and saving held back', async () => {
      const day = await openWithText()
      const save = screen.getByRole('button', { name: 'Save changes' })

      await act(async () => recorders[0].onPartial?.('Sáng'))
      expect(day).toHaveTextContent('đã viếtSáng')
      expect(day).toHaveAttribute('contenteditable', 'false')
      expect(save).toBeDisabled()
      // The other texts stay open for typing.
      expect(screen.getByRole('textbox', { name: 'What did I do well?' })).toHaveAttribute('contenteditable', 'true')

      // Each piece replaces the previous one instead of piling up.
      await act(async () => recorders[0].onPartial?.('Sáng nay đi bộ'))
      expect([...day.querySelectorAll(':scope > p')].map((p) => p.textContent)).toEqual(['Sáng nay đi bộ'])

      await act(async () => recorders[0].onSummary('Sáng nay đi bộ quanh hồ'))
      expect([...day.querySelectorAll(':scope > p')].map((p) => p.textContent)).toEqual(['Sáng nay đi bộ quanh hồ'])
      expect(day).toHaveAttribute('contenteditable', 'true')
      expect(save).toBeEnabled()
    })

    it('puts the old text back when the recording is cancelled midway', async () => {
      const day = await openWithText()
      await act(async () => recorders[0].onPartial?.('Sáng nay'))
      await act(async () => recorders[0].onAbort?.())

      expect(day).toHaveTextContent(/^đã viết$/)
      expect(day).toHaveAttribute('contenteditable', 'true')
      await act(async () => screen.getByRole('button', { name: 'Save changes' }).click())
      expect(sent(journals.update.mock.calls[0])).toMatchObject({ dayReflection: '- đã viết' })
    })

    it('goes into the text whose microphone was used', async () => {
      await openWithText()
      await act(async () => recorders[2].onSummary('để máy ở phòng khác'))
      expect(screen.getByRole('textbox', { name: 'What did I do well?' })).toHaveTextContent('để máy ở phòng khác')
      expect(screen.getByRole('textbox', { name: 'How was today?' })).toHaveTextContent(/^đã viết$/)
    })
  })
})
