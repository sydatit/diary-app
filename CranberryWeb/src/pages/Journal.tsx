import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { BookOpen, PenLine, Search, SearchX, X } from 'lucide-react'
import { useJournals } from '../lib/useJournals'
import { useSleep } from '../lib/useSleep'
import { bedtimeByDate } from '../lib/sleep'
import { EntryCard } from '../components/EntryCard'
import { EmptyState } from '../components/EmptyState'
import { FullPageSpinner } from '../components/Spinner'
import { Alert } from '../components/Alert'
import { normalizeDate, parseDate } from '../lib/date'
import { useI18n } from '../i18n'
import { matchesQuery } from '../lib/entryText'
import { streakOf } from '../lib/stats'
import type { Journal as Entry } from '../types'

export default function Journal() {
  const { journals, loading, error } = useJournals()
  const { t, fmt } = useI18n()
  const [query, setQuery] = useState('')
  const { sleep } = useSleep()
  const bedtimes = useMemo(() => bedtimeByDate(sleep), [sleep])
  const streak = useMemo(() => streakOf(journals), [journals])
  const searching = query.trim() !== ''

  // Search the words, not the Markdown marks around them.
  const found = useMemo(() => journals.filter((j) => matchesQuery(j, query)), [journals, query])
  const groups = useMemo(() => {
    const map = new Map<string, Entry[]>()
    for (const j of found) {
      const d = parseDate(j.date)
      const key = d ? fmt.month(d) : t('journal.undated')
      map.set(key, [...(map.get(key) ?? []), j])
    }
    return [...map.entries()]
  }, [found, fmt, t])

  if (loading) return <FullPageSpinner />

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">
            {t(journals.length === 1 ? 'journal.count_one' : 'journal.count_other', { n: journals.length })}
            {streak >= 2 && ` · ${t('journal.streak', { n: streak })}`}
          </p>
          <h1>{t('journal.title')}</h1>
        </div>
        <Link to="/journal/new" className="btn btn-primary hide-mobile">
          <PenLine size={16} />
          <span>{t('nav.reflectToday')}</span>
        </Link>
      </header>

      <Alert>{error}</Alert>

      {journals.length === 0 ? (
        // An error is already shown above; do not also say the journal is empty.
        !error && (
          <EmptyState
            icon={<BookOpen size={26} />}
            title={t('journal.emptyTitle')}
            text={t('journal.emptyText')}
            action={
              <Link to="/journal/new" className="btn btn-primary">
                <PenLine size={16} />
                <span>{t('journal.writeFirst')}</span>
              </Link>
            }
          />
        )
      ) : (
        <>
          {/* With a single entry there is nothing to search through. */}
          {journals.length > 1 && (
            <div className="toolbar">
              <div className="search" role="search">
                <Search size={17} aria-hidden />
                <input
                  type="search"
                  enterKeyHint="search"
                  aria-label={t('journal.search')}
                  placeholder={t('journal.search')}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {query && (
                  <button type="button" className="search-clear" aria-label={t('journal.clearSearch')} onClick={() => setQuery('')}>
                    <X size={16} aria-hidden />
                  </button>
                )}
              </div>
              <p className="search-count" role="status">
                {searching && found.length > 0 && t(found.length === 1 ? 'journal.found_one' : 'journal.found_other', { n: found.length })}
              </p>
            </div>
          )}

          {groups.length === 0 ? (
            <div className="no-match">
              <SearchX size={22} aria-hidden />
              <p>{t('journal.noMatch', { q: query.trim() })}</p>
              <button type="button" className="btn btn-secondary" onClick={() => setQuery('')}>
                {t('journal.clearSearch')}
              </button>
            </div>
          ) : (
            groups.map(([month, items]) => (
              <section key={month} className="month">
                <h2 className="month-title">
                  <span>{month}</span>
                  <span className="month-count">{items.length}</span>
                </h2>
                <div className="entries">
                  {items.map((j) => (
                    <EntryCard key={j.journalId} entry={j} bedtime={bedtimes.get(normalizeDate(j.date))} />
                  ))}
                </div>
              </section>
            ))
          )}
        </>
      )}
    </div>
  )
}
