import { useState } from 'react'
import { X } from 'lucide-react'
import { DateInput } from '../ui/DateInput'
import { fmtDate } from '../../lib/dates'
import { NV_FILTER_KEYS, NV_FILTER_LABEL, emptyNvFilters, nvHasFilters, nvOptions, type NvFilterKey, type NvFilters, type NvRow } from './nvoccRules'

/**
 * K-F12: the NVOCC bookings Filters panel, the same look as RKS's bookings filters (list/BookingFilterPanel): several choices per
 * filter (OR within, AND across), counts that follow the other filters, removable chips with Clear all, plus an ETD from / to range.
 */
export function NvoccFilterPanel({ rows, value, onChange, open }: { rows: NvRow[]; value: NvFilters; onChange: (f: NvFilters) => void; open: boolean }) {
  const [openKey, setOpenKey] = useState<NvFilterKey | null>(null)
  const toggle = (k: NvFilterKey, v: string) => onChange({ ...value, keys: { ...value.keys, [k]: value.keys[k].includes(v) ? value.keys[k].filter((x) => x !== v) : [...value.keys[k], v] } })
  const label = (k: NvFilterKey, v: string) => (k === 'status' && v === 'Hold' ? 'On hold' : v)
  return (
    <div className="relative z-40 space-y-2">
      {open && (
        <div className="flex flex-wrap items-end gap-2 rounded-card border border-line bg-surface p-3">
          {NV_FILTER_KEYS.map((k) => {
            const opts = nvOptions(rows, value, k)
            return (
              <div key={k} className="relative">
                <button type="button" onClick={() => setOpenKey(openKey === k ? null : k)} aria-expanded={openKey === k}
                  className={`rounded-input border px-3 py-1.5 text-xs ${value.keys[k].length ? 'border-primary text-primary' : 'border-line text-heading'}`}>
                  {NV_FILTER_LABEL[k]}{value.keys[k].length ? ` (${value.keys[k].length})` : ''} ▾
                </button>
                {openKey === k && (
                  <div className="absolute left-0 top-full z-50 mt-1 max-h-64 min-w-[14rem] overflow-auto rounded-card border border-line bg-card p-1 shadow-sh">
                    {opts.length === 0 && <p className="px-3 py-2 text-xs text-muted">Nothing to pick yet.</p>}
                    {opts.map((o) => (
                      <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs hover:bg-surface-2">
                        <input type="checkbox" checked={value.keys[k].includes(o.value)} onChange={() => toggle(k, o.value)} />
                        <span className="flex-1 truncate">{label(k, o.value)}</span><span className="text-muted">{o.n}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-muted">ETD from</span>
            <DateInput value={value.etdFrom} onChange={(v) => onChange({ ...value, etdFrom: v })} max={value.etdTo || undefined} aria-label="ETD from" className="w-36" />
            <span className="text-muted">to</span>
            <DateInput value={value.etdTo} onChange={(v) => onChange({ ...value, etdTo: v })} min={value.etdFrom || undefined} aria-label="ETD to" className="w-36" />
          </div>
        </div>
      )}
      {nvHasFilters(value) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {NV_FILTER_KEYS.flatMap((k) => value.keys[k].map((v) => (
            <span key={k + v} className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] text-heading">
              <span className="text-muted">{NV_FILTER_LABEL[k]}:</span> {label(k, v)}
              <button type="button" aria-label={`Remove ${label(k, v)}`} onClick={() => toggle(k, v)} className="text-muted hover:text-er"><X size={11} /></button>
            </span>
          )))}
          {(value.etdFrom || value.etdTo) && (
            <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] text-heading">
              <span className="text-muted">ETD:</span> {value.etdFrom ? fmtDate(value.etdFrom) : 'any'} to {value.etdTo ? fmtDate(value.etdTo) : 'any'}
              <button type="button" aria-label="Remove the ETD range" onClick={() => onChange({ ...value, etdFrom: '', etdTo: '' })} className="text-muted hover:text-er"><X size={11} /></button>
            </span>
          )}
          <button type="button" className="text-[11px] font-medium text-link hover:underline" onClick={() => onChange(emptyNvFilters())}>Clear all</button>
        </div>
      )}
    </div>
  )
}
