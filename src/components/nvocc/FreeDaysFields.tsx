import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { clockLabel, FREE_CLOCKS, freeRows, freeSrcText, type FreeByType, type FreeClock, type FreeRow } from '../../lib/klFreeDays'
import type { NvForm } from './nvoccRules'

/** The company's standard free days for the containers and the origin port on the form (kl_free_days_for, SQL 3571). */
export interface StandardFree { rows: FreeRow[]; error: string }
export function useStandardFree(open: boolean, form: NvForm): StandardFree {
  const [free, setFree] = useState<StandardFree>({ rows: [], error: '' })
  const types = useMemo(() => form.boxes.map((b) => b.type.trim()).filter(Boolean), [form.boxes])
  const key = types.join('|'), dir = form.direction === 'Import' ? 'Import' : 'Export', pol = form.loading.name, date = form.bookingDate, party = form.customer.id
  useEffect(() => {
    if (!open || !key) { setFree({ rows: [], error: '' }); return }
    let live = true
    void supabase.rpc('kl_free_days_for', { p_types: key.split('|'), p_direction: dir, p_pol: pol || null, p_date: date || null, p_party: party })
      .then(({ data, error }) => { if (live) setFree(error ? { rows: [], error: error.message } : { rows: freeRows(data as FreeByType | null), error: '' }) })
    return () => { live = false }
  }, [open, key, dir, pol, date, party])
  return free
}
const clocks = (form: NvForm): FreeClock[] => FREE_CLOCKS.map((c) => c.key).filter((c) => c !== 'p' || form.direction !== 'Import')

/** What was typed and is not the standard, as kl_free_days_set takes it. */
export const typedRows = (form: NvForm, free: StandardFree) => free.rows.flatMap((r) => clocks(form).flatMap((c) => {
  const v = (form.freeTyped[`${r.key}|${c}`] ?? '').trim()
  return v && +v !== r[c]?.d ? [{ key: r.key, clock: c, d: +v }] : []
}))
export const freeSummary = (form: NvForm, free: StandardFree): string => free.rows.map((r) => `${r.label}: ${clocks(form).map((c) => {
  const v = (form.freeTyped[`${r.key}|${c}`] ?? '').trim() || (r[c]?.d ?? '')
  return `${v === '' ? 'not set' : v} ${{ p: 'to gate-in', o: 'after gate-in', t: 'at destination' }[c]}`
}).join(', ')}`).join('; ')

export function FreeDaysFields({ form, free, onChange }: { form: NvForm; free: StandardFree; onChange: (v: Record<string, string>) => void }) {
  if (free.error) return <p className="bk-danger text-[12px]" role="alert">The standard free days could not be read: {free.error}</p>
  if (!free.rows.length) return <p className="bk-caption">Add the containers first: the free days follow the container type and the port of loading.</p>
  return (
    <div className="space-y-3">
      {free.rows.map((r) => (
        <fieldset key={r.key} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <legend className="bk-label mb-1">Free days, {r.label}</legend>
          {clocks(form).map((c) => {
            const k = `${r.key}|${c}`, typed = form.freeTyped[k], std = r[c]?.d ?? null, own = typed !== undefined && typed !== '' && +typed !== std
            const label = clockLabel(c, form.loading.name), id = `free-${k.replace(/\W/g, '-')}`
            return (
              <div key={c}>
                <label className="bk-label" htmlFor={id}>{label}</label>
                <input id={id} className="bk-input" inputMode="numeric" value={typed ?? (std === null ? '' : String(std))} aria-describedby={`${id}-src`}
                  onChange={(e) => onChange({ ...form.freeTyped, [k]: e.target.value.replace(/[^0-9]/g, '').slice(0, 3) })}
                  onBlur={() => { if (typed === '') { const v = { ...form.freeTyped }; delete v[k]; onChange(v) } }} />
                <p id={`${id}-src`} className="bk-caption mt-1">{own ? 'Typed for this booking' : c === 'o' && !form.loading.name ? 'Choose the port of loading first' : freeSrcText(r[c], r.label, c === 'o' ? form.loading.name : null)}</p>
              </div>
            )
          })}
        </fieldset>
      ))}
      <p className="bk-caption">Calendar days, the first day included. Standards are changed by an Admin under Free days &amp; M&amp;R, Tariffs.</p>
    </div>
  )
}
