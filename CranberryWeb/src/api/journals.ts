import { api } from './client'
import type { Journal, JournalInput, Wrapped } from '../types'

const base = (userId: string) => `/api/users/${userId}/journals`

export const journalsApi = {
  list: async (userId: string) => (await api<Wrapped<Journal[]>>(base(userId))).data ?? [],
  get: async (userId: string, id: number) => (await api<Wrapped<Journal>>(`${base(userId)}/${id}`)).data,
  // `keepalive`: the page is going away (autosave on closing the app); the browser still finishes the request.
  create: async (userId: string, input: JournalInput, keepalive = false) =>
    (await api<Wrapped<Journal>>(base(userId), { method: 'POST', body: input, keepalive })).data,
  /**
   * `version`: the entry's version as this device last saw it. The server refuses the update with a 409
   * "VersionConflict" (carrying the entry as it is now) if it has another one. Resolves to the saved entry,
   * with its new version (nothing from a server older than versions).
   */
  update: async (userId: string, id: number, input: JournalInput, keepalive = false, version?: number) =>
    (
      await api<Wrapped<Journal> | null>(`${base(userId)}/${id}`, {
        method: 'PUT',
        body: version === undefined ? input : { ...input, version },
        keepalive,
      })
    )?.data,
  remove: (userId: string, id: number) => api(`${base(userId)}/${id}`, { method: 'DELETE' }),
}
