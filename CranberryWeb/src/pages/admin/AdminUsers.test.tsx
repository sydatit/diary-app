import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AdminUsers from './AdminUsers'
import { Layout } from '../../components/Layout'
import { adminApi } from '../../api/admin'
import { usersApi } from '../../api/users'
import { ApiError } from '../../api/client'
import { renderApp, signedIn } from '../../test/render'
import type { AdminUser } from '../../types'

vi.mock('../../api/users', () => ({ usersApi: { profile: vi.fn() } }))
vi.mock('../../api/admin', () => ({ adminApi: { users: vi.fn(), lock: vi.fn(), unlock: vi.fn(), signOut: vi.fn() } }))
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
    entryCount: 0,
    lastEntryDate: null,
    ...over,
  }
}

const page = (items: AdminUser[], total = items.length, pageNo = 1) => ({ items, total, page: pageNo, pageSize: 20 })

describe('admin user list', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    signedIn()
    users.profile.mockResolvedValue({ ...ME, isAdmin: true })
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
