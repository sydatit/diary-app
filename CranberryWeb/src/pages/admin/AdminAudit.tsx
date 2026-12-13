import { useEffect, useMemo, useState } from 'react'
import { adminApi } from '../../api/admin'
import { Alert } from '../../components/Alert'
import { Button } from '../../components/Button'
import { errorText, useI18n, type TKey } from '../../i18n'
import type { AdminAuditPage } from '../../types'

const PAGE_SIZE = 10
const KNOWN = new Set(['LockUser', 'UnlockUser', 'SignOutUser', 'DeleteUser', 'SendPasswordReset', 'ResendVerification'])

/**
 * The admin log under the user list: who did what to whom, and when.
 * `version` changes whenever the page did something, so the new line shows up at once.
 */
export function AdminAudit({ version }: { version: number }) {
  const { t, locale } = useI18n()
  const [page, setPage] = useState(1)
  const [data, setData] = useState<AdminAuditPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const when = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }), [locale])

  // Something new was done: it is on the first page.
  useEffect(() => setPage(1), [version])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    adminApi
      .audit({ page, pageSize: PAGE_SIZE })
      .then((res) => {
        if (!cancelled) setData(res)
      })
      .catch((err) => {
        if (!cancelled) setError(errorText(err, t, 'admin.logFailed'))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [page, version, t])

  const time = (iso: string) => {
    const d = new Date(iso)
    return Number.isNaN(d.getTime()) ? iso : when.format(d)
  }
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1

  return (
    <section className="admin-log" aria-labelledby="admin-log-title">
      <h2 id="admin-log-title">{t('admin.logTitle')}</h2>
      <p className="admin-log-hint">{t('admin.logHint')}</p>
      <Alert>{error}</Alert>
      {data && data.items.length === 0 ? (
        <p className="muted">{t('admin.logEmpty')}</p>
      ) : data ? (
        <>
          <div className="admin-log-scroll">
            <table aria-busy={loading}>
              <thead>
                <tr>
                  <th scope="col">{t('admin.logWhen')}</th>
                  <th scope="col">{t('admin.logWho')}</th>
                  <th scope="col">{t('admin.logWhat')}</th>
                  <th scope="col">{t('admin.logWhom')}</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((line) => (
                  <tr key={line.id}>
                    <td>{time(line.at)}</td>
                    <td>{line.actorEmail ?? t('admin.logUnknown')}</td>
                    <td>{KNOWN.has(line.action) ? t(`admin.act.${line.action}` as TKey) : line.action}</td>
                    <td>{line.targetEmail ?? t('admin.logUnknown')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pages > 1 && (
            <div className="admin-pager">
              <Button variant="secondary" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>
                {t('admin.logNewer')}
              </Button>
              <span>{t('admin.pageOf', { page: data.page, pages })}</span>
              <Button variant="secondary" disabled={page >= pages || loading} onClick={() => setPage((p) => p + 1)}>
                {t('admin.logOlder')}
              </Button>
            </div>
          )}
        </>
      ) : null}
    </section>
  )
}
