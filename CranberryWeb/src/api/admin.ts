import { api } from './client'
import type { AdminAuditPage, AdminUserPage, Wrapped } from '../types'

export const adminApi = {
  /** One page of accounts, newest first. `search` matches part of the user name or email. */
  users: async ({ search = '', page = 1, pageSize = 20 }: { search?: string; page?: number; pageSize?: number } = {}) => {
    const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize) })
    if (search.trim()) query.set('search', search.trim())
    return (await api<Wrapped<AdminUserPage>>(`/api/admin/users?${query}`)).data
  },
  /** The account can no longer sign in and is signed out everywhere, until it is unlocked. */
  lock: (userId: string) => api(`/api/admin/users/${encodeURIComponent(userId)}/lock`, { method: 'POST' }),
  unlock: (userId: string) => api(`/api/admin/users/${encodeURIComponent(userId)}/unlock`, { method: 'POST' }),
  /** Signs the account out on every device; it can sign in again. */
  signOut: (userId: string) => api(`/api/admin/users/${encodeURIComponent(userId)}/signout`, { method: 'POST' }),
  /** Emails the account a code for choosing a new password. The code is in the email only: it never comes back here. */
  sendPasswordReset: (userId: string) => api(`/api/admin/users/${encodeURIComponent(userId)}/send-password-reset`, { method: 'POST' }),
  /** Emails an unverified account its verification code again. As above, the code is in the email only. */
  resendVerification: (userId: string) => api(`/api/admin/users/${encodeURIComponent(userId)}/resend-verification`, { method: 'POST' }),
  /**
   * Deletes the account with its journal, for good. The API only does it for an account that has stayed
   * locked long enough, and only when `email` is that account's email.
   */
  remove: (userId: string, email: string) => api(`/api/admin/users/${encodeURIComponent(userId)}/delete`, { method: 'POST', body: { email } }),
  /** One page of the admin log, newest first. */
  audit: async ({ page = 1, pageSize = 10 }: { page?: number; pageSize?: number } = {}) =>
    (await api<Wrapped<AdminAuditPage>>(`/api/admin/audit?${new URLSearchParams({ page: String(page), pageSize: String(pageSize) })}`)).data,
}
