import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Search } from 'lucide-react'
import { GST_TREATMENTS, gstTreatmentOf } from '../../lib/gstTreatment'

/**
 * 17 Dec (Siddharth): "Select a GST treatment", the same list and wording as Zoho Books: a search box on top, each option with its
 * one-line description under the name. Keyboard: arrows move, Enter picks, Escape closes.
 */
export function GstTreatmentPicker({ value, onChange, disabled }: { value: string | null; onChange: (v: string) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [hi, setHi] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const cur = gstTreatmentOf(value)
  const list = useMemo(() => {
    const n = q.trim().toLowerCase()
    return n ? GST_TREATMENTS.filter((t) => `${t.label} ${t.desc}`.toLowerCase().includes(n)) : GST_TREATMENTS
  }, [q])
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  const pick = (v: string) => { setOpen(false); setQ(''); if (v !== value) onChange(v) }

  return (
    <div ref={box} className="relative" data-testid="gst-treatment-picker">
      <button type="button" disabled={disabled} onClick={() => { setOpen((o) => !o); setHi(Math.max(0, GST_TREATMENTS.findIndex((t) => t.value === value))) }}
        className={`flex w-full items-center justify-between rounded-btn border px-3 py-2 text-left text-sm disabled:cursor-not-allowed disabled:opacity-70 ${open ? 'border-primary ring-1 ring-primary' : 'border-line'} bg-surface`}>
        <span className={cur ? 'text-heading' : 'text-muted'}>{cur ? cur.label : value ? value : 'Select a GST treatment'}</span>
        {!disabled && (open ? <ChevronUp size={15} className="text-primary" /> : <ChevronDown size={15} className="text-muted" />)}
      </button>
      {open && (
        <div className="absolute left-0 right-0 z-30 mt-1 rounded-card border border-line bg-surface p-2 shadow-card">
          <label className="flex items-center gap-2 rounded-btn border border-line px-2.5 py-1.5 focus-within:border-primary">
            <Search size={14} className="text-muted" />
            <input autoFocus value={q} placeholder="Search" className="w-full bg-transparent text-sm text-heading focus:outline-none"
              onChange={(e) => { setQ(e.target.value); setHi(0) }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(list.length - 1, h + 1)) }
                else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(0, h - 1)) }
                else if (e.key === 'Enter' && list[hi]) { e.preventDefault(); pick(list[hi].value) }
                else if (e.key === 'Escape') setOpen(false)
              }} />
          </label>
          <div className="mt-1.5 max-h-72 overflow-y-auto" role="listbox">
            {list.length === 0 && <p className="px-3 py-2 text-xs text-muted">No GST treatment matches.</p>}
            {list.map((t, i) => (
              <button key={t.value} type="button" role="option" aria-selected={t.value === value} onMouseEnter={() => setHi(i)} onClick={() => pick(t.value)}
                className={`block w-full rounded-btn px-3 py-2 text-left ${i === hi ? 'bg-primary text-white' : 'text-heading hover:bg-surface-2'}`}>
                <span className="block text-sm">{t.label}</span>
                <span className={`block text-xs ${i === hi ? 'text-white/85' : 'text-muted'}`}>{t.desc}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
