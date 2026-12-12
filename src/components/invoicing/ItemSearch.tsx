import { useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'

export interface InvoiceItem {
  id: string
  item_code: string
  name: string
  sac_hsn: string | null
  gst_rate: number
  default_uom: string
  default_currency: string
  default_rate: number
  applies_to: string | null
}

/**
 * "+ Add item (search the charge master)": search the Invoice Items master by name or code (REQ-166). Only active
 * items are offered, and for a sales invoice those that apply to Sales.
 */
export function ItemSearch({ side = 'Sales', onPick, label = '+ Add item (search the charge master)', hideGst = false }: { hideGst?: boolean; side?: 'Sales' | 'Purchase'; onPick: (i: InvoiceItem) => void; label?: string }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<InvoiceItem[]>([])
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)

  useEffect(() => {
    if (!open) return
    const run = ++seq.current
    setBusy(true)
    const t = setTimeout(async () => {
      const safe = q.trim().replace(/[,%]/g, ' ')
      let req = supabase.from('invoice_items').select('id, item_code, name, sac_hsn, gst_rate, default_uom, default_currency, default_rate, applies_to').eq('active', true)
      req = req.in('applies_to', side === 'Sales' ? ['Sales', 'Sales and Purchase'] : ['Purchase', 'Sales and Purchase'])
      if (safe) req = req.or(`name.ilike.%${safe}%,item_code.ilike.%${safe}%`)
      const { data } = await req.order('name').limit(15)
      if (run !== seq.current) return
      setRows((data as InvoiceItem[]) ?? [])
      setBusy(false)
    }, 150)
    return () => clearTimeout(t)
  }, [q, open, side])

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-[13px] font-medium text-primary hover:underline">
        {label}
      </button>
    )
  }
  return (
    <div className="relative max-w-md">
      <input
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
        placeholder="Type an item name or code"
        className="w-full rounded-input border border-primary bg-surface px-3 py-2 text-sm text-heading focus:outline-none"
      />
      <div className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-btn border border-line bg-surface shadow-lg">
        {busy && rows.length === 0 && <p className="px-3 py-2 text-xs text-muted">Searching…</p>}
        {!busy && rows.length === 0 && <p className="px-3 py-2 text-xs text-muted">No item matches.</p>}
        {rows.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => {
              onPick(r)
              setOpen(false)
              setQ('')
            }}
            className="block w-full px-3 py-2 text-left text-[12px] hover:bg-surface-2"
          >
            <span className="font-medium text-heading">{r.name}</span>
            <span className="ml-2 text-muted">{r.item_code} · SAC {r.sac_hsn ?? '—'}{hideGst ? '' : ` · GST ${r.gst_rate}%`}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

/** A field-style picker over the same master: shows the chosen item's name, searches as you type. */
export function ItemPickField({ value, onPick, side = 'Sales', placeholder = 'Search item…' }: { value: string; onPick: (i: InvoiceItem) => void; side?: 'Sales' | 'Purchase'; placeholder?: string }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<InvoiceItem[]>([])
  const seq = useRef(0)
  useEffect(() => {
    if (!open) return
    const run = ++seq.current
    const t = setTimeout(async () => {
      const safe = q.trim().replace(/[,%]/g, ' ')
      let req = supabase.from('invoice_items').select('id, item_code, name, sac_hsn, gst_rate, default_uom, default_currency, default_rate, applies_to').eq('active', true)
      req = req.in('applies_to', side === 'Sales' ? ['Sales', 'Sales and Purchase'] : ['Purchase', 'Sales and Purchase'])
      if (safe) req = req.or(`name.ilike.%${safe}%,item_code.ilike.%${safe}%`)
      const { data } = await req.order('name').limit(12)
      if (run === seq.current) setRows((data as InvoiceItem[]) ?? [])
    }, 150)
    return () => clearTimeout(t)
  }, [q, open, side])
  return (
    <div className="relative">
      <input
        value={open ? q : value}
        placeholder={placeholder}
        onChange={(e) => { setQ(e.target.value); setOpen(true) }}
        onFocus={() => { setQ(''); setOpen(true) }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false) }} // 51: Esc closes the list
        className="w-full rounded-input border border-line bg-surface px-3 py-2 text-sm text-heading placeholder:text-muted focus:border-primary focus:outline-none"
      />
      {open && (
        <div className="absolute z-20 mt-1 max-h-64 w-full min-w-[18rem] overflow-y-auto rounded-btn border border-line bg-surface shadow-lg">
          {rows.length === 0 && <p className="px-3 py-2 text-xs text-muted">No item matches.</p>}
          {rows.map((r) => (
            <button key={r.id} type="button" onMouseDown={() => { onPick(r); setOpen(false) }} className="block w-full px-3 py-2 text-left text-[12px] hover:bg-surface-2">
              <span className="font-medium text-heading">{r.name}</span><span className="ml-2 text-muted">{r.item_code}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
