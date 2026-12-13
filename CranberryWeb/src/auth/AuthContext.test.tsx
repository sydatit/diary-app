import { act, screen, waitFor } from '@testing-library/react'
import { Route } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RequireAuth } from './RequireAuth'
import { useAuth } from './AuthContext'
import { drafts } from '../lib/drafts'
import { ApiError, session } from '../api/client'
import { usersApi } from '../api/users'
import { renderApp, signedIn } from '../test/render'

vi.mock('../api/users', () => ({ usersApi: { profile: vi.fn(), signIn: vi.fn() } }))
const profile = vi.mocked(usersApi.profile)

const PROFILE = { userId: 'u1', userName: 'An', email: 'an@example.com', detoxStartDate: '2026-11-01' }

function renderProtected() {
  return renderApp(<RequireAuth />, {
    route: '/',
    path: '/',
    extraRoutes: <Route path="/signin" element={<p>sign-in page</p>} />,
  })
}

describe('AuthProvider + RequireAuth', () => {
  beforeEach(() => {
    profile.mockReset()
  })
  afterEach(() => vi.useRealTimers())

  it('sends a signed-out visitor to sign in', () => {
    renderProtected()
    expect(screen.getByTestId('location')).toHaveTextContent('/signin')
  })

  it('treats an expired stored token as signed out and clears it', () => {
    signedIn('u1', -60)
    renderProtected()
    expect(screen.getByTestId('location')).toHaveTextContent('/signin')
    expect(session.token).toBeNull()
  })

  it('signs out when the profile request says 401', async () => {
    signedIn()
    profile.mockRejectedValue(new ApiError(401, 'expired'))
    renderProtected()
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/signin'))
    expect(session.token).toBeNull()
  })

  it('keeps the session when the profile fails for another reason, and can retry (regression)', async () => {
    signedIn()
    profile.mockRejectedValueOnce(new ApiError(0, 'offline', undefined, 'error.network'))
    renderProtected()

    const retry = await screen.findByRole('button', { name: /try again/i })
    expect(session.token).not.toBeNull()
    expect(screen.getByTestId('location')).toHaveTextContent('/')

    profile.mockResolvedValueOnce(PROFILE)
    await act(async () => retry.click())
    await waitFor(() => expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument())
    expect(profile).toHaveBeenCalledTimes(2)
  })

  it('signs out when the token expires while the app is open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    signedIn('u1', 5)
    profile.mockResolvedValue(PROFILE)
    renderProtected()
    await waitFor(() => expect(profile).toHaveBeenCalled())

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000)
    })
    expect(screen.getByTestId('location')).toHaveTextContent('/signin')
  })

  it('follows a sign-out in another tab', async () => {
    signedIn()
    profile.mockResolvedValue(PROFILE)
    renderProtected()
    await waitFor(() => expect(profile).toHaveBeenCalled())

    await act(async () => {
      session.clear()
      window.dispatchEvent(new StorageEvent('storage', { key: 'unplug.token', newValue: null }))
    })
    expect(screen.getByTestId('location')).toHaveTextContent('/signin')
  })
  describe('unsaved writing kept on the device', () => {
    const draft = { input: { date: '2026-12-13', mood: 3, urgeLevel: 5, stressLevel: 5, pickups: 0, dayReflection: 'chưa lưu', gratitude: '', win: '', improvement: '' }, at: 1 }
    function SignOut() {
      const { signOut } = useAuth()
      return <button onClick={signOut}>out</button>
    }

    it('is removed when the user signs out, and only theirs', async () => {
      signedIn()
      profile.mockResolvedValue(PROFILE)
      drafts.put('u1', 'new', draft)
      drafts.put('u1', 7, draft)
      drafts.put('u2', 'new', draft)
      renderApp(<SignOut />)
      await act(async () => screen.getByText('out').click())
      expect(session.token).toBeNull()
      expect(drafts.list('u1')).toEqual([])
      expect(drafts.list('u2')).toHaveLength(1)
    })

    it('stays when the session merely ran out, for the same user to find after signing in again', async () => {
      signedIn()
      profile.mockRejectedValue(new ApiError(401, 'expired'))
      drafts.put('u1', 'new', draft)
      renderProtected()
      await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/signin'))
      expect(drafts.list('u1')).toHaveLength(1)
    })
  })
})
