import { useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { usersApi } from '../api/users'
import { checkPassword } from '../lib/password'
import { Field } from '../components/Field'
import { Button } from '../components/Button'
import { Alert } from '../components/Alert'
import { AuthLayout } from './AuthLayout'
import { errorText, useI18n } from '../i18n'

const LEN = 6
const COOLDOWN = 60

/**
 * Step 2 of a forgotten password: the code from the email and the new password. Also reached straight
 * from "I already have a code" (an admin had the email sent), so the email can be typed here too.
 * Nobody is signed in by this: afterwards the new password is typed on the sign-in screen.
 */
export default function ResetPassword() {
  const { t } = useI18n()
  const navigate = useNavigate()
  const state = useLocation().state as { email?: string; sent?: boolean } | null
  const [email, setEmail] = useState(state?.email ?? '')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(state?.sent ? t('reset.sent') : null)
  const [busy, setBusy] = useState(false)
  const [resending, setResending] = useState(false)
  const [cooldown, setCooldown] = useState(state?.sent ? COOLDOWN : 0)
  const rules = checkPassword(password)

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = window.setTimeout(() => setCooldown((c) => c - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [cooldown])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (code.length !== LEN) {
      setError(t('reset.codeLength'))
      return
    }
    if (rules.some((r) => !r.ok)) {
      setError(t('register.weakPassword'))
      return
    }
    setBusy(true)
    setError(null)
    setInfo(null)
    try {
      await usersApi.resetPassword(email.trim(), code, password)
      navigate('/signin', { replace: true, state: { email: email.trim(), passwordReset: true } })
    } catch (err) {
      setError(errorText(err, t, 'reset.failed'))
      setBusy(false)
    }
  }

  async function resend() {
    if (!email.trim()) {
      setError(t('reset.needEmail'))
      return
    }
    setResending(true)
    setError(null)
    setInfo(null)
    try {
      await usersApi.forgotPassword(email.trim())
      setInfo(t('reset.sent'))
      setCode('')
      setCooldown(COOLDOWN)
    } catch (err) {
      setError(errorText(err, t, 'forgot.failed'))
    } finally {
      setResending(false)
    }
  }

  return (
    <AuthLayout
      title={t('reset.title')}
      subtitle={t('reset.subtitle')}
      footer={
        <>
          {t('forgot.remembered')} <Link to="/signin">{t('register.signIn')}</Link>
        </>
      }
    >
      <form onSubmit={submit} className="stack">
        <Alert>{error}</Alert>
        {info && (
          <p className="info" role="status">
            {info}
          </p>
        )}
        <Field label={t('auth.email')} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus={!email} />
        <Field
          label={t('reset.code')}
          className="code-field"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={LEN}
          required
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, LEN))}
          autoFocus={!!email}
          hint={t('reset.codeHint')}
        />
        <Field
          label={t('password.new')}
          type="password"
          autoComplete="new-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          hint={
            <span className="rules">
              {rules.map((r) => (
                <span key={r.label} className={r.ok ? 'ok' : ''}>
                  {t(r.label)}
                </span>
              ))}
            </span>
          }
        />
        <Button type="submit" block loading={busy}>
          {t('reset.submit')}
        </Button>
        <p className="resend">
          {t('verify.didntGet')}{' '}
          <button type="button" className="link-btn" onClick={resend} disabled={cooldown > 0 || resending}>
            {cooldown > 0 ? t('verify.resendIn', { s: cooldown }) : resending ? t('verify.sending') : t('verify.resend')}
          </button>
        </p>
      </form>
    </AuthLayout>
  )
}
