import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Autosaver, DEBOUNCE_MS, MIN_GAP_MS, forgetDrafts, resumeDrafts, savesSettled, type SaveState } from './autosave'
import { drafts, fingerprint } from './drafts'
import { journalsApi } from '../api/journals'
import { ApiError } from '../api/client'
import type { Journal, JournalInput } from '../types'

vi.mock('../api/journals', () => ({ journalsApi: { list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() } }))
const api = vi.mocked(journalsApi)

const U = 'u1'
const text = (dayReflection: string, date = '2026-12-13'): JournalInput => ({
  date,
  mood: 3,
  urgeLevel: 5,
  stressLevel: 5,
  pickups: 0,
  dayReflection,
  gratitude: '',
  win: '',
  improvement: '',
  textFormat: 'md',
})
const stored = (id: number, input: JournalInput): Journal => ({ ...input, journalId: id, userId: U })
const offline = () => new ApiError(0, 'Cannot reach the server.', undefined, 'error.network')
const duplicate = () => new ApiError(409, 'dup', { code: 'DuplicateDate' })

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)))
  return { promise, resolve, reject }
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

describe('Autosaver', () => {
  let savers: Autosaver[] = []
  let states: SaveState['kind'][] = []
  const saver = (id: number | null, more: Partial<ConstructorParameters<typeof Autosaver>[0]> = {}) => {
    const s = new Autosaver({ userId: U, id, base: id === null ? undefined : fingerprint(text('')), onState: (st) => states.push(st.kind), ...more })
    savers.push(s)
    return s
  }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-13T14:05:00'))
    vi.resetAllMocks()
    api.update.mockResolvedValue(undefined)
    api.list.mockResolvedValue([])
    // Unless a test says otherwise, entry 4 on the server is the empty one the tests start from.
    api.get.mockResolvedValue(stored(4, text('')))
    states = []
  })
  afterEach(async () => {
    await Promise.all(savers.map((s) => s.stop()))
    savers = []
    forgetDrafts(U)
  })

  it('waits for the typing to pause, then creates the entry once with the latest text', async () => {
    api.create.mockImplementation(async (_u, input) => stored(9, input))
    const s = saver(null)
    s.set(text('S'))
    await pass(DEBOUNCE_MS - 100)
    s.set(text('Sá'))
    await pass(DEBOUNCE_MS - 100)
    s.set(text('Sáng'))
    await pass(DEBOUNCE_MS - 1)
    expect(api.create).not.toHaveBeenCalled()
    expect(s.state.kind).toBe('saving')

    await pass(1)
    expect(api.create).toHaveBeenCalledTimes(1)
    expect(api.create).toHaveBeenCalledWith(U, text('Sáng'))
    expect(s.id).toBe(9)
    expect(s.state).toEqual({ kind: 'saved', at: Date.now() })
  })

  it('keeps every change on this device until the server has it', async () => {
    api.create.mockImplementation(async (_u, input) => stored(9, input))
    const s = saver(null)
    s.set(text('Sáng'))
    expect(drafts.get(U, 'new')?.input).toEqual(text('Sáng'))

    await pass(DEBOUNCE_MS)
    expect(drafts.list(U)).toEqual([])
  })

  it('never creates twice when typing goes on over a slow network: the rest goes in one update', async () => {
    const creating = deferred<Journal>()
    api.create.mockReturnValue(creating.promise)
    const s = saver(null)
    s.set(text('a'))
    await pass(DEBOUNCE_MS)
    expect(api.create).toHaveBeenCalledTimes(1)

    // The answer is slow; the user keeps writing, pauses, writes again, leaves and comes back.
    s.set(text('ab'))
    await pass(DEBOUNCE_MS * 2)
    s.set(text('abc'))
    void s.flush()
    await pass(10_000)
    expect(api.create).toHaveBeenCalledTimes(1)
    expect(api.update).not.toHaveBeenCalled()
    expect(drafts.get(U, 'new')?.input).toEqual(text('abc'))

    creating.resolve(stored(9, text('a')))
    await pass(MIN_GAP_MS)
    expect(api.create).toHaveBeenCalledTimes(1)
    expect(api.update).toHaveBeenCalledTimes(1)
    expect(api.update).toHaveBeenCalledWith(U, 9, text('abc'))
    expect(drafts.list(U)).toEqual([])
    expect(s.state.kind).toBe('saved')
  })

  it('sends at most one request a second for an entry', async () => {
    const s = saver(4, { acked: text('') })
    const at: number[] = []
    api.update.mockImplementation(async () => void at.push(Date.now()))
    for (let i = 1; i <= 30; i++) {
      s.set(text('x'.repeat(i)), true) // a slider being dragged: every step asks for a save right away
      await pass(100)
    }
    await pass(MIN_GAP_MS)
    expect(at.length).toBeLessThanOrEqual(4)
    for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBeGreaterThanOrEqual(MIN_GAP_MS)
    expect(api.update).toHaveBeenLastCalledWith(U, 4, text('x'.repeat(30)))
  })

  it('does not send a form the server already has', async () => {
    const s = saver(4, { acked: text('như cũ') })
    s.set(text('như cũ'), true)
    await pass(DEBOUNCE_MS)
    expect(api.update).not.toHaveBeenCalled()
    expect(s.state.kind).toBe('idle')
    expect(drafts.list(U)).toEqual([])
  })

  it('does not create an entry out of nothing', async () => {
    const s = saver(null)
    s.set(text('a'))
    s.set(null)
    await pass(DEBOUNCE_MS * 2)
    expect(api.create).not.toHaveBeenCalled()
    expect(drafts.list(U)).toEqual([])
  })

  describe('without a connection', () => {
    it('says so, keeps the text here, and saves when the connection is back', async () => {
      api.update.mockRejectedValue(offline())
      const s = saver(4, { acked: text('') })
      s.set(text('viết lúc mất mạng'))
      await pass(DEBOUNCE_MS)
      expect(s.state.kind).toBe('offline')
      expect(drafts.get(U, 4)?.input).toEqual(text('viết lúc mất mạng'))

      // Tried again by itself, later and later.
      await pass(2000)
      expect(api.update).toHaveBeenCalledTimes(2)
      await pass(4999)
      expect(api.update).toHaveBeenCalledTimes(2)
      await pass(1)
      expect(api.update).toHaveBeenCalledTimes(3)
      expect(s.state.kind).toBe('offline')

      // And at once when the browser says it is online again.
      api.update.mockResolvedValue(undefined)
      window.dispatchEvent(new Event('online'))
      await pass(MIN_GAP_MS)
      expect(api.update).toHaveBeenCalledTimes(4)
      expect(s.state.kind).toBe('saved')
      expect(drafts.list(U)).toEqual([])
    })

    it('treats a server error the same way', async () => {
      api.update.mockRejectedValueOnce(new ApiError(503, 'down'))
      const s = saver(4, { acked: text('') })
      s.set(text('a'), true)
      await pass(0)
      expect(s.state.kind).toBe('offline')
      await pass(2000)
      expect(s.state.kind).toBe('saved')
    })

    it('a create whose answer was lost is not repeated: the entry it made is found and updated', async () => {
      // The request reached the server, the answer did not reach us.
      api.create.mockRejectedValueOnce(offline())
      const s = saver(null)
      s.set(text('lần đầu'))
      await pass(DEBOUNCE_MS)
      expect(s.state.kind).toBe('offline')
      expect(drafts.get(U, 'new')?.tried).toBe('2026-12-13')

      api.list.mockResolvedValue([stored(9, text('lần đầu'))])
      s.set(text('lần đầu, viết thêm'))
      await pass(DEBOUNCE_MS)
      expect(api.create).toHaveBeenCalledTimes(1)
      expect(api.update).toHaveBeenCalledWith(U, 9, text('lần đầu, viết thêm'))
      expect(s.id).toBe(9)
      expect(drafts.list(U)).toEqual([])
    })

    it('a create that never reached the server is simply made again', async () => {
      api.create.mockRejectedValueOnce(offline()).mockImplementation(async (_u, input) => stored(9, input))
      const s = saver(null)
      s.set(text('a'), true)
      await pass(0)
      await pass(2000)
      expect(api.create).toHaveBeenCalledTimes(2)
      expect(api.update).not.toHaveBeenCalled()
      expect(s.id).toBe(9)
    })

    it('finds the lost entry on the date it was sent with, even after the date was changed', async () => {
      api.create.mockRejectedValueOnce(offline())
      const s = saver(null)
      s.set(text('a', '2026-12-12'), true)
      await pass(0)
      api.list.mockResolvedValue([stored(9, text('a', '2026-12-12'))])
      s.set(text('a', '2026-12-11'), true)
      await pass(MIN_GAP_MS)
      expect(api.create).toHaveBeenCalledTimes(1)
      expect(api.update).toHaveBeenCalledWith(U, 9, text('a', '2026-12-11'))
    })
  })

  describe('one entry a day', () => {
    it('does not send a new entry for a date that is taken', async () => {
      const s = saver(null, { taken: (date) => date === '2026-12-13' })
      s.set(text('a'), true)
      await pass(DEBOUNCE_MS)
      expect(api.create).not.toHaveBeenCalled()
      expect(s.state.kind).toBe('clash')
      expect(drafts.get(U, 'new')?.input).toEqual(text('a'))

      s.set(text('a', '2026-12-12'), true)
      await pass(MIN_GAP_MS)
      expect(api.create).toHaveBeenCalledTimes(1)
    })

    it('when the server says the date is taken, nothing is overwritten and the text stays here', async () => {
      api.create.mockRejectedValue(duplicate())
      const onClash = vi.fn()
      const s = saver(null, { onClash })
      s.set(text('a'), true)
      await pass(0)
      expect(s.state.kind).toBe('clash')
      expect(onClash).toHaveBeenCalledTimes(1)
      expect(api.update).not.toHaveBeenCalled()
      expect(drafts.get(U, 'new')).toMatchObject({ input: text('a') })
      expect(drafts.get(U, 'new')?.tried).toBeUndefined()

      // Not asked again until something changes.
      await pass(120_000)
      expect(api.create).toHaveBeenCalledTimes(1)
    })
  })

  describe('deleting', () => {
    it('an entry deleted elsewhere is not brought back', async () => {
      api.update.mockRejectedValue(new ApiError(404, 'Not found.'))
      const s = saver(4, { acked: text('') })
      s.set(text('a'), true)
      await pass(0)
      expect(s.state.kind).toBe('error')
      s.set(text('ab'), true)
      await pass(120_000)
      expect(api.update).toHaveBeenCalledTimes(1)
      expect(api.create).not.toHaveBeenCalled()
      expect(drafts.list(U)).toEqual([])
    })

    it('hold() lets the request under way end and sends nothing after it; discard() forgets the draft', async () => {
      const updating = deferred<void>()
      api.update.mockReturnValue(updating.promise)
      const s = saver(4, { acked: text('') })
      s.set(text('a'), true)
      await pass(0)
      s.set(text('ab'))

      let held = false
      void s.hold().then(() => (held = true))
      await pass(0)
      expect(held).toBe(false)
      updating.resolve()
      await pass(DEBOUNCE_MS * 4)
      expect(held).toBe(true)
      expect(api.update).toHaveBeenCalledTimes(1)

      s.discard()
      s.set(text('abc'), true)
      await pass(DEBOUNCE_MS * 4)
      expect(api.update).toHaveBeenCalledTimes(1)
      expect(drafts.list(U)).toEqual([])
    })

    it('resume() after a failed delete carries on saving', async () => {
      const s = saver(4, { acked: text('') })
      await s.hold()
      s.set(text('a'))
      await pass(DEBOUNCE_MS * 2)
      expect(api.update).not.toHaveBeenCalled()
      s.resume()
      await pass(0)
      expect(api.update).toHaveBeenCalledWith(U, 4, text('a'))
    })
  })

  it('refuses a text the page says is too long, and saves once it is shortened', async () => {
    const s = saver(4, { acked: text(''), check: (input) => ((input.dayReflection?.length ?? 0) > 5 ? new Error('too long') : null) })
    s.set(text('quá dài rồi'), true)
    await pass(DEBOUNCE_MS)
    expect(api.update).not.toHaveBeenCalled()
    expect(s.state).toMatchObject({ kind: 'error' })
    expect(drafts.get(U, 4)?.input).toEqual(text('quá dài rồi'))

    s.set(text('ngắn'), true)
    await pass(0)
    expect(api.update).toHaveBeenCalledWith(U, 4, text('ngắn'))
  })

  it('a refusal by the server is shown and not repeated until the text changes', async () => {
    api.update.mockRejectedValueOnce(new ApiError(400, 'Mood is out of range.'))
    const s = saver(4, { acked: text('') })
    s.set(text('a'), true)
    await pass(0)
    expect(s.state).toMatchObject({ kind: 'error' })
    await pass(120_000)
    expect(api.update).toHaveBeenCalledTimes(1)
    s.set(text('ab'), true)
    await pass(0)
    expect(s.state.kind).toBe('saved')
  })

  describe('after the page is left', () => {
    it('release() sends what was waiting, and keeps trying while offline', async () => {
      api.update.mockRejectedValueOnce(offline())
      const s = saver(4, { acked: text('') })
      s.set(text('a'))
      s.release()
      await pass(0)
      expect(api.update).toHaveBeenCalledTimes(1)
      expect(drafts.get(U, 4)).not.toBeNull()
      await pass(2000)
      expect(api.update).toHaveBeenCalledTimes(2)
      expect(drafts.list(U)).toEqual([])
    })

    it('coming straight back to a new entry still being created continues in that entry', async () => {
      const creating = deferred<Journal>()
      api.create.mockReturnValue(creating.promise)
      const first = saver(null)
      first.set(text('a'))
      first.release()
      await pass(0)
      expect(api.create).toHaveBeenCalledTimes(1)

      const created = vi.fn()
      const second = saver(null, { onCreated: created })
      second.set(text('ab'), true)
      await pass(DEBOUNCE_MS * 2)
      expect(api.create).toHaveBeenCalledTimes(1)

      creating.resolve(stored(9, text('a')))
      await pass(MIN_GAP_MS)
      expect(api.create).toHaveBeenCalledTimes(1)
      expect(api.update).toHaveBeenCalledWith(U, 9, text('ab'))
      expect(created).toHaveBeenCalledWith(9)
      expect(drafts.list(U)).toEqual([])
    })

    it('savesSettled() waits for the request under way', async () => {
      const updating = deferred<void>()
      api.update.mockReturnValue(updating.promise)
      const s = saver(4, { acked: text('') })
      s.set(text('a'))
      s.release()
      let settled = false
      void savesSettled(U).then(() => (settled = true))
      await pass(0)
      expect(settled).toBe(false)
      updating.resolve()
      await pass(0)
      expect(settled).toBe(true)
    })

    it('flush(urgent) asks for a request that outlives the page', async () => {
      const s = saver(4, { acked: text('') })
      s.set(text('a'))
      await s.flush(true)
      expect(api.update).toHaveBeenCalledWith(U, 4, text('a'), true)
    })
  })

  describe('drafts left by an earlier visit', () => {
    it('are sent when the app starts: an update for an entry, a create for a new one', async () => {
      api.create.mockImplementation(async (_u, input) => stored(9, input))
      api.get.mockResolvedValue(stored(4, text('bài cũ', '2026-12-10')))
      drafts.put(U, 4, { input: text('sửa bài cũ', '2026-12-10'), at: 1, base: fingerprint(text('bài cũ', '2026-12-10')) })
      drafts.put(U, 'new', { input: text('bài mới'), at: 2 })
      drafts.put('someone-else', 5, { input: text('không phải của mình'), at: 3 })

      resumeDrafts(U)
      resumeDrafts(U) // a second call (another page mounting) does not double anything
      await pass(0)
      expect(api.update).toHaveBeenCalledTimes(1)
      expect(api.update).toHaveBeenCalledWith(U, 4, text('sửa bài cũ', '2026-12-10'))
      expect(api.create).toHaveBeenCalledTimes(1)
      expect(api.create).toHaveBeenCalledWith(U, text('bài mới'))
      // Only the existing entry is looked at first; a new one has nothing on the server to compare with.
      expect(api.get).toHaveBeenCalledTimes(1)
      expect(api.get).toHaveBeenCalledWith(U, 4)
      expect(drafts.list(U)).toEqual([])
      expect(drafts.get('someone-else', 5)).not.toBeNull()
      drafts.clear('someone-else')
    })

    it('signing out forgets them and stops what was still being retried', async () => {
      api.update.mockRejectedValue(offline())
      drafts.put(U, 4, { input: text('a'), at: 1, base: fingerprint(text('')) })
      resumeDrafts(U)
      await pass(0)
      expect(api.update).toHaveBeenCalledTimes(1)

      forgetDrafts(U)
      expect(drafts.list(U)).toEqual([])
      await pass(120_000)
      expect(api.update).toHaveBeenCalledTimes(1)
    })
  })
  describe('an entry changed on another device', () => {
    const mine = text('viết trên máy này', '2026-12-10')
    const original = text('bản gốc', '2026-12-10')
    const theirs = stored(4, text('sửa ở máy khác', '2026-12-10'))

    it('the fingerprint is the same for what is sent and for what the server then returns', () => {
      const sent = { ...text('  có khoảng trắng \n'), gratitude: '' }
      const back = { ...stored(1, sent), dayReflection: 'có khoảng trắng', gratitude: null }
      expect(fingerprint(back)).toBe(fingerprint(sent))
      expect(fingerprint({ ...sent, mood: 4 })).not.toBe(fingerprint(sent))
      expect(fingerprint({ ...sent, win: 'x' })).not.toBe(fingerprint(sent))
      expect(fingerprint({ ...sent, textFormat: 'plain' })).not.toBe(fingerprint(sent))
    })

    it('every draft carries the fingerprint of the entry it started from', async () => {
      const s = saver(4, { base: fingerprint(original), acked: original })
      s.set(mine)
      expect(drafts.get(U, 4)?.base).toBe(fingerprint(original))

      // Once sent, what is written next starts from that.
      await pass(DEBOUNCE_MS)
      s.set(text('viết tiếp', '2026-12-10'))
      expect(drafts.get(U, 4)?.base).toBe(fingerprint(mine))
    })

    it('an old draft is sent when the server still has the entry it started from', async () => {
      api.get.mockResolvedValue(stored(4, original))
      drafts.put(U, 4, { input: mine, at: 1, base: fingerprint(original) })
      const onConflict = vi.fn()
      resumeDrafts(U, onConflict)
      await pass(0)
      expect(api.get).toHaveBeenCalledWith(U, 4)
      expect(api.update).toHaveBeenCalledWith(U, 4, mine)
      expect(onConflict).not.toHaveBeenCalled()
      expect(drafts.list(U)).toEqual([])
    })

    it('an old draft is NOT sent over an entry that was changed meanwhile: it stays here, and the entry is pointed out', async () => {
      api.get.mockResolvedValue(theirs)
      drafts.put(U, 4, { input: mine, at: 1, base: fingerprint(original) })
      const onConflict = vi.fn()
      resumeDrafts(U, onConflict)
      await pass(120_000)
      expect(api.update).not.toHaveBeenCalled()
      expect(onConflict).toHaveBeenCalledTimes(1)
      expect(onConflict).toHaveBeenCalledWith(4)
      expect(drafts.get(U, 4)).toMatchObject({ input: mine, base: fingerprint(original) })
    })

    it('a draft whose origin is unknown is not sent over a different entry either', async () => {
      api.get.mockResolvedValue(theirs)
      drafts.put(U, 4, { input: mine, at: 1 })
      resumeDrafts(U)
      await pass(0)
      expect(api.update).not.toHaveBeenCalled()
      expect(drafts.get(U, 4)).not.toBeNull()
    })

    it('is no conflict when the server already has exactly what the draft says', async () => {
      api.get.mockResolvedValue(stored(4, mine))
      drafts.put(U, 4, { input: mine, at: 1, base: fingerprint(original) })
      const onConflict = vi.fn()
      resumeDrafts(U, onConflict)
      await pass(0)
      expect(onConflict).not.toHaveBeenCalled()
      expect(drafts.list(U)).toEqual([])
    })

    it('reports the conflict with the server version, sends nothing while it is open, and keeps what is typed meanwhile', async () => {
      api.get.mockResolvedValue(theirs)
      const s = saver(4, { base: fingerprint(original), verify: true })
      s.set(mine, true)
      await pass(0)
      expect(s.state).toEqual({ kind: 'conflict', server: theirs })

      s.set(text('viết trên máy này, thêm', '2026-12-10'), true)
      await s.flush()
      await pass(120_000)
      expect(api.update).not.toHaveBeenCalled()
      expect(s.state.kind).toBe('conflict')
      expect(drafts.get(U, 4)?.input).toEqual(text('viết trên máy này, thêm', '2026-12-10'))
    })

    it('"use this device": the draft is sent over the server version', async () => {
      api.get.mockResolvedValue(theirs)
      const s = saver(4, { base: fingerprint(original), verify: true })
      s.set(mine, true)
      await pass(0)
      s.resolve('local')
      await pass(MIN_GAP_MS)
      expect(api.update).toHaveBeenCalledTimes(1)
      expect(api.update).toHaveBeenCalledWith(U, 4, mine)
      expect(s.state.kind).toBe('saved')
      expect(drafts.list(U)).toEqual([])
    })

    it('"keep the server": nothing is sent and the draft is forgotten', async () => {
      api.get.mockResolvedValue(theirs)
      const s = saver(4, { base: fingerprint(original), verify: true })
      s.set(mine, true)
      await pass(0)
      s.resolve('server')
      s.set(mine, true)
      await pass(120_000)
      expect(api.update).not.toHaveBeenCalled()
      expect(drafts.list(U)).toEqual([])
    })

    it('after a spell without a connection the entry is looked at again before writing', async () => {
      api.update.mockRejectedValueOnce(offline())
      const s = saver(4, { base: fingerprint(original), acked: original })
      s.set(mine, true)
      await pass(0)
      expect(s.state.kind).toBe('offline')
      expect(api.get).not.toHaveBeenCalled()

      // Meanwhile it was changed on another device.
      api.get.mockResolvedValue(theirs)
      await pass(2000)
      expect(api.update).toHaveBeenCalledTimes(1)
      expect(s.state.kind).toBe('conflict')
    })

    it("this device's own request that arrived without its answer is not mistaken for another device", async () => {
      // The PUT reached the server; the answer was lost.
      api.update.mockRejectedValueOnce(offline())
      const s = saver(4, { base: fingerprint(original), acked: original })
      s.set(mine, true)
      await pass(0)
      api.get.mockResolvedValue(stored(4, mine))
      const more = text('viết trên máy này, rồi viết tiếp', '2026-12-10')
      s.set(more, true)
      await pass(2000)
      expect(s.state.kind).toBe('saved')
      expect(api.update).toHaveBeenLastCalledWith(U, 4, more)

      // The same after the app was closed in between: the draft remembers what was sent.
      api.update.mockRejectedValueOnce(offline())
      s.set(text('lần ba', '2026-12-10'), true)
      await pass(MIN_GAP_MS)
      expect(drafts.get(U, 4)?.sent).toEqual([fingerprint(text('lần ba', '2026-12-10'))])
    })

    it('a lost create is only continued in an entry that holds what it sent', async () => {
      api.create.mockRejectedValueOnce(offline())
      const onClash = vi.fn()
      const s = saver(null, { onClash })
      s.set(text('của máy này'), true)
      await pass(0)
      // The entry on that date was written on another device, not by the lost request.
      api.list.mockResolvedValue([stored(9, text('của máy khác'))])
      await pass(2000)
      expect(api.update).not.toHaveBeenCalled()
      expect(api.create).toHaveBeenCalledTimes(1)
      expect(s.state.kind).toBe('clash')
      expect(onClash).toHaveBeenCalled()
      expect(drafts.get(U, 'new')?.input).toEqual(text('của máy này'))
    })
  })
})
