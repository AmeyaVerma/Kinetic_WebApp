import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useLocation } from 'react-router-dom'
import { Star } from 'lucide-react'
import { create } from 'zustand'
import { keptNow, useMyViews } from '../../lib/myViews'
import { useDismiss } from '../../lib/useDismiss'
import { useCompanyKind } from '../../lib/company'
import { useAuthStore } from '../../store/useAuthStore'

/** Pages that are lists with something to filter. A page of one record (/freight/<id>) is not one, so it carries no star. */
const LISTS = ['/freight', '/nvocc', '/fleet', '/free-days', '/dnd', '/mnr', '/mnr-tracking', '/documents', '/bl', '/do', '/delivery-orders', '/accounts', '/payables', '/port-invoices', '/invoice-approvals', '/bl-approvals', '/approvals',
  '/enquiries', '/finance', '/soa', '/agents', '/customers', '/tracker', '/reports', '/local-charges', '/agreements', '/ageing', '/company', '/inbox', '/portal-requests', '/hr', '/tdr', '/detention', '/admin/users', '/bookings', '/requests']
export const isListPage = (path: string) => LISTS.includes(path) || /^\/finance\/reports\/[a-z-]+$/.test(path) || /^\/(master|finance|reports|soa)\/[a-z][a-z-]*$/.test(path)

/** Fedrex keeps views of its Finance only (Fedrex 025); elsewhere there it is as before. */
export const isFxView = (path: string) => /^\/cfs\/finance(\/reports)?\/[a-z][a-z-]*$/.test(path)

/** One star per page: the filter bar of the list has it when there is one, else the page's title row. */
const useHosts = create<{ hosts: { id: string; bar: boolean }[] }>(() => ({ hosts: [] }))
/** How many rows the list on screen holds now; the page's own list says it. */
const useShown = create<{ n: number | null }>(() => ({ n: null }))

const sameView = (kept: Record<string, unknown> | null) => { const now = keptNow(); return !!kept && Object.entries(kept).every(([k, v]) => !(k in now) || JSON.stringify(now[k]) === JSON.stringify(v)) }
/** A list says how many rows it shows, so an open saved view keeps its number right. */
export function useViewCount(n: number | null, on = true) {
  const { state } = useLocation()
  const id = (state as { myView?: { id: string } } | null)?.myView?.id
  const kept = JSON.stringify((state as { myView?: { kept: unknown } } | null)?.myView?.kept ?? null)
  useEffect(() => { if (!on) return; useShown.setState({ n }); return () => useShown.setState({ n: null }) }, [n, on])
  // only while the list still stands on the view's own filters: once they are changed, the number is another list's
  useEffect(() => {
    if (!on || !id || n === null) return
    const t = window.setTimeout(() => { if (sameView(JSON.parse(kept) as Record<string, unknown>)) useMyViews.getState().seen(id, n) }, 1200)
    return () => window.clearTimeout(t)
  }, [n, on, id, kept])
}

export function SaveView({ bar = false }: { bar?: boolean }) {
  const me = useId(), { pathname } = useLocation(), ready = useMyViews((s) => s.ready), previewing = useAuthStore((s) => !!s.previewAs), kind = useCompanyKind()
  const able = ready && !previewing && (kind === 'fedrex' ? isFxView(pathname) : isListPage(pathname))
  useEffect(() => {
    if (!able) return
    useHosts.setState((s) => ({ hosts: [...s.hosts, { id: me, bar }] }))
    return () => useHosts.setState((s) => ({ hosts: s.hosts.filter((h) => h.id !== me) }))
  }, [able, me, bar])
  const mine = useHosts((s) => (s.hosts.find((h) => h.bar) ?? s.hosts[0])?.id === me)
  return able && mine ? <StarButton /> : null
}

function StarButton() {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  useDismiss(open, () => setOpen(false), box)
  return (
    <span ref={box} className="relative inline-flex shrink-0" data-testid="save-view">
      <button type="button" className="ops-btn inline-flex items-center gap-1.5" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((v) => !v)} title="Keeps these filters under a name in My Views, for you only">
        <Star size={14} aria-hidden="true" />Save view</button>
      {open && <span className="absolute left-0 top-full z-50 mt-1.5 block w-72 max-w-[calc(100vw-24px)] rounded-card border border-border bg-surface p-3 text-left text-text shadow-card" role="dialog" aria-label="Save view"><SaveForm onDone={() => setOpen(false)} /></span>}
    </span>
  )
}

/** The name box: in the star's pop-up, and in the My Views dropdown. */
export function SaveForm({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const save = async (e: FormEvent) => {
    e.preventDefault(); e.stopPropagation()
    if (!name.trim() || busy) return
    setBusy(true)
    const why = await useMyViews.getState().save(name, useShown.getState().n)
    setBusy(false)
    if (why) setErr(why); else onDone()
  }
  return (
    <form onSubmit={(e) => void save(e)} className="block">
      <label className="block text-[13px] font-medium text-text">Name this view
        <input autoFocus value={name} maxLength={60} onChange={(e) => { setName(e.target.value); setErr('') }} placeholder="For example: Pending VGM"
          className="mt-1.5 h-9 w-full rounded-input border border-border bg-surface px-2.5 text-[14px] font-normal text-text focus:border-accent focus:outline-none" /></label>
      {err && <p role="alert" className="mt-1.5 text-[12.5px] text-danger">{err}</p>}
      <span className="mt-2.5 flex justify-end gap-2">
        <button type="button" className="ops-btn" onClick={onDone}>Cancel</button>
        <button type="submit" className="ops-btn ops-btn-primary" disabled={!name.trim() || busy}>{busy ? 'Saving' : 'Save'}</button>
      </span>
    </form>
  )
}
