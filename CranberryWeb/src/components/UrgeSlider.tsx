import type { CSSProperties } from 'react'
import { levelColor, stressLabel, urgeLabel } from '../lib/stats'
import { radioKeys } from '../lib/radioKeys'
import { useI18n, type TKey } from '../i18n'

interface LevelSliderProps {
  value: number
  onChange: (n: number) => void
  /** The name of what is measured: the label, and part of each step's name ("Urge 4"). */
  name: TKey
  labelOf: (n: number) => TKey
}

/** 1–10 picker coloured from calm (sage) to strong (rose): a row of ten steps, with the number and its word above. */
export function LevelSlider({ value, onChange, name, labelOf }: LevelSliderProps) {
  const { t } = useI18n()
  const color = levelColor(value)
  return (
    <div className="checkin-item">
      <div className="checkin-head">
        <span className="checkin-label">{t(name)}</span>
        <span className="checkin-value" style={{ color }}>
          <b>{value}</b>/10 · {t(labelOf(value))}
        </span>
      </div>
      <div className="level-scale" role="radiogroup" aria-label={t(name)} style={{ '--level': color } as CSSProperties}>
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={n === value}
            aria-label={`${t(name)} ${n}`}
            tabIndex={n === value ? 0 : -1}
            className={`level-step${n <= value ? ' on' : ''}`}
            onClick={() => onChange(n)}
            onKeyDown={(e) => radioKeys(e, value, 1, 10, onChange)}
          />
        ))}
      </div>
    </div>
  )
}

export function UrgeSlider(props: { value: number; onChange: (n: number) => void }) {
  return <LevelSlider {...props} name="level.urge" labelOf={urgeLabel} />
}

export function StressSlider(props: { value: number; onChange: (n: number) => void }) {
  return <LevelSlider {...props} name="level.stress" labelOf={stressLabel} />
}

export function UrgeDots({ value }: { value: number }) {
  const { t } = useI18n()
  const color = levelColor(value)
  return (
    <span className="urge-dots" title={`${t('level.urge')} ${value}/10 · ${t(urgeLabel(value))}`}>
      {Array.from({ length: 10 }, (_, i) => (
        <i key={i} style={i < value ? { background: color } : undefined} />
      ))}
    </span>
  )
}
