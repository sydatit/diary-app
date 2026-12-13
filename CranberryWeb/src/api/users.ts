import { api } from './client'
import type { AuthResult, DetoxSetup, RegisterInput, UserProfile } from '../types'

export const usersApi = {
  register: (input: RegisterInput) =>
    api<{ status: string; message: string; email: string }>('/api/users/register', { method: 'POST', body: input }),
  verifyEmail: (email: string, code: string) =>
    api<AuthResult>('/api/users/verify-email', { method: 'POST', body: { email, code } }),
  resendCode: (email: string) => api<{ message: string }>('/api/users/resend-code', { method: 'POST', body: { email } }),
  /** Emails a code for choosing a new password. Answers the same whether or not the email has an account. */
  forgotPassword: (email: string) => api<{ message: string }>('/api/users/forgot-password', { method: 'POST', body: { email } }),
  /** Sets the new password and signs the account out everywhere. Signs nobody in. */
  resetPassword: (email: string, code: string, newPassword: string) =>
    api<{ message: string }>('/api/users/reset-password', { method: 'POST', body: { email, code, newPassword } }),
  signIn: (email: string, password: string) =>
    api<AuthResult>('/api/users/signin', { method: 'POST', body: { email, password } }),
  profile: () => api<UserProfile>('/api/users/profile'),
  update: (id: string, setup: DetoxSetup) => api(`/api/users/${id}`, { method: 'PUT', body: setup }),
  /** Signs every other device out; the result is a new session for this one. */
  changePassword: (currentPassword: string, newPassword: string) =>
    api<AuthResult>('/api/users/change-password', { method: 'POST', body: { currentPassword, newPassword } }),
  signOutEverywhere: () => api('/api/users/signout-all', { method: 'POST' }),
  remove: (id: string) => api(`/api/users/${id}`, { method: 'DELETE' }),
}
