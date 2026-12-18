import { useState } from 'react'
import { X } from 'lucide-react'
import { FILTER_KEYS, FILTER_LABEL, applyFilters, emptyFilters, hasFilters, optionsFor, type BookingFilters, type FilterKey } from '../../lib/bookingFilters'
import type { FfShipment } from '../../lib/types'

/** R4: the Filters panel (several choices per filter) and the removable chips under it. */
export function BookingFilterPanel({ rows, value, onChange, open }: { rows: FfShipment[]; value: BookingFilters; onChange: (f: BookingFilters) => void; open: boolean }) {
  const [openKey, setOpenKey] = useState<FilterKey | null>(null)
  const toggle = (k: FilterKey, v: string) => onChange({ ...value, [k]: value[k].includes(v) ? value[k].filter((x) => x !== v) : [...value[k], v] })
  return (
    // Bug list 13 Dec #2: the panel sits in its own layer above the bookings table, so an open list is never drawn under the table's sticky header.
    <div className="relative z-40 space-y-2">
      {open && (
        <div className="flex flex-wrap gap-2 rounded-card border border-line bg-surface p-3">
          {FILTER_KEYS.map((k) => {
            // Bug list 13 Dec #2: each count follows the other filters already chosen (not this filter's own choices).
            const opts = optionsFor(applyFilters(rows, { ...value, [k]: [] }), k)
            return (
              <div key={k} className="relative">
                <button type="button" onClick={() => setOpenKey(openKey === k ? null : k)} className={`rounded-input border px-3 py-1.5 text-xs ${value[k].length ? 'border-primary text-primary' : 'border-line text-heading'}`}>
                  {FILTER_LABEL[k]}{value[k].length ? ` (${value[k].length})` : ''} ▾
                </button>
                {openKey === k && (
                  <div className="absolute left-0 top-full z-50 mt-1 max-h-64 min-w-[14rem] overflow-auto rounded-card border border-line bg-card p-1 shadow-sh">
                    {opts.length === 0 && <p className="px-3 py-2 text-xs text-muted">Nothing to pick yet.</p>}
                    {opts.map((o) => (
                      <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs hover:bg-surface-2">
                        <input type="checkbox" checked={value[k].includes(o.value)} onChange={() => toggle(k, o.value)} />
                        <span className="flex-1 truncate">{k === 'status' && o.value === 'Hold' ? 'On hold' : o.value}</span><span className="text-muted">{o.n}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
      {hasFilters(value) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {FILTER_KEYS.flatMap((k) => value[k].map((v) => (
            <span key={k + v} className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] text-heading">
              <span className="text-muted">{FILTER_LABEL[k]}:</span> {k === 'status' && v === 'Hold' ? 'On hold' : v}
              <button type="button" aria-label={`Remove ${v}`} onClick={() => toggle(k, v)} className="text-muted hover:text-er"><X size={11} /></button>
            </span>
          )))}
          <button type="button" className="text-[11px] font-medium text-link hover:underline" onClick={() => onChange(emptyFilters())}>Clear all</button>
        </div>
      )}
    </div>
  )
}
