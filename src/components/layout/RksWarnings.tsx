import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, ChevronDown, ChevronRight, X } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { loadBookings, isMine, type OpsBooking } from '../ops/data'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useDismiss } from '../../lib/useDismiss'
import { useChangeClass } from '../ui/motionKit'
import { useMyKyc, useKycPendingStaff } from '../../lib/staffKyc'
import { useCompanyKind } from '../../lib/company'
import { namesOtherCompany } from '../../lib/alertCompany'
import { useAccess } from '../../lib/access'
import { useFeature } from '../../lib/features'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { useKlMoney } from '../../lib/klMoney'
import { NV_WARN_TITLE, type NvWarn } from '../../pages/kinetic/klHome'

type Warn = { rule: string; ff_id: string | null; ref: string | null; message: string; fix_tab: string }
type TodayRow = { item_key: string; band: 'overdue' | 'today' | 'week'; title: string; detail: string; n: number; link: string; not_today_n: number }
type Track = { ff_id: string; ref: string; container_no: string | null; days_left: number | null; free_ends_on: string | null; returned_on: string | null; over_days: number }

/** One line per booking per type. `sev` 0 = urgent (shown first), 1 = today, 2 = this week. `today` rows keep Not today / Done. */
type Item = { key: string; type: string; sev: 0 | 1 | 2; ffId: string | null; ref: string; message: string; link: string; today?: TodayRow }

const TAB: Record<string, string> = { containers: 'container', overview: 'overview', documents: 'documents', invoicing: 'invoicing', lifecycle: 'lifecycle' }
const TITLE: Record<string, string> = {
  container_type: 'Container type not set', container_count: 'Container count differs', dates_missing: 'ETD / ETA missing', route: 'Route incomplete',
  container_check: 'Container number check', container_duplicate: 'Same container on two bookings', no_agent: 'No agent on import', etd_passed: 'Export: ETD passed, not sailed',
  // M6 42 (SQL 0804): imports whose POD ETA has passed and that are not marked arrived
  eta_passed: 'Import: ETA passed, not arrived',
  // M6 N6 (SQL 0805): sailed or later, no invoice yet, and containers, agent or agent rates missing
  not_ready_to_invoice: 'Not ready to invoice',
  delivered_no_invoice: 'Delivered, no invoice', moved_no_do: 'Containers out, DO not released', document_deleted: 'Document deleted', fx_rate: 'No exchange rate today', free_days: 'Free days ending',
  soa_draft: 'SOA in Draft for more than 7 days', etd_today: 'ETD today', docs_soon: 'ETD within 3 days, documents incomplete', arriving: 'Arriving at port within 7 days',
  agent_soa_missing: 'Agent SOAs not made', kyc: 'KYC not uploaded', my_kyc: 'Your KYC', staff_kyc: 'Staff KYC not uploaded',
  // final decisions (Part D): a close request waiting more than 24 hours, and last month's agent SOA not sent by the 10th
  close_waiting: 'Close request waiting over 24 hours', soa_unsent: "Last month's SOA not sent by the 10th",
  // 18 Dec (Kinetic only): the NVOCC lines that were the Home card "Needs you today"
  ...NV_WARN_TITLE,
}
const URGENT_RULES = new Set(['etd_passed', 'eta_passed', 'free_days', 'delivered_no_invoice', 'moved_no_do', 'container_duplicate', 'document_deleted'])

/** Final decisions: "Snooze 7 days" on a warning row. Kept per person in rks_warning_snoozes (SQL 1162); in the browser until that is applied. */
const SNOOZE_STORE = 'rks-warning-snoozes'
const istDay = (plus = 0) => new Date(Date.now() + 5.5 * 3600000 + plus * 86400000).toISOString().slice(0, 10)
const readLocalSnoozes = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(SNOOZE_STORE) ?? '{}') as Record<string, string> } catch { return {} } }
const SEV_LABEL = ['Urgent', 'Today', 'This week']
const OPEN_BUTTON = (type: string) => (type === 'soa_draft' || type === 'agent_soa_missing' || type === 'soa_unsent' ? 'Open SOA' : 'Open')

const warnLink = (w: Warn) => (w.ff_id ? `/freight/${w.ff_id}?tab=${TAB[w.fix_tab] ?? 'overview'}` : w.fix_tab === 'inbox' ? '/inbox' : '/')

/**
 * A2 + 12 Dec change 2/23/37: the one place for everything that needs doing. It folds the old Home "Today" list into the warning icon.
 * Warnings come live from rks_warnings(), the Today items from rks_today_items() (Open / Not today / Done keep working), and the
 * free-days alert is worked out from the free-days board (rks_detention_tracker) 4 days before the free time ends.
 * Grouped by type with counts (collapsible), urgent groups first, one line per booking; Fix opens the exact place.
 */
/** 176: fire this window event to open the Warnings list (the Home tile does). */
export const OPEN_WARNINGS = 'rks:open-warnings'

/**
 * Staff sweep 12 Dec: the Home "Warnings" tile counted only rks_warnings() (92) while the icon counted the whole list (103: warnings,
 * the Today items, free days and KYC). The icon now publishes its own count and the tile reads it, so both show the same number.
 */
const WARNINGS_COUNT = 'rks:warnings-count'
let lastCount: number | undefined
export function useWarningsCount(): number | undefined {
  const [n, setN] = useState<number | undefined>(lastCount)
  useEffect(() => {
    const h = () => setN(lastCount)
    window.addEventListener(WARNINGS_COUNT, h)
    return () => window.removeEventListener(WARNINGS_COUNT, h)
  }, [])
  return n
}

/** Snoozes saved on the server for this person (SQL 1162); null until that table exists, so the browser copy is kept. */
async function loadSnoozes(): Promise<Record<string, string> | null> {
  const { data, error } = await supabase.from('rks_warning_snoozes').select('warning_key, until')
  if (error) return null
  const out: Record<string, string> = readLocalSnoozes()
  for (const r of (data as { warning_key: string; until: string }[] | null) ?? []) out[r.warning_key] = r.until
  return out
}

/**
 * Final decisions (Part D), Admin only: a staff close request still waiting after 24 hours (urgent), and after the 10th of the month
 * every agent whose statement for last month is not yet sent.
 */
async function loadExtra(admin: boolean, kl: boolean): Promise<Item[]> {
  if (!admin) return []
  const out: Item[] = []
  const since = new Date(Date.now() - 24 * 3600000).toISOString()
  const ap = await supabase.from('approvals').select('id, entity_id, entity_ref, requested_by, requested_at').eq('entity_type', 'booking_close').eq('status', 'Pending').lt('requested_at', since).limit(200)
  for (const a of (ap.data as { id: string; entity_id: string; entity_ref: string | null; requested_by: string | null; requested_at: string }[] | null) ?? []) {
    const h = Math.floor((Date.now() - new Date(a.requested_at).getTime()) / 3600000)
    out.push({ key: `cw:${a.id}`, type: 'close_waiting', sev: 0, ffId: a.entity_id, ref: a.entity_ref ?? '', link: `/freight/${a.entity_id}`, message: `${a.requested_by ?? 'Staff'} asked to close this ${h >= 48 ? `${Math.floor(h / 24)} days` : `${h} hours`} ago. Approve or reject it in the bell.` })
  }
  const day = istDay()
  if (Number(day.slice(8, 10)) > 10) {
    const d = new Date(`${day.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1)
    const last = d.toISOString().slice(0, 7)
    const [ms, ag] = await Promise.all([
      supabase.from('soa_months').select('id, agent_id, month, status, sent_at').gte('month', `${last}-01`).lt('month', `${day.slice(0, 7)}-01`).limit(2000),
      supabase.from('agents').select('id, name').eq('is_test', false).limit(2000),
    ])
    const names = new Map(((ag.data as { id: string; name: string }[] | null) ?? []).map((a) => [a.id, a.name]))
    for (const m of (ms.data as { id: string; agent_id: string; status: string; sent_at: string | null }[] | null) ?? []) {
      if (m.sent_at || m.status === 'Completed' || !names.has(m.agent_id)) continue
      out.push({ key: `soa:${m.id}`, type: 'soa_unsent', sev: 1, ffId: null, ref: names.get(m.agent_id) ?? '', link: kl ? `/soa/party/agent/${m.agent_id}` : `/soa/${m.agent_id}/${last}`, message: `Statement for ${last} is ${m.status === 'Finalised' ? 'approved but not marked sent' : 'not sent yet'}.` })
    }
  }
  return out
}

export function RksWarnings() {
  const nav = useNavigate()
  const me = useCurrentUser()
  const [warns, setWarns] = useState<Warn[]>([])
  // the count is shown only once rks_warnings() has answered; before that the icon showed "1" (only the KYC line) for 3 seconds
  const [loaded, setLoaded] = useState(false)
  const [today, setToday] = useState<TodayRow[]>([])
  const [track, setTrack] = useState<Track[]>([])
  const [books, setBooks] = useState<OpsBooking[]>([])
  const [open, setOpen] = useState(false)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [fType, setFType] = useState('')
  const [fCustomer, setFCustomer] = useState('')
  const [fMode, setFMode] = useState<'' | 'Import' | 'Export'>('')
  const [fMine, setFMine] = useState(false)
  const [q, setQ] = useState('')
  const box = useRef<HTMLDivElement>(null)
  // Siddharth 35: the daily KYC reminder. A staff member sees their own until it is uploaded; an Admin sees each staff member still pending.
  const myKyc = useMyKyc()
  const kycPending = useKycPendingStaff()
  const company = useAuthStore((s) => s.activeCompanyId)
  const kl = useCompanyKind() === 'kinetic'
  const isAdmin = String(me?.role) === 'admin'
  const [snoozes, setSnoozes] = useState<Record<string, string>>(readLocalSnoozes)
  const [extra, setExtra] = useState<Item[]>([])
  // 18 Dec (Kinetic only): NVOCC warnings (boxes out too long, free days ending, expired CRO, MSDS, M&R estimates, short ports,
  // agreements ending), read with the Home's own loaders and only for people who may open each list. RKS never reads them.
  const access = useAccess(!kl)
  const klAdmin = useIsAdminView()
  const klSight = useKlMoney()
  const nvSight = useMemo(() => (!kl ? null : {
    admin: klAdmin, company: company ?? null,
    nvOk: klAdmin || access.can('kbookings.nvocc_list.view'), fleetOk: klAdmin || access.can('kl.fleet.view'),
    dndOk: klAdmin || access.can('kl.dnd.view') || klSight.seesAmounts, mnrOk: klAdmin || access.can('mnr.jobs.view'),
  }), [kl, klAdmin, company, access, klSight.seesAmounts])
  const [nvWarns, setNvWarns] = useState<NvWarn[]>([])
  // C4 (SQL 3686): at Kinetic the kinds that belong to somebody else's job are left out; nothing is hidden while the answer is not there. RKS is filtered in the database already
  const byJob = useFeature('alerts_by_job') && kl
  const [notMine, setNotMine] = useState<string[]>([])
  useEffect(() => {
    setNotMine([])
    if (!byJob) return
    let on = true
    void Promise.resolve(supabase.rpc('rks_hidden_alerts')).then(({ data }) => { if (on && Array.isArray(data)) setNotMine(data as string[]) }, () => undefined)
    return () => { on = false }
  }, [byJob, company, me?.id])

  // Bug list 13 Dec #6/#48: the three lists are read together and shown together, so the count goes straight from "checking" to the
  // full number (it showed "none", then 115 with only the warnings, then 106 when the other two arrived at other times).
  const load = useCallback(() => {
    const ok = <T,>(r: { data: unknown }) => (Array.isArray(r.data) ? (r.data as T[]) : [])
    void Promise.all([
      Promise.resolve(supabase.rpc('rks_warnings')).then(ok<Warn>, () => null),
      Promise.resolve(supabase.rpc('rks_today_items')).then(ok<TodayRow>, () => null),
      Promise.resolve(supabase.rpc('rks_detention_tracker', { p_include_test: false })).then(ok<Track>, () => null),
      loadExtra(isAdmin, kl),
      loadSnoozes(),
      nvSight ? import('../../pages/kinetic/klHomeData').then((m) => m.loadNvoccWarnings(nvSight)).catch(() => [] as NvWarn[]) : Promise.resolve([] as NvWarn[]),
    ]).then(([w, t, d, x, sz, nv]) => {
      if (w) setWarns(w)
      if (t) setToday(t)
      if (d) setTrack(d)
      setExtra(x)
      if (sz) setSnoozes(sz)
      setNvWarns(nv)
      setLoaded(true)
    })
  }, [isAdmin, kl, nvSight])
  useEffect(() => { const t = setTimeout(load, 3000); const i = setInterval(() => { if (!document.hidden) load() }, 5 * 60 * 1000); return () => { clearTimeout(t); clearInterval(i) } }, [load])
  useEffect(() => {
    if (!open) return
    load()
    void loadBookings().then(setBooks, () => undefined)
  }, [open, load])
  useDismiss(open, () => setOpen(false), box)
  // 176: the Warnings tile on Home opens this same list
  useEffect(() => { const h = () => setOpen(true); window.addEventListener(OPEN_WARNINGS, h); return () => window.removeEventListener(OPEN_WARNINGS, h) }, [])

  const items = useMemo<Item[]>(() => {
    const out: Item[] = []
    const seen = new Set<string>()
    for (const w of warns) {
      const k = `w:${w.rule}:${w.ff_id ?? ''}:${w.message}`
      if (seen.has(k)) continue; seen.add(k)
      out.push({ key: k, type: w.rule, sev: URGENT_RULES.has(w.rule) ? 0 : 1, ffId: w.ff_id, ref: w.ref ?? '', message: w.message, link: warnLink(w) })
    }
    // Today items already shown as warnings (ETD passed, "warnings to fix", the exchange-rate nudge) are not repeated
    for (const t of today) {
      const kind = t.item_key.split(':')[0]
      if (kind === 'etd_passed' || kind === 'warnings' || kind === 'fx_today') continue
      const sev: 0 | 1 | 2 = t.band === 'overdue' ? 0 : t.band === 'today' ? 1 : 2
      out.push({ key: `t:${t.item_key}`, type: kind, sev, ffId: t.item_key.includes(':') ? t.item_key.split(':')[1] : null, ref: kind === 'soa_draft' ? '' : t.detail, message: kind === 'soa_draft' ? t.detail : t.title + (t.n > 1 ? ` (${t.n})` : ''), link: t.link, today: t })
    }
    // Free days: 3 to 4 days before the free time ends is the first alert; at 0 or over it is urgent. One line per booking (the soonest container).
    const per = new Map<string, Track>()
    for (const r of track) {
      if (r.returned_on || r.days_left == null || r.days_left > 4) continue
      const cur = per.get(r.ff_id)
      if (!cur || (r.days_left ?? 99) < (cur.days_left ?? 99)) per.set(r.ff_id, r)
    }
    for (const r of per.values()) {
      const d = r.days_left as number
      out.push({ key: `fd:${r.ff_id}`, type: 'free_days', sev: d <= 1 ? 0 : 1, ffId: r.ff_id, ref: r.ref, link: `/freight/${r.ff_id}?tab=containers`,
        message: d < 0 ? `Free days ended ${-d} day${d === -1 ? '' : 's'} ago${r.free_ends_on ? ` (${r.free_ends_on})` : ''}` : d === 0 ? 'Free days end today' : `Free days end in ${d} day${d === 1 ? '' : 's'}${r.free_ends_on ? ` (${r.free_ends_on})` : ''}` })
    }
    out.push(...extra)
    for (const n of nvWarns) out.push({ key: n.key, type: n.type, sev: n.sev, ffId: null, ref: n.ref, message: n.message, link: n.link })
    if (myKyc.needs) out.push({ key: 'kyc:me', type: 'my_kyc', sev: 1, ffId: null, ref: '', link: '/my-kyc',
      message: myKyc.status === 'Rejected' ? 'An Admin returned your KYC. Upload the corrected documents.' : 'Upload your KYC documents (PAN, Aadhaar and the rest).' })
    for (const p of kycPending) out.push({ key: `kyc:${p.user_id}`, type: 'staff_kyc', sev: 2, ffId: null, ref: '', link: kl ? '/admin/users' : '/hr',
      message: `${p.name}: ${p.status === 'Rejected' ? 'KYC returned, waiting for new documents' : 'KYC not uploaded yet'}` })
    const day = istDay()
    // Row 005a (Kinetic audit): at Kinetic, a line naming another company's booking or invoice number is left out
    return out.filter((i) => !(snoozes[i.key] && snoozes[i.key] >= day) && !notMine.includes(i.type) && !(kl && namesOtherCompany(`${i.ref} ${i.message}`, 'kinetic')))
  }, [warns, today, track, extra, nvWarns, notMine, snoozes, myKyc.needs, myKyc.status, kycPending, kl])

  const snooze = async (it: Item) => {
    const until = istDay(7)
    const next = { ...snoozes, [it.key]: until }
    setSnoozes(next)
    const { error } = company ? await supabase.from('rks_warning_snoozes').upsert({ tenant_id: company, warning_key: it.key, until }) : { error: true }
    if (error) localStorage.setItem(SNOOZE_STORE, JSON.stringify(next))
  }

  const byId = useMemo(() => new Map(books.map((b) => [b.id, b])), [books])
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return items.filter((i) => {
      const b = i.ffId ? byId.get(i.ffId) : undefined
      if (fType && i.type !== fType) return false
      if (fCustomer && b?.customer !== fCustomer) return false
      if (fMode && b?.type !== fMode) return false
      if (fMine && !(b && isMine(b, me))) return false
      if (needle && !`${i.ref} ${b?.ref ?? ''}`.toLowerCase().includes(needle)) return false
      return true
    })
  }, [items, byId, fType, fCustomer, fMode, fMine, q, me])

  const groups = useMemo(() => {
    const m = new Map<string, Item[]>()
    for (const i of shown) { const a = m.get(i.type) ?? []; a.push(i); m.set(i.type, a) }
    return [...m.entries()].map(([type, rows]) => ({ type, rows, sev: Math.min(...rows.map((r) => r.sev)) }))
      .sort((a, b) => a.sev - b.sev || b.rows.length - a.rows.length)
  }, [shown])
  const types = useMemo(() => [...new Set(items.map((i) => i.type))], [items])
  const customers = useMemo(() => [...new Set(items.map((i) => (i.ffId ? byId.get(i.ffId)?.customer : '')).filter(Boolean) as string[])].sort(), [items, byId])

  const mark = async (it: Item, action: 'not_today' | 'done') => {
    const t = it.today; if (!t) return
    setToday((cur) => cur.filter((x) => x.item_key !== t.item_key || (action === 'not_today' && t.not_today_n + 1 >= 3)))
    await supabase.rpc('rks_today_mark', { p_key: t.item_key, p_title: t.title + (t.detail ? ` ${t.detail}` : ''), p_link: t.link, p_action: action })
    load()
  }
  const go = (link: string) => { setOpen(false); nav(link) }
  const total = loaded ? items.length : 0
  // final decisions: the badge counts only urgent items (the list still shows everything); the Home tile shows the same number
  const urgent = items.filter((i) => i.sev === 0).length
  const badge = loaded ? urgent : 0
  const badgePop = useChangeClass(badge)
  useEffect(() => {
    if (!loaded) return
    lastCount = urgent
    window.dispatchEvent(new Event(WARNINGS_COUNT))
  }, [loaded, urgent])
  const toggle = (type: string) => setCollapsed((c) => { const n = new Set(c); if (n.has(type)) n.delete(type); else n.add(type); return n })

  // Siddharth 155: the icon is drawn with the page, before the list arrives, so the top bar never shifts; the count joins it once known.
  const sel = 'rounded-btn border border-line bg-surface px-2 py-1 text-[11px] text-body'
  return (
    <div ref={box} className="relative">
      <button type="button" aria-label={!loaded ? 'Warnings, checking' : badge ? `Warnings, ${badge} urgent` : total ? `Warnings, ${total}, none urgent` : 'Warnings, none'} title={!loaded ? 'Checking for warnings' : total ? undefined : 'No warnings'} onClick={() => setOpen((v) => !v)} className={`relative rounded-btn p-2 transition-colors hover:bg-surface-2 ${total ? 'text-body' : 'text-muted'}`}>
        <AlertTriangle size={18} />
        {badge > 0 && <span className={`absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-er px-1 text-[10px] font-bold text-white ${badgePop}`}>{badge > 99 ? '99+' : badge}</span>}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-[560px] max-w-[calc(100vw-1rem)] overflow-hidden max-sm:fixed max-sm:inset-x-2 max-sm:top-[4.25rem] max-sm:mt-0 max-sm:w-auto rounded-card border border-line bg-surface shadow-[0_12px_40px_rgba(0,0,0,.18)]">
          <div className="relative border-b border-line px-4 py-2.5 pr-12">
            <button type="button" aria-label="Close" onClick={() => setOpen(false)} className="absolute right-1.5 top-1 flex h-10 w-10 items-center justify-center rounded-btn text-muted hover:bg-surface-2"><X size={16} /></button>
            <p className="text-sm font-semibold text-heading">{kl ? 'Warnings and to-do' : 'To fix'} ({shown.length}{shown.length !== total ? ` of ${total}` : ''})</p>
            <p className="text-[11px] text-muted">{kl ? '' : 'What is wrong or missing in your part of the work. '}A warning goes away when the problem is fixed, or for 7 days when you snooze it. The red count on the icon is urgent items only.</p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Booking no." aria-label="Search by booking number" className={`${sel} w-28`} />
              <select value={fType} onChange={(e) => setFType(e.target.value)} aria-label="Type" className={sel}><option value="">All types</option>{types.map((t) => <option key={t} value={t}>{TITLE[t] ?? t}</option>)}</select>
              <select value={fCustomer} onChange={(e) => setFCustomer(e.target.value)} aria-label="Customer" className={`${sel} max-w-[130px]`}><option value="">All customers</option>{customers.map((c) => <option key={c} value={c}>{c}</option>)}</select>
              <select value={fMode} onChange={(e) => setFMode(e.target.value as '' | 'Import' | 'Export')} aria-label="Import or Export" className={sel}><option value="">Import + Export</option><option value="Import">Import</option><option value="Export">Export</option></select>
              <label className="flex items-center gap-1 text-[11px] text-body"><input type="checkbox" className="accent-primary" checked={fMine} onChange={(e) => setFMine(e.target.checked)} />Mine</label>
            </div>
          </div>
          <div className="max-h-[60vh] overflow-y-auto">
            {groups.length === 0 && <p className="px-4 py-6 text-center text-sm text-muted">Nothing to fix.</p>}
            {groups.map((g) => {
              const closed = collapsed.has(g.type)
              return (
                <div key={g.type} className="border-b border-line last:border-b-0">
                  <button type="button" onClick={() => toggle(g.type)} className="flex w-full items-center gap-2 bg-surface-2 px-4 py-1.5 text-left" aria-expanded={!closed}>
                    {closed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                    <span className="flex-1 text-[11px] font-semibold uppercase tracking-wide text-heading">{TITLE[g.type] ?? g.type}</span>
                    <span className={`text-[10px] font-semibold ${g.sev === 0 ? 'text-er' : 'text-muted'}`}>{SEV_LABEL[g.sev]}</span>
                    <span className="rounded-full bg-surface px-2 text-[11px] font-bold text-heading">{g.rows.length}</span>
                  </button>
                  {!closed && (
                    <ul className="divide-y divide-line">
                      {g.rows.map((w) => (
                        <li key={w.key} className="flex items-center gap-2 px-4 py-1.5 max-sm:flex-wrap max-sm:gap-x-3 max-sm:py-2.5">
                          {/* F177: a phone shows the whole message, with the buttons under it */}
                          <p className="min-w-0 flex-1 truncate text-[13px] text-body max-sm:basis-full max-sm:whitespace-normal" title={w.message}>{w.ref && <b className={`mr-1.5 ${kl ? '' : 'font-mono '}text-[12px] text-heading`}>{w.ref}</b>}{w.message}</p>
                          <button type="button" onClick={() => go(w.link)} className="shrink-0 rounded-btn border border-line px-2.5 py-0.5 text-[12px] font-medium text-link hover:bg-surface-2">{w.today || w.type === 'soa_unsent' || w.type === 'close_waiting' || w.type.startsWith('kl_') ? OPEN_BUTTON(w.type) : 'Fix'}</button>
                          {w.today && <button type="button" onClick={() => void mark(w, 'not_today')} className="shrink-0 text-[12px] text-muted hover:text-heading">Not today</button>}
                          {w.today && <button type="button" onClick={() => void mark(w, 'done')} className="shrink-0 text-[12px] text-muted hover:text-heading">Done</button>}
                          <button type="button" onClick={() => void snooze(w)} title="Hide this line for 7 days" className="shrink-0 text-[12px] text-muted hover:text-heading">Snooze 7 days</button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
