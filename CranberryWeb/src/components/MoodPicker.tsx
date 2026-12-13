import { MOODS, moodOf } from '../lib/stats'
import { useI18n } from '../i18n'
import { MoodFace } from './MoodFace'
import { radioKeys } from '../lib/radioKeys'

/** Five faces in a row, with the name of the chosen one beside the label. */
export function MoodPicker({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const { t } = useI18n()
  return (
    <div className="checkin-item">
      <div className="checkin-head">
        <span className="checkin-label">{t('mood.aria')}</span>
        <span className="checkin-value">{t(moodOf(value).label)}</span>
      </div>
      <div className="mood-picker" role="radiogroup" aria-label={t('mood.aria')}>
        {MOODS.map((m) => (
          <button
            key={m.value}
            type="button"
            role="radio"
            aria-checked={value === m.value}
            aria-label={t(m.label)}
            title={t(m.label)}
            tabIndex={value === m.value ? 0 : -1}
            className={`mood mood-${m.value} ${value === m.value ? 'active' : ''}`}
            onClick={() => onChange(m.value)}
            onKeyDown={(e) => radioKeys(e, value, 1, MOODS.length, onChange)}
          >
            <MoodFace value={m.value} size={30} />
          </button>
        ))}
      </div>
    </div>
  )
}
