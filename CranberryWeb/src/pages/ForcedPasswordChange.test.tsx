import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Route } from 'react-router-dom'
import { RequireAuth } from '../auth/RequireAuth'
import { usersApi } from '../api/users'
import { ApiError } from '../api/client'
import { fakeToken, renderApp, signedIn } from '../test/render'

vi.mock('../api/users', () => ({
  usersApi: { profile: vi.fn(), changePassword: vi.fn() },
}))
const api = vi.mocked(usersApi)

const PROFILE = { userId: 'u1', userName: 'admin', email: 'admin@example.com', detoxStartDate: null }

function renderGuarded() {
  return renderApp(<RequireAuth />, {
    path: '/',
    extraRoutes: undefined,
  })
}

describe('forced password change', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    signedIn()
  })

  it('an account with a temporary password sees only the change-password screen', async () => {
    api.profile.mockResolvedValue({ ...PROFILE, mustChangePassword: true })
    renderApp(<RequireAuth />, { path: '/', extraRoutes: <Route path="never" element={<p>unused</p>} /> })

    expect(await screen.findByRole('heading', { name: 'Choose your own password' })).toBeInTheDocument()
    expect(screen.getByLabelText('Current password')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
  })

  it('an ordinary account goes straight in', async () => {
    api.profile.mockResolvedValue(PROFILE)
    renderGuarded()

    await waitFor(() => expect(api.profile).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument())
    expect(screen.queryByRole('heading', { name: 'Choose your own password' })).not.toBeInTheDocument()
  })

  it('changing the password keeps this device signed in with the new session and opens the app', async () => {
    const user = userEvent.setup()
    api.profile.mockResolvedValueOnce({ ...PROFILE, mustChangePassword: true }).mockResolvedValue(PROFILE)
    const fresh = fakeToken(7200)
    api.changePassword.mockResolvedValue({ token: fresh, userId: 'u1' })
    renderGuarded()

    await user.type(await screen.findByLabelText('Current password'), 'TEMP1234')
    await user.type(screen.getByLabelText('New password'), 'My-new-Passw0rd')
    await user.click(screen.getByRole('button', { name: 'Change password' }))

    await waitFor(() => expect(api.changePassword).toHaveBeenCalledWith('TEMP1234', 'My-new-Passw0rd'))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Choose your own password' })).not.toBeInTheDocument())
    expect(localStorage.getItem('unplug.token')).toBe(fresh)
  })

  it('does not send a password that breaks the rules, or one equal to the current password', async () => {
    const user = userEvent.setup()
    api.profile.mockResolvedValue({ ...PROFILE, mustChangePassword: true })
    renderGuarded()

    await user.type(await screen.findByLabelText('Current password'), 'TEMP1234')
    await user.type(screen.getByLabelText('New password'), 'weak')
    await user.click(screen.getByRole('button', { name: 'Change password' }))
    expect(await screen.findByText('Please choose a stronger password.')).toBeInTheDocument()

    await user.clear(screen.getByLabelText('Current password'))
    await user.type(screen.getByLabelText('Current password'), 'My-new-Passw0rd')
    await user.clear(screen.getByLabelText('New password'))
    await user.type(screen.getByLabelText('New password'), 'My-new-Passw0rd')
    await user.click(screen.getByRole('button', { name: 'Change password' }))
    expect(await screen.findByText('The new password must be different from the current one.')).toBeInTheDocument()

    expect(api.changePassword).not.toHaveBeenCalled()
  })

  it('shows the translated reason when the server says the current password is wrong', async () => {
    const user = userEvent.setup()
    api.profile.mockResolvedValue({ ...PROFILE, mustChangePassword: true })
    api.changePassword.mockRejectedValue(new ApiError(400, 'The current password is not right.', { code: 'WrongPassword' }))
    renderGuarded()

    await user.type(await screen.findByLabelText('Current password'), 'nope')
    await user.type(screen.getByLabelText('New password'), 'My-new-Passw0rd')
    await user.click(screen.getByRole('button', { name: 'Change password' }))

    expect(await screen.findByText('The current password is not right.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Choose your own password' })).toBeInTheDocument()
  })
})
