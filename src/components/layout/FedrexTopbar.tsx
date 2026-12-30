import { useEffect, useRef, useState } from 'react'
import { CompanySwitcher } from './CompanySwitcher'
import { Menu, Search, Bell, Warehouse } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useUiStore } from '../../store/useUiStore'
import { ThemeMoonButton } from './ThemeToggle'
import { supabase } from '../../lib/supabaseClient'
import { useCfsUi, useCfsTenant, type CfsFilter } from '../../lib/cfs/core'
import { useAccess } from '../../lib/access'
import { useDismiss } from '../../lib/useDismiss'
import { useWaiting } from '../../lib/cfs/waiting'
import { FxTodo } from '../cfs/FxCards'
import { useYard } from '../../lib/cfs/yard'

/** The CFS selector (All / MSWC / DRT): filters every list and every number. */
export function CfsSelector() {
  const { cfs, setCfs } = useCfsUi()
  return (
    <label className="fx-cfs relative flex h-9 shrink-0 items-center gap-2 rounded-[8px] border border-line bg-card px-3 text-[13px] font-semibold text-ink">
      <Warehouse size={15} className="text-mut" />
      <select aria-label="CFS" value={cfs} onChange={(e) => setCfs(e.target.value as CfsFilter)} className="cursor-pointer appearance-none bg-transparent pr-4 outline-none">
        <option value="all">All CFS</option><option value="MSWC">MSWC CFS</option><option value="DRT">DRT CFS</option>
      </select>
      <span className="pointer-events-none absolute right-2.5 text-[10px] text-mut">▼</span>
    </label>
  )
}

/** Search a container, BL, job order or invoice from anywhere (Ctrl K). */
export function CfsSearch() {
  const tenant = useCfsTenant()
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<{ label: string; sub: string; to: string }[]>([])
  const [none, setNone] = useState(false); const { can } = useAccess()
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); box.current?.focus() } }
    document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k)
  }, [])
  useEffect(() => {
    // signs that mean something in the filter are left out of what was typed
    const s = q.trim().replace(/[%,()"\\*]/g, ' ').trim()
    setNone(false)
    if (s.length < 3 || !tenant) { setHits([]); return }
    let live = true
    const t = setTimeout(async () => {
      const any = (...cols: string[]) => cols.map((c) => `${c}.ilike."%${s}%"`).join(',')
      const from = (table: string, cols: string, on: string[]) => supabase.from(table).select(cols).eq('tenant_id', tenant).or(any(...on)).limit(5)
      const no = Promise.resolve({ data: [] as unknown[] })
      const master = can('cfs.masters.view')
      const [j, c, i, cu, ve, b] = await Promise.all([
        from('cfs_job_orders', 'id, jo_no, bl_no, mbl_no, hbl_no, customer_name', ['jo_no', 'bl_no', 'mbl_no', 'hbl_no', 'edi_ref', 'boe_no', 'igm_no', 'customer_name']).order('created_at', { ascending: false }),
        from('cfs_containers', 'container_no, job_order_id', ['container_no']),
        can('cfs.invoices.view') ? from('cfs_invoices', 'id, invoice_no, proforma_no, status, customer_name', ['invoice_no', 'proforma_no']).is('deleted_at', null) : no,
        master ? from('cfs_customers', 'id, name, gstin', ['name', 'legal_name', 'gstin']).is('merged_into', null) : no,
        master ? from('cfs_vendors', 'id, name, gstin', ['name', 'legal_name', 'gstin']).is('merged_into', null) : no,
        can('cfs.bills.view') ? from('cfs_bills', 'id, bill_no, vendor_name', ['bill_no']) : no,
      ])
      if (!live) return
      const rows = <T,>(r: { data: unknown }) => (r.data ?? []) as T[]
      type P = { id: string; name: string; gstin: string | null }
      const found = [
        ...rows<P>(cu).map((x) => ({ label: x.name, sub: ['Customer', x.gstin].filter(Boolean).join(' · '), to: `/cfs/masters?tab=customers&open=${x.id}` })),
        ...rows<{ id: string; jo_no: string; bl_no: string | null; mbl_no: string | null; hbl_no: string | null; customer_name: string | null }>(j).map((x) => ({ label: x.jo_no, sub: [`BL ${[...new Set([x.bl_no, x.hbl_no, x.mbl_no].filter(Boolean))].join(', ')}`, x.customer_name].filter(Boolean).join(' · '), to: `/cfs/job-orders/${x.id}` })),
        ...rows<{ container_no: string; job_order_id: string }>(c).map((x) => ({ label: x.container_no, sub: 'Container', to: `/cfs/job-orders/${x.job_order_id}` })),
        ...rows<{ id: string; invoice_no: string; proforma_no: string | null; status: string; customer_name: string | null }>(i).map((x) => ({ label: x.status === 'draft' ? x.proforma_no || x.invoice_no : x.invoice_no, sub: `${x.status === 'draft' ? 'Proforma' : 'Invoice'} · ${x.customer_name ?? ''}`, to: `/cfs/invoices/${x.id}` })),
        ...rows<{ id: string; bill_no: string; vendor_name: string }>(b).map((x) => ({ label: x.bill_no, sub: `Purchase bill · ${x.vendor_name}`, to: `/cfs/bills?bill=${x.id}` })),
        ...rows<P>(ve).map((x) => ({ label: x.name, sub: ['Vendor', x.gstin].filter(Boolean).join(' · '), to: `/cfs/masters?tab=vendors&open=${x.id}` })),
      ]
      setHits(found); setNone(!found.length)
    }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [q, tenant]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="relative w-full max-w-[520px]">
      <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-mut" />
      <input ref={box} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search container, BL, job order, invoice, customer, GSTIN" aria-label="Search" className="w-full rounded-[10px] border border-line bg-bg py-2.5 pl-9 pr-3 text-[13.5px] text-ink placeholder:text-mut focus:border-acc focus:outline-none" />
      {/* Siddharth, 20 Dec: no "Ctrl K" label in the box; the shortcut still works */}
      {none && <div role="status" className="absolute right-0 top-full z-40 w-[min(92vw,420px)] mt-1.5 rounded-[10px] border border-line bg-card px-4 py-2.5 text-[13.5px] text-mut shadow-card">Nothing found for “{q.trim()}”.</div>}
      {hits.length > 0 && (
        <div className="absolute right-0 top-full z-40 w-[min(92vw,420px)] mt-1.5 max-h-[70vh] overflow-y-auto rounded-[10px] border border-line bg-card shadow-card">
          {hits.map((h, i) => (
            <button key={i} type="button" onClick={() => { setQ(''); setHits([]); nav(h.to) }} className="block w-full px-4 py-2 text-left text-[13.5px] hover:bg-hov">
              <b className="block truncate text-ink">{h.label}</b><span className="block truncate text-[12.5px] text-mut">{h.sub}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** The bell opens the same list as "Needs you today" on Home. */
export function CfsBell() {
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useDismiss(open, () => setOpen(false), box)
  useEffect(() => { setOpen(false) }, [pathname])
  const y = useYard()
  const w = useWaiting(y, `${pathname} ${open}`)
  const show = () => { if (!open) y.reload(); setOpen(!open) }
  return (
    <div ref={box} className="relative">
      <button type="button" aria-label={`${w.total} things need attention`} aria-haspopup="dialog" aria-expanded={open} onClick={show} className="relative flex h-9 w-9 items-center justify-center rounded-[8px] text-mut hover:bg-hov">
        <Bell size={18} />{w.total > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-er" />}
      </button>
      {open && (
        <div role="dialog" aria-label="Needs you today" data-testid="fx-bell-list" className="absolute max-h-[75vh] right-0 top-full z-50 mt-2 w-[420px] overflow-y-auto max-sm:fixed max-sm:left-3 max-sm:right-3 max-sm:top-[60px] max-sm:mt-0 max-sm:w-auto rounded-card border border-border bg-surface p-4 text-text shadow-card">
          <p className="mb-2 text-fs-body font-semibold">Needs you today</p>
          {w.loading && !w.items.length ? <p className="text-[13px] text-text-muted">Looking…</p> : <FxTodo items={w.items} />}
        </div>
      )}
    </div>
  )
}

export function FedrexTopbar() {
  const { toggleSidebar } = useUiStore()
  // Siddharth, 20 Dec: full width with the page; light or dark and the bell in the top-right corner
  return (
    <header className="fedrex-topbar sticky top-0 z-30 flex min-h-[60px] shrink-0 flex-wrap items-center gap-2.5 py-2 sm:h-[60px] sm:flex-nowrap sm:py-0 border-b border-line bg-card px-3 sm:gap-3.5 sm:px-5 lg:px-7 print:hidden">
      <button onClick={toggleSidebar} aria-label="Menu" className="flex h-9 w-9 items-center justify-center rounded-[8px] text-mut hover:bg-hov lg:hidden"><Menu size={20} /></button>
      <CompanySwitcher />
      <CfsSelector />
      {/* on a phone the search takes its own row under the bar, so nothing is squeezed */}
      <div className="order-last flex min-w-0 basis-full justify-end sm:order-none sm:flex-1 sm:basis-auto"><CfsSearch /></div>
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5"><ThemeMoonButton /><CfsBell /></div>
    </header>
  )
}
