import { Link } from 'react-router-dom'
import { useState } from 'react'
import { shownNo } from '../../lib/containerSlots'
import { cleanContainerNo } from '../../lib/entryRules'
import type { MnrBooking, MnrBox } from '../../lib/rksMnr'
import { DateInput } from '../ui/DateInput'
import { useMnrDates, val } from './useMnrDates'
import { bkDate } from './ui'
import { CLOSED_DATES_NOTE } from '../../lib/bookingLock'

/**
 * RKS container dates on the MNR booking page (Ameya 19 Dec: "this is so chaotic ... make it spacious minimal and professional").
 * Layout and styling only: every field, Apply to all, the per-column counts, the free-days meaning and the saves are the same as
 * MnrContainerEdit (both use useMnrDates). Quiet date boxes (a soft slot when empty, plain text once filled), the container's own info
 * as one secondary line, a sticky header with Apply to all inside it, a sticky container column when the table scrolls sideways,
 * and free days as a soft pill in plain words. Kinetic keeps MnrContainerEdit. No amounts anywhere.
 */

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

/** The container's own info as parts, so "EIR missing" can stand out on its own. */
function infoBits(x: MnrBox, imp: boolean): { text: string; warn?: boolean }[] {
  const kg = x.gross_weight_kg === null || x.gross_weight_kg === undefined || x.gross_weight_kg === '' ? null : Number(x.gross_weight_kg)
  const bits: { text: string; warn?: boolean }[] = []
  if (x.seal_no) bits.push({ text: `Seal ${x.seal_no}` })
  if (x.custom_seal_no) bits.push({ text: `Custom seal ${x.custom_seal_no}` })
  if (x.packages) bits.push({ text: `${x.packages} pkgs` })
  if (kg !== null && Number.isFinite(kg)) bits.push({ text: `${kg.toLocaleString('en-IN')} kg` })
  if (x.return_depot) bits.push({ text: `${imp ? 'Return depot' : 'Depot'} ${x.return_depot}` })
  if (x.transporter) bits.push({ text: `Transporter ${x.transporter}` })
  if (imp && x.empty_return_on) bits.push(x.has_eir ? { text: 'EIR in' } : { text: 'EIR missing', warn: true })
  return bits
}

type PillTone = 'red' | 'amber' | 'green' | 'grey'
const PILL: Record<PillTone, string> = {
  red: 'bg-chip-hold-bg text-chip-hold-fg',
  amber: 'bg-chip-customs-bg text-chip-customs-fg',
  green: 'bg-chip-delivered-bg text-chip-delivered-fg',
  grey: 'bg-surface-head text-text-2',
}

/** Free days in plain words, with the same thresholds as leftTone: over is red, 3 or fewer left is amber, more is green. */
function FreeDays({ x }: { x: MnrBox }) {
  let tone: PillTone; let text: string
  if (x.empty_return_on) { tone = 'grey'; text = 'Returned' }
  else if (x.days_left === null || x.days_left === undefined) return <span className="text-text-muted" title="The free-days clock has not started">—</span>
  else if (x.days_left < 0) { tone = 'red'; text = `${plural(x.over_days ?? -x.days_left, 'day')} over` }
  else if (x.days_left === 0) { tone = 'amber'; text = 'Ends today' }
  else { tone = x.days_left <= 3 ? 'amber' : 'green'; text = `${plural(x.days_left, 'day')} left` }
  return (
    <span className={`inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[12px] font-medium ${PILL[tone]}`}>
      {tone !== 'grey' && <span className="h-1.5 w-1.5 rounded-full bg-current opacity-80" aria-hidden="true" />}
      {text}
    </span>
  )
}

/** Column head: the name, then how many containers have the date, as a short bar and "3 of 17". */
function ColHead({ label, done, total }: { label: string; done: number; total: number }) {
  const full = total > 0 && done === total
  return (
    <div className="flex flex-col gap-1.5">
      <span>{label}</span>
      <span className="flex items-center gap-2 font-normal normal-case tracking-normal">
        <span className="h-1 w-10 overflow-hidden rounded-full bg-row-line" aria-hidden="true">
          <span className={`block h-full rounded-full ${full ? 'bg-success' : 'bg-accent'}`} style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
        </span>
        <span className={`text-[11px] tabular-nums ${full ? 'text-success' : 'text-text-muted'}`}>{done} of {total}</span>
      </span>
    </div>
  )
}

/**
 * 20 Dec (page plan, Ameya "Build it"): container dates are changed in one place, the booking's Container info tab. With `readOnly` (RKS MNR
 * page) this table shows the same dates with a link there; the saves stay in useMnrDates for any caller that still edits.
 */
export function MnrContainerDates({ b, onSaved, readOnly = false }: { b: MnrBooking; onSaved: () => Promise<void>; readOnly?: boolean }) {
  const dates = useMnrDates(b, onSaved)
  const canEdit = dates.canEdit && !readOnly
  const { locked, imp, onward, cols, busy, msg, nos, setNos, saveDates, saveNo, warnings } = dates
  const [allWarnings, setAllWarnings] = useState(false)
  const n = b.boxes.length
  const filled = cols.reduce((s, c) => s + b.boxes.filter((x) => val(x, c)).length, 0)
  const shownWarnings = allWarnings ? warnings : warnings.slice(0, 4)
  // Ameya 19 Dec: an FPOD that is not the POD gives Port in, Port out, "<FPOD> in", "<FPOD> out", Empty return, with real port names
  const route = imp && onward ? `${(b.head.pod ?? '').trim()} to ${(b.head.fpod ?? '').trim()}` : ''
  const minWidth = `${15.5 + cols.length * 9.75 + (imp ? 9 : 0)}rem`

  const dateBox = (label: string, value: string, onChange: (v: string) => void) => (
    <DateInput aria-label={label} value={value} disabled={busy} className="cd-date-wrap" inputClassName="cd-date" onChange={onChange} />
  )

  return (
    <section className="overflow-hidden rounded-card border border-border bg-surface shadow-card" data-testid="mnr-edit">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1 px-5 pb-4 pt-5">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-text">Container dates</h2>
          <p className="mt-0.5 text-[12.5px] text-text-muted">
            {[plural(n, 'container'), b.sizes, route, `${filled} of ${n * cols.length} dates in`].filter(Boolean).join(' · ')}
          </p>
        </div>
        {readOnly
          ? <Link to={`/freight/${b.ff_id}?tab=container`} className="text-[12.5px] font-semibold text-link hover:underline" data-testid="mnr-dates-link">Change dates in Container info</Link>
          : <p className="text-[12px] text-text-muted" role="status" aria-live="polite">{busy ? 'Saving…' : msg}</p>}
      </div>

      <div className="cd-scroll border-t border-border">
        <table className="cd-table" style={{ minWidth }}>
          <thead>
            <tr>
              <th className="cd-first">Container</th>
              {cols.map((c) => <th key={c.field}><ColHead label={c.label} done={b.boxes.filter((x) => val(x, c)).length} total={n} /></th>)}
              {imp && <th>Free days</th>}
            </tr>
            {canEdit && n > 1 && (
              <tr className="cd-apply">
                <td className="cd-first">
                  <span className="block text-[12.5px] font-semibold text-text">Apply to all</span>
                  <span className="block text-[11px] text-text-muted">Sets the date on every container</span>
                </td>
                {cols.map((c) => {
                  const same = b.boxes.every((x) => val(x, c) && val(x, c) === val(b.boxes[0], c)) ? (val(b.boxes[0], c) ?? '') : ''
                  return <td key={c.field}>{dateBox(`${c.label} for every container`, same,
                    (v) => { if (v) void saveDates(c, b.boxes.filter((x) => val(x, c) !== v).map((x) => ({ id: x.container_id as string, d: v, old: val(x, c) }))) })}</td>
                })}
                {imp && <td />}
              </tr>
            )}
          </thead>
          <tbody>
            {b.boxes.map((x) => {
              const id = x.container_id as string
              const shown = shownNo(x.container_no)
              const bits = infoBits(x, imp)
              return (
                <tr key={id}>
                  <td className="cd-first">
                    <div className="flex items-center gap-2">
                      {canEdit ? (
                        <input aria-label={`Container number, ${shown ?? 'no number yet'}`} className="cd-no bk-mono" maxLength={11} disabled={busy}
                          placeholder="No number yet" value={nos[id] ?? shown ?? ''}
                          onChange={(e) => setNos({ ...nos, [id]: cleanContainerNo(e.target.value) })}
                          onKeyDown={(e) => { if (e.key === 'Enter') void saveNo(x); if (e.key === 'Escape') setNos(({ [id]: _, ...rest }) => rest) }}
                          onBlur={() => { if (nos[id] !== undefined) void saveNo(x) }} />
                      ) : <span className={`bk-mono text-[13px] font-semibold ${shown ? 'text-text' : 'text-text-muted'}`}>{shown ?? 'No number yet'}</span>}
                      {x.size_type && <span className="rounded bg-surface-head px-1.5 py-px text-[11px] font-medium text-text-2">{x.size_type}</span>}
                      {x.damage ? <span className="rounded bg-chip-hold-bg px-1.5 py-px text-[11px] font-semibold text-chip-hold-fg">Damage</span> : null}
                    </div>
                    {bits.length > 0 && (
                      <p className="mt-1 max-w-[17rem] text-[11.5px] leading-snug text-text-muted">
                        {bits.map((p, i) => <span key={p.text}>{i > 0 && <span aria-hidden="true"> · </span>}<span className={p.warn ? 'font-medium text-warning' : ''}>{p.text}</span></span>)}
                      </p>
                    )}
                  </td>
                  {cols.map((c) => (
                    <td key={c.field}>
                      {canEdit
                        ? dateBox(`${c.label}, ${shown ?? 'container'}`, val(x, c) ?? '', (v) => void saveDates(c, [{ id, d: v || null, old: val(x, c) }]))
                        : <span className={`tabular-nums ${val(x, c) ? 'text-text' : 'text-text-muted'}`}>{bkDate(val(x, c), true) || '—'}</span>}
                    </td>
                  ))}
                  {imp && <td><FreeDays x={x} /></td>}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {warnings.length > 0 && (
        <div className="border-t border-border px-5 py-4">
          <div className="bk-note bk-note-warn !px-4 !py-3">
            <p className="font-semibold">{warnings.length === 1 ? 'One date to check' : `${warnings.length} dates to check`}. These do not stop the save.</p>
            <ul className="mt-1.5 list-disc space-y-0.5 pl-4">{shownWarnings.map((w) => <li key={w}>{w}</li>)}</ul>
            {warnings.length > 4 && (
              <button type="button" className="mt-1.5 font-medium underline underline-offset-2" onClick={() => setAllWarnings(!allWarnings)}>
                {allWarnings ? 'Show fewer' : `Show all ${warnings.length}`}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="cd-foot border-t border-border px-5 py-3 text-[11.5px] text-text-muted">
        {readOnly ? 'These are the booking\'s own container dates. They are changed on the booking\'s Container info tab, and the Lifecycle steps show the same.' : canEdit ? 'Dates and numbers saved here are the booking\'s own: the Container info tab and the Lifecycle steps show the same. A future date is a plan; the step ticks once every container date has come.' : locked ? CLOSED_DATES_NOTE : 'Company staff change container dates.'}
      </div>
    </section>
  )
}
