import { useMemo } from 'react'
import { Card } from '../../ui/Card'
import type { KlBox } from '../../../pages/kinetic/klFleet'
import { daysInState } from '../../../pages/kinetic/klFleet'
import { isEmptyInDepot, type HealthFilter } from './fleetHealthFilter'
import {
  AGE_BANDS, AGE_COLOR, AGE_LABEL, averageAge, ageCounts, builtByYear, GRADE_COLOR, GRADE_LABEL, GRADES, gradeCounts, onWatch, ringOf,
  WATCH_KEYS, WATCH_LABEL,
} from '../../../pages/kinetic/klFleetHealth'

/**
 * Fleet health strip (18 Dec 2026): grade mix as a ring, boxes by build year as bars split by grade, and a watch list of boxes
 * that need a look. Every number is clickable and filters the list below. Box counts only; no money.
 */
export function FleetHealth({ boxes, active, onPick }: { boxes: KlBox[]; active: HealthFilter | null; onPick: (f: HealthFilter) => void }) {
  const now = useMemo(() => Date.now(), [])
  // Boxes out of the fleet (off hire, written off) are not part of the working fleet's health.
  const fleet = useMemo(() => boxes.filter((b) => b.group !== 'Out of fleet'), [boxes])
  const graded = useMemo(() => fleet.filter((b) => b.grade), [fleet])
  const g = useMemo(() => gradeCounts(fleet), [fleet])
  const ages = useMemo(() => ageCounts(fleet, new Date(now)), [fleet, now])
  const years = useMemo(() => builtByYear(fleet), [fleet])
  const avg = useMemo(() => averageAge(fleet, new Date(now)), [fleet, now])
  const watch = useMemo(() => WATCH_KEYS.map((k) => ({ k, n: fleet.filter((b) => onWatch(k, b, daysInState(b, now), isEmptyInDepot(b))).length })), [fleet, now])
  if (!graded.length) return null

  const total = fleet.length
  const max = Math.max(1, ...years.map((y) => y.total))
  const ring = ringOf([...GRADES.map((k) => ({ color: GRADE_COLOR[k], n: g[k] })), { color: GRADE_COLOR.none, n: g.none }])
  const on = (f: HealthFilter) => JSON.stringify(f) === JSON.stringify(active)
  const btn = (f: HealthFilter) => `rounded-btn px-1.5 py-0.5 text-left transition-colors hover:bg-surface-head ${on(f) ? 'bg-accent-tint ring-1 ring-accent' : ''}`

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-fs-section font-semibold text-text">Box condition and age</h2>
        <p className="text-fs-caption text-text-muted">{total.toLocaleString('en-IN')} boxes in the working fleet{avg !== null ? ` · average age ${avg} years` : ''} · click any number to see those boxes</p>
      </div>
      <div className="mt-3 grid grid-cols-1 gap-5 lg:grid-cols-[220px_minmax(0,1fr)_260px]">
        {/* Grade ring */}
        <div className="flex items-center gap-4">
          <div className="relative h-28 w-28 shrink-0 rounded-full" style={{ background: ring }} aria-hidden="true">
            <div className="absolute inset-[14px] flex flex-col items-center justify-center rounded-full bg-surface">
              <span className="text-[22px] font-semibold tabular-nums leading-none text-text">{graded.length}</span>
              <span className="mt-0.5 text-fs-caption text-text-muted">graded</span>
            </div>
          </div>
          <ul className="space-y-0.5 text-fs-body">
            {GRADES.map((k) => (
              <li key={k}><button type="button" className={btn({ grade: k })} onClick={() => onPick({ grade: k })}>
                <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full" style={{ background: GRADE_COLOR[k] }} />{GRADE_LABEL[k]} <span className="font-semibold tabular-nums text-text">{g[k]}</span>
              </button></li>
            ))}
            {g.none > 0 && <li><button type="button" className={btn({ grade: 'none' })} onClick={() => onPick({ grade: 'none' })}>
              <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full" style={{ background: GRADE_COLOR.none }} />No grade <span className="font-semibold tabular-nums text-text">{g.none}</span>
            </button></li>}
          </ul>
        </div>

        {/* Build year bars */}
        <div className="min-w-0">
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-fs-caption font-semibold uppercase tracking-wide text-text-muted">Boxes by build year</p>
            <div className="flex flex-wrap gap-1 text-fs-caption">
              {AGE_BANDS.filter((a) => ages[a]).map((a) => (
                <button key={a} type="button" className={btn({ age: a })} onClick={() => onPick({ age: a })}>
                  <span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: AGE_COLOR[a] }} />{AGE_LABEL[a]} <span className="font-semibold tabular-nums text-text">{ages[a]}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="mt-2 flex h-28 items-end gap-[3px]" role="list" aria-label="Boxes by build year">
            {years.map((y) => (
              <button key={y.year} type="button" role="listitem" title={`Built ${y.year}: ${y.total} boxes (A ${y.byGrade.A}, B ${y.byGrade.B}, C ${y.byGrade.C})`}
                aria-label={`Built ${y.year}, ${y.total} boxes`} onClick={() => y.total && onPick({ year: y.year })}
                className={`flex h-full min-w-0 flex-1 flex-col justify-end rounded-t-sm ${on({ year: y.year }) ? 'ring-2 ring-accent' : ''} ${y.total ? 'hover:opacity-80' : 'cursor-default'}`}>
                {(['C', 'B', 'A', 'none'] as const).map((k) => y.byGrade[k] ? <span key={k} className="block w-full first:rounded-t-sm" style={{ height: `${(y.byGrade[k] / max) * 100}%`, background: GRADE_COLOR[k] }} /> : null)}
              </button>
            ))}
          </div>
          <div className="mt-1 flex gap-[3px] text-[10px] tabular-nums text-text-muted" aria-hidden="true">
            {years.map((y, i) => <span key={y.year} className="min-w-0 flex-1 text-center">{i === 0 || i === years.length - 1 || y.year % 5 === 0 ? `'${String(y.year).slice(2)}` : ''}</span>)}
          </div>
        </div>

        {/* Watch list */}
        <div>
          <p className="text-fs-caption font-semibold uppercase tracking-wide text-text-muted">Needs a look</p>
          <ul className="mt-1 space-y-0.5 text-fs-body">
            {watch.map(({ k, n }) => (
              <li key={k}><button type="button" disabled={!n} className={`${btn({ watch: k })} flex w-full items-center justify-between gap-2 disabled:cursor-default disabled:hover:bg-transparent`} onClick={() => onPick({ watch: k })}>
                <span className={n ? 'text-text' : 'text-text-muted'}>{WATCH_LABEL[k]}</span>
                <span className={`tabular-nums ${n ? 'font-semibold text-chip-customs-fg' : 'text-text-muted'}`}>{n}</span>
              </button></li>
            ))}
          </ul>
          <p className="mt-2 text-fs-caption text-text-muted">Grades and build dates come from the fleet sheet. A box with no build year or a number that fails the check digit needs checking against the box itself.</p>
        </div>
      </div>
    </Card>
  )
}
