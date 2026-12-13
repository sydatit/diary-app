import { api } from './client'
import type { Journal, JournalInput, Wrapped } from '../types'

const base = (userId: string) => `/api/users/${userId}/journals`

export const journalsApi = {
  list: async (userId: string) => (await api<Wrapped<Journal[]>>(base(userId))).data ?? [],
  get: async (userId: string, id: number) => (await api<Wrapped<Journal>>(`${base(userId)}/${id}`)).data,
  // `keepalive`: the page is going away (autosave on closing the app); the browser still finishes the request.
  create: async (userId: string, input: JournalInput, keepalive = false) =>
    (await api<Wrapped<Journal>>(base(userId), { method: 'POST', body: input, keepalive })).data,
  update: (userId: string, id: number, input: JournalInput, keepalive = false) =>
    api(`${base(userId)}/${id}`, { method: 'PUT', body: input, keepalive }),
  remove: (userId: string, id: number) => api(`${base(userId)}/${id}`, { method: 'DELETE' }),
}
