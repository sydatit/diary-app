import { ApiError } from '../api/client'
import { journalsApi } from '../api/journals'
import { drafts, fingerprint, type DraftSlot } from './drafts'
import { findByDate } from './stats'
import type { Journal, JournalInput } from '../types'

/**
 * Saving an entry without a Save button.
 *
 * Every change is written to this device at once (`drafts`) and sent to the server a moment after the
 * typing stops. One request at a time per entry: what changes while a request is under way goes in
 * the next one, so a new entry is created once and then only updated. A request that fails for lack
 * of a connection is tried again, later and later, and at once when the browser is back online.
 */

export type SaveState =
  | { kind: 'idle' }
  /** Changes are waiting or on their way. */
  | { kind: 'saving' }
  | { kind: 'saved'; at: number }
  /** No connection (or the server is down): kept on this device, will be tried again. */
  | { kind: 'offline' }
  /** A new entry whose date already has an entry. */
  | { kind: 'clash' }
  /**
   * The entry was changed on another device since this writing started from it. Nothing is sent, and what
   * was written here stays on this device, until `resolve()` says which of the two to keep.
   */
  | { kind: 'conflict'; server: Journal }
  /** The server (or `check`) said no to this text; nothing is sent until it changes. */
  | { kind: 'error'; error: unknown }

/** How long the typing has to pause before a save. */
export const DEBOUNCE_MS = 1500
/** At least this long between two requests for the same entry. */
export const MIN_GAP_MS = 1000
const RETRY_MS = [2000, 5000, 15_000, 30_000, 60_000]

interface Options {
  userId: string
  /** null for an entry that does not exist yet: the first save creates it. */
  id: number | null
  /** The server's copy as far as this device knows; a form equal to it is not sent. */
  acked?: JournalInput | null
  /** Fingerprint of the entry as the server had it when this writing started from it (see `Draft.base`). */
  base?: string
  /** See `Draft.sent`. */
  sent?: string[]
  /**
   * What is about to be sent was written earlier (a draft found on this device): read the server's entry
   * first, and do not write over it if it is no longer the one the draft started from.
   */
  verify?: boolean
  /** Why this input must not be sent (a text too long), or null. */
  check?: (input: JournalInput) => unknown
  /** New entries only: whether another entry already has this date. */
  taken?: (date: string) => boolean
  onState?: (state: SaveState) => void
  onCreated?: (id: number) => void
  /** The server refused a new entry because its date is taken. */
  onClash?: () => void
}

/** Savers with work that may still be under way, so that a second one for the same entry waits for the first. */
const live = new Map<string, Autosaver>()
const liveKey = (userId: string, slot: DraftSlot) => `${userId}.${slot}`

/** The server answered and did not do it (as opposed to: no answer, so it may have). */
const answeredNo = (e: unknown) => e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429

export class Autosaver {
  id: number | null
  state: SaveState = { kind: 'idle' }
  private readonly o: Options
  /** The form as of the last change, and the same as JSON. */
  private pending: JournalInput | null = null
  private pendingJson = ''
  private acked: string | null
  /** What the server said no to: not sent again as it is. */
  private refused: string | null = null
  /** See `Draft.tried` and `Draft.base`. */
  private tried: string | undefined
  private base: string | undefined
  private sent: string[]
  private verify: boolean
  private conflict: Journal | null = null
  private timer: number | undefined
  private flight: Promise<void> | null = null
  /** The last request of the saver this one took over from. */
  private before: Promise<void> | null = null
  private lastStart = 0
  private savedAt = 0
  private failures = 0
  private urgent = false
  private held = false
  private stopped = false
  private released = false

  constructor(options: Options) {
    this.o = options
    this.id = options.id
    this.acked = options.acked ? JSON.stringify(options.acked) : null
    this.base = options.base
    this.sent = options.sent ?? []
    this.verify = !!options.verify
    if (this.id === null) {
      const kept = drafts.get(options.userId, 'new')
      this.tried = kept?.tried
      this.base = kept?.tried ? kept.base : undefined
    }
    const prev = live.get(liveKey(options.userId, this.slot))
    if (prev) {
      // The same entry was left while a save was still under way. Let that request end first, and
      // carry on from where it got to: above all, the entry it may just have created.
      this.before = prev.stop().then(() => {
        // What it sent last is what the server has now.
        if (prev.base !== undefined) this.base = prev.base
        this.sent = prev.sent
        if (this.id !== null) return
        this.tried = prev.tried
        if (prev.id !== null) this.adopt(prev.id)
      })
    }
    live.set(liveKey(options.userId, this.slot), this)
    window.addEventListener('online', this.online)
  }

  private get slot(): DraftSlot {
    return this.id ?? 'new'
  }

  /**
   * The form changed, and `input` is all of it now. Kept on this device at once; sent after a pause,
   * or right away with `now`. `null` means a new entry with nothing in it yet: nothing to keep.
   */
  set(input: JournalInput | null, now = false) {
    if (this.stopped) return
    const { userId } = this.o
    if (!input) {
      if (this.id !== null) return
      this.pending = null
      this.pendingJson = ''
      window.clearTimeout(this.timer)
      drafts.remove(userId, 'new')
      this.show({ kind: 'idle' })
      return
    }
    const json = JSON.stringify(input)
    if (json !== this.pendingJson) {
      this.pending = input
      this.pendingJson = json
      if (json === this.acked) drafts.remove(userId, this.slot)
      else this.keep(input)
    }
    const verdict = this.verdict()
    if (verdict) {
      window.clearTimeout(this.timer)
      this.show(verdict)
      return
    }
    if (this.state.kind !== 'offline') this.show({ kind: 'saving' })
    this.schedule(now ? 0 : DEBOUNCE_MS)
  }

  /**
   * Send what is waiting now instead of after the pause. Resolves when that attempt has ended,
   * whichever way. `urgent`: the page is going away, so the request must outlive it.
   */
  async flush(urgent = false): Promise<void> {
    window.clearTimeout(this.timer)
    if (this.flight) await this.flight.catch(() => {})
    // The request that just ended may have planned the next one: this is it.
    window.clearTimeout(this.timer)
    this.urgent = urgent
    await this.start()
    this.urgent = false
  }

  /**
   * The answer to a conflict. 'local': what was written here goes to the server, over the other device's
   * version. 'server': the server's version stays, and what was written here is forgotten (and this saver ends).
   */
  resolve(keep: 'local' | 'server') {
    const theirs = this.conflict
    if (!theirs) return
    if (keep === 'server') {
      this.discard()
      return
    }
    this.conflict = null
    this.base = fingerprint(theirs)
    this.sent = []
    this.verify = false
    if (this.pending) this.keep(this.pending)
    this.show({ kind: 'saving' })
    this.schedule(0)
  }

  /** No requests until `resume()`. Resolves once the one under way has ended. */
  async hold(): Promise<void> {
    this.held = true
    window.clearTimeout(this.timer)
    await this.flight
  }

  resume() {
    this.held = false
    if (this.pending && !this.verdict()) this.schedule(0)
  }

  /** The page showing this entry is gone: finish in the background, and keep retrying while offline. */
  release() {
    if (this.stopped) return
    this.released = true
    void this.flush().then(() => {
      if (this.state.kind !== 'offline') void this.stop()
    })
  }

  /** For good. Resolves once the request under way has ended. */
  stop(): Promise<void> {
    this.stopped = true
    window.clearTimeout(this.timer)
    window.removeEventListener('online', this.online)
    const key = liveKey(this.o.userId, this.slot)
    if (live.get(key) === this) live.delete(key)
    return (this.flight ?? Promise.resolve()).catch(() => {})
  }

  /** Stop, and forget what was kept on this device (the entry was deleted). */
  discard() {
    void this.stop()
    drafts.remove(this.o.userId, this.slot)
    if (this.id !== null) drafts.remove(this.o.userId, 'new')
  }

  /** Whether a request is under way (for callers that wait for it). */
  get busy(): Promise<void> | null {
    return this.flight
  }

  private readonly online = () => {
    if (this.state.kind === 'offline') this.schedule(0)
  }

  /** Write what is waiting to this device. */
  private keep(input: JournalInput) {
    drafts.put(this.o.userId, this.slot, { input, at: Date.now(), tried: this.tried, base: this.base, ...(this.sent.length ? { sent: this.sent } : {}) })
  }

  private show(state: SaveState) {
    this.state = state
    this.o.onState?.(state)
  }

  /** Why what is waiting is not to be sent, as the state to show; null when it should be sent. */
  private verdict(): SaveState | null {
    const input = this.pending
    if (!input) return this.state
    if (this.conflict) return { kind: 'conflict', server: this.conflict }
    if (this.pendingJson === this.acked) return this.savedAt ? { kind: 'saved', at: this.savedAt } : { kind: 'idle' }
    const problem = this.o.check?.(input)
    if (problem) return { kind: 'error', error: problem }
    // After a create request that got no answer, the entry on that date may well be this one: ask the server.
    if (this.id === null && !this.tried && this.o.taken?.(input.date)) return { kind: 'clash' }
    if (this.pendingJson === this.refused) return this.state
    return null
  }

  private schedule(delay: number) {
    window.clearTimeout(this.timer)
    if (this.stopped || this.held) return
    const wait = Math.max(delay, this.lastStart + MIN_GAP_MS - Date.now(), 0)
    this.timer = window.setTimeout(() => void this.start(), wait)
  }

  private start(): Promise<void> {
    window.clearTimeout(this.timer)
    if (this.flight) return this.flight
    if (this.stopped || this.held || !this.pending) return Promise.resolve()
    const verdict = this.verdict()
    if (verdict) {
      this.show(verdict)
      return Promise.resolve()
    }
    this.flight = this.send(this.pending, this.pendingJson).finally(() => {
      this.flight = null
    })
    return this.flight
  }

  private async send(input: JournalInput, json: string): Promise<void> {
    const { userId } = this.o
    const keepalive = this.urgent
    this.lastStart = Date.now()
    if (this.state.kind !== 'offline') this.show({ kind: 'saving' })
    try {
      if (this.before) {
        await this.before
        this.before = null
      }
      if (this.id === null) {
        await this.create(input, keepalive)
      } else {
        if (this.verify) {
          const theirs = await journalsApi.get(userId, this.id)
          const now = fingerprint(theirs)
          if (now !== this.base && now !== fingerprint(input) && !this.sent.includes(now)) {
            // Changed on another device since this was written. Not ours to overwrite: ask.
            this.conflict = theirs
            this.show({ kind: 'conflict', server: theirs })
            if (this.released) void this.stop()
            return
          }
          this.verify = false
        }
        if (keepalive) await journalsApi.update(userId, this.id, input, true)
        else await journalsApi.update(userId, this.id, input)
      }
    } catch (e) {
      this.failed(e, json)
      return
    }
    this.acked = json
    this.refused = null
    this.failures = 0
    this.savedAt = Date.now()
    this.base = fingerprint(input)
    this.sent = []
    const kept = drafts.get(userId, this.slot)
    if (kept && JSON.stringify(kept.input) === json) drafts.remove(userId, this.slot)
    // What was written meanwhile now starts from what the server just took.
    else if (kept) drafts.put(userId, this.slot, { input: kept.input, at: kept.at, base: this.base })
    if (this.pendingJson !== json) {
      // More was written while this was on its way.
      this.schedule(0)
      return
    }
    this.show({ kind: 'saved', at: this.savedAt })
    if (this.released) void this.stop()
  }

  private async create(input: JournalInput, keepalive: boolean) {
    const { userId } = this.o
    if (this.tried) {
      // An earlier request may have created the entry without its answer reaching us: never a second one.
      const twin = findByDate(await journalsApi.list(userId), this.tried)
      if (twin && fingerprint(twin) !== this.base) {
        // An entry on that date, but not the one that request carried: someone else's writing, left alone.
        this.markTried(undefined)
        throw new ApiError(409, 'An entry for this date already exists.', { code: 'DuplicateDate' })
      }
      if (twin) {
        this.adopt(twin.journalId)
        await journalsApi.update(userId, twin.journalId, input)
        return
      }
    }
    this.markTried(input.date, fingerprint(input))
    let made
    try {
      made = keepalive ? await journalsApi.create(userId, input, true) : await journalsApi.create(userId, input)
    } catch (e) {
      if (answeredNo(e)) this.markTried(undefined)
      throw e
    }
    this.adopt(made.journalId)
  }

  private markTried(date: string | undefined, carrying?: string) {
    this.tried = date
    this.base = carrying
    const kept = drafts.get(this.o.userId, 'new')
    if (kept) drafts.put(this.o.userId, 'new', { input: kept.input, at: kept.at, tried: date, base: carrying })
  }

  /** The entry exists on the server under this id: from here on it is only updated. */
  private adopt(id: number) {
    const { userId } = this.o
    const kept = drafts.get(userId, 'new')
    if (kept) {
      drafts.put(userId, id, { input: kept.input, at: kept.at, base: this.base })
      drafts.remove(userId, 'new')
    }
    if (live.get(liveKey(userId, 'new')) === this) live.delete(liveKey(userId, 'new'))
    this.id = id
    this.tried = undefined
    if (!this.stopped) live.set(liveKey(userId, id), this)
    this.o.onCreated?.(id)
  }

  private failed(e: unknown, json: string) {
    if (!answeredNo(e)) {
      if (this.id !== null) {
        // The request may have arrived all the same; and by the time the connection is back the entry may
        // have been changed elsewhere. So the next attempt looks at the server's entry before writing.
        const carried = fingerprint(JSON.parse(json) as JournalInput)
        if (!this.sent.includes(carried)) this.sent = [...this.sent.slice(-4), carried]
        this.verify = true
        if (this.pending && this.pendingJson !== this.acked) this.keep(this.pending)
      }
      this.show({ kind: 'offline' })
      this.schedule(RETRY_MS[Math.min(this.failures, RETRY_MS.length - 1)])
      this.failures++
      return
    }
    const status = (e as ApiError).status
    if (status === 404 && this.id !== null) {
      // Deleted meanwhile (another tab or device). Saving must not bring it back.
      drafts.remove(this.o.userId, this.slot)
      this.show({ kind: 'error', error: e })
      void this.stop()
      return
    }
    this.refused = json
    if (status === 409 && this.id === null) {
      this.show({ kind: 'clash' })
      this.o.onClash?.()
    } else {
      this.show({ kind: 'error', error: e })
    }
    if (this.released) void this.stop()
  }
}

const saversOf = (userId: string) => [...live.entries()].filter(([key]) => key.startsWith(`${userId}.`)).map(([, saver]) => saver)

/** Resolves when no save of this user is under way any more: lists read after it show what was just written. */
export async function savesSettled(userId: string): Promise<void> {
  await Promise.all(saversOf(userId).map((s) => s.busy?.catch(() => {})))
}

/**
 * Send what an earlier visit left on this device (written offline, or the app was closed mid-save).
 * Drafts that an open editor is looking after are left to it. A draft of an entry that was changed on
 * another device meanwhile is not sent: `onConflict` is told which entry, so that it can be opened.
 */
export function resumeDrafts(userId: string, onConflict?: (id: number) => void) {
  for (const { slot, draft } of drafts.list(userId)) {
    if (live.has(liveKey(userId, slot))) continue
    const saver = new Autosaver({
      userId,
      id: slot === 'new' ? null : slot,
      base: draft.base,
      sent: draft.sent,
      verify: true,
      // Changed on another device meanwhile: the draft stays here, and its owner decides in the editor.
      onState: (state) => {
        if (state.kind === 'conflict' && slot !== 'new') onConflict?.(slot)
      },
    })
    saver.set(draft.input, true)
    saver.release()
  }
}

/** Signing out: nothing more is sent for this user, and nothing they wrote stays on this device. */
export function forgetDrafts(userId: string) {
  for (const saver of saversOf(userId)) void saver.stop()
  drafts.clear(userId)
}
