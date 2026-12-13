import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Languages, LogOut, Monitor, Moon, ShieldCheck, Sun } from 'lucide-react'
import { useTheme, type ThemePref } from '../lib/theme'
import { useAuth } from '../auth/AuthContext'
import { usersApi } from '../api/users'
import { DetoxFields } from '../components/DetoxFields'
import { ChangePasswordForm } from '../components/ChangePasswordForm'
import { Button } from '../components/Button'
import { Modal } from '../components/Modal'
import { Alert } from '../components/Alert'
import { useToast } from '../components/Toast'
import { normalizeDate, toISODate } from '../lib/date'
import { radioKeys } from '../lib/radioKeys'
import type { DetoxSetup } from '../types'
import { errorText, useI18n, type LangPref, type TKey } from '../i18n'

export default function Settings() {
  const { profile, userId, refreshProfile, signOut } = useAuth()
  const toast = useToast()
  const { pref, setPref } = useTheme()
  const { t, pref: langPref, setPref: setLangPref } = useI18n()
  const [setup, setSetup] = useState<DetoxSetup>(() => ({
    detoxStartDate: normalizeDate(profile?.detoxStartDate) || toISODate(),
  }))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [confirmText, setConfirmText] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [revoking, setRevoking] = useState(false)

  if (!profile || !userId) return null
  // Split around the name so it can be bold in any language's word order.
  const [confirmBefore, confirmAfter = ''] = t('settings.deleteConfirmText', { name: '\u0000' }).split('\u0000')

  async function save(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      await usersApi.update(userId!, setup)
      await refreshProfile()
      toast(t('settings.saved'))
    } catch (err) {
      setError(errorText(err, t, 'settings.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  async function signOutEverywhere() {
    setRevoking(true)
    try {
      await usersApi.signOutEverywhere()
      signOut()
    } catch (err) {
      toast(errorText(err, t, 'settings.signOutEverywhereFailed'), 'error')
      setRevoking(false)
    }
  }

  async function deleteAccount() {
    setDeleting(true)
    try {
      await usersApi.remove(userId!)
      signOut()
    } catch (err) {
      setError(errorText(err, t, 'settings.deleteFailed'))
      setDeleting(false)
      setConfirmOpen(false)
    }
  }

  return (
    <div className="page narrow">
      <header className="page-head">
        <div>
          <p className="eyebrow">{t('settings.eyebrow')}</p>
          <h1>{t('settings.title')}</h1>
        </div>
      </header>

      <section className="settings-group" aria-labelledby="set-profile">
        <h2 id="set-profile" className="settings-group-title">
          {t('settings.groupProfile')}
        </h2>
        <div className="card settings-card">
          <div className="settings-row profile-row">
            <span className="avatar lg">{profile.userName[0]?.toUpperCase()}</span>
            <div className="grow">
              <strong>{profile.userName}</strong>
              <p className="muted small">{profile.email}</p>
            </div>
            <Button variant="secondary" icon={<LogOut size={16} />} onClick={signOut}>
              {t('common.signOut')}
            </Button>
          </div>
          {profile.isAdmin && (
            // The phone's tab bar has no room for a fifth tab, so admins get in from here.
            <div className="settings-row">
              <div className="grow">
                <h3>{t('admin.title')}</h3>
                <p className="muted small">{t('admin.settingsHint')}</p>
              </div>
              <Link to="/admin" className="btn btn-secondary">
                <ShieldCheck size={16} />
                <span>{t('admin.open')}</span>
              </Link>
            </div>
          )}
        </div>
      </section>

      <section className="settings-group" aria-labelledby="set-display">
        <h2 id="set-display" className="settings-group-title">
          {t('settings.groupDisplay')}
        </h2>
        <div className="card settings-card">
          <div className="settings-row">
            <div className="grow">
              <h3>{t('settings.appearance')}</h3>
              <p className="muted small">{t('settings.appearanceHint')}</p>
            </div>
            <div className="segmented" role="radiogroup" aria-label={t('settings.themeAria')}>
              {(
                [
                  ['system', 'settings.system', Monitor],
                  ['light', 'settings.light', Sun],
                  ['dark', 'settings.dark', Moon],
                ] as [ThemePref, TKey, typeof Sun][]
              ).map(([v, label, Icon], _i, all) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={pref === v}
                  tabIndex={pref === v ? 0 : -1}
                  className={pref === v ? 'active' : ''}
                  onClick={() => setPref(v)}
                  onKeyDown={(e) => radioKeys(e, all.findIndex(([x]) => x === pref) + 1, 1, all.length, (n) => setPref(all[n - 1][0]))}
                >
                  <Icon size={14} />
                  {t(label)}
                </button>
              ))}
            </div>
          </div>
          <div className="settings-row">
            <div className="grow">
              <h3>{t('settings.language')}</h3>
              <p className="muted small">{t('settings.languageHint')}</p>
            </div>
            <div className="segmented" role="radiogroup" aria-label={t('settings.language')}>
              {(
                [
                  // Language names stay in their own language so they're findable whatever is selected.
                  ['system', t('settings.auto')],
                  ['en', 'English'],
                  ['vi', 'Tiếng Việt'],
                ] as [LangPref, string][]
              ).map(([v, label], _i, all) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={langPref === v}
                  tabIndex={langPref === v ? 0 : -1}
                  className={langPref === v ? 'active' : ''}
                  onClick={() => setLangPref(v)}
                  onKeyDown={(e) => radioKeys(e, all.findIndex(([x]) => x === langPref) + 1, 1, all.length, (n) => setLangPref(all[n - 1][0]))}
                  lang={v === 'system' ? undefined : v}
                >
                  {v === 'system' && <Languages size={14} />}
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="settings-group" aria-labelledby="set-detox">
        <h2 id="set-detox" className="settings-group-title">
          {t('settings.detox')}
        </h2>
        <form className="card stack" onSubmit={save}>
          <p className="muted small">{t('settings.detoxHint')}</p>
          <Alert>{error}</Alert>
          <DetoxFields value={setup} onChange={setSetup} />
          <div className="row end">
            <Button type="submit" loading={saving}>
              {t('common.saveChanges')}
            </Button>
          </div>
        </form>
      </section>

      <section className="settings-group" aria-labelledby="set-security">
        <h2 id="set-security" className="settings-group-title">
          {t('settings.groupSecurity')}
        </h2>
        <div className="card settings-card">
          <div className="settings-row settings-block stack">
            <div>
              <h3>{t('password.title')}</h3>
              <p className="muted small">{t('password.hint')}</p>
            </div>
            <ChangePasswordForm onDone={() => toast(t('password.changed'))} />
          </div>
          <div className="settings-row">
            <div className="grow">
              <h3>{t('settings.sessionsTitle')}</h3>
              <p className="muted small">{t('settings.sessionsHint')}</p>
            </div>
            <Button variant="secondary" icon={<LogOut size={16} />} loading={revoking} onClick={signOutEverywhere}>
              {t('settings.signOutEverywhere')}
            </Button>
          </div>
        </div>
      </section>

      <section className="settings-group" aria-labelledby="set-danger">
        <h2 id="set-danger" className="settings-group-title">
          {t('settings.groupDanger')}
        </h2>
        <div className="card settings-card danger-zone">
          <div className="settings-row">
            <div className="grow">
              <h3>{t('settings.deleteTitle')}</h3>
              <p className="muted small">{t('settings.deleteHint')}</p>
            </div>
            <Button variant="danger" onClick={() => setConfirmOpen(true)}>
              {t('settings.deleteTitle')}
            </Button>
          </div>
        </div>
      </section>

      <Modal
        open={confirmOpen}
        title={t('settings.deleteConfirmTitle')}
        onClose={() => setConfirmOpen(false)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setConfirmOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" disabled={confirmText !== profile.userName} loading={deleting} onClick={deleteAccount}>
              {t('settings.deleteForever')}
            </Button>
          </>
        }
      >
        <p className="muted">
          {confirmBefore}
          <strong>{profile.userName}</strong>
          {confirmAfter}
        </p>
        <input className="input" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoFocus />
      </Modal>
    </div>
  )
}
