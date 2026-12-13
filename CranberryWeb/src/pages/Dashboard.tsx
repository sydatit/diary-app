import type { CSSProperties, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Activity, Flame, Heart, Moon, PenLine, Smile, Sparkles, Star, Waves } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { useJournals } from '../lib/useJournals'
import { computeStats, findByDate, lastNDays, levelColor, moodOf, stressLabel, urgeLabel } from '../lib/stats'
import { normalizeDate, parseDate, toISODate } from '../lib/date'
import { plainText } from '../lib/entryText'
import { useI18n, type TKey } from '../i18n'
import { TrendChart } from '../components/TrendChart'
import { BedtimeChart } from '../components/BedtimeChart'
import { BedtimeButton } from '../components/BedtimeButton'
import { useSleep } from '../lib/useSleep'
import { bedtimeByDate, bedtimeColor, bedtimeLabel } from '../lib/sleep'
import { MoodFace } from '../components/MoodFace'
import { EntryCard } from '../components/EntryCard'
import { Spinner } from '../components/Spinner'
import { Alert } from '../components/Alert'

function greeting(): TKey {
  const h = new Date().getHours()
  if (h < 12) return 'dash.morning'
  if (h < 18) return 'dash.afternoon'
  return 'dash.evening'
}

const MILESTONES = [1, 3, 7, 14, 21, 30, 60, 90, 180, 365]

export default function Dashboard() {
  const { profile } = useAuth()
  const { journals, loading, error } = useJournals()
  const { sleep, log, undo } = useSleep()
  const { t, fmt } = useI18n()
  if (!profile) return null

  const s = computeStats(profile, journals, sleep)
  const bedtimes = bedtimeByDate(sleep)
  const days = lastNDays(journals, 14, sleep)
  const todayEntry = findByDate(journals, toISODate())
  const nextMilestone = MILESTONES.find((m) => m > s.dayNumber) ?? Math.ceil((s.dayNumber + 1) / 365) * 365
  const prevMilestone = [...MILESTONES].reverse().find((m) => m <= s.dayNumber) ?? 0
  const progress = (s.dayNumber - prevMilestone) / (nextMilestone - prevMilestone)
  const start = parseDate(profile.detoxStartDate)
  const hasChart = days.some((d) => d.urge != null || d.bedtime != null)
  // The newest entry with something to be glad about, as plain words.
  const highlight = journals
    .map((j) => ({ date: j.date, gratitude: plainText(j, 'gratitude').trim(), win: plainText(j, 'win').trim() }))
    .find((h) => h.gratitude || h.win)

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">{fmt.long(new Date())}</p>
          <h1>{t(greeting(), { name: profile.userName })}</h1>
        </div>
      </header>

      <section className="hero card">
        <div className="hero-main">
          {s.started ? (
            <>
              <span className="hero-number">{s.dayNumber}</span>
              <div>
                <p className="hero-label">{t(s.dayNumber === 1 ? 'dash.dayOne' : 'dash.daysOf')}</p>
                <p className="muted small">{t('dash.since', { date: start ? fmt.medium(start) : '—' })}</p>
              </div>
            </>
          ) : (
            <div>
              <p className="hero-label">{t('dash.startsSoon')}</p>
              <p className="muted small">{start ? t('dash.starting', { date: fmt.medium(start) }) : t('dash.setStart')}</p>
            </div>
          )}
        </div>
        {s.started && (
          <div className="milestone">
            <div className="milestone-text">
              <span>{t('dash.nextMilestone')}</span>
              <strong>
                {t('dash.milestoneDays', { n: nextMilestone })}
                <small> · {t('dash.milestoneLeft', { n: nextMilestone - s.dayNumber })}</small>
              </strong>
            </div>
            <div className="bar">
              <span style={{ width: `${Math.min(100, Math.max(4, progress * 100))}%` }} />
            </div>
          </div>
        )}
        {!todayEntry ? (
          <Link to="/journal/new" className="btn btn-primary hero-cta">
            <PenLine size={16} />
            <span>{t('nav.reflectToday')}</span>
          </Link>
        ) : (
          <Link to={`/journal/${todayEntry.journalId}`} className="hero-done">
            <Sparkles size={16} /> {t('dash.reflectedToday')}
          </Link>
        )}
        {(s.streak > 0 || s.entries7 > 0) && (
          <p className="hero-streak">
            <Flame size={15} aria-hidden />
            {s.streak > 0 && <strong>{t(s.streak === 1 ? 'dash.streak_one' : 'dash.streak_other', { n: s.streak })}</strong>}
            <span>{t('dash.weekCount', { n: s.entries7 })}</span>
          </p>
        )}
      </section>

      <BedtimeButton sleep={sleep} log={log} undo={undo} />

      <section className="stats" aria-labelledby="stats-title">
        <h2 id="stats-title" className="stats-title">
          {t('dash.week')}
        </h2>
        <div className="stats-grid">
          <Stat
            icon={<Activity size={15} />}
            label={t('dash.avgStress')}
            value={s.avgStress7 == null ? '—' : s.avgStress7.toFixed(1)}
            sub={s.avgStress7 == null ? t('common.noEntriesYet') : t(stressLabel(s.avgStress7))}
            color={s.avgStress7 == null ? undefined : levelColor(s.avgStress7)}
          />
          <Stat
            icon={<Waves size={15} />}
            label={t('dash.avgUrge')}
            value={s.avgUrge7 == null ? '—' : s.avgUrge7.toFixed(1)}
            sub={s.avgUrge7 == null ? t('common.noEntriesYet') : t(urgeLabel(s.avgUrge7))}
            color={s.avgUrge7 == null ? undefined : levelColor(s.avgUrge7)}
          />
          <Stat
            icon={<Smile size={15} />}
            label={t('dash.avgMood')}
            value={s.avgMood7 == null ? '—' : <MoodFace value={s.avgMood7} size={32} />}
            sub={s.avgMood7 == null ? t('common.noEntriesYet') : t(moodOf(s.avgMood7).label)}
          />
          <Stat
            icon={<Moon size={15} />}
            label={t('dash.avgBedtime')}
            value={s.avgBedtime7 ?? '—'}
            sub={s.avgBedtime7 == null ? t('dash.noBedtimeYet') : t(bedtimeLabel(s.avgBedtime7))}
            color={s.avgBedtime7 == null ? undefined : bedtimeColor(s.avgBedtime7)}
          />
        </div>
      </section>

      <Alert>{error}</Alert>

      <section className="card">
        <div className="section-head">
          <h2>{t('dash.last14')}</h2>
        </div>
        {loading ? (
          <div className="center-pad">
            <Spinner />
          </div>
        ) : hasChart ? (
          <>
            <TrendChart data={days} />
            <BedtimeChart data={days} />
          </>
        ) : (
          <p className="chart-empty">{t('dash.chartEmpty')}</p>
        )}
      </section>

      {highlight && (
        <section className="highlights">
          {highlight.gratitude && (
            <div className="card highlight">
              <span className="highlight-icon">
                <Heart size={16} />
              </span>
              <div>
                <p className="eyebrow">{t('dash.gratefulFor', { date: fmt.short(parseDate(highlight.date)!) })}</p>
                <p className="highlight-text">{highlight.gratitude}</p>
              </div>
            </div>
          )}
          {highlight.win && (
            <div className="card highlight">
              <span className="highlight-icon">
                <Star size={16} />
              </span>
              <div>
                <p className="eyebrow">{t('dash.didWell', { date: fmt.short(parseDate(highlight.date)!) })}</p>
                <p className="highlight-text">{highlight.win}</p>
              </div>
            </div>
          )}
        </section>
      )}

      <section>
        <div className="section-head">
          <h2>{t('dash.recent')}</h2>
          {journals.length > 0 && <Link to="/journal">{t('dash.viewAll')}</Link>}
        </div>
        {loading ? null : journals.length === 0 ? (
          <div className="card soft center-pad">
            <p className="muted">{t('dash.noneYet')}</p>
            <Link to="/journal/new" className="btn btn-secondary">
              <PenLine size={16} />
              <span>{t('dash.writeFirst')}</span>
            </Link>
          </div>
        ) : (
          <div className="entries">
            {journals.slice(0, 3).map((j) => (
              <EntryCard key={j.journalId} entry={j} bedtime={bedtimes.get(normalizeDate(j.date))} />
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

/** One figure of the week. `color` is the level's colour, shown as a dot beside the word that names the level. */
function Stat({ icon, label, value, sub, color }: { icon: ReactNode; label: string; value: ReactNode; sub: string; color?: string }) {
  return (
    <div className="stat">
      <span className="stat-label">
        {icon}
        {label}
      </span>
      <span className={`stat-value${value === '—' ? ' none' : ''}`}>{value}</span>
      <span className="stat-sub">
        {color && <i className="tag-dot" style={{ background: color } as CSSProperties} />}
        {sub}
      </span>
    </div>
  )
}
