import { Link } from 'react-router-dom'
import { Moon } from 'lucide-react'
import type { Journal } from '../types'
import { parseDate } from '../lib/date'
import { useI18n } from '../i18n'
import { excerpt, levelColor, moodOf, stressLabel, urgeLabel } from '../lib/stats'
import { bedtimeColor, bedtimeLabel, isBedtime } from '../lib/sleep'

/** One entry in a list: the day, two lines of what was written, and small tags for the check-in. */
export function EntryCard({ entry, bedtime }: { entry: Journal; bedtime?: string | null }) {
  const { t, fmt } = useI18n()
  const d = parseDate(entry.date)
  const mood = moodOf(entry.mood)
  const stress = entry.stressLevel
  const text = excerpt(entry)
  return (
    <Link to={`/journal/${entry.journalId}`} className="entry">
      <div className="entry-date">
        <span className="entry-day">{d ? fmt.dayNum(d) : '–'}</span>
        <span className="entry-wd">{d ? fmt.weekday(d) : ''}</span>
      </div>
      <div className="entry-body">
        <p className={`entry-notes${text ? '' : ' none'}`}>{text || t('entry.noText')}</p>
        <div className="entry-tags">
          <span className="tag">
            <span className="tag-emoji" aria-hidden>
              {mood.emoji}
            </span>
            {t(mood.label)}
          </span>
          <span className="tag" title={`${t('entry.urgeFull', { n: entry.urgeLevel })} · ${t(urgeLabel(entry.urgeLevel))}`}>
            <i className="tag-dot" style={{ background: levelColor(entry.urgeLevel) }} />
            {t('entry.urge', { n: entry.urgeLevel })}
          </span>
          {stress != null && (
            <span className="tag" title={`${t('entry.stress', { n: stress })} · ${t(stressLabel(stress))}`}>
              <i className="tag-dot" style={{ background: levelColor(stress) }} />
              {t('entry.stressShort', { n: stress })}
            </span>
          )}
          {isBedtime(bedtime) && (
            <span className="tag" title={`${t('entry.bedtime', { time: bedtime })} · ${t(bedtimeLabel(bedtime))}`}>
              <Moon size={12} aria-hidden style={{ color: bedtimeColor(bedtime) }} />
              {t('entry.sleep', { time: bedtime })}
            </span>
          )}
        </div>
      </div>
    </Link>
  )
}
