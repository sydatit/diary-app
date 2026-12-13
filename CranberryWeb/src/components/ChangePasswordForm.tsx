import { useState, type FormEvent } from 'react'
import { useAuth } from '../auth/AuthContext'
import { usersApi } from '../api/users'
import { checkPassword } from '../lib/password'
import { errorText, useI18n } from '../i18n'
import { Alert } from './Alert'
import { Button } from './Button'
import { Field } from './Field'

/**
 * Current password + new password. The server signs every other device out and hands back a new session
 * for this one, so the user stays signed in here.
 */
export function ChangePasswordForm({ onDone, block }: { onDone?: () => void; block?: boolean }) {
  const { completeSignIn, refreshProfile } = useAuth()
  const { t } = useI18n()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rules = checkPassword(next)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (rules.some((r) => !r.ok)) {
      setError(t('register.weakPassword'))
      return
    }
    if (next === current) {
      setError(t('error.code.SamePassword'))
      return
    }
    setSaving(true)
    setError(null)
    try {
      const res = await usersApi.changePassword(current, next)
      completeSignIn(res.token, res.userId)
      await refreshProfile()
      setCurrent('')
      setNext('')
      onDone?.()
    } catch (err) {
      setError(errorText(err, t, 'password.failed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <Alert>{error}</Alert>
      <Field
        label={t('password.current')}
        type="password"
        autoComplete="current-password"
        required
        value={current}
        onChange={(e) => setCurrent(e.target.value)}
      />
      <Field
        label={t('password.new')}
        type="password"
        autoComplete="new-password"
        required
        value={next}
        onChange={(e) => setNext(e.target.value)}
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
      <div className={block ? '' : 'row end'}>
        <Button type="submit" loading={saving} block={block}>
          {t('password.submit')}
        </Button>
      </div>
    </form>
  )
}
