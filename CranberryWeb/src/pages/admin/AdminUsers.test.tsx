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
vi.mock('../../api/admin', () => ({ adminApi: { users: vi.fn() } }))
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
