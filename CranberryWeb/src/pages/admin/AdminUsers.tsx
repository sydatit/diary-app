import { useEffect, useState, type FormEvent } from 'react'
import { Navigate } from 'react-router-dom'
import { KeyRound, Lock, LockOpen, LogOut, MailCheck, Search, ShieldCheck, Trash2, Users } from 'lucide-react'
import { adminApi } from '../../api/admin'
import { useAuth } from '../../auth/AuthContext'
import { Alert } from '../../components/Alert'
import { Button } from '../../components/Button'
import { EmptyState } from '../../components/EmptyState'
import { Field } from '../../components/Field'
import { Modal } from '../../components/Modal'
import { Spinner } from '../../components/Spinner'
import { useToast } from '../../components/Toast'
import { parseDate } from '../../lib/date'
import { errorText, useI18n, type TKey } from '../../i18n'
import type { AdminUser, AdminUserPage } from '../../types'
import { AdminAudit } from './AdminAudit'
import './AdminUsers.css'

const PAGE_SIZE = 20

type Action = 'lock' | 'unlock' | 'signOut' | 'sendReset' | 'resendVerification'
/** For each thing an admin can do to an account: what the dialog asks, and what is said once it is done. */
const ACTIONS: Record<Action, { title: TKey; text: TKey; confirm: TKey; done: TKey; danger?: boolean; run: (userId: string) => Promise<unknown> }> = {
  lock: { title: 'admin.lockTitle', text: 'admin.lockText', confirm: 'admin.lock', done: 'admin.locked', danger: true, run: adminApi.lock },
  unlock: { title: 'admin.unlockTitle', text: 'admin.unlockText', confirm: 'admin.unlock', done: 'admin.unlocked', run: adminApi.unlock },
  signOut: { title: 'admin.signOutTitle', text: 'admin.signOutText', confirm: 'admin.signOut', done: 'admin.signedOut', run: adminApi.signOut },
  // Both only have an email sent: the code in it never reaches this page.
  sendReset: { title: 'admin.sendResetTitle', text: 'admin.sendResetText', confirm: 'admin.sendResetConfirm', done: 'admin.sentReset', run: adminApi.sendPasswordReset },
  resendVerification: {
    title: 'admin.resendVerificationTitle',
    text: 'admin.resendVerificationText',
    confirm: 'admin.sendResetConfirm',
    done: 'admin.sentVerification',
    run: adminApi.resendVerification,
  },
}

export default function AdminUsers() {
  const { profile, userId } = useAuth()
  const { t, fmt } = useI18n()
  const toast = useToast()
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<AdminUserPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const isAdmin = !!profile?.isAdmin
  // Bumped to read the list again after something was changed.
  const [version, setVersion] = useState(0)
  // The action waiting for a yes or no in the dialog.
  const [asking, setAsking] = useState<{ action: Action; user: AdminUser } | null>(null)
  const [acting, setActing] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  // Deleting has a dialog of its own: the account's email has to be typed again.
  const [deleting, setDeleting] = useState<AdminUser | null>(null)
  const [typedEmail, setTypedEmail] = useState('')

  // Search a moment after the typing stops, and start again from the first page.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(input.trim())
      setPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [input])

  useEffect(() => {
    if (!isAdmin) return
    // An answer to an older question (slower search, previous page) must not replace a newer one.
    let cancelled = false
    setLoading(true)
    setError(null)
    adminApi
      .users({ search, page, pageSize: PAGE_SIZE })
      .then((res) => {
        if (!cancelled) setData(res)
      })
      .catch((err) => {
        if (!cancelled) setError(errorText(err, t, 'admin.loadFailed'))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [isAdmin, search, page, version, t])

  // The API refuses anyway; this only spares a non-admin an empty page.
  if (!isAdmin) return <Navigate to="/" replace />

  const day = (iso: string | null) => {
    const d = iso ? new Date(iso) : null
    return d && !Number.isNaN(d.getTime()) ? fmt.medium(d) : t('admin.never')
  }
  const entryDay = (date: string | null) => {
    const d = parseDate(date)
    return d ? fmt.medium(d) : t('admin.never')
  }
  const ask = (action: Action, user: AdminUser) => {
    setActionError(null)
    setAsking({ action, user })
  }
  async function confirmAction() {
    if (!asking) return
    setActing(true)
    setActionError(null)
    try {
      await ACTIONS[asking.action].run(asking.user.userId)
      toast(t(ACTIONS[asking.action].done))
      setAsking(null)
      setVersion((v) => v + 1)
    } catch (err) {
      setActionError(errorText(err, t, 'admin.actionFailed'))
    } finally {
      setActing(false)
    }
  }
  const askDelete = (user: AdminUser) => {
    setActionError(null)
    setTypedEmail('')
    setDeleting(user)
  }
  const emailMatches = !!deleting && typedEmail.trim().toLowerCase() === deleting.email.toLowerCase()
  async function confirmDelete(e: FormEvent) {
    e.preventDefault()
    if (!deleting || !emailMatches || acting) return
    setActing(true)
    setActionError(null)
    try {
      await adminApi.remove(deleting.userId, typedEmail.trim())
      toast(t('admin.deleted'))
      setDeleting(null)
      setVersion((v) => v + 1)
    } catch (err) {
      setActionError(errorText(err, t, 'admin.actionFailed'))
    } finally {
      setActing(false)
    }
  }
  /** Whole days until a locked account may be deleted; 0 once it may. */
  const daysLeft = (u: AdminUser) => {
    const at = u.deletableAt ? new Date(u.deletableAt).getTime() : NaN
    return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - Date.now()) / 86_400_000))
  }
  const deleteState = (u: AdminUser) => {
    const left = daysLeft(u)
    if (left === null) return ''
    if (left === 0) return t('admin.deleteReady')
    return t(left === 1 ? 'admin.deleteIn_one' : 'admin.deleteIn_other', { n: left, date: day(u.deletableAt) })
  }
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">{data ? t(data.total === 1 ? 'admin.count_one' : 'admin.count_other', { n: data.total }) : t('admin.eyebrow')}</p>
          <h1>{t('admin.title')}</h1>
        </div>
      </header>

      <p className="admin-note">
        <ShieldCheck size={18} aria-hidden />
        <span>{t('admin.privacy')}</span>
      </p>

      <div className="toolbar">
        <div className="search">
          <Search size={16} />
          <input placeholder={t('admin.search')} aria-label={t('admin.search')} value={input} onChange={(e) => setInput(e.target.value)} />
        </div>
      </div>

      <Alert>{error}</Alert>

      {!data && loading ? (
        <div className="center-pad" role="status" aria-label={t('common.loading')}>
          <Spinner />
        </div>
      ) : data && data.items.length === 0 ? (
        <EmptyState icon={<Users size={26} />} title={t('admin.emptyTitle')} text={t('admin.emptyText')} />
      ) : data ? (
        <>
          <ul className="admin-users" aria-busy={loading}>
            {data.items.map((u) => (
              <li key={u.userId} className="admin-user">
                <div className="admin-user-who">
                  <div className="admin-user-name">
                    <span>{u.userName}</span>
                    {u.userId === userId && <span className="pill pill-muted">{t('admin.badgeYou')}</span>}
                    {u.isAdmin && <span className="pill pill-good">{t('admin.badgeAdmin')}</span>}
                    {!u.emailConfirmed && <span className="pill pill-muted">{t('admin.badgeUnverified')}</span>}
                    {u.disabledAt && <span className="pill pill-warn">{t('admin.badgeLocked')}</span>}
                  </div>
                  <div className="admin-user-email" title={u.email}>
                    {u.email}
                  </div>
                </div>
                <dl>
                  <dt>{t('admin.entries')}</dt>
                  <dd>{u.entryCount > 0 ? `${u.entryCount} · ${entryDay(u.lastEntryDate)}` : '0'}</dd>
                </dl>
                <dl>
                  <dt>{t('admin.lastActive')}</dt>
                  <dd>{day(u.lastActiveAt)}</dd>
                </dl>
                <dl>
                  <dt>{t('admin.created')}</dt>
                  <dd>{u.createdAt ? day(u.createdAt) : t('admin.unknown')}</dd>
                </dl>
                {/* Nothing to do to oneself here: signing out everywhere is in Settings, and nobody locks themself. */}
                {u.userId !== userId && (
                  <div className="admin-user-actions" role="group" aria-label={t('admin.actionsFor', { email: u.email })}>
                    {u.disabledAt && (
                      <span className="admin-user-state">
                        {t('admin.lockedSince', { date: day(u.disabledAt) })}
                        {deleteState(u) && <> · {deleteState(u)}</>}
                      </span>
                    )}
                    {!u.emailConfirmed && (
                      <Button variant="ghost" icon={<MailCheck size={15} />} onClick={() => ask('resendVerification', u)}>
                        {t('admin.resendVerification')}
                      </Button>
                    )}
                    {/* A locked account cannot choose a new password (the API refuses too). */}
                    {!u.disabledAt && (
                      <Button variant="ghost" icon={<KeyRound size={15} />} onClick={() => ask('sendReset', u)}>
                        {t('admin.sendReset')}
                      </Button>
                    )}
                    {!u.disabledAt && (
                      <Button variant="ghost" icon={<LogOut size={15} />} onClick={() => ask('signOut', u)}>
                        {t('admin.signOut')}
                      </Button>
                    )}
                    {/* Only a locked account, and only once it has stayed locked long enough (the API checks again). */}
                    {u.disabledAt && (
                      <Button variant="ghost" className="danger-text" icon={<Trash2 size={15} />} disabled={daysLeft(u) !== 0} onClick={() => askDelete(u)}>
                        {t('admin.delete')}
                      </Button>
                    )}
                    {u.disabledAt ? (
                      <Button variant="secondary" icon={<LockOpen size={15} />} onClick={() => ask('unlock', u)}>
                        {t('admin.unlock')}
                      </Button>
                    ) : (
                      <Button variant="secondary" icon={<Lock size={15} />} onClick={() => ask('lock', u)}>
                        {t('admin.lock')}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>

          {pages > 1 && (
            <div className="admin-pager">
              <Button variant="secondary" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>
                {t('admin.prev')}
              </Button>
              <span>{t('admin.pageOf', { page: data.page, pages })}</span>
              <Button variant="secondary" disabled={page >= pages || loading} onClick={() => setPage((p) => p + 1)}>
                {t('admin.next')}
              </Button>
            </div>
          )}
        </>
      ) : null}

      <Modal
        open={!!asking}
        title={asking ? t(ACTIONS[asking.action].title) : ''}
        onClose={() => !acting && setAsking(null)}
        actions={
          <>
            <Button variant="secondary" disabled={acting} onClick={() => setAsking(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant={asking && ACTIONS[asking.action].danger ? 'danger' : 'primary'} loading={acting} onClick={confirmAction}>
              {asking ? t(ACTIONS[asking.action].confirm) : ''}
            </Button>
          </>
        }
      >
        {asking && <p className="muted">{t(ACTIONS[asking.action].text, { email: asking.user.email })}</p>}
        <Alert>{actionError}</Alert>
      </Modal>

      <Modal open={!!deleting} title={t('admin.deleteTitle')} onClose={() => !acting && setDeleting(null)}>
        {deleting && (
          <form className="admin-delete" onSubmit={confirmDelete}>
            <p>{t(deleting.entryCount === 1 ? 'admin.deleteText_one' : 'admin.deleteText_other', { email: deleting.email, n: deleting.entryCount })}</p>
            <p className="admin-delete-warn">{t('admin.deleteWarn')}</p>
            <Field
              label={t('admin.deleteConfirmLabel')}
              type="email"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={deleting.email}
              value={typedEmail}
              onChange={(e) => setTypedEmail(e.target.value)}
            />
            <Alert>{actionError}</Alert>
            <div className="modal-actions">
              <Button type="button" variant="secondary" disabled={acting} onClick={() => setDeleting(null)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" variant="danger" loading={acting} disabled={!emailMatches}>
                {t('admin.deleteConfirm')}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <AdminAudit version={version} />
    </div>
  )
}
