import { api } from './client'
import type { AdminUserPage, Wrapped } from '../types'

export const adminApi = {
  /** One page of accounts, newest first. `search` matches part of the user name or email. */
  users: async ({ search = '', page = 1, pageSize = 20 }: { search?: string; page?: number; pageSize?: number } = {}) => {
    const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize) })
    if (search.trim()) query.set('search', search.trim())
    return (await api<Wrapped<AdminUserPage>>(`/api/admin/users?${query}`)).data
  },
}
