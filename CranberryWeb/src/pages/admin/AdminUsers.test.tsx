import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AdminUsers from './AdminUsers'
import { Layout } from '../../components/Layout'
import { adminApi } from '../../api/admin'
import { usersApi } from '../../api/users'
import { ApiError } from '../../api/client'
import { renderApp, signedIn } from '../../test/render'
import type { AdminAuditEntry, AdminUser } from '../../types'

vi.mock('../../api/users', () => ({ usersApi: { profile: vi.fn() } }))
vi.mock('../../api/admin', () => ({ adminApi: { users: vi.fn(), lock: vi.fn(), unlock: vi.fn(), signOut: vi.fn(), remove: vi.fn(), audit: vi.fn(), sendPasswordReset: vi.fn(), resendVerification: vi.fn() } }))
const users = vi.mocked(usersApi)
const admin = vi.mocked(adminApi)

const ME = { userId: 'u1', userName: 'An', email: 'an@example.com', detoxStartDate: null }

function account(over: Partial<AdminUser>): AdminUser {
  return {
    userId: 'x',
    userName: 'Someone',
    email: 'someone@example.com',
    emailConfirmed: true,
    isAdmin: false,
    createdAt: '2026-11-01T08:00:00Z',
    lastActiveAt: '2026-12-10T08:00:00Z',
    disabledAt: null,
    deletableAt: null,
    entryCount: 0,
    lastEntryDate: null,
    ...over,
  }
}

const log = (items: AdminAuditEntry[], total = items.length, pageNo = 1) => ({ items, total, page: pageNo, pageSize: 10 })
const page = (items: AdminUser[], total = items.length, pageNo = 1) => ({ items, total, page: pageNo, pageSize: 20 })

describe('admin user list', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    signedIn()
    users.profile.mockResolvedValue({ ...ME, isAdmin: true })
    admin.audit.mockResolvedValue(log([]))
  })

  it('lists accounts with their state and entry count, and says what an admin cannot see', async () => {
    admin.users.mockResolvedValue(
      page([
        account({ userId: 'a', userName: 'Lan', email: 'lan@example.com', entryCount: 12, lastEntryDate: '2026-12-09' }),
        account({ userId: 'b', userName: 'Boss', isAdmin: true }),
        account({ userId: 'c', userName: 'Pending', emailConfirmed: false, lastActiveAt: null, createdAt: null }),
        account({ userId: 'd', userName: 'Gone', disabledAt: '2026-12-01T00:00:00Z' }),
      ]),
    )
    renderApp(<AdminUsers />, { route: '/admin' })

    const rows = await screen.findAllByRole('listitem')
    expect(rows).toHaveLength(4)
    expect(screen.getByText('4 accounts')).toBeInTheDocument()
    expect(screen.getByText(/What they wrote is not shown here/)).toBeInTheDocument()

    expect(within(rows[0]).getByText('lan@example.com')).toBeInTheDocument()
    expect(within(rows[0]).getByText(/^12 · Dec 9, 2026$/)).toBeInTheDocument()
    expect(within(rows[1]).getByText('Admin')).toBeInTheDocument()
    expect(within(rows[2]).getByText('Not verified')).toBeInTheDocument()
    expect(within(rows[2]).getByText('Never')).toBeInTheDocument()
    expect(within(rows[2]).getByText('Unknown')).toBeInTheDocument()
    expect(within(rows[3]).getByText('Locked')).toBeInTheDocument()
    expect(admin.users).toHaveBeenCalledWith({ search: '', page: 1, pageSize: 20 })
  })

  it('searches a moment after typing, from the first page', async () => {
    const user = userEvent.setup()
    admin.users.mockResolvedValue(page([account({})]))
    renderApp(<AdminUsers />, { route: '/admin' })
    await screen.findAllByRole('listitem')

    await user.type(screen.getByRole('textbox', { name: 'Search by name or email…' }), 'lan')
    await waitFor(() => expect(admin.users).toHaveBeenLastCalledWith({ search: 'lan', page: 1, pageSize: 20 }))
  })

  it('says so when nothing matches', async () => {
    admin.users.mockResolvedValue(page([]))
    renderApp(<AdminUsers />, { route: '/admin' })
    expect(await screen.findByText('No account matches')).toBeInTheDocument()
  })

  it('pages forward and back', async () => {
    const user = userEvent.setup()
    admin.users.mockImplementation(async ({ page: p = 1 } = {}) => page([account({ userId: `p${p}`, userName: `User ${p}` })], 45, p))
    renderApp(<AdminUsers />, { route: '/admin' })

    expect(await screen.findByText('Page 1 of 3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByText('User 2')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByText('Page 3 of 3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
  })

  it('shows the error when the list cannot be loaded', async () => {
    admin.users.mockRejectedValue(new ApiError(0, 'offline', undefined, 'error.network'))
    renderApp(<AdminUsers />, { route: '/admin' })
    expect(await screen.findByText("Cannot reach the server. Check your connection.")).toBeInTheDocument()
  })

  it('sends a non-admin away without asking the API', async () => {
    users.profile.mockResolvedValue(ME)
    renderApp(<AdminUsers />, { route: '/admin', path: '/admin' })

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/'))
    expect(screen.getByTestId('location')).not.toHaveTextContent('/admin')
    expect(admin.users).not.toHaveBeenCalled()
  })
})

describe('locking, unlocking and signing an account out', () => {
  const LAN = account({ userId: 'a', userName: 'Lan', email: 'lan@example.com' })
  const GONE = account({ userId: 'd', userName: 'Gone', email: 'gone@example.com', disabledAt: '2026-12-01T12:00:00Z' })

  beforeEach(() => {
    vi.resetAllMocks()
    signedIn()
    users.profile.mockResolvedValue({ ...ME, isAdmin: true })
    admin.audit.mockResolvedValue(log([]))
  })

  const actions = (email: string) => within(screen.getByRole('group', { name: `Actions for ${email}` }))

  it('locks an account only after the dialog is confirmed, then reads the list again', async () => {
    const user = userEvent.setup()
    admin.users.mockResolvedValue(page([LAN]))
    admin.lock.mockResolvedValue(undefined)
    renderApp(<AdminUsers />, { route: '/admin' })
    await screen.findAllByRole('listitem')

    await user.click(actions('lan@example.com').getByRole('button', { name: 'Lock' }))
    const dialog = screen.getByRole('dialog', { name: 'Lock this account?' })
    expect(within(dialog).getByText(/lan@example.com will be signed out on every device/)).toBeInTheDocument()
    expect(admin.lock).not.toHaveBeenCalled()

    // Backing out changes nothing.
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(admin.lock).not.toHaveBeenCalled()

    admin.users.mockResolvedValue(page([{ ...LAN, disabledAt: '2026-12-13T02:00:00Z' }]))
    await user.click(actions('lan@example.com').getByRole('button', { name: 'Lock' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Lock' }))

    expect(admin.lock).toHaveBeenCalledWith('a')
    expect(await screen.findByText('Account locked.')).toBeInTheDocument()
    expect(await actions('lan@example.com').findByRole('button', { name: 'Unlock' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('a locked account says since when, and can be unlocked but not signed out', async () => {
    const user = userEvent.setup()
    admin.users.mockResolvedValue(page([GONE]))
    admin.unlock.mockResolvedValue(undefined)
    renderApp(<AdminUsers />, { route: '/admin' })
    await screen.findAllByRole('listitem')

    const row = actions('gone@example.com')
    expect(row.getByText('Locked since Dec 1, 2026')).toBeInTheDocument()
    expect(row.queryByRole('button', { name: 'Lock' })).not.toBeInTheDocument()
    expect(row.queryByRole('button', { name: 'Sign out everywhere' })).not.toBeInTheDocument()

    await user.click(row.getByRole('button', { name: 'Unlock' }))
    await user.click(within(screen.getByRole('dialog', { name: 'Unlock this account?' })).getByRole('button', { name: 'Unlock' }))
    expect(admin.unlock).toHaveBeenCalledWith('d')
    expect(await screen.findByText('Account unlocked.')).toBeInTheDocument()
  })

  it('signs an account out on every device', async () => {
    const user = userEvent.setup()
    admin.users.mockResolvedValue(page([LAN]))
    admin.signOut.mockResolvedValue(undefined)
    renderApp(<AdminUsers />, { route: '/admin' })
    await screen.findAllByRole('listitem')

    await user.click(actions('lan@example.com').getByRole('button', { name: 'Sign out everywhere' }))
    await user.click(within(screen.getByRole('dialog', { name: 'Sign out on every device?' })).getByRole('button', { name: 'Sign out everywhere' }))
    expect(admin.signOut).toHaveBeenCalledWith('a')
    expect(await screen.findByText('Signed out on every device.')).toBeInTheDocument()
  })

  it('offers nothing on the admin\'s own row', async () => {
    admin.users.mockResolvedValue(page([account({ userId: 'u1', userName: 'An', email: 'an@example.com', isAdmin: true }), LAN]))
    renderApp(<AdminUsers />, { route: '/admin' })
    const rows = await screen.findAllByRole('listitem')

    expect(within(rows[0]).getByText('You')).toBeInTheDocument()
    expect(within(rows[0]).queryByRole('button')).not.toBeInTheDocument()
    expect(within(rows[1]).getByRole('button', { name: 'Lock' })).toBeInTheDocument()
  })

  it('keeps the dialog open and says why when the API refuses', async () => {
    const user = userEvent.setup()
    admin.users.mockResolvedValue(page([LAN]))
    admin.lock.mockRejectedValue(new ApiError(400, 'You cannot lock your own account.', { code: 'CannotLockSelf' }))
    renderApp(<AdminUsers />, { route: '/admin' })
    await screen.findAllByRole('listitem')

    await user.click(actions('lan@example.com').getByRole('button', { name: 'Lock' }))
    const dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Lock' }))
    expect(await within(dialog).findByText('You cannot lock your own account.')).toBeInTheDocument()
    expect(admin.users).toHaveBeenCalledTimes(1)
  })
})

describe('having an email sent to an account', () => {
  const LAN = account({ userId: 'a', userName: 'Lan', email: 'lan@example.com' })
  const PENDING = account({ userId: 'c', userName: 'Pending', email: 'pending@example.com', emailConfirmed: false })
  const GONE = account({ userId: 'd', userName: 'Gone', email: 'gone@example.com', disabledAt: '2026-12-01T12:00:00Z' })

  beforeEach(() => {
    vi.resetAllMocks()
    signedIn()
    users.profile.mockResolvedValue({ ...ME, isAdmin: true })
    admin.audit.mockResolvedValue(log([]))
  })

  const actions = (email: string) => within(screen.getByRole('group', { name: `Actions for ${email}` }))

  it('sends a password reset email only after the dialog is confirmed, and never shows a code', async () => {
    const user = userEvent.setup()
    admin.users.mockResolvedValue(page([LAN]))
    admin.sendPasswordReset.mockResolvedValue(undefined)
    renderApp(<AdminUsers />, { route: '/admin' })
    await screen.findAllByRole('listitem')

    await user.click(actions('lan@example.com').getByRole('button', { name: 'Send password reset email' }))
    const dialog = screen.getByRole('dialog', { name: 'Send a password reset email?' })
    expect(within(dialog).getByText(/lan@example.com will get an email with a code.*You will not see the code/)).toBeInTheDocument()
    expect(admin.sendPasswordReset).not.toHaveBeenCalled()

    await user.click(within(dialog).getByRole('button', { name: 'Send email' }))

    expect(admin.sendPasswordReset).toHaveBeenCalledWith('a')
    expect(await screen.findByText('Password reset email sent.')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    // Six digits in a row anywhere on the page would be a code.
    expect(document.body.textContent).not.toMatch(/\d{6}/)
  })

  it('offers "resend verification code" only for an account that is not verified', async () => {
    const user = userEvent.setup()
    admin.users.mockResolvedValue(page([LAN, PENDING]))
    admin.resendVerification.mockResolvedValue(undefined)
    renderApp(<AdminUsers />, { route: '/admin' })
    await screen.findAllByRole('listitem')

    expect(actions('lan@example.com').queryByRole('button', { name: 'Resend verification code' })).not.toBeInTheDocument()
    await user.click(actions('pending@example.com').getByRole('button', { name: 'Resend verification code' }))
    const dialog = screen.getByRole('dialog', { name: 'Resend the verification code?' })
    expect(within(dialog).getByText(/pending@example.com will get a new code/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Send email' }))

    expect(admin.resendVerification).toHaveBeenCalledWith('c')
    expect(await screen.findByText('Verification code sent.')).toBeInTheDocument()
  })

  it('does not offer a password reset for a locked account', async () => {
    admin.users.mockResolvedValue(page([GONE]))
    renderApp(<AdminUsers />, { route: '/admin' })
    await screen.findAllByRole('listitem')
    expect(actions('gone@example.com').queryByRole('button', { name: 'Send password reset email' })).not.toBeInTheDocument()
  })

  it('keeps the dialog open and says why when an email was sent a moment ago', async () => {
    const user = userEvent.setup()
    admin.users.mockResolvedValue(page([LAN]))
    admin.sendPasswordReset.mockRejectedValue(new ApiError(429, 'wait', { code: 'TooSoon', retryAfter: 40 }))
    renderApp(<AdminUsers />, { route: '/admin' })
    await screen.findAllByRole('listitem')

    await user.click(actions('lan@example.com').getByRole('button', { name: 'Send password reset email' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Send email' }))

    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent('An email was sent a moment ago.')
  })
})

describe('deleting an account', () => {
  const DAY = 86_400_000
  const iso = (fromNow: number) => new Date(Date.now() + fromNow).toISOString()
  const RIPE = account({ userId: 'r', userName: 'Old', email: 'old@example.com', entryCount: 12, disabledAt: iso(-31 * DAY), deletableAt: iso(-DAY) })
  const FRESH = account({ userId: 'f', userName: 'Fresh', email: 'fresh@example.com', disabledAt: iso(-20 * DAY), deletableAt: iso(10 * DAY - 60_000) })
  const OPEN = account({ userId: 'o', userName: 'Open', email: 'open@example.com' })

  beforeEach(() => {
    vi.resetAllMocks()
    signedIn()
    users.profile.mockResolvedValue({ ...ME, isAdmin: true })
    admin.audit.mockResolvedValue(log([]))
    admin.users.mockResolvedValue(page([RIPE, FRESH, OPEN]))
  })

  const actions = (email: string) => within(screen.getByRole('group', { name: `Actions for ${email}` }))

  it('is offered only for an account that has stayed locked long enough, and says how long is left', async () => {
    renderApp(<AdminUsers />, { route: '/admin' })
    await screen.findAllByRole('listitem')

    expect(actions('old@example.com').getByRole('button', { name: 'Delete account' })).toBeEnabled()
    expect(actions('old@example.com').getByText(/Locked long enough: can be deleted/)).toBeInTheDocument()

    expect(actions('fresh@example.com').getByRole('button', { name: 'Delete account' })).toBeDisabled()
    expect(actions('fresh@example.com').getByText(/Can be deleted in 10 days \(/)).toBeInTheDocument()

    // Not locked: there is no delete at all.
    expect(actions('open@example.com').queryByRole('button', { name: 'Delete account' })).not.toBeInTheDocument()
  })

  it('asks plainly and deletes only once the email has been typed again', async () => {
    const user = userEvent.setup()
    admin.remove.mockResolvedValue(undefined)
    renderApp(<AdminUsers />, { route: '/admin' })
    await screen.findAllByRole('listitem')

    await user.click(actions('old@example.com').getByRole('button', { name: 'Delete account' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Delete this account for good?' }))
    expect(dialog.getByText(/old@example.com and all its 12 journal entries/)).toBeInTheDocument()
    expect(dialog.getByText(/This cannot be undone/)).toBeInTheDocument()

    const confirm = dialog.getByRole('button', { name: 'Delete for good' })
    const box = dialog.getByRole('textbox', { name: "Type the account's email to confirm" })
    expect(confirm).toBeDisabled()

    // Another account's email, or part of it, is not enough; Enter does nothing either.
    await user.type(box, 'fresh@example.com{Enter}')
    expect(confirm).toBeDisabled()
    await user.clear(box)
    await user.type(box, 'old@example.co{Enter}')
    expect(confirm).toBeDisabled()
    expect(admin.remove).not.toHaveBeenCalled()

    admin.users.mockResolvedValue(page([FRESH, OPEN]))
    await user.type(box, 'm')
    expect(confirm).toBeEnabled()
    await user.click(confirm)

    expect(admin.remove).toHaveBeenCalledTimes(1)
    expect(admin.remove).toHaveBeenCalledWith('r', 'old@example.com')
    expect(await screen.findByText('Account deleted.')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('old@example.com')).not.toBeInTheDocument())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('cancelling deletes nothing, and the next time the box is empty again', async () => {
    const user = userEvent.setup()
    renderApp(<AdminUsers />, { route: '/admin' })
    await screen.findAllByRole('listitem')

    await user.click(actions('old@example.com').getByRole('button', { name: 'Delete account' }))
    await user.type(screen.getByRole('textbox', { name: "Type the account's email to confirm" }), 'old@example.com')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(admin.remove).not.toHaveBeenCalled()

    await user.click(actions('old@example.com').getByRole('button', { name: 'Delete account' }))
    expect(screen.getByRole('textbox', { name: "Type the account's email to confirm" })).toHaveValue('')
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete for good' })).toBeDisabled()
  })

  it('keeps the dialog open and says why when the API refuses', async () => {
    const user = userEvent.setup()
    admin.remove.mockRejectedValue(new ApiError(409, 'An account can be deleted only after it has been locked for 30 days.', { code: 'LockedTooRecently' }))
    renderApp(<AdminUsers />, { route: '/admin' })
    await screen.findAllByRole('listitem')

    await user.click(actions('old@example.com').getByRole('button', { name: 'Delete account' }))
    const dialog = within(screen.getByRole('dialog'))
    await user.type(dialog.getByRole('textbox'), 'OLD@example.com ')
    await user.click(dialog.getByRole('button', { name: 'Delete for good' }))
    expect(await dialog.findByText('This account has not been locked for long enough to be deleted yet.')).toBeInTheDocument()
    expect(screen.getByText('old@example.com')).toBeInTheDocument()
  })
})

describe('admin log', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    signedIn()
    users.profile.mockResolvedValue({ ...ME, isAdmin: true })
    admin.users.mockResolvedValue(page([account({ userId: 'a', userName: 'Lan', email: 'lan@example.com' })]))
  })

  it('lists who did what to whom and when, newest first', async () => {
    admin.audit.mockResolvedValue(
      log([
        { id: 3, at: '2026-12-12T12:30:00Z', action: 'DeleteUser', actorEmail: 'an@example.com', targetEmail: 'gone@example.com' },
        { id: 2, at: '2026-11-10T12:00:00Z', action: 'LockUser', actorEmail: 'an@example.com', targetEmail: 'gone@example.com' },
        { id: 1, at: '2026-11-09T12:00:00Z', action: 'SomethingNewer', actorEmail: null, targetEmail: 'lan@example.com' },
      ]),
    )
    renderApp(<AdminUsers />, { route: '/admin' })

    const table = within(await screen.findByRole('table'))
    const rows = table.getAllByRole('row').slice(1)
    expect(rows).toHaveLength(3)
    expect(within(rows[0]).getByText(/Dec 12, 2026/)).toBeInTheDocument()
    expect(within(rows[0]).getByText('an@example.com')).toBeInTheDocument()
    expect(within(rows[0]).getByText('Deleted')).toBeInTheDocument()
    expect(within(rows[0]).getByText('gone@example.com')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Locked')).toBeInTheDocument()
    // An action this build does not know, and a missing admin, are still shown.
    expect(within(rows[2]).getByText('SomethingNewer')).toBeInTheDocument()
    expect(within(rows[2]).getByText('Unknown')).toBeInTheDocument()
    expect(admin.audit).toHaveBeenCalledWith({ page: 1, pageSize: 10 })
  })

  it('says so when nothing has been done yet', async () => {
    admin.audit.mockResolvedValue(log([]))
    renderApp(<AdminUsers />, { route: '/admin' })
    expect(await screen.findByText('Nothing has been done yet.')).toBeInTheDocument()
  })

  it('is read again after an action, so the new line shows', async () => {
    const user = userEvent.setup()
    admin.audit.mockResolvedValue(log([]))
    admin.lock.mockResolvedValue(undefined)
    renderApp(<AdminUsers />, { route: '/admin' })
    await screen.findByText('Nothing has been done yet.')

    admin.audit.mockResolvedValue(log([{ id: 1, at: '2026-12-13T02:00:00Z', action: 'LockUser', actorEmail: 'an@example.com', targetEmail: 'lan@example.com' }]))
    await user.click(screen.getByRole('button', { name: 'Lock' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Lock' }))
    expect(await within(await screen.findByRole('table')).findByText('Locked')).toBeInTheDocument()
  })

  it('pages to older lines', async () => {
    const user = userEvent.setup()
    admin.audit.mockImplementation(async ({ page: p = 1 } = {}) =>
      log([{ id: p, at: '2026-12-01T12:00:00Z', action: 'LockUser', actorEmail: 'an@example.com', targetEmail: `user${p}@example.com` }], 25, p),
    )
    renderApp(<AdminUsers />, { route: '/admin' })

    expect(await screen.findByText('user1@example.com')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Newer' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Older' }))
    expect(await screen.findByText('user2@example.com')).toBeInTheDocument()
    expect(screen.getByText('Page 2 of 3')).toBeInTheDocument()
  })

  it('shows the error when the log cannot be loaded, and the user list still works', async () => {
    admin.audit.mockRejectedValue(new ApiError(500, '', undefined, 'error.server'))
    renderApp(<AdminUsers />, { route: '/admin' })
    expect(await screen.findByText('The server ran into a problem. Please try again.')).toBeInTheDocument()
    expect(await screen.findByText('lan@example.com')).toBeInTheDocument()
  })
})

describe('admin link in the sidebar', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    signedIn()
  })

  it('is there for an admin', async () => {
    users.profile.mockResolvedValue({ ...ME, isAdmin: true })
    renderApp(<Layout />)
    expect(await screen.findByRole('link', { name: 'Admin' })).toHaveAttribute('href', '/admin')
  })

  it('is not there for anyone else', async () => {
    users.profile.mockResolvedValue(ME)
    renderApp(<Layout />)
    await screen.findAllByText('An')
    expect(screen.queryByRole('link', { name: 'Admin' })).not.toBeInTheDocument()
  })
})
