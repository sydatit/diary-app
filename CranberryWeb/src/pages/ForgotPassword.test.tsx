import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ForgotPassword from './ForgotPassword'
import { ApiError } from '../api/client'
import { usersApi } from '../api/users'
import { renderApp } from '../test/render'

vi.mock('../api/users', () => ({ usersApi: { profile: vi.fn(), forgotPassword: vi.fn() } }))
const api = vi.mocked(usersApi)

/** Stands in for the next step, showing what it was handed. */
function NextStep() {
  return <p data-testid="handed">{JSON.stringify(useLocation().state)}</p>
}
const next = <Route path="/reset-password" element={<NextStep />} />

describe('ForgotPassword', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    api.profile.mockReturnValue(new Promise(() => {}))
  })

  it('asks for the code and goes on to the next step with the email', async () => {
    const user = userEvent.setup()
    api.forgotPassword.mockResolvedValue({ message: 'ok' })
    renderApp(<ForgotPassword />, { route: '/forgot-password', path: '/forgot-password', extraRoutes: next })

    await user.type(screen.getByLabelText('Email'), ' an@example.com ')
    await user.click(screen.getByRole('button', { name: 'Send the code' }))

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/reset-password'))
    expect(api.forgotPassword).toHaveBeenCalledWith('an@example.com')
    expect(screen.getByTestId('handed')).toHaveTextContent('{"email":"an@example.com","sent":true}')
  })

  it('starts with the email typed on the sign-in screen', () => {
    renderApp(<ForgotPassword />, { route: '/forgot-password', state: { email: 'an@example.com' } })
    expect(screen.getByLabelText('Email')).toHaveValue('an@example.com')
  })

  it('"I already have a code" goes to the next step without sending another code', async () => {
    const user = userEvent.setup()
    renderApp(<ForgotPassword />, { route: '/forgot-password', path: '/forgot-password', extraRoutes: next })

    await user.type(screen.getByLabelText('Email'), 'an@example.com')
    await user.click(screen.getByRole('link', { name: 'I already have a code' }))

    expect(screen.getByTestId('handed')).toHaveTextContent('{"email":"an@example.com"}')
    expect(api.forgotPassword).not.toHaveBeenCalled()
  })

  it('stays and says so when the server cannot be reached', async () => {
    const user = userEvent.setup()
    api.forgotPassword.mockRejectedValue(new ApiError(0, 'offline', undefined, 'error.network'))
    renderApp(<ForgotPassword />, { route: '/forgot-password' })

    await user.type(screen.getByLabelText('Email'), 'an@example.com')
    await user.click(screen.getByRole('button', { name: 'Send the code' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/cannot reach the server/i)
    expect(screen.getByTestId('location')).toHaveTextContent('/forgot-password')
  })
})
