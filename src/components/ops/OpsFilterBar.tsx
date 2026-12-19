import { useMemo, useState } from 'react'
import { PopoverPanel } from '../ui/PopoverPanel'
import { DateInput } from '../ui/DateInput'

/**
 * Bookings list (12 Dec, Ameya): one slim row of small filter buttons. Each opens a small popover with a search box and a tick list
 * (several choices); the ETA button holds one from / to range with the shared dd/mm/yyyy date box.
 */

export interface PickOption { value: string; label: string; n?: number }

const btn = (on: boolean) => `ops-btn whitespace-nowrap ${on ? 'border-[var(--accent,var(--acc))] text-[var(--accent,var(--acc))]' : ''}`

export function MultiPick({ label, options, value, onChange }: { label: string; options: PickOption[]; value: string[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return t ? options.filter((o) => o.label.toLowerCase().includes(t)) : options
  }, [options, q])
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v])
  return (
    <div className="relative">
      <button type="button" className={btn(value.length > 0)} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {label}{value.length ? ` (${value.length})` : ''} <span aria-hidden className="text-[10px] opacity-60">▾</span>
      </button>
      {open && (
        <PopoverPanel title={label} onClose={() => { setOpen(false); setQ('') }} className="md:w-64">
          <div className="p-2">
            {options.length > 6 && (
              <input autoFocus className="ops-input mb-1.5 w-full" placeholder={`Search ${label.toLowerCase()}`} value={q} onChange={(e) => setQ(e.target.value)} aria-label={`Search ${label}`} />
            )}
            <div className="max-h-64 overflow-auto max-md:max-h-none">
              {shown.length === 0 && <p className="px-2 py-1.5 text-[12px] text-text-muted">{options.length ? 'No match.' : 'Nothing to pick in this list.'}</p>}
              {shown.map((o) => (
                <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-[12.5px] hover:bg-surface-head">
                  <input type="checkbox" checked={value.includes(o.value)} onChange={() => toggle(o.value)} />
                  <span className="flex-1 truncate" title={o.label}>{o.label}</span>
                  {o.n !== undefined && <span className="mono text-[11px] text-text-muted">{o.n}</span>}
                </label>
              ))}
            </div>
            {value.length > 0 && <button type="button" className="ops-link mt-1.5 px-2 text-[12px]" onClick={() => onChange([])}>Clear {label}</button>}
          </div>
        </PopoverPanel>
      )}
    </div>
  )
}

export function DateRangePick({ label, from, to, onChange }: { label: string; from: string; to: string; onChange: (from: string, to: string) => void }) {
  const [open, setOpen] = useState(false)
  const on = !!(from || to)
  return (
    <div className="relative">
      <button type="button" className={btn(on)} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {label}{on ? ' (1)' : ''} <span aria-hidden className="text-[10px] opacity-60">▾</span>
      </button>
      {open && (
        <PopoverPanel title={label} onClose={() => setOpen(false)} className="md:w-64">
          <div className="space-y-2 p-3">
            <label className="ops-cap block">From<DateInput className="mt-1 w-full" inputClassName="ops-input w-full" value={from} max={to || undefined} onChange={(v) => onChange(v, to)} /></label>
            <label className="ops-cap block">To<DateInput className="mt-1 w-full" inputClassName="ops-input w-full" value={to} min={from || undefined} onChange={(v) => onChange(from, v)} /></label>
            {on && <button type="button" className="ops-link text-[12px]" onClick={() => onChange('', '')}>Clear dates</button>}
          </div>
        </PopoverPanel>
      )}
    </div>
  )
}

export function TypeToggle({ value, onChange }: { value: '' | 'Import' | 'Export'; onChange: (v: '' | 'Import' | 'Export') => void }) {
  const opts: { v: '' | 'Import' | 'Export'; l: string }[] = [{ v: '', l: 'All' }, { v: 'Import', l: 'Import' }, { v: 'Export', l: 'Export' }]
  return (
    <div role="group" aria-label="Import or export" className="seg inline-flex h-[30px] overflow-hidden rounded-btn border border-border max-md:h-9">
      {opts.map((o) => (
        <button key={o.l} type="button" aria-pressed={value === o.v} onClick={() => onChange(o.v)}
          className={`px-2.5 text-[12.5px] font-medium ${value === o.v ? 'bg-[var(--accent,var(--acc))] text-[var(--accent-ink,var(--accink))]' : 'text-text hover:bg-surface-head'}`}>
          {o.l}
        </button>
      ))}
    </div>
  )
}
