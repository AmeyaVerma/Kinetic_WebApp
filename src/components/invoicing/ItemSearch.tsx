import { UomSelect } from './UomSelect'
import { useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '../ui/Button'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { useCompanyKind } from '../../lib/company'
import { NO_ZOHO, NO_ZOHO_WHY, useNoZohoItem } from '../../lib/noZohoItem'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useListKeys } from '../ui/useListKeys'
import { itemFilter, rankItems, sureRow } from '../../lib/itemFind'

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

const ITEM_COLS = 'id, item_code, name, sac_hsn, gst_rate, default_uom, default_currency, default_rate, applies_to'
type Side = 'Sales' | 'Purchase'
const SIDE_VALUES = (side: Side) => (side === 'Sales' ? ['Sales', 'Sales and Purchase'] : ['Purchase', 'Sales and Purchase'])

/**
 * "Add to Master" from an invoice line (14 Dec): who may add a new Invoice Items master entry without leaving the invoice.
 * The same rule the database uses (RLS on invoice_items: master.invoice_items.use, or Admin), so the option is hidden from anyone it would refuse.
 * RKS only (Ameya, 14 Dec); Kinetic too from 21 Dec (Siddharth: "make Kinetic match RKS ... add to master"). Hidden at Fedrex.
 */
function useCanAddInvoiceItem(): boolean {
  const user = useCurrentUser()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const access = useAccess()
  const isRks = useCompanyKind() !== 'fedrex'
  return isRks && ((viewAs ?? user?.role) === 'admin' || access.can('master.invoice_items.use'))
}

type AddOutcome = { kind: 'saved'; item: InvoiceItem } | { kind: 'pending' } | { kind: 'error'; message: string }

/** The next free ITM-NNNN code (the master's codes run ITM-0001 upwards; the database keeps them unique). */
async function nextItemCode(): Promise<string> {
  const { data } = await supabase.from('invoice_items').select('item_code').like('item_code', 'ITM-%').order('item_code', { ascending: false }).limit(50)
  const top = ((data as { item_code: string }[] | null) ?? []).reduce((m, r) => {
    const n = /^ITM-(\d+)$/.exec(r.item_code)
    return n ? Math.max(m, Number(n[1])) : m
  }, 0)
  return `ITM-${String(top + 1).padStart(4, '0')}`
}

async function addInvoiceItem(v: { name: string; sac: string; gst: number; appliesTo: string; uom: string; currency: string }, side: Side, by: string | null): Promise<AddOutcome> {
  const name = v.name.trim().replace(/\s+/g, ' ')
  // the picker shows only active items for this side, so the same name may already be there as inactive or for the other side
  const { data: same } = await supabase.from('invoice_items').select(`${ITEM_COLS}, active`).ilike('name', name.replace(/([\\%_])/g, '\\$1')).limit(1)
  const hit = (same as (InvoiceItem & { active: boolean })[] | null)?.[0]
  if (hit) {
    if (hit.active && SIDE_VALUES(side).includes(hit.applies_to ?? '')) return { kind: 'saved', item: hit }
    return { kind: 'error', message: `“${hit.name}” is already in the master as ${hit.item_code}${hit.active ? `, for ${hit.applies_to ?? 'no side'} only` : ', switched off'}. An Admin can open it for ${side === 'Sales' ? 'sales' : 'purchase'} invoices on Master Data → Invoicing.` }
  }
  const row = {
    name,
    sac_hsn: v.sac.trim() || null,
    gst_rate: v.gst,
    applies_to: v.appliesTo,
    default_uom: v.uom.trim().toUpperCase() || 'NOS',
    default_currency: v.currency,
    item_group: 'Service / logistics charge',
    review_notes: `Added from an invoice${by ? ` by ${by}` : ''} on ${new Date().toLocaleDateString('en-GB')}.`,
    active: true,
  }
  for (let attempt = 0; attempt < 4; attempt++) {
    const item_code = await nextItemCode()
    const { data, error } = await supabase.from('invoice_items').insert({ ...row, item_code }).select(ITEM_COLS)
    if (error) {
      if (error.code === '23505' && /item_code/i.test(error.message)) continue // someone took that code a moment ago: try the next one
      if (error.code === '42501') return { kind: 'error', message: 'You have not been given permission to add Invoice Items. Ask an Admin.' }
      return { kind: 'error', message: error.message }
    }
    const saved = (data as InvoiceItem[] | null)?.[0]
    return saved ? { kind: 'saved', item: saved } : { kind: 'pending' }
  }
  return { kind: 'error', message: 'Could not find a free item code. Please try again.' }
}

/** The small "Add to Master" form, prefilled with what was typed. No rate is asked: the master's default rate stays 0, and staff never see sell rates. */
function AddItemForm({ typed, side, onSaved, onPending, onCancel }: { typed: string; side: Side; onSaved: (i: InvoiceItem) => void; onPending: (name: string) => void; onCancel: () => void }) {
  const me = useAuthStore((s) => s.profile?.name ?? null)
  const [name, setName] = useState(typed)
  const [sac, setSac] = useState('')
  const [gst, setGst] = useState(/ocean freight/i.test(typed) ? '5' : '18')
  const [appliesTo, setAppliesTo] = useState<string>(side)
  const [uom, setUom] = useState('NOS')
  const [currency, setCurrency] = useState('INR')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const box = 'mt-0.5 w-full rounded-input border border-line bg-surface px-2.5 py-1.5 text-sm text-heading focus:border-primary focus:outline-none'
  const save = async () => {
    const g = Number(gst)
    if (!name.trim()) return setMsg('Item name is required.')
    if (gst.trim() === '' || !Number.isFinite(g) || g < 0 || g > 100) return setMsg('GST % must be a number from 0 to 100.')
    setBusy(true)
    setMsg('')
    const res = await addInvoiceItem({ name, sac, gst: g, appliesTo, uom, currency }, side, me)
    setBusy(false)
    if (res.kind === 'saved') onSaved(res.item)
    else if (res.kind === 'pending') onPending(name.trim())
    else setMsg(res.message)
  }
  return (
    <div className="mt-2 w-full space-y-2 rounded-btn border border-primary/40 bg-surface p-3 shadow-md" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel() } }}>
      <p className="text-[12px] font-semibold text-heading">Add item to the Invoice Items master</p>
      <label className="block text-[11px] text-muted">Item name *<input autoFocus className={box} value={name} onChange={(e) => setName(e.target.value)} /></label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-[11px] text-muted">SAC / HSN<input className={box} inputMode="numeric" value={sac} placeholder="e.g. 996719" onChange={(e) => setSac(e.target.value)} /></label>
        <label className="block text-[11px] text-muted">GST % *<input className={box} type="number" min={0} max={100} step="any" value={gst} onChange={(e) => setGst(e.target.value)} /></label>
        <label className="block text-[11px] text-muted">Applies to
          <select className={box} value={appliesTo} onChange={(e) => setAppliesTo(e.target.value)}>
            {['Sales', 'Purchase', 'Sales and Purchase'].map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </label>
        <label className="block text-[11px] text-muted">Default UOM<UomSelect className="mt-0.5 w-full !px-2.5 !py-1.5 text-sm" value={uom} onChange={setUom} /></label>
        <label className="block text-[11px] text-muted">Default currency
          <select className={box} value={currency} onChange={(e) => setCurrency(e.target.value)}>
            <option value="INR">INR</option><option value="USD">USD</option>
          </select>
        </label>
      </div>
      {!SIDE_VALUES(side).includes(appliesTo) && <p className="text-[11px] text-accent-orange">An item for {appliesTo} only can't be picked on this {side === 'Sales' ? 'sales' : 'purchase'} line.</p>}
      {msg && <p className="text-[11px] text-accent-coral">{msg}</p>}
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || !SIDE_VALUES(side).includes(appliesTo)} onClick={() => save()}>{busy ? 'Saving…' : 'Add to Master'}</Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  )
}

/** The "Add “typed” to Master" row under the matches: shown when no item has exactly that name. */
const mayAddRow = (typed: string, rows: InvoiceItem[]) => typed.trim().length >= 2 && !rows.some((r) => r.name.trim().toLowerCase() === typed.trim().toLowerCase())
function AddRow({ typed, marked, onStart, option }: { typed: string; marked: boolean; onStart: () => void; option: ReturnType<ReturnType<typeof useListKeys>['option']> }) {
  return (
    <button type="button" tabIndex={-1} {...option} onMouseDown={(e) => { e.preventDefault(); onStart() }} className={`flex w-full items-center gap-1.5 border-t border-line px-3 py-2 text-left text-[12px] font-medium text-link hover:bg-surface-2 ${marked ? 'bg-surface-2' : ''}`}>
      <Plus size={12} /> Add “{typed.trim()}” to Master
    </button>
  )
}

/** One line after a non-Admin's entry went to Approvals (companies where a new master entry needs approval). */
const PendingNote = ({ name }: { name: string }) => <p className="mt-1 text-[11px] text-accent-orange">“{name}” went to Approvals. You can pick it here once an Admin approves it.</p>

/**
 * "+ Add item (search the charge master)": search the Invoice Items master by name or code (REQ-166). Only active
 * items are offered, and for a sales invoice those that apply to Sales. When nothing has the typed name, "Add to Master"
 * opens a small form (for those allowed to add items) and the new item goes straight onto the line.
 */
export function ItemSearch({ side = 'Sales', onPick, label: given, hideGst = false, startOpen = false }: { hideGst?: boolean; /** the box stands open at once (Change the item) */ startOpen?: boolean; side?: Side; onPick: (i: InvoiceItem) => void; label?: string }) {
  const kind = useCompanyKind()
  const label = given ?? (kind !== 'fedrex' ? '+ Add item (search the Invoice items list)' : '+ Add item (search the charge master)')
  const canAdd = useCanAddInvoiceItem()
  const [open, setOpen] = useState(startOpen)
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<InvoiceItem[]>([])
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)
  const [pending, setPending] = useState('')
  const noZoho = useNoZohoItem(open && side === 'Sales' ? rows.map((r) => ({ name: r.name, item: r.id })) : [])
  const seq = useRef(0)

  useEffect(() => {
    if (!open || adding) return
    const run = ++seq.current
    setBusy(true)
    const t = setTimeout(async () => {
      const find = itemFilter(q)
      let req = supabase.from('invoice_items').select(ITEM_COLS).eq('active', true)
      req = req.in('applies_to', SIDE_VALUES(side))
      if (find) req = req.or(find)
      const { data } = await req.order('name').limit(find ? 400 : 15) // more than shown, so the likeliest are among them
      if (run !== seq.current) return
      setRows(rankItems((data as InvoiceItem[]) ?? [], q, 15))
      setBusy(false)
    }, 150)
    return () => clearTimeout(t)
  }, [q, open, side, adding])

  const pick = (r: InvoiceItem) => {
    onPick(r)
    setOpen(false)
    setAdding(false)
    setQ('')
  }
  // the keyboard: arrows and Enter in the list (nothing is taken while it still searches); Escape closes it and goes back to the button; Tab goes on to the next field
  const opener = useRef<HTMLButtonElement>(null), pressed = useRef(''), back = useRef(false)
  const addAt = canAdd && !busy && mayAddRow(q, rows) ? rows.length : -1
  const keys = useListKeys({ open: open && !adding, count: busy ? 0 : rows.length + (addAt < 0 ? 0 : 1), again: q, first: rows.length ? sureRow(rows, q) : addAt, onPick: (i) => (i === addAt ? setAdding(true) : pick(rows[i])),
    onClose: () => { if (pressed.current === 'Tab') setTimeout(() => setOpen(false)); else { back.current = true; setOpen(false) } } })
  useEffect(() => { if (!open && back.current) { back.current = false; opener.current?.focus() } }, [open])

  if (!open) {
    return (
      <div>
        <button ref={opener} type="button" onClick={() => { setOpen(true); setPending('') }} className="text-[13px] font-medium text-primary hover:underline">
          {label}
        </button>
        {pending && <PendingNote name={pending} />}
      </div>
    )
  }
  return (
    <div className="relative max-w-md">
      <input
        autoFocus
        {...keys.input}
        aria-label="Item name or code"
        value={q}
        onChange={(e) => { setQ(e.target.value); setAdding(false) }}
        onKeyDown={(e) => { pressed.current = e.key; if (adding && e.key === 'Escape') { e.preventDefault(); setAdding(false) } else keys.input.onKeyDown(e) }}
        placeholder="Type an item name or code"
        className="w-full rounded-input border border-primary bg-surface px-3 py-2 text-sm text-heading focus:outline-none"
      />
      {adding ? (
        <AddItemForm typed={q.trim()} side={side} onSaved={pick} onPending={(n) => { setPending(n); setAdding(false); setOpen(false); setQ('') }} onCancel={() => setAdding(false)} />
      ) : (
        <div className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-btn border border-line bg-surface shadow-lg">
          {busy && rows.length === 0 && <p className="px-3 py-2 text-xs text-muted">Searching…</p>}
          {!busy && rows.length === 0 && <p className="px-3 py-2 text-xs text-muted">No item matches.</p>}
          <div {...keys.list} aria-label="Items">
          {rows.map((r, i) => (
            <button key={r.id} type="button" tabIndex={-1} {...keys.option(i)} onClick={() => pick(r)} className={`block w-full px-3 py-2 text-left text-[12px] hover:bg-surface-2 ${i === keys.at ? 'bg-surface-2' : ''}`}>
              <span className="font-medium text-heading">{r.name}</span>
              <span className="ml-2 text-muted">{r.item_code} · SAC {r.sac_hsn ?? '—'}{hideGst ? '' : ` · GST ${r.gst_rate}%`}</span>
              {noZoho.has(r.name.trim()) && <span title={NO_ZOHO_WHY} className="ml-2 whitespace-nowrap font-semibold text-wa">{NO_ZOHO}</span>}
            </button>
          ))}
          {addAt >= 0 && <AddRow typed={q} marked={keys.at === addAt} option={keys.option(addAt)} onStart={() => setAdding(true)} />}
          </div>
        </div>
      )}
      <span className="sr-only" role="status">{busy ? '' : keys.said}</span>
    </div>
  )
}

/** A field-style picker over the same master: shows the chosen item's name, searches as you type; "Add to Master" as above. */
export function ItemPickField({ value, onPick, side = 'Sales', placeholder = 'Search item…' }: { value: string; onPick: (i: InvoiceItem) => void; side?: Side; placeholder?: string }) {
  const canAdd = useCanAddInvoiceItem()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<InvoiceItem[]>([])
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)
  const [pending, setPending] = useState('')
  // the blur handler runs after the click that opens the form; it must read the CURRENT state, not the one from the render that scheduled it
  const addingRef = useRef(false)
  useEffect(() => { addingRef.current = adding }, [adding])
  const seq = useRef(0)
  useEffect(() => {
    if (!open || adding) return
    const run = ++seq.current
    setBusy(true)
    const t = setTimeout(async () => {
      const find = itemFilter(q)
      let req = supabase.from('invoice_items').select(ITEM_COLS).eq('active', true)
      req = req.in('applies_to', SIDE_VALUES(side))
      if (find) req = req.or(find)
      const { data } = await req.order('name').limit(find ? 400 : 12) // more than shown, so the likeliest are among them
      if (run !== seq.current) return
      setRows(rankItems((data as InvoiceItem[]) ?? [], q, 12))
      setBusy(false)
    }, 150)
    return () => clearTimeout(t)
  }, [q, open, side, adding])
  const pick = (r: InvoiceItem) => {
    onPick(r)
    addingRef.current = false
    setAdding(false)
    setOpen(false)
    setPending('')
  }
  const startAdding = () => { addingRef.current = true; setAdding(true) }
  const addAt = canAdd && !busy && mayAddRow(q, rows) ? rows.length : -1
  const keys = useListKeys({ open: open && !adding, count: busy ? 0 : rows.length + (addAt < 0 ? 0 : 1), again: q, first: rows.length ? sureRow(rows, q) : addAt, onPick: (i) => (i === addAt ? startAdding() : pick(rows[i])), onOpen: () => setOpen(true), onClose: () => setOpen(false) })
  return (
    <div className="relative">
      <input
        {...keys.input}
        aria-label="Item"
        value={open ? q : value}
        placeholder={placeholder}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setAdding(false) }}
        onFocus={() => { if (addingRef.current) return; setQ(''); setOpen(true) }}
        onBlur={() => setTimeout(() => { if (!addingRef.current) setOpen(false) }, 150)}
        onKeyDown={(e) => { if (e.key === 'Escape' && addingRef.current) { e.preventDefault(); addingRef.current = false; setAdding(false) } else keys.input.onKeyDown(e) }} // 51: Esc closes the list
        className="w-full rounded-input border border-line bg-surface px-3 py-2 text-sm text-heading placeholder:text-muted focus:border-primary focus:outline-none"
      />
      {pending && !open && <PendingNote name={pending} />}
      {open && adding && (
        <AddItemForm
          typed={q.trim()}
          side={side}
          onSaved={pick}
          onPending={(n) => { addingRef.current = false; setPending(n); setAdding(false); setOpen(false) }}
          onCancel={() => { addingRef.current = false; setAdding(false); setOpen(false) }}
        />
      )}
      {open && !adding && (
        <div className="absolute z-20 mt-1 max-h-64 w-full min-w-[18rem] overflow-y-auto rounded-btn border border-line bg-surface shadow-lg">
          {busy && rows.length === 0 && <p className="px-3 py-2 text-xs text-muted">Searching…</p>}
          {!busy && rows.length === 0 && <p className="px-3 py-2 text-xs text-muted">No item matches.</p>}
          <div {...keys.list} aria-label="Items">
          {rows.map((r, i) => (
            <button key={r.id} type="button" tabIndex={-1} {...keys.option(i)} onMouseDown={() => pick(r)} className={`block w-full px-3 py-2 text-left text-[12px] hover:bg-surface-2 ${i === keys.at ? 'bg-surface-2' : ''}`}>
              <span className="font-medium text-heading">{r.name}</span><span className="ml-2 text-muted">{r.item_code}</span>
            </button>
          ))}
          {addAt >= 0 && <AddRow typed={q} marked={keys.at === addAt} option={keys.option(addAt)} onStart={startAdding} />}
          </div>
        </div>
      )}
      <span className="sr-only" role="status">{busy ? '' : keys.said}</span>
    </div>
  )
}
