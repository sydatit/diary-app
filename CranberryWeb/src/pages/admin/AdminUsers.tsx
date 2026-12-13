import { useEffect, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { Search, ShieldCheck, Users } from 'lucide-react'
import { adminApi } from '../../api/admin'
import { useAuth } from '../../auth/AuthContext'
import { Alert } from '../../components/Alert'
import { Button } from '../../components/Button'
import { EmptyState } from '../../components/EmptyState'
import { Spinner } from '../../components/Spinner'
import { parseDate } from '../../lib/date'
import { errorText, useI18n } from '../../i18n'
import type { AdminUserPage } from '../../types'
import './AdminUsers.css'

const PAGE_SIZE = 20

export default function AdminUsers() {
  const { profile } = useAuth()
  const { t, fmt } = useI18n()
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<AdminUserPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const isAdmin = !!profile?.isAdmin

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
  }, [isAdmin, search, page, t])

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
    </div>
  )
}
