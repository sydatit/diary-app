import { useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { usersApi } from '../api/users'
import { Field } from '../components/Field'
import { Button } from '../components/Button'
import { Alert } from '../components/Alert'
import { AuthLayout } from './AuthLayout'
import { errorText, useI18n } from '../i18n'

/**
 * Step 1 of a forgotten password: ask for the email the code goes to. The server answers the same
 * whether or not the email has an account, so this always goes on to the next step.
 */
export default function ForgotPassword() {
  const { t } = useI18n()
  const navigate = useNavigate()
  const location = useLocation()
  const [email, setEmail] = useState((location.state as { email?: string } | null)?.email ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await usersApi.forgotPassword(email.trim())
      navigate('/reset-password', { state: { email: email.trim(), sent: true } })
    } catch (err) {
      setError(errorText(err, t, 'forgot.failed'))
      setBusy(false)
    }
  }

  return (
    <AuthLayout
      title={t('forgot.title')}
      subtitle={t('forgot.subtitle')}
      footer={
        <>
          {t('forgot.remembered')} <Link to="/signin">{t('register.signIn')}</Link>
        </>
      }
    >
      <form onSubmit={submit} className="stack">
        <Alert>{error}</Alert>
        <Field label={t('auth.email')} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        <Button type="submit" block loading={busy}>
          {t('forgot.submit')}
        </Button>
        <p className="resend">
          <Link to="/reset-password" state={{ email: email.trim() }}>
            {t('forgot.haveCode')}
          </Link>
        </p>
      </form>
    </AuthLayout>
  )
}
