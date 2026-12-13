import { useState } from 'react'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import type { Editor } from '@tiptap/core'
import { Link, Route } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import EntryEditor from './EntryEditor'
import { journalsApi } from '../api/journals'
import { usersApi } from '../api/users'
import { toISODate } from '../lib/date'
import { drafts, fingerprint } from '../lib/drafts'
import { forgetDrafts } from '../lib/autosave'
import { ApiError } from '../api/client'
import { renderApp, signedIn } from '../test/render'
import type { Journal, JournalInput } from '../types'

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
  afterEach(() => {
    vi.useRealTimers()
    // Stops savers still retrying in the background, so one test's requests never land in the next.
    forgetDrafts('u1')
  })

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

  /** Types at the end of that text. */
  const type = (el: HTMLElement, text: string) => act(() => void editorOf(el).chain().focus('end').insertContent(text).run())
  const done = () => act(async () => screen.getByRole('button', { name: 'Done' }).click())
  /** Fake clock from here on (after the page has loaded, which needs the real one). */
  const freeze = () => vi.useFakeTimers({ now: new Date(2026, 11, 13, 14, 5) })
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  const journalRoute = <Route path="/journal" element={<p>the journal</p>} />
  const draftOf = (text: string, more: Partial<JournalInput> = {}): JournalInput => ({
    date: toISODate(),
    mood: 3,
    urgeLevel: 5,
    stressLevel: 5,
    pickups: 0,
    dayReflection: text,
    gratitude: '',
    win: '',
    improvement: '',
    textFormat: 'md',
    ...more,
  })

  async function openNew() {
    journals.list.mockResolvedValue([])
    journals.create.mockImplementation(async (_u, input) => ({ ...entry(9, input.date), ...input }))
    renderApp(<EntryEditor />, { route: '/journal/new', path: '/journal/new', extraRoutes: journalRoute })
    return box('How was today?')
  }
  async function openExisting(more: Partial<Journal> = {}) {
    journals.get.mockResolvedValue({ ...entry(3, '2026-11-10'), textFormat: 'md', ...more })
    renderApp(<EntryEditor />, { route: '/journal/3', path: '/journal/:id', extraRoutes: journalRoute })
    return box('How was today?')
  }

  it('has no Save button: "Done" only leaves', async () => {
    await openExisting()
    expect(screen.queryByRole('button', { name: /save/i })).not.toBeInTheDocument()
    await done()
    expect(screen.getByTestId('location')).toHaveTextContent('/journal')
    expect(journals.update).not.toHaveBeenCalled()
  })

  it('cannot be left by "Done" while a recording is in progress (regression)', async () => {
    await openNew()
    const button = screen.getByRole('button', { name: 'Done' })
    expect(button).toBeEnabled()

    await act(async () => recorders[0].onBusyChange?.(true))
    expect(button).toBeDisabled()
    await act(async () => recorders[0].onBusyChange?.(false))
    expect(button).toBeEnabled()
  })

  it('does not show the form of an entry that could not be loaded, so nothing empty is saved over it', async () => {
    journals.get.mockRejectedValue(new ApiError(0, 'Cannot reach the server.', undefined, 'error.network'))
    renderApp(<EntryEditor />, { route: '/journal/3', path: '/journal/:id' })
    expect(await screen.findByText('Cannot reach the server. Check your connection.')).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })

  describe('autosave', () => {
    it('creates a new entry a moment after the typing stops, then updates that same entry', async () => {
      const day = await openNew()
      freeze()
      type(day, 'Sáng')
      await pass(1000)
      type(day, ' đi bộ')
      await pass(1700)
      expect(journals.create).not.toHaveBeenCalled()
      expect(screen.getByTestId('save-status')).toHaveTextContent('Saving…')

      await pass(200)
      expect(journals.create).toHaveBeenCalledTimes(1)
      expect(sent(journals.create.mock.calls[0])).toMatchObject({ date: toISODate(), dayReflection: 'Sáng đi bộ', textFormat: 'md' })
      expect(screen.getByTestId('save-status')).toHaveTextContent('Saved at 14:05')
      // Still on the writing page, now with an entry to delete.
      expect(screen.getByTestId('location')).toHaveTextContent('/journal/new')
      expect(screen.getByRole('button', { name: 'Delete reflection' })).toBeInTheDocument()

      type(day, ' quanh hồ')
      await pass(2000)
      expect(journals.create).toHaveBeenCalledTimes(1)
      expect(journals.update).toHaveBeenCalledTimes(1)
      expect(journals.update).toHaveBeenCalledWith('u1', 9, expect.objectContaining({ dayReflection: 'Sáng đi bộ quanh hồ' }))
      expect(localStorage.getItem('unplug.draft.u1.new')).toBeNull()
      expect(localStorage.getItem('unplug.draft.u1.9')).toBeNull()
    })

    it('does not create an entry just because the page was opened, or the date looked at', async () => {
      await openNew()
      freeze()
      fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-01' } })
      await pass(5000)
      await done()
      expect(journals.create).not.toHaveBeenCalled()
      expect(screen.queryByTestId('save-status')).not.toBeInTheDocument()
      expect(drafts.list('u1')).toEqual([])
    })

    it('saves a check-in at once, without any text', async () => {
      await openNew()
      freeze()
      await act(async () => screen.getByRole('radio', { name: /Great/ }).click())
      await pass(0)
      expect(journals.create).toHaveBeenCalledTimes(1)
      expect(sent(journals.create.mock.calls[0])).toMatchObject({ mood: 5, dayReflection: '' })
    })

    it('does not create a second entry when typing goes on while the first request is slow', async () => {
      const day = await openNew()
      const creating = deferred<Journal>()
      journals.create.mockReturnValue(creating.promise)
      freeze()
      type(day, 'a')
      await pass(2000)
      type(day, 'b')
      await pass(2000)
      type(day, 'c')
      await pass(10_000)
      expect(journals.create).toHaveBeenCalledTimes(1)
      expect(journals.update).not.toHaveBeenCalled()

      await act(async () => creating.resolve(entry(9, toISODate())))
      await pass(1000)
      expect(journals.create).toHaveBeenCalledTimes(1)
      expect(journals.update).toHaveBeenCalledTimes(1)
      expect(journals.update).toHaveBeenCalledWith('u1', 9, expect.objectContaining({ dayReflection: 'abc' }))
    })

    it('says when there is no connection, keeps the text on the device, and saves when it is back', async () => {
      const day = await openNew()
      journals.create.mockRejectedValueOnce(new ApiError(0, 'Cannot reach the server.', undefined, 'error.network'))
      freeze()
      type(day, 'viết lúc mất mạng')
      await pass(2000)
      expect(screen.getByTestId('save-status')).toHaveTextContent('Not saved — no connection, will retry')
      expect(drafts.get('u1', 'new')?.input.dayReflection).toBe('viết lúc mất mạng')

      await act(async () => void window.dispatchEvent(new Event('online')))
      await pass(1000)
      expect(journals.create).toHaveBeenCalledTimes(2)
      expect(screen.getByTestId('save-status')).toHaveTextContent('Saved at 14:05')
      expect(drafts.list('u1')).toEqual([])
    })

    it('saves right away, with a request that outlives the page, when the app goes to the background', async () => {
      const day = await openExisting()
      freeze()
      type(day, ' rồi')
      const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
      await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
      visibility.mockRestore()
      expect(journals.update).toHaveBeenCalledTimes(1)
      expect(journals.update).toHaveBeenCalledWith('u1', 3, expect.objectContaining({ dayReflection: 'Good day rồi' }), true)
    })

    it('saves what was typed a moment ago when the page is left by a link', async () => {
      journals.list.mockResolvedValue([])
      journals.create.mockImplementation(async (_u, input) => ({ ...entry(9, input.date), ...input }))
      renderApp(
        <>
          <EntryEditor />
          <Link to="/settings">go to settings</Link>
        </>,
        { route: '/journal/new', path: '/journal/new', extraRoutes: <Route path="/settings" element={<p>settings page</p>} /> },
      )
      type(await box('How was today?'), 'vừa gõ xong')
      await act(async () => screen.getByText('go to settings').click())
      expect(screen.getByText('settings page')).toBeInTheDocument()
      await waitFor(() => expect(journals.create).toHaveBeenCalledTimes(1))
      expect(sent(journals.create.mock.calls[0])).toMatchObject({ dayReflection: 'vừa gõ xong' })
    })

    it('"Done" waits for the last save, then goes to the journal', async () => {
      const day = await openNew()
      type(day, 'xong')
      await done()
      expect(journals.create).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId('location')).toHaveTextContent('/journal')
    })

    it('shows which entry already has the date, and saves nothing over it', async () => {
      journals.list.mockResolvedValue([entry(7, '2026-12-01')])
      renderApp(<EntryEditor />, { route: '/journal/new', path: '/journal/new', extraRoutes: journalRoute })
      const day = await box('How was today?')
      fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-01' } })
      type(day, 'a')
      await done()
      expect(journals.create).not.toHaveBeenCalled()
      expect(journals.update).not.toHaveBeenCalled()
      // "Done" does not walk away from words that are not saved anywhere but here.
      expect(screen.getByTestId('location')).toHaveTextContent('/journal/new')
      expect(screen.getByRole('link', { name: 'Open it' })).toHaveAttribute('href', '/journal/7')
      expect(screen.getByTestId('save-status')).toHaveTextContent('Not saved')
      expect(drafts.get('u1', 'new')?.input.dayReflection).toBe('a')
    })

    it('says so when the server refuses the date of an existing entry', async () => {
      await openExisting()
      journals.update.mockRejectedValue(new ApiError(409, 'dup', { code: 'DuplicateDate' }))
      fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-11-09' } })
      expect(await screen.findByText('You already have an entry for this date.')).toBeInTheDocument()
      expect(screen.getByTestId('save-status')).toHaveTextContent('Not saved')
    })
  })

  describe('drafts kept on the device', () => {
    it('brings back a new entry that never reached the server, and sends it', async () => {
      drafts.put('u1', 'new', { input: draftOf('viết trên xe buýt, mất mạng', { mood: 5 }), at: 1 })
      const day = await openNew()
      expect(day).toHaveTextContent('viết trên xe buýt, mất mạng')
      expect(await screen.findByText('Brought back what you wrote before it was saved')).toBeInTheDocument()
      await waitFor(() => expect(journals.create).toHaveBeenCalledTimes(1))
      expect(sent(journals.create.mock.calls[0])).toMatchObject({ dayReflection: 'viết trên xe buýt, mất mạng', mood: 5 })
      await waitFor(() => expect(drafts.list('u1')).toEqual([]))
    })

    it("brings back unsaved changes to an existing entry instead of the server's older copy", async () => {
      const server = { ...entry(3, '2026-11-10'), textFormat: 'md' as const, dayReflection: 'bản cũ trên máy chủ' }
      drafts.put('u1', 3, { input: draftOf('bản mới hơn', { date: '2026-11-10' }), at: 1, base: fingerprint(server) })
      const day = await openExisting({ dayReflection: 'bản cũ trên máy chủ' })
      expect(day).toHaveTextContent('bản mới hơn')
      await waitFor(() => expect(journals.update).toHaveBeenCalledTimes(1))
      expect(journals.update).toHaveBeenCalledWith('u1', 3, expect.objectContaining({ dayReflection: 'bản mới hơn', date: '2026-11-10' }))
      await waitFor(() => expect(drafts.list('u1')).toEqual([]))
    })

    it('opens an existing entry from its draft even when the server cannot be reached', async () => {
      drafts.put('u1', 3, { input: draftOf('viết lúc mất mạng', { date: '2026-11-10' }), at: 1 })
      journals.get.mockRejectedValue(new ApiError(0, 'offline', undefined, 'error.network'))
      journals.update.mockRejectedValue(new ApiError(0, 'offline', undefined, 'error.network'))
      renderApp(<EntryEditor />, { route: '/journal/3', path: '/journal/:id' })
      expect(await box('How was today?')).toHaveTextContent('viết lúc mất mạng')
      expect(await screen.findByText('Not saved — no connection, will retry')).toBeInTheDocument()
      expect(drafts.get('u1', 3)).not.toBeNull()
    })

    it('carries on in the entry that a lost create request made, instead of making another', async () => {
      // The request carried the first words; more was written before the app was closed.
      const carried = draftOf('đã gửi')
      const made = { ...entry(7, toISODate()), ...carried }
      drafts.put('u1', 'new', { input: draftOf('đã gửi, chưa nhận trả lời'), at: 1, tried: toISODate(), base: fingerprint(carried) })
      journals.list.mockResolvedValue([made])
      journals.get.mockResolvedValue(made)
      renderApp(<EntryEditor />, { route: '/journal/new', path: '/journal/new', extraRoutes: <Route path="/journal/:id" element={<EntryEditor />} /> })
      await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/journal/7'))
      expect(await box('How was today?')).toHaveTextContent('đã gửi, chưa nhận trả lời')
      await waitFor(() => expect(journals.update).toHaveBeenCalledWith('u1', 7, expect.objectContaining({ dayReflection: 'đã gửi, chưa nhận trả lời' })))
      expect(journals.create).not.toHaveBeenCalled()
    })

    describe('when the entry was changed on another device meanwhile', () => {
      const original = { ...entry(3, '2026-11-10'), textFormat: 'md' as const, dayReflection: 'bản gốc' }
      const theirs = { ...original, dayReflection: 'sửa ở **máy khác**', win: 'thêm ở máy khác' }
      async function openConflict() {
        drafts.put('u1', 3, { input: draftOf('viết trên máy này', { date: '2026-11-10' }), at: 1, base: fingerprint(original) })
        journals.get.mockResolvedValue(theirs)
        renderApp(<EntryEditor />, { route: '/journal/3', path: '/journal/:id', extraRoutes: journalRoute })
        const day = await box('How was today?')
        await screen.findByText('This reflection was changed on another device')
        return day
      }

      it('writes nothing over it: says so, shows both, and waits for a choice', async () => {
        const day = await openConflict()
        expect(day).toHaveTextContent('viết trên máy này')
        // The other version can be read before choosing (as words, not Markdown marks).
        expect(screen.getByText(/sửa ở máy khác/)).toHaveTextContent('sửa ở máy khác thêm ở máy khác')
        expect(screen.getByTestId('save-status')).toHaveTextContent('Not saved')
        expect(journals.update).not.toHaveBeenCalled()

        // Typing on, and "Done", change nothing about that.
        type(day, ' thêm')
        await done()
        expect(screen.getByTestId('location')).toHaveTextContent('/journal/3')
        expect(journals.update).not.toHaveBeenCalled()
        expect(drafts.get('u1', 3)?.input.dayReflection).toBe('viết trên máy này thêm')
      })

      it('"Keep the server version" shows that version and forgets the draft', async () => {
        await openConflict()
        await act(async () => screen.getByRole('button', { name: 'Keep the server version' }).click())
        const day = await box('How was today?')
        await waitFor(() => expect(day).toHaveTextContent('sửa ở máy khác'))
        expect(screen.queryByText('This reflection was changed on another device')).not.toBeInTheDocument()
        expect(journals.update).not.toHaveBeenCalled()
        expect(drafts.list('u1')).toEqual([])

        // And writing carries on from there as usual.
        type(day, '!')
        await done()
        expect(journals.update).toHaveBeenCalledTimes(1)
        expect(sent(journals.update.mock.calls[0])).toMatchObject({ dayReflection: 'sửa ở **máy khác!**', win: 'thêm ở máy khác' })
      })

      it('"Use the version on this device" sends the draft', async () => {
        await openConflict()
        await act(async () => screen.getByRole('button', { name: 'Use the version on this device' }).click())
        await waitFor(() => expect(journals.update).toHaveBeenCalledTimes(1))
        expect(journals.update).toHaveBeenCalledWith('u1', 3, expect.objectContaining({ dayReflection: 'viết trên máy này', win: '' }))
        await waitFor(() => expect(screen.queryByText('This reflection was changed on another device')).not.toBeInTheDocument())
        await waitFor(() => expect(drafts.list('u1')).toEqual([]))
      })
    })

    describe('when another device saves the entry while it is open here (both online)', () => {
      const theirs = { ...entry(3, '2026-11-10'), textFormat: 'md' as const, dayReflection: 'sửa ở **máy khác**', version: 5 }
      const refused = () => new ApiError(409, 'This entry was changed on another device.', { code: 'VersionConflict', data: theirs })
      async function typeIntoStaleEntry() {
        const day = await openExisting({ dayReflection: 'bản gốc', version: 4 })
        journals.update.mockRejectedValueOnce(refused())
        type(day, ' viết trên máy này')
        // The save goes out once the typing has paused.
        await screen.findByText('This reflection was changed on another device', undefined, { timeout: 4000 })
        return day
      }

      it('sends the version it opened; when refused, stops saving and asks, with every word still there', async () => {
        const day = await typeIntoStaleEntry()
        expect(journals.update).toHaveBeenCalledTimes(1)
        expect(journals.update).toHaveBeenCalledWith('u1', 3, expect.objectContaining({ dayReflection: 'bản gốc viết trên máy này' }), false, 4)
        expect(day).toHaveTextContent('bản gốc viết trên máy này')
        expect(screen.getByText(/sửa ở máy khác/)).toBeInTheDocument()
        expect(screen.getByTestId('save-status')).toHaveTextContent('Not saved')

        type(day, ' thêm')
        await done()
        expect(screen.getByTestId('location')).toHaveTextContent('/journal/3')
        expect(journals.update).toHaveBeenCalledTimes(1)
        expect(drafts.get('u1', 3)?.input.dayReflection).toBe('bản gốc viết trên máy này thêm')
      })

      it('"Use the version on this device" saves it on top of the version that was shown', async () => {
        await typeIntoStaleEntry()
        journals.update.mockImplementation(async (_u, _id, input, _k, version) => ({ ...theirs, ...input, version: version! + 1 }))
        await act(async () => screen.getByRole('button', { name: 'Use the version on this device' }).click())
        await waitFor(() => expect(journals.update).toHaveBeenCalledTimes(2))
        expect(journals.update).toHaveBeenLastCalledWith('u1', 3, expect.objectContaining({ dayReflection: 'bản gốc viết trên máy này' }), false, 5)
        await waitFor(() => expect(screen.queryByText('This reflection was changed on another device')).not.toBeInTheDocument())
        await waitFor(() => expect(drafts.list('u1')).toEqual([]))
      })

      it('"Keep the server version" shows that version, and writing carries on from its version', async () => {
        await typeIntoStaleEntry()
        journals.get.mockResolvedValue(theirs)
        journals.update.mockImplementation(async (_u, _id, input, _k, version) => ({ ...theirs, ...input, version: version! + 1 }))
        await act(async () => screen.getByRole('button', { name: 'Keep the server version' }).click())
        const day = await box('How was today?')
        await waitFor(() => expect(day).toHaveTextContent('sửa ở máy khác'))
        expect(journals.update).toHaveBeenCalledTimes(1)
        expect(drafts.list('u1')).toEqual([])

        type(day, '!')
        await done()
        expect(journals.update).toHaveBeenCalledTimes(2)
        expect(journals.update).toHaveBeenLastCalledWith('u1', 3, expect.objectContaining({ dayReflection: 'sửa ở **máy khác!**' }), false, 5)
      })
    })

    it('does not take over an entry on that date that the lost request did not make', async () => {
      drafts.put('u1', 'new', { input: draftOf('của máy này'), at: 1, tried: toISODate(), base: fingerprint(draftOf('của máy này')) })
      journals.list.mockResolvedValue([{ ...entry(7, toISODate()), dayReflection: 'của máy khác' }])
      renderApp(<EntryEditor />, { route: '/journal/new', path: '/journal/new', extraRoutes: <Route path="/journal/:id" element={<p>editing</p>} /> })
      expect(await box('How was today?')).toHaveTextContent('của máy này')
      expect(screen.getByTestId('location')).toHaveTextContent('/journal/new')
      expect(screen.getByRole('link', { name: 'Open it' })).toHaveAttribute('href', '/journal/7')
      expect(journals.update).not.toHaveBeenCalled()
      expect(journals.create).not.toHaveBeenCalled()
      expect(drafts.get('u1', 'new')?.input.dayReflection).toBe('của máy này')
    })

    it('keeps a draft from someone else on the same device out of sight', async () => {
      drafts.put('u2', 'new', { input: draftOf('của người khác'), at: 1 })
      const day = await openNew()
      expect(day).toHaveTextContent('')
      expect(journals.create).not.toHaveBeenCalled()
      drafts.clear('u2')
    })
  })

  describe('deleting', () => {
    const confirmDelete = async () => {
      await act(async () => screen.getByRole('button', { name: 'Delete reflection' }).click())
      await act(async () => screen.getByRole('button', { name: 'Delete' }).click())
    }

    it('does not let a pending autosave bring the entry back', async () => {
      const day = await openExisting()
      journals.remove.mockResolvedValue(undefined)
      freeze()
      type(day, ' thêm vài chữ') // a save is due in a moment
      await pass(400)
      expect(drafts.get('u1', 3)).not.toBeNull()

      await confirmDelete()
      expect(journals.remove).toHaveBeenCalledWith('u1', 3)
      expect(screen.getByTestId('location')).toHaveTextContent('/journal')
      await pass(60_000)
      expect(journals.update).not.toHaveBeenCalled()
      expect(journals.create).not.toHaveBeenCalled()
      expect(drafts.list('u1')).toEqual([])
    })

    it('lets a save that is under way finish first, and sends nothing after the delete', async () => {
      const day = await openExisting()
      const updating = deferred<void>()
      journals.update.mockReturnValue(updating.promise as Promise<undefined>)
      journals.remove.mockResolvedValue(undefined)
      freeze()
      type(day, ' a')
      await pass(2000)
      expect(journals.update).toHaveBeenCalledTimes(1)
      type(day, 'b')

      await confirmDelete()
      expect(journals.remove).not.toHaveBeenCalled()
      await act(async () => updating.resolve())
      await pass(0)
      expect(journals.remove).toHaveBeenCalledTimes(1)
      await pass(60_000)
      expect(journals.update).toHaveBeenCalledTimes(1)
      expect(drafts.list('u1')).toEqual([])
    })

    it('deletes the entry that autosave created for a new reflection', async () => {
      const day = await openNew()
      journals.remove.mockResolvedValue(undefined)
      freeze()
      type(day, 'thôi không viết nữa')
      await pass(2000)
      await confirmDelete()
      expect(journals.remove).toHaveBeenCalledWith('u1', 9)
      await pass(60_000)
      expect(journals.create).toHaveBeenCalledTimes(1)
      expect(journals.update).not.toHaveBeenCalled()
    })

    it('carries on saving when the delete fails', async () => {
      const day = await openExisting()
      journals.remove.mockRejectedValue(new ApiError(500, 'boom'))
      freeze()
      await confirmDelete()
      expect(screen.getByText('boom')).toBeInTheDocument()
      type(day, ' vẫn viết')
      await pass(2000)
      expect(journals.update).toHaveBeenCalledWith('u1', 3, expect.objectContaining({ dayReflection: 'Good day vẫn viết' }))
    })
  })

  describe('rich text', () => {
    it('saves a new entry as Markdown', async () => {
      const day = editorOf(await openNew())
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

      await done()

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

    describe('an old plain-text entry', () => {
      const old = { dayReflection: '- dậy sớm\n# 1 việc *quan trọng*\ndòng thường', win: 'a_b', textFormat: 'plain' as const }

      it('opens line by line, and opening it changes nothing on the server', async () => {
        const day = await openExisting(old)
        // Three lines, three paragraphs: no list, no heading, no italics were made up.
        expect([...day.children].map((el) => `${el.tagName}:${el.textContent}`)).toEqual(['P:- dậy sớm', 'P:# 1 việc *quan trọng*', 'P:dòng thường'])

        freeze()
        fireEvent.focus(day)
        fireEvent.blur(day)
        await pass(10_000)
        await done()
        expect(journals.update).not.toHaveBeenCalled()
        expect(drafts.list('u1')).toEqual([])
      })

      it('stays plain text, character for character, when only the check-in is changed', async () => {
        await openExisting(old)
        await act(async () => screen.getByRole('radio', { name: /Great/ }).click())
        await waitFor(() => expect(journals.update).toHaveBeenCalledTimes(1))
        expect(sent(journals.update.mock.calls[0])).toMatchObject({
          textFormat: 'plain',
          mood: 5,
          dayReflection: '- dậy sớm\n# 1 việc *quan trọng*\ndòng thường',
          win: 'a_b',
          gratitude: '',
        })
      })

      it('becomes Markdown only when one of its texts is really edited', async () => {
        const day = await openExisting(old)
        act(() => void editorOf(day).commands.insertContentAt(editorOf(day).state.doc.content.size - 1, '!'))
        await done()

        expect(journals.update).toHaveBeenCalledTimes(1)
        expect(sent(journals.update.mock.calls[0])).toMatchObject({
          textFormat: 'md',
          dayReflection: '\\- dậy sớm\n\n\\# 1 việc \\*quan trọng\\*\n\ndòng thường!',
          win: 'a\\_b',
          gratitude: '',
          mood: 4,
          urgeLevel: 3,
        })
      })

      it('a cancelled recording does not turn it into Markdown either', async () => {
        await openExisting(old)
        await act(async () => recorders[0].onPartial?.('Sáng nay'))
        await act(async () => recorders[0].onAbort?.())
        await done()
        expect(journals.update).not.toHaveBeenCalled()
      })
    })

    it('opens a Markdown entry with its formatting, and writes it back unchanged with a check-in', async () => {
      const md = '## Tốt\n\n- [x] gọi cho mẹ\n- [ ] ngủ sớm\n\n> **Chậm** lại.'
      const day = await openExisting({ dayReflection: md })
      expect(day.querySelector('h2')).toHaveTextContent('Tốt')
      expect(day.querySelectorAll('ul[data-type="taskList"] > li')).toHaveLength(2)
      expect(day.querySelector('blockquote strong')).toHaveTextContent('Chậm')

      await act(async () => screen.getByRole('radio', { name: /Great/ }).click())
      await waitFor(() => expect(journals.update).toHaveBeenCalledTimes(1))
      expect(sent(journals.update.mock.calls[0])).toMatchObject({ textFormat: 'md', dayReflection: md, mood: 5 })
    })

    it('does not send a text longer than the server accepts, and says which one', async () => {
      await openExisting({ gratitude: 'x'.repeat(6000) })
      type(screen.getByRole('textbox', { name: 'What am I grateful for?' }), 'y')
      await done()
      expect(await screen.findByText('"What am I grateful for?" is too long to save. Please shorten it.')).toBeInTheDocument()
      expect(screen.getByTestId('location')).toHaveTextContent('/journal/3')
      expect(journals.update).not.toHaveBeenCalled()
      expect(screen.getByTestId('save-status')).toHaveTextContent('Not saved')
      // Still safe on this device.
      expect(drafts.get('u1', 3)?.input.gratitude).toHaveLength(6001)
    })
  })

  describe('voice notes', () => {
    const openWithText = () => openExisting({ dayReflection: '- đã viết' })

    it('adds the recording as new paragraphs after what was written, and saves it at once', async () => {
      const day = await openWithText()
      await act(async () => recorders[0].onSummary('Sáng nay đi bộ\ncha mẹ gọi'))

      expect(day.querySelectorAll('ul > li')).toHaveLength(1)
      expect([...day.querySelectorAll(':scope > p')].map((p) => p.textContent)).toEqual(['Sáng nay đi bộ', 'Cha Mẹ gọi'])
      expect(await screen.findByText('Added text from your recording')).toBeInTheDocument()

      // No button, no waiting for the typing pause.
      expect(journals.update).toHaveBeenCalledTimes(1)
      expect(sent(journals.update.mock.calls[0])).toMatchObject({ dayReflection: '- đã viết\n\nSáng nay đi bộ\n\nCha Mẹ gọi' })
    })

    it('shows the text while it is being transcribed, with the box locked and nothing saved until it is all there', async () => {
      const day = await openWithText()
      const other = screen.getByRole('textbox', { name: 'What did I do well?' })
      freeze()

      await act(async () => recorders[0].onPartial?.('Sáng'))
      expect(day).toHaveTextContent('đã viếtSáng')
      expect(day).toHaveAttribute('contenteditable', 'false')
      expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled()
      // The other texts stay open for typing.
      expect(other).toHaveAttribute('contenteditable', 'true')
      type(other, 'gõ trong lúc chờ')

      // Each piece replaces the previous one instead of piling up.
      await act(async () => recorders[0].onPartial?.('Sáng nay đi bộ'))
      expect([...day.querySelectorAll(':scope > p')].map((p) => p.textContent)).toEqual(['Sáng nay đi bộ'])
      await pass(10_000)
      expect(journals.update).not.toHaveBeenCalled()

      await act(async () => recorders[0].onSummary('Sáng nay đi bộ quanh hồ'))
      expect([...day.querySelectorAll(':scope > p')].map((p) => p.textContent)).toEqual(['Sáng nay đi bộ quanh hồ'])
      expect(day).toHaveAttribute('contenteditable', 'true')
      expect(screen.getByRole('button', { name: 'Done' })).toBeEnabled()
      await pass(0)
      expect(journals.update).toHaveBeenCalledTimes(1)
      expect(sent(journals.update.mock.calls[0])).toMatchObject({ dayReflection: '- đã viết\n\nSáng nay đi bộ quanh hồ', win: 'gõ trong lúc chờ' })
    })

    it('puts the old text back when the recording is cancelled midway, and saves nothing of it', async () => {
      const day = await openWithText()
      await act(async () => recorders[0].onPartial?.('Sáng nay'))
      await act(async () => recorders[0].onAbort?.())

      expect(day).toHaveTextContent(/^đã viết$/)
      expect(day).toHaveAttribute('contenteditable', 'true')
      await done()
      expect(journals.update).not.toHaveBeenCalled()
    })

    it('goes into the text whose microphone was used', async () => {
      await openWithText()
      await act(async () => recorders[2].onSummary('để máy ở phòng khác'))
      expect(screen.getByRole('textbox', { name: 'What did I do well?' })).toHaveTextContent('để máy ở phòng khác')
      expect(screen.getByRole('textbox', { name: 'How was today?' })).toHaveTextContent(/^đã viết$/)
    })
  })
})
