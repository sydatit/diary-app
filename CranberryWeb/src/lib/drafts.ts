import type { Journal, JournalInput } from '../types'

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
  /**
   * Fingerprint of the entry as the server had it when this writing started from it (or as this device last
   * sent it). Before an old draft is sent, the server's entry is read again: a different fingerprint means
   * it was changed on another device meanwhile, and the draft must not be written over it unasked.
   * For 'new' with `tried`: the fingerprint of what that create request carried.
   */
  base?: string
  /**
   * Fingerprints of what this device sent for the entry without getting an answer: the server may hold one
   * of them instead of `base`, and that is still this device's own writing, not another device's.
   */
  sent?: string[]
  /**
   * The entry's version on the server when this writing started from it (or after this device's last save).
   * Sent along with the draft: the server refuses it if the entry has been saved from elsewhere since.
   * Missing on drafts written before versions existed; those are checked by fingerprint, as before.
   */
  version?: number
}

type Content = Pick<Journal, 'date' | 'mood' | 'urgeLevel' | 'stressLevel' | 'pickups' | 'dayReflection' | 'gratitude' | 'win' | 'improvement' | 'textFormat'>

/**
 * A short hash of everything an entry holds: the check-in, the four texts and how they are written.
 * The same for what is sent and for what the server then returns (it trims the texts and stores '' or null alike).
 */
export function fingerprint(entry: Content): string {
  const text = (s: string | null | undefined) => (s ?? '').trim()
  const canon = JSON.stringify([
    entry.date,
    entry.mood,
    entry.urgeLevel,
    entry.stressLevel ?? null,
    entry.pickups ?? 0,
    text(entry.dayReflection),
    text(entry.gratitude),
    text(entry.win),
    text(entry.improvement),
    entry.textFormat === 'md' ? 'md' : 'plain',
  ])
  // cyrb53: 53 bits, plenty to tell two versions of one entry apart, and no async crypto in the save path.
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < canon.length; i++) {
    const c = canon.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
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
