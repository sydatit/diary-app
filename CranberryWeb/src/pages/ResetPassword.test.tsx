import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ResetPassword from './ResetPassword'
import { ApiError } from '../api/client'
import { usersApi } from '../api/users'
import { renderApp } from '../test/render'

vi.mock('../api/users', () => ({ usersApi: { profile: vi.fn(), forgotPassword: vi.fn(), resetPassword: vi.fn() } }))
const api = vi.mocked(usersApi)

function SignInStub() {
  return <p data-testid="handed">{JSON.stringify(useLocation().state)}</p>
}
const signIn = <Route path="/signin" element={<SignInStub />} />
const open = (state?: unknown) => renderApp(<ResetPassword />, { route: '/reset-password', path: '/reset-password', state, extraRoutes: signIn })

describe('ResetPassword', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    api.profile.mockReturnValue(new Promise(() => {}))
  })

  it('sets the new password with the code, then sends the user to sign in (not signed in by this)', async () => {
    const user = userEvent.setup()
    api.resetPassword.mockResolvedValue({ message: 'ok' })
    open({ email: 'an@example.com', sent: true })

    expect(screen.getByRole('status')).toHaveTextContent(/If that email has an account/)
    expect(screen.getByLabelText('Email')).toHaveValue('an@example.com')
    // Whatever is pasted, only the digits are kept.
    await user.type(screen.getByLabelText('Code from the email'), '12 34-56')
    await user.type(screen.getByLabelText('New password'), 'N3w-Passw0rd!')
    await user.click(screen.getByRole('button', { name: 'Set new password' }))

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/signin'))
    expect(api.resetPassword).toHaveBeenCalledWith('an@example.com', '123456', 'N3w-Passw0rd!')
    expect(screen.getByTestId('handed')).toHaveTextContent('{"email":"an@example.com","passwordReset":true}')
    expect(localStorage.getItem('unplug.token')).toBeNull()
  })

  it('opened from "I already have a code": the email is typed here, and no code was sent', async () => {
    const user = userEvent.setup()
    api.resetPassword.mockResolvedValue({ message: 'ok' })
    open()

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    await user.type(screen.getByLabelText('Email'), 'lan@example.com')
    await user.type(screen.getByLabelText('Code from the email'), '654321')
    await user.type(screen.getByLabelText('New password'), 'N3w-Passw0rd!')
    await user.click(screen.getByRole('button', { name: 'Set new password' }))

    await waitFor(() => expect(api.resetPassword).toHaveBeenCalledWith('lan@example.com', '654321', 'N3w-Passw0rd!'))
    expect(api.forgotPassword).not.toHaveBeenCalled()
  })

  it('does not ask the server with a short code or a weak password', async () => {
    const user = userEvent.setup()
    open({ email: 'an@example.com' })

    await user.type(screen.getByLabelText('Code from the email'), '123')
    await user.type(screen.getByLabelText('New password'), 'N3w-Passw0rd!')
    await user.click(screen.getByRole('button', { name: 'Set new password' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The code has 6 digits.')

    await user.type(screen.getByLabelText('Code from the email'), '456')
    await user.clear(screen.getByLabelText('New password'))
    await user.type(screen.getByLabelText('New password'), 'weak')
    await user.click(screen.getByRole('button', { name: 'Set new password' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Please choose a stronger password.')

    expect(api.resetPassword).not.toHaveBeenCalled()
  })

  it('says the code is wrong or expired, and keeps what was typed', async () => {
    const user = userEvent.setup()
    api.resetPassword.mockRejectedValue(new ApiError(400, 'bad', { code: 'InvalidOrExpired' }))
    open({ email: 'an@example.com' })

    await user.type(screen.getByLabelText('Code from the email'), '123456')
    await user.type(screen.getByLabelText('New password'), 'N3w-Passw0rd!')
    await user.click(screen.getByRole('button', { name: 'Set new password' }))

    expect(await screen.findByRole('alert')).toHaveTextContent("That code isn't right or has expired")
    expect(screen.getByLabelText('Code from the email')).toHaveValue('123456')
    expect(screen.getByLabelText('New password')).toHaveValue('N3w-Passw0rd!')
    expect(screen.getByTestId('location')).toHaveTextContent('/reset-password')
  })

  it('makes the user wait before asking for another code, then sends one', async () => {
    const user = userEvent.setup()
    api.forgotPassword.mockResolvedValue({ message: 'ok' })

    // Just sent: the wait is running.
    const first = open({ email: 'an@example.com', sent: true })
    expect(screen.getByRole('button', { name: /resend in \d+s/ })).toBeDisabled()
    first.unmount()

    // No code sent from here yet: it can be asked for at once.
    open({ email: 'an@example.com' })
    await user.click(screen.getByRole('button', { name: 'resend code' }))

    expect(api.forgotPassword).toHaveBeenCalledWith('an@example.com')
    expect(await screen.findByRole('status')).toHaveTextContent(/If that email has an account/)
    expect(screen.getByRole('button', { name: /resend in \d+s/ })).toBeDisabled()
  })

  it('needs an email before it can send a code', async () => {
    const user = userEvent.setup()
    open()
    await user.click(screen.getByRole('button', { name: 'resend code' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter your email first.')
    expect(api.forgotPassword).not.toHaveBeenCalled()
  })
})
