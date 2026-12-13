import type { DayPoint } from '../lib/stats'
import { levelColor, moodOf } from '../lib/stats'
import { MoodGlyph } from './MoodFace'
import { useI18n } from '../i18n'

/**
 * Bars = urge to grab the phone (1–10, coloured by level), line = stress on the same 1–10 scale, row of faces = mood.
 * A bar's height says the level; its colour only repeats it.
 */
export function TrendChart({ data }: { data: DayPoint[] }) {
  const { t, fmt } = useI18n()
  const W = 640
  const H = 212
  const padX = 8
  const left = 66 // same as the bedtime chart under it, so the days line up; holds the scale's numbers
  const top = 12
  const bottom = 62
  const plotH = H - top - bottom
  const step = (W - left - padX) / data.length
  const barW = Math.min(22, step * 0.5)
  const base = top + plotH

  const x = (i: number) => left + step * i + step / 2
  const y = (v: number) => top + plotH - (v / 10) * plotH

  const pts = data.map((d, i) => (d.stress == null ? null : ([x(i), y(d.stress)] as const)))
  const segments: string[] = []
  let cur = ''
  for (const p of pts) {
    if (!p) {
      if (cur) segments.push(cur)
      cur = ''
      continue
    }
    cur += `${cur ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`
  }
  if (cur) segments.push(cur)

  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('dash.last14')}>
        {[5, 10].map((v) => (
          <g key={v}>
            <line x1={left} x2={W} y1={y(v)} y2={y(v)} className="chart-grid" />
            <text x={left - 8} y={y(v)} className="chart-label" textAnchor="end" dominantBaseline="middle">
              {v}
            </text>
          </g>
        ))}
        <line x1={left} x2={W} y1={base} y2={base} className="chart-axis" />
        {data.map((d, i) => {
          const logged = d.urge != null
          const h = logged ? Math.max(3, base - y(d.urge!)) : 3
          // Square on the baseline, rounded at the data end.
          const r = Math.min(4, h)
          const [l, rt, t0] = [x(i) - barW / 2, x(i) + barW / 2, base - h]
          const stress = d.stress != null ? ` · ${t('chart.stress', { n: d.stress })}` : ''
          return (
            <g key={i}>
              <title>
                {fmt.short(d.date)}: {logged ? `${t('chart.urge', { n: d.urge! })}${stress} · ${t(moodOf(d.mood!).label)}` : t('chart.noEntry')}
              </title>
              <path
                d={`M${l},${base}V${t0 + r}Q${l},${t0} ${l + r},${t0}H${rt - r}Q${rt},${t0} ${rt},${t0 + r}V${base}Z`}
                className={`chart-bar${logged ? '' : ' empty'}`}
                style={logged ? { fill: levelColor(d.urge!) } : undefined}
              />
              <text x={x(i)} y={base + 18} className="chart-label" textAnchor="middle">
                {i % 2 === data.length % 2 || data.length <= 7 ? fmt.dayNum(d.date) : ''}
              </text>
              {d.mood != null && (
                // Named by the <title> of the day; sized in chart.css (bigger on a phone, where the chart is scaled down).
                <g transform={`translate(${x(i)} ${H - 15})`} aria-hidden="true">
                  <g className={`chart-mood mood-${moodOf(d.mood).value}`}>
                    <g transform="translate(-12 -12)">
                      <MoodGlyph value={d.mood} />
                    </g>
                  </g>
                </g>
              )}
            </g>
          )
        })}
        {segments.map((s, i) => (
          <path key={i} d={s} className="chart-line" />
        ))}
        {pts.map((p, i) => p && <circle key={i} cx={p[0]} cy={p[1]} r={3.5} className="chart-dot" />)}
      </svg>
      <div className="chart-legend">
        <span>
          <i className="lg-urge" /> {t('chart.legendUrge')}
        </span>
        <span>
          <i className="lg-line" /> {t('chart.legendStress')}
        </span>
      </div>
    </div>
  )
}
