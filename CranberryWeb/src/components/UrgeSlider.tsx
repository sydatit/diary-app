import { useRef, type CSSProperties, type PointerEvent } from 'react'
import { levelColor, stressLabel, urgeLabel } from '../lib/stats'
import { useI18n, type TKey } from '../i18n'

interface LevelSliderProps {
  value: number
  onChange: (n: number) => void
  /** The name of what is measured: the label, and part of each step's name ("Urge 4"). */
  name: TKey
  labelOf: (n: number) => TKey
}

/**
 * 1–10 slider coloured from calm (sage) to strong (rose): ten notches on one 44 px tall track, with the
 * number and its word above. Tap a notch or drag along the track.
 *
 * The control itself is a real range input laid over the track, invisible: it takes the keyboard and
 * screen readers. Touch and mouse are handled here, because a phone browser moves a range input only
 * when its small thumb is dragged, and because a finger that is scrolling the page must not change the value.
 */
export function LevelSlider({ value, onChange, name, labelOf }: LevelSliderProps) {
  const { t } = useI18n()
  const color = levelColor(value)
  const track = useRef<HTMLDivElement>(null)
  const press = useRef<{ id: number; x: number; sliding: boolean } | null>(null)

  const levelAt = (clientX: number) => {
    const box = track.current?.getBoundingClientRect()
    if (!box || !box.width) return value
    return Math.min(10, Math.max(1, Math.floor(((clientX - box.left) / box.width) * 10) + 1))
  }
  const choose = (n: number) => {
    if (n !== value) onChange(n)
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    // A mouse slides at once. A finger may be starting to scroll: wait for a tap or a sideways move.
    const sliding = e.pointerType === 'mouse'
    press.current = { id: e.pointerId, x: e.clientX, sliding }
    if (sliding) {
      e.currentTarget.setPointerCapture?.(e.pointerId)
      choose(levelAt(e.clientX))
    }
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const p = press.current
    if (!p || p.id !== e.pointerId) return
    if (!p.sliding && Math.abs(e.clientX - p.x) > 6) {
      p.sliding = true
      e.currentTarget.setPointerCapture?.(e.pointerId)
    }
    if (p.sliding) choose(levelAt(e.clientX))
  }
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const p = press.current
    if (!p || p.id !== e.pointerId) return
    press.current = null
    choose(levelAt(e.clientX))
  }
  // The browser took the gesture for scrolling: leave the value alone.
  const onPointerCancel = () => {
    press.current = null
  }

  return (
    <div className="checkin-item">
      <div className="checkin-head">
        <span className="checkin-label">{t(name)}</span>
        <span className="checkin-value" style={{ color }}>
          <b>{value}</b>/10 · {t(labelOf(value))}
        </span>
      </div>
      <div className="level" style={{ '--level': color } as CSSProperties}>
        <input
          type="range"
          className="level-input"
          min={1}
          max={10}
          step={1}
          value={value}
          aria-label={t(name)}
          aria-valuetext={`${value}/10 · ${t(labelOf(value))}`}
          onChange={(e) => choose(Number(e.target.value))}
        />
        <div
          ref={track}
          className="level-scale"
          aria-hidden
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
        >
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
            <span key={n} className={`level-step${n <= value ? ' on' : ''}${n === value ? ' at' : ''}`} />
          ))}
        </div>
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
