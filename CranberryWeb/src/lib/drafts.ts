import type { JournalInput } from '../types'

/**
 * What was written but has not reached the server yet, kept on this device per user and per entry,
 * so that losing the network, closing the app or a dead battery loses nothing. A draft is removed
 * as soon as the server has the same text, and all of a user's drafts when they sign out.
 */

/** An entry's id, or 'new' for the one entry that has not been created yet. */
export type DraftSlot = number | 'new'

export interface Draft {
  input: JournalInput
  /** When it was written (ms). */
  at: number
  /**
   * Only for 'new': the date of a create request whose answer never arrived. The entry may exist
   * on the server by now, so the next attempt looks for it there before creating another.
   */
  tried?: string
}

const PREFIX = 'unplug.draft.'
const key = (userId: string, slot: DraftSlot) => `${PREFIX}${userId}.${slot}`

function parse(raw: string | null): Draft | null {
  if (!raw) return null
  try {
    const d = JSON.parse(raw) as Draft
    return d && typeof d === 'object' && d.input && typeof d.input.date === 'string' ? d : null
  } catch {
    return null
  }
}

export const drafts = {
  get(userId: string, slot: DraftSlot): Draft | null {
    try {
      return parse(localStorage.getItem(key(userId, slot)))
    } catch {
      return null
    }
  },
  put(userId: string, slot: DraftSlot, draft: Draft) {
    try {
      localStorage.setItem(key(userId, slot), JSON.stringify(draft))
    } catch {
      /* storage full or unavailable: the server copy is still on its way */
    }
  },
  remove(userId: string, slot: DraftSlot) {
    try {
      localStorage.removeItem(key(userId, slot))
    } catch {
      /* nothing to remove */
    }
  },
  /** Every draft of this user. */
  list(userId: string): { slot: DraftSlot; draft: Draft }[] {
    const out: { slot: DraftSlot; draft: Draft }[] = []
    try {
      const prefix = key(userId, 'new').slice(0, -3)
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)
        if (!k?.startsWith(prefix)) continue
        const rest = k.slice(prefix.length)
        const slot: DraftSlot | null = rest === 'new' ? 'new' : /^\d+$/.test(rest) ? Number(rest) : null
        const draft = parse(localStorage.getItem(k))
        if (slot !== null && draft) out.push({ slot, draft })
      }
    } catch {
      /* storage unavailable */
    }
    return out
  },
  clear(userId: string) {
    for (const { slot } of drafts.list(userId)) drafts.remove(userId, slot)
  },
}
