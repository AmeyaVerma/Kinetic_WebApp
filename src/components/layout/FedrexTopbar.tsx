import { useEffect, useRef, useState } from 'react'
import { TOOLS_ON_LEFT } from './shellPrefs'
import { CompanySwitcher } from './CompanySwitcher'
import { Menu, Search, Bell, Warehouse } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useUiStore } from '../../store/useUiStore'
import { ThemeMoonButton } from './ThemeToggle'
import { supabase } from '../../lib/supabaseClient'
import { useCfsUi, useCfsTenant, useRows, daysBetween, type CfsFilter } from '../../lib/cfs/core'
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
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); box.current?.focus() } }
    document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k)
  }, [])
  useEffect(() => {
    const s = q.trim().replace(/[%,]/g, '')
    if (s.length < 3 || !tenant) { setHits([]); return }
    let live = true
    const t = setTimeout(async () => {
      const like = `%${s}%`
      const [j, c, i] = await Promise.all([
        supabase.from('cfs_job_orders').select('id, jo_no, bl_no, customer_name').eq('tenant_id', tenant).or(`jo_no.ilike.${like},bl_no.ilike.${like},edi_ref.ilike.${like}`).limit(5),
        supabase.from('cfs_containers').select('container_no, job_order_id').eq('tenant_id', tenant).ilike('container_no', like).limit(5),
        supabase.from('cfs_invoices').select('id, invoice_no, customer_name').eq('tenant_id', tenant).ilike('invoice_no', like).limit(5),
      ])
      if (!live) return
      setHits([
        ...((j.data ?? []) as { id: string; jo_no: string; bl_no: string; customer_name: string }[]).map((x) => ({ label: x.jo_no, sub: `BL ${x.bl_no ?? ''} · ${x.customer_name ?? ''}`, to: `/cfs/job-orders/${x.id}` })),
        ...((c.data ?? []) as { container_no: string; job_order_id: string }[]).map((x) => ({ label: x.container_no, sub: 'Container', to: `/cfs/job-orders/${x.job_order_id}` })),
        ...((i.data ?? []) as { id: string; invoice_no: string; customer_name: string }[]).map((x) => ({ label: x.invoice_no, sub: `Invoice · ${x.customer_name ?? ''}`, to: `/cfs/invoices?open=${x.id}` })),
      ])
    }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [q, tenant])
  return (
    <div className="relative w-full max-w-[520px]">
      <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-mut" />
      <input ref={box} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search container, BL, job order, invoice" className="w-full rounded-[10px] border border-line bg-bg py-2.5 pl-9 pr-16 text-[13.5px] text-ink placeholder:text-mut focus:border-acc focus:outline-none" />
      <kbd className="absolute right-3 top-1/2 -translate-y-1/2 rounded border border-line bg-card px-1.5 py-0.5 text-[11px] text-mut">Ctrl K</kbd>
      {hits.length > 0 && (
        <div className="absolute left-0 right-0 top-full z-40 mt-1.5 overflow-hidden rounded-[10px] border border-line bg-card shadow-card">
          {hits.map((h, i) => (
            <button key={i} type="button" onClick={() => { setQ(''); setHits([]); nav(h.to) }} className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-[13.5px] hover:bg-hov">
              <b className="text-ink">{h.label}</b><span className="truncate text-mut">{h.sub}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function CfsBell() {
  const nav = useNavigate()
  const y = useYard()
  const appr = useRows<{ id: string }>('cfs_approvals', { build: (qq) => qq.eq('status', 'pending'), limit: 500 })
  const n = y.notMailed.length + y.port.filter((r) => (daysBetween(r.c.port_in_date, y.today) ?? 0) > y.redDays).length + appr.rows.length
  return (
    <button type="button" aria-label={`${n} things need attention`} onClick={() => nav('/home')} className="relative flex h-9 w-9 items-center justify-center rounded-[8px] text-mut hover:bg-hov">
      <Bell size={18} />{n > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-er" />}
    </button>
  )
}

export function FedrexTopbar() {
  const { toggleSidebar } = useUiStore()
  // Siddharth, 20 Dec: full width with the page; the bell and light or dark sit on the left with the company (TOOLS_ON_LEFT)
  const tools = <div className={`flex shrink-0 items-center gap-1.5 sm:gap-2.5 ${TOOLS_ON_LEFT ? 'shell-tools-left' : ''}`}><ThemeMoonButton /><CfsBell /></div>
  return (
    <header className="fedrex-topbar sticky top-0 z-30 flex min-h-[60px] shrink-0 flex-wrap items-center gap-2.5 py-2 sm:h-[60px] sm:flex-nowrap sm:py-0 border-b border-line bg-card px-3 sm:gap-3.5 sm:px-5 lg:px-7 print:hidden">
      <button onClick={toggleSidebar} aria-label="Menu" className="flex h-9 w-9 items-center justify-center rounded-[8px] text-mut hover:bg-hov lg:hidden"><Menu size={20} /></button>
      {TOOLS_ON_LEFT && tools}
      <CompanySwitcher />
      <CfsSelector />
      {/* on a phone the search takes its own row under the bar, so nothing is squeezed */}
      <div className="order-last flex min-w-0 basis-full justify-end sm:order-none sm:flex-1 sm:basis-auto"><CfsSearch /></div>
      {!TOOLS_ON_LEFT && tools}
    </header>
  )
}
