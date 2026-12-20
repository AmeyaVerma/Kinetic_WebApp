import { InHero } from '../ui/heroSlot'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { useOpsRole } from './role'
import { useAccess } from '../../lib/access'
import { Card, Chip, OpsPage, Skel, Stat as BaseStat, AdminOnly } from './ui'
import { CountUp } from '../ui/motionKit'
import { motionOn } from '../../lib/motionKit'
import { KycOverridesCard } from '../kyc/KycBlock'
import { readAll, loadDocsIncomplete, arrivingThisWeek, chipOf, isLive, isMine, loadBookings, loadFreeDays, loadSteps, loadTicks, type ChipKind, type FreeRow, type OpsBooking, type Step, vesselVoyage } from './data'
import { addDays, fmtDay, fmtTime, inr, isoDay, plural, todayIso, usd } from './format'
import { readRecent } from './recent'
import { OPEN_WARNINGS, useWarningsCount } from '../layout/RksWarnings'
import { firstName } from '../../lib/firstName'
import { useCompanyKind, useRksLook } from '../../lib/company'
import { loadBlPending } from '../../lib/blPending'
import { loadReleaseHold, releaseHoldCounts, releaseHoldNote } from '../../lib/releaseHold'
import { OPEN_BELL_APPROVALS } from '../layout/RksNotifications'
import { EnterRateButton } from './EnterRate'
import type { MyDayExtraRow } from '../../pages/kinetic/klHome'

/**
 * 03 Home (T2). Admin and staff get different layouts. The money row and the SOA card are built only for an Admin: for staff
 * those queries are never sent. Every number waits behind a grey placeholder until its data has arrived, then draws once.
 * The Today list, the warnings count and the TEU ring from the old Home are kept inside this layout.
 */

const greeting = () => {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date()))
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}
/** RKS motion 27: every Home figure counts up from 0 the first time it shows (600 ms); CountUp shows it at once outside RKS or under reduce motion. */
function Stat(p: Parameters<typeof BaseStat>[0]) {
  const since = useSinceLastVisit(p.label, p.value)
  const value = p.value === undefined ? undefined : since ? <span className={`inline-block ${since.cls}`}><CountUp value={p.value} /></span> : <CountUp value={p.value} />
  const note = since?.line ? <>{p.note}<span className="m-since" data-testid="since-last-visit">{since.line}</span></> : p.note
  return <BaseStat {...p} value={value} note={note} />
}

/**
 * RKS motion 75: a plain number on a Home card that changed since this person's last visit pops once, with a line
 * "up 2 since your last visit". Last-seen figures are kept in this browser per person and card; the comparison runs once,
 * a moment after the figure first arrives (so a count that fills in two steps is read when it has settled), and then the
 * new figures are kept for next time. RKS only.
 */
const SINCE_KEY = (uid: string) => `rks.home.lastSeen.${uid}`
function useSinceLastVisit(label: string, value: unknown): { cls: string; line: string } | null {
  const uid = useCurrentUser()?.id
  const latest = useRef(value)
  latest.current = value
  const done = useRef(false)
  const [res, setRes] = useState<{ cls: string; line: string } | null>(null)
  const ready = typeof value === 'number' && Number.isFinite(value)
  useEffect(() => {
    if (!ready || done.current || !uid) return
    if (document.documentElement.getAttribute('data-tenant') !== 'rks') return
    let popT: ReturnType<typeof setTimeout> | undefined
    const t = setTimeout(() => {
      const now = latest.current
      if (typeof now !== 'number' || !Number.isFinite(now)) return
      done.current = true
      let seen: Record<string, number> = {}
      try { seen = (JSON.parse(localStorage.getItem(SINCE_KEY(uid)) ?? '{}') as Record<string, number>) ?? {} } catch { /* none kept */ }
      const before = seen[label]
      try { localStorage.setItem(SINCE_KEY(uid), JSON.stringify({ ...seen, [label]: now })) } catch { /* storage full or off */ }
      if (typeof before !== 'number' || before === now) return
      const d = now - before
      const line = `${d > 0 ? 'up' : 'down'} ${Math.abs(d).toLocaleString('en-IN')} since your last visit`
      setRes({ cls: '', line })
      // after the count-up (600 ms) the figure pops once
      if (motionOn()) {
        popT = setTimeout(() => { setRes({ cls: 'm-pop', line }); popT = setTimeout(() => setRes({ cls: '', line }), 350) }, 450)
      }
    }, 1500)
    return () => { clearTimeout(t); if (popT) clearTimeout(popT) }
  }, [ready, uid, label])
  return res
}
/** RKS motion 28: Home cards rise in one after another, 40 ms apart (motion.css m-stagger, RKS only). */
const STAGGER = { ['--m-step' as string]: '40ms' } as CSSProperties
const todayLong = () => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date())

export function OpsHome() {
  return useOpsRole().admin ? <AdminHome /> : <StaffHome />
}

/* ── shared pieces ───────────────────────────────────────── */

export interface Base {
  bookings: OpsBooking[]
  steps: Step[]
  docsIncomplete: Set<string>
  teu: { teu: number; n20: number; n40: number }
}

/** Bookings, steps, the document checklist and this month's TEU. No money. */
export async function loadBase(): Promise<Base> {
  const [bookings, steps] = await Promise.all([loadBookings(), loadSteps()])
  const live = bookings.filter(isLive)
  const docsIncomplete = await loadDocsIncomplete(live)
  // TEU this month: 20' = 1, 40'/45' = 2, for bookings made this month
  const ym = todayIso().slice(0, 7)
  const monthIds = bookings.filter((b) => (isoDay(b.created) ?? '').startsWith(ym)).map((b) => b.id)
  let n20 = 0, n40 = 0
  // M6 41/73/80 (SQL 0803): the database box rule, so a booking with no container rows yet counts its booked count x size.
  // Before 0803 the call fails and the old count of container rows runs below.
  let fromDb = monthIds.length === 0
  for (let i = 0; i < monthIds.length; i += 300) {
    const { data, error } = await supabase.rpc('rks_booking_volumes', { p_ids: monthIds.slice(i, i + 300) })
    if (error) { n20 = 0; n40 = 0; fromDb = false; break }
    for (const v of (data as { n20: number; n40: number }[] | null) ?? []) { n20 += Number(v.n20) || 0; n40 += Number(v.n40) || 0 }
    fromDb = true
  }
  if (!fromDb) for (let i = 0; i < monthIds.length; i += 300) {
    const { data } = await readAll((from, to) => supabase.from('ff_containers').select('size_type').in('ff_shipment_id', monthIds.slice(i, i + 300)).order('id').range(from, to))
    for (const c of (data as { size_type: string | null }[] | null) ?? []) {
      const sz = (String(c.size_type ?? '').match(/\d{2}/) ?? [''])[0]
      if (sz === '20') n20++
      else if (sz === '40' || sz === '45') n40++
    }
  }
  return { bookings, steps, docsIncomplete, teu: { teu: n20 + 2 * n40, n20, n40 } }
}

/** 176: the Warnings tile opens the Warnings list from the top bar, the same list it counts from. */
function WarningsTile({ n }: { n: number | undefined }) {
  return (
    <button type="button" className="block w-full text-left" onClick={() => window.dispatchEvent(new Event(OPEN_WARNINGS))} aria-label="Open the warnings list">
      <Stat label="Warnings" value={n} note="Things to fix. Opens the warnings list" tone={n ? 'warn' : undefined} />
    </button>
  )
}

/** 176 + staff sweep 12 Dec: the same count as the Warnings icon (the whole list it opens), published by RksWarnings. */
function useWarnings(): number | undefined {
  return useWarningsCount()
}

export interface Fx { today: string; usd_updated: boolean; items: { currency: string; rate: number; rate_date: string }[] }
/** The USD rate tile: the last rate with its date, in amber when it is not today's (section 10). The database answers only to people allowed to see it. */
export function useFx(again = 0): Fx | null | undefined {
  const [fx, setFx] = useState<Fx | null | undefined>(undefined)
  useEffect(() => { void Promise.resolve(supabase.rpc('home_fx_rate')).then(({ data, error }) => setFx(error ? null : (data as Fx | null)), () => setFx(null)) }, [again])
  return fx
}
export function RateTile({ fx, rks, onSaved }: { fx: Fx | null | undefined; rks?: boolean; onSaved?: () => void }) {
  if (fx === null) return null
  const u = fx?.items.find((i) => i.currency === 'USD')
  const fresh = !!u && u.rate_date === fx?.today
  // Final decisions (Home): when today's USD rate is missing the tile offers "Enter rate", to everyone, not only Admin (SQL 1101)
  if (rks && fx && !fresh) return (
    <div className="ops-card ops-stat" data-testid="rate-tile">
      {/* RKS motion 31: a small red dot with a soft pulse while today's rate is missing (the only looping animation) */}
      <div className="ops-stat-label flex items-center gap-1.5"><span className="m-pulse inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: 'var(--danger, var(--er))' }} aria-hidden="true" />USD rate</div>
      <div className="ops-stat-num ops-warn"><CountUp value={u ? `₹${Number(u.rate).toFixed(2)}` : 'Not entered'} /></div>
      <div className="ops-cap mt-1">{u ? `Last rate, ${fmtDay(u.rate_date)}. Today's is missing.` : 'No rate entered yet'}</div>
      <div className="mt-2"><EnterRateButton onSaved={onSaved} /></div>
    </div>
  )
  return (
    <Stat label="USD rate" tone={fx && !fresh ? 'warn' : undefined} to={rks ? '/accounts?tab=fx' : '/accounts'}
      value={fx === undefined ? undefined : u ? `₹${Number(u.rate).toFixed(2)}` : 'Not entered'}
      note={fx === undefined ? '' : u ? (fresh ? `Today, ${fmtDay(u.rate_date)}` : `Last rate, ${fmtDay(u.rate_date)}. Today's is not entered yet.`) : 'No rate entered yet'} />
  )
}

export function TeuRing({ teu, one }: { teu: Base['teu'] | undefined; one?: boolean }) {
  // Final decisions (Home): TEU this month stays one figure for RKS, with no split line
  if (one) return <Stat label="TEU this month" value={teu ? teu.teu : undefined} note="20' counts 1, 40' and 45' count 2" />
  const r = 26, c = 2 * Math.PI * r
  const share40 = teu && teu.teu ? (teu.n40 * 2) / teu.teu : 0
  return (
    <div className="ops-card ops-stat flex items-center gap-3">
      {!teu ? <Skel w={60} h={60} /> : (
        <svg width="64" height="64" viewBox="0 0 64 64" role="img" aria-label={`${teu.teu} TEU this month`}>
          <circle cx="32" cy="32" r={r} fill="none" stroke="var(--row-line, var(--line))" strokeWidth="8" />
          {teu.teu > 0 && <circle cx="32" cy="32" r={r} fill="none" stroke="var(--accent, var(--acc))" strokeWidth="8" strokeDasharray={`${c * (1 - share40)} ${c}`} transform="rotate(-90 32 32)" />}
          {teu.teu > 0 && share40 > 0 && <circle cx="32" cy="32" r={r} fill="none" stroke="var(--info, var(--in))" strokeWidth="8" strokeDasharray={`${c * share40} ${c}`} strokeDashoffset={-c * (1 - share40)} transform="rotate(-90 32 32)" />}
          <text x="32" y="37" textAnchor="middle" style={{ fill: 'var(--text, var(--ink))', fontSize: 14, fontWeight: 600 }}>{teu.teu}</text>
        </svg>
      )}
      <div className="min-w-0">
        <div className="ops-stat-label">TEU this month</div>
        <div className="ops-cap mt-1">{teu ? `${teu.n20} × 20' · ${teu.n40} × 40'` : <Skel w={90} h={10} />}</div>
      </div>
    </div>
  )
}

/** Bookings by stage: live bookings per status chip. */
export function ByStage({ bookings, rks }: { bookings: OpsBooking[] | undefined; rks?: boolean }) {
  const nav = useNavigate()
  const order: { kind: ChipKind; label: string }[] = [
    { kind: 'booked', label: 'Booked' }, { kind: 'transit', label: 'On board' }, { kind: 'arrived', label: 'Arrived' },
    { kind: 'customs', label: 'At customs' }, { kind: 'delivered', label: 'Delivered' }, { kind: 'hold', label: 'On hold' },
  ]
  const counts = useMemo(() => {
    const m = new Map<ChipKind, number>()
    for (const b of bookings ?? []) if (isLive(b) || b.onHold) { const k = chipOf(b).kind; m.set(k, (m.get(k) ?? 0) + 1) }
    return m
  }, [bookings])
  const max = Math.max(1, ...counts.values())
  return (
    <Card title="Bookings by stage">
      <div className="space-y-2.5 px-4 py-3">
        {order.map((o) => (
          <button key={o.kind} type="button" className="flex w-full items-center gap-3 text-left" onClick={() => nav(o.kind === 'hold' ? '/freight?view=hold' : rks ? `/freight?view=all&stage=${o.kind}` : '/freight?view=all')}>
            <span className="w-24 shrink-0"><Chip kind={o.kind}>{o.label}</Chip></span>
            <span className="ops-bar-track flex-1">{bookings && <span className="ops-bar-fill m-scale-x block" style={{ width: `${((counts.get(o.kind) ?? 0) / max) * 100}%` }} />}</span>
            <span className="w-10 text-right mono">{bookings ? counts.get(o.kind) ?? 0 : <Skel w={20} />}</span>
          </button>
        ))}
      </div>
    </Card>
  )
}

interface AttentionRow { key: string; title: string; line: string; tone: 'danger' | 'warn'; to: string }
function Attention({ rows }: { rows: AttentionRow[] | undefined }) {
  const nav = useNavigate()
  return (
    <Card title="Needs your attention" right={rows ? <span className="ops-cap">{plural(rows.length, 'item')}</span> : undefined}>
      {!rows ? <div className="space-y-3 p-4"><Skel h={28} /><Skel h={28} /><Skel h={28} /></div>
        : rows.length === 0 ? <p className="ops-muted px-4 py-8 text-center">Nothing needs you right now.</p>
          : rows.map((a) => (
            <button key={a.key} type="button" onClick={() => nav(a.to)} className="ops-row w-full text-left">
              <span className={`h-2 w-2 shrink-0 rounded-full`} style={{ background: a.tone === 'danger' ? 'var(--danger, var(--er))' : 'var(--warning, var(--wa))' }} />
              <span className="min-w-0 flex-1"><span className="block font-medium">{a.title}</span><span className="ops-cap block truncate">{a.line}</span></span>
              <span className="ops-link text-[12px]">Open</span>
            </button>
          ))}
    </Card>
  )
}

/** Final decisions (Home): the space of "Needs your attention" shows the bookings arriving in the next 7 days (booking, POD, ETA). */
function Arriving({ bookings }: { bookings: OpsBooking[] | undefined }) {
  const nav = useNavigate()
  const today = todayIso(), end = addDays(today, 7)
  const rows = bookings ? bookings.filter((b) => isLive(b) && !!isoDay(b.eta) && isoDay(b.eta)! >= today && isoDay(b.eta)! <= end)
    .sort((a, b) => String(isoDay(a.eta)).localeCompare(String(isoDay(b.eta)))) : undefined
  return (
    <Card title="Arriving in the next 7 days" right={rows ? <span className="ops-cap">{plural(rows.length, 'booking')}</span> : undefined}>
      {!rows ? <div className="space-y-3 p-4"><Skel h={24} /><Skel h={24} /><Skel h={24} /></div>
        : rows.length === 0 ? <p className="ops-muted px-4 py-8 text-center">Nothing arrives in the next 7 days.</p>
          : <div data-testid="arriving-7">
            <div className="ops-row ops-cap"><span className="w-32 shrink-0">Booking</span><span className="min-w-0 flex-1">POD</span><span className="w-24 text-right">ETA</span></div>
            {rows.slice(0, 12).map((b) => (
              <button key={b.id} type="button" className="ops-row w-full text-left" onClick={() => nav(`/freight/${b.id}`)}>
                <span className="mono w-32 shrink-0 font-medium">{b.ref}</span>
                <span className="min-w-0 flex-1 truncate">{b.pod || '—'}</span>
                <span className="w-24 whitespace-nowrap text-right">{fmtDay(b.eta, true)}</span>
              </button>
            ))}
            {rows.length > 12 && <button type="button" className="ops-row ops-link w-full text-left" onClick={() => nav('/freight?view=open')}>{plural(rows.length - 12, 'more booking')}: open the list</button>}
          </div>}
    </Card>
  )
}

/** Free days ending within 3 days: bookings with a container whose last free day is today to 3 days ahead, not yet returned. */
export const freeEnding = (rows: FreeRow[], today: string) => rows.filter((r) => !r.returned && r.ends && r.ends >= today && r.ends <= addDays(today, 3))

/** Export bookings whose SI cut-off is within 2 days (or passed) and whose SI step is not ticked. Empty when the column is not there. */
async function noSiBeforeCutoff(live: OpsBooking[], steps: Step[]): Promise<OpsBooking[]> {
  const ex = live.filter((b) => b.type === 'Export')
  if (!ex.length) return []
  const { data, error } = await supabase.from('ff_shipments').select('id, planned_si_cutoff').in('id', ex.map((b) => b.id).slice(0, 1000)).not('planned_si_cutoff', 'is', null)
  if (error || !data) return []
  const lim = addDays(todayIso(), 2)
  const near = (data as { id: string; planned_si_cutoff: string }[]).filter((r) => (isoDay(r.planned_si_cutoff) ?? '9999') <= lim)
  if (!near.length) return []
  const siIds = new Set(steps.filter((s) => s.direction === 'Export' && (s.code === 'exp_si' || /\bSI\b/.test(s.name))).map((s) => s.id))
  const ticks = await loadTicks(near.map((r) => r.id))
  const hit = new Set(near.filter((r) => ![...(ticks.get(r.id)?.keys() ?? [])].some((id) => siIds.has(id))).map((r) => r.id))
  return ex.filter((b) => hit.has(b.id))
}

/** ETA moved: open "Vessel delayed" or "Rolled" exceptions on live bookings. */
async function etaMoved(live: OpsBooking[]): Promise<OpsBooking[]> {
  const { data } = await readAll((from, to) => supabase.from('ff_exceptions').select('ff_shipment_id, kind').is('closed_at', null).in('kind', ['Vessel delayed', 'Rolled']).order('id').range(from, to))
  const ids = new Set(((data as { ff_shipment_id: string }[] | null) ?? []).map((r) => r.ff_shipment_id))
  return live.filter((b) => ids.has(b.id))
}

/* ── Admin ───────────────────────────────────────────────── */

export interface AdminMoney { overdueInr: number; overdueUsd: number; overdueN: number; unbilled: number; exposureUsd: number; exposureN: number; soaOpen: number; soa: { draft: number; reopened: number; settled: number } }

/** Admin only. Called from AdminHome, never from the staff layout. */
export async function loadAdminMoney(bookings: OpsBooking[], free: FreeRow[]): Promise<AdminMoney> {
  const today = todayIso()
  const [od, inv, soa] = await Promise.all([
    readAll((from, to) => supabase.from('invoices').select('id, due_date, created_at, currency, grand_total, total_inr').eq('doc_kind', 'Tax Invoice').is('paid_at', null).is('deleted_at', null).eq('is_test', false)
      .not('status', 'in', '("Cancelled","Void","Paid")').lt('due_date', today).order('id').range(from, to)),
    readAll((from, to) => supabase.from('invoices').select('ff_shipment_id').eq('doc_kind', 'Tax Invoice').is('deleted_at', null).not('ff_shipment_id', 'is', null).order('id').range(from, to)),
    readAll((from, to) => supabase.from('soa_months').select('status').order('id').range(from, to)),
  ])
  const rows = ((od.data as { due_date: string | null; created_at: string; currency: string | null; grand_total: number | null; total_inr: number | null }[] | null) ?? [])
    .filter((r) => !!r.due_date && r.due_date < today && (isoDay(r.created_at) ?? today) < today)
  const overdueInr = rows.filter((r) => (r.currency || 'INR') === 'INR').reduce((a, r) => a + Number(r.total_inr ?? r.grand_total ?? 0), 0)
  const overdueUsd = rows.filter((r) => r.currency === 'USD').reduce((a, r) => a + Number(r.grand_total ?? 0), 0)
  const billed = new Set(((inv.data as { ff_shipment_id: string }[] | null) ?? []).map((r) => r.ff_shipment_id))
  // unbilled: the shipment has moved (sailed, arrived, delivered or closed) and has no tax invoice yet
  const unbilled = bookings.filter((b) => !b.cancelled && ['transit', 'arrived', 'customs', 'delivered'].includes(chipOf({ ...b, onHold: false }).kind) && !billed.has(b.id)).length
  const over = free.filter((r) => !r.returned && r.over > 0)
  const exposureUsd = over.filter((r) => (r.currency ?? 'USD') === 'USD').reduce((a, r) => a + (r.exposure ?? 0), 0)
  const st = ((soa.data as { status: string }[] | null) ?? []).map((r) => r.status)
  const soaCounts = { draft: st.filter((x) => x === 'Draft').length, reopened: st.filter((x) => x === 'Reopened').length, settled: st.filter((x) => x === 'Settled').length }
  return { overdueInr, overdueUsd, overdueN: rows.length, unbilled, exposureUsd, exposureN: over.length, soaOpen: soaCounts.draft + soaCounts.reopened, soa: soaCounts }
}

/** RKS (Ameya 20 Dec): what customers still owe on drafts and Tax Invoices, the same figure as Finance > Invoice payments > Outstanding payments.
 *  Card review (20 Dec): also the proformas still open, for their own card. ShippingDesk data only (Ameya: no Zoho outside Finance). */
export async function loadRksOutstanding(): Promise<{ inr: number; usd: number; n: number; customers: number; pf: { n: number; inr: number; usd: number } } | null> {
  const { data, error } = await supabase.rpc('rks_invoice_report', { p_include_test: false })
  if (error) return null
  const open = ((data as { balance: number; currency: string; party_id: string | null; party_name: string | null; doc: string | null }[] | null) ?? []).filter((r) => Number(r.balance) > 0.005)
  // rks_invoice_report names a proforma 'Draft' (a Tax Invoice is 'Tax Invoice'); 'Proforma' kept in case the report is renamed
  const pf = open.filter((r) => r.doc === 'Draft' || r.doc === 'Proforma')
  return {
    inr: open.filter((r) => (r.currency || 'INR') === 'INR').reduce((a, r) => a + Number(r.balance), 0),
    usd: open.filter((r) => r.currency === 'USD').reduce((a, r) => a + Number(r.balance), 0),
    n: open.length,
    customers: new Set(open.map((r) => r.party_id ?? r.party_name)).size,
    pf: {
      n: pf.length,
      inr: pf.filter((r) => (r.currency || 'INR') === 'INR').reduce((a, r) => a + Number(r.balance), 0),
      usd: pf.filter((r) => r.currency === 'USD').reduce((a, r) => a + Number(r.balance), 0),
    },
  }
}

/** Card review (20 Dec): payments recorded against invoices this month (ShippingDesk receipts, not Zoho). Admin only. */
export async function loadCollectedThisMonth(): Promise<{ inr: number; usd: number; n: number } | null> {
  const from = todayIso().slice(0, 7) + '-01'
  const { data, error } = await readAll((f, t) => supabase.from('invoice_receipts').select('amount, currency').is('voided_at', null).not('is_test', 'is', true).gte('received_on', from).order('id').range(f, t))
  if (error) return null
  const rows = (data as { amount: number | null; currency: string | null }[] | null) ?? []
  return {
    inr: rows.filter((r) => (r.currency || 'INR') === 'INR').reduce((a, r) => a + Number(r.amount ?? 0), 0),
    usd: rows.filter((r) => r.currency === 'USD').reduce((a, r) => a + Number(r.amount ?? 0), 0),
    n: rows.length,
  }
}

function AdminHome() {
  const nav = useNavigate()
  const rks = useRksLook() // KR1 (PM answer 2): Kinetic opens on the RKS Home too, with its NVOCC section below
  const [fxTick, setFxTick] = useState(0)
  const user = useCurrentUser()
  const [base, setBase] = useState<Base | undefined>(undefined)
  const [free, setFree] = useState<FreeRow[] | undefined>(undefined)
  const [transit, setTransit] = useState<number | undefined>(undefined)
  const [approvals, setApprovals] = useState<number | undefined>(undefined)
  const [money, setMoney] = useState<AdminMoney | undefined>(undefined)
  const [attention, setAttention] = useState<AttentionRow[] | undefined>(undefined)
  const [err, setErr] = useState('')
  const warnings = useWarnings()
  const fx = useFx(fxTick)
  // RKS change 11 (19 Dec, SQL 1590): BL pending count card, RKS only (Kinetic builds its own)
  const rksCo = useCompanyKind() === 'rks'
  const [bl, setBl] = useState<{ n: number; red: number } | null | undefined>(undefined)
  useEffect(() => {
    if (!rksCo) return
    let live = true
    void loadBlPending().then((r) => { if (live) setBl(r.error ? null : { n: r.rows.length, red: r.rows.filter((x) => x.red).length }) })
    return () => { live = false }
  }, [rksCo])
  const [owed, setOwed] = useState<Awaited<ReturnType<typeof loadRksOutstanding>> | undefined>(undefined)
  const [collected, setCollected] = useState<Awaited<ReturnType<typeof loadCollectedThisMonth>> | undefined>(undefined)
  useEffect(() => {
    if (!rksCo) return
    let live = true
    void loadRksOutstanding().then((r) => { if (live) setOwed(r) })
    void loadCollectedThisMonth().then((r) => { if (live) setCollected(r) })
    return () => { live = false }
  }, [rksCo])

  useEffect(() => {
    if (fx === undefined) return // wait for the rate first, so the page loads once
    let live = true
    void (async () => {
      try {
        const [b, f, t, a] = await Promise.all([
          loadBase(), loadFreeDays(true),
          Promise.resolve(supabase.rpc('rks_in_transit')).then(({ data }) => ((data as unknown[]) ?? []).length, () => 0),
          Promise.resolve(supabase.from('approvals').select('id', { count: 'exact', head: true }).eq('status', 'Pending')).then(({ count }) => count ?? 0),
        ])
        if (!live) return
        const m = await loadAdminMoney(b.bookings, f.rows)
        const liveB = b.bookings.filter(isLive)
        const [si, moved] = await Promise.all([noSiBeforeCutoff(liveB, b.steps), etaMoved(liveB)])
        if (!live) return
        const today = todayIso()
        const ending = freeEnding(f.rows, today)
        const same = liveB.filter((x) => x.pol && x.pod && x.pol.trim().toLowerCase() === x.pod.trim().toLowerCase())
        const rows: AttentionRow[] = []
        if (same.length) rows.push({ key: 'same', title: 'Port of loading equals port of discharge', line: `${same.slice(0, 4).map((x) => x.ref).join(', ')}${same.length > 4 ? ` and ${same.length - 4} more` : ''}`, tone: 'danger', to: '/freight?view=all' })
        if (ending.length) rows.push({ key: 'free', title: 'Free days ending', line: `${plural(ending.length, 'container')} within 3 days`, tone: 'warn', to: '/detention?max=3' })
        if (moved.length) rows.push({ key: 'eta', title: 'ETA moved', line: `${plural(moved.length, 'booking')}: vessel delayed or rolled`, tone: 'warn', to: '/freight?view=risk' })
        if (si.length) rows.push({ key: 'si', title: 'No SI before cut-off', line: `${si.slice(0, 4).map((x) => x.ref).join(', ')}${si.length > 4 ? ` and ${si.length - 4} more` : ''}`, tone: 'danger', to: '/freight?view=risk' })
        if (fx && !fx.usd_updated) rows.push({ key: 'fx', title: 'USD rate not entered', line: "Today's exchange rate is missing", tone: 'warn', to: '/accounts' })
        // all numbers arrive together, then draw once
        setBase(b); setFree(f.rows); setTransit(t); setApprovals(a); setMoney(m); setAttention(rows)
      } catch (e) { if (live) setErr(e instanceof Error ? e.message : String(e)) }
    })()
    return () => { live = false }
  }, [fx === undefined]) // eslint-disable-line react-hooks/exhaustive-deps

  const ready = !!base && !!money
  const liveB = base?.bookings.filter(isLive)
  const ending = free ? freeEnding(free, todayIso()) : undefined
  const first = firstName(user?.name)
  // Final decisions (Home): containers still in the CFS after their free days ran out (the count, not the money)
  const underDetention = free ? free.filter((r) => !r.returned && r.over > 0).length : undefined

  if (rks && rksCo) {
    // Card review (Ameya 20 Dec): the cards that matter, each opening the list behind it, ShippingDesk data only (no Zoho outside Finance).
    // Free days ending and containers under detention are one card; close requests and the USD rate show only when they need someone.
    const fxU = fx?.items.find((i) => i.currency === 'USD')
    const fxMissing = !!fx && !(fxU && fxU.rate_date === fx.today)
    const endingBookings = ending ? new Set(ending.map((r) => r.ffId)).size : 0
    const needs = (ready && !!approvals) || (ready && fxMissing)
    return (
      <OpsPage title={`${greeting()}${first ? `, ${first}` : ''}`} sub={todayLong()}
        actions={<>
          {/* 19 Dec (his ask): Add enquiry beside New booking, RKS Admin home only (Enquiries are Admin only); opens the same form */}
          <button type="button" className="ops-btn" onClick={() => nav('/enquiries?new=1')} data-testid="home-add-enquiry">Add enquiry</button>
          <button type="button" className="ops-btn ops-btn-primary" onClick={() => nav('/freight?new=1')}>New booking</button>
        </>}>
        {err && <p className="ops-err">{err}</p>}
        <InHero><div className="rks-hero-kpis m-stagger grid grid-cols-2 gap-3 xl:grid-cols-4" style={STAGGER} data-testid="home-ops-cards">
          <Stat label="Open bookings" value={ready ? liveB!.length : undefined} note={ready ? `${base!.bookings.filter((b) => (isoDay(b.created) ?? '').startsWith(todayIso().slice(0, 7))).length} made this month` : ''} to={'/freight?view=open'} />
          <Stat label="On board" value={ready ? transit : undefined} note="Sailed, not yet discharged" to={'/freight?view=all&stage=transit'} />
          <Stat label="Free days" value={ready ? endingBookings : undefined} tone={ready && underDetention ? 'danger' : ready && ending!.length ? 'warn' : undefined}
            note={ready ? `${endingBookings === 1 ? 'booking' : 'bookings'} ending in 3 days · ${plural(underDetention ?? 0, 'container')} in detention` : ''} to={underDetention ? '/detention?view=over' : '/detention?max=3'} />
          <Stat label="BL pending" value={bl === undefined ? undefined : bl === null ? '—' : bl.n}
            tone={bl && bl.red ? 'danger' : bl && bl.n ? 'warn' : undefined}
            note={bl === null ? 'Could not load' : bl ? (bl.red ? `${bl.red} red · not surrendered, released or handed in` : 'Not surrendered, released or handed in') : ''} to={'/freight?view=bl'} />
        </div></InHero>

        <section>
          <div className="mb-2 flex items-center gap-2"><h2 className="ops-h2">Money</h2><AdminOnly /></div>
          <div className="m-stagger grid grid-cols-2 gap-3 xl:grid-cols-4" style={STAGGER} data-testid="home-money-cards">
            {/* Ameya (20 Dec): Outstanding payments, the same total as that report, and opens it */}
            <Stat label="Outstanding payments" value={owed === undefined ? undefined : owed === null ? '—' : inr(owed.inr)} tone={owed && owed.n ? 'danger' : undefined}
              note={owed === null ? 'Could not load' : owed ? `${plural(owed.n, 'invoice')} · ${plural(owed.customers, 'customer')}${owed.usd ? ` · ${usd(owed.usd)}` : ''}` : ''} to={'/finance/invoice-payments?iview=outstanding'} />
            <Stat label="Proformas not invoiced" value={owed === undefined ? undefined : owed === null ? '—' : owed.pf.n} tone={owed && owed.pf.n ? 'warn' : undefined}
              note={owed === null ? 'Could not load' : owed ? (owed.pf.n ? `${inr(owed.pf.inr)}${owed.pf.usd ? ` · ${usd(owed.pf.usd)}` : ''} still open on proformas` : 'Every proforma is settled') : ''} to={'/accounts?type=Proforma'} />
            <Stat label="Collected this month" value={collected === undefined ? undefined : collected === null ? '—' : inr(collected.inr)} tone={collected && collected.n ? 'accent' : undefined}
              note={collected === null ? 'Could not load' : collected ? `${plural(collected.n, 'payment')} recorded${collected.usd ? ` · ${usd(collected.usd)}` : ''}` : ''} to={'/finance/invoice-payments?iview=received'} />
            <Stat label="Unbilled shipments" value={ready ? money!.unbilled : undefined} tone={ready && money!.unbilled ? 'warn' : undefined} note="Moving or delivered, no tax invoice" to={'/accounts?tile=unbilled'} />
          </div>
        </section>

        <div className="m-stagger grid grid-cols-1 gap-3 xl:grid-cols-[1.4fr_1fr]" style={STAGGER}>
          <Arriving bookings={ready ? base!.bookings : undefined} />
          <ByStage bookings={ready ? base!.bookings : undefined} rks />
        </div>

        <div className="m-stagger grid grid-cols-2 gap-3 xl:grid-cols-4" style={STAGGER}>
          <Stat label="Documents pending" value={ready ? base!.docsIncomplete.size : undefined} note="Checklist incomplete" tone={ready && base!.docsIncomplete.size ? 'warn' : undefined} to={'/freight?view=docs'} />
          <ReleaseHoldTile />
          {needs && ready && !!approvals && (
            <Stat label="Close requests" value={approvals} tone="accent" note="Waiting for your decision. Opens the bell" onClick={() => window.dispatchEvent(new Event(OPEN_BELL_APPROVALS))} />
          )}
          {ready && fxMissing && <RateTile fx={fx} rks onSaved={() => setFxTick((n) => n + 1)} />}
        </div>
      </OpsPage>
    )
  }

  if (rks) return (
    <OpsPage title={`${greeting()}${first ? `, ${first}` : ''}`} sub={todayLong()}
      actions={<>
        {/* 19 Dec (his ask): Add enquiry beside New booking, RKS Admin home only (Enquiries are Admin only); opens the same form */}
        <button type="button" className="ops-btn" onClick={() => nav('/enquiries?new=1')} data-testid="home-add-enquiry">Add enquiry</button>
        <button type="button" className="ops-btn ops-btn-primary" onClick={() => nav('/freight?new=1')}>New booking</button>
      </>}>
      {err && <p className="ops-err">{err}</p>}
      <InHero><div className="rks-hero-kpis m-stagger grid grid-cols-2 gap-3 xl:grid-cols-4" style={STAGGER}>
        <Stat label="Open bookings" value={ready ? liveB!.length : undefined} note={ready ? `${base!.bookings.filter((b) => (isoDay(b.created) ?? '').startsWith(todayIso().slice(0, 7))).length} made this month` : ''} to={'/freight?view=open'} />
        <Stat label="On board" value={ready ? transit : undefined} note="Sailed, not yet discharged" to={'/freight?view=all&stage=transit'} />
        <Stat label="Free days ending" value={ready ? new Set(ending!.map((r) => r.ffId)).size : undefined} tone={ready && ending!.length ? 'warn' : undefined} note={ready ? `${plural(ending!.length, 'container')} within 3 days` : ''} to={'/detention?max=3'} />
        <button type="button" className="block w-full text-left" onClick={() => window.dispatchEvent(new Event(OPEN_BELL_APPROVALS))} aria-label="Open the close requests in the bell">
          <Stat label="Close requests" value={ready ? approvals : undefined} tone={ready && approvals ? 'accent' : undefined} note="Waiting for your decision" />
        </button>
      </div></InHero>

      <section>
        <div className="mb-2 flex items-center gap-2"><h2 className="ops-h2">Money at risk</h2><AdminOnly /></div>
        <div className="m-stagger grid grid-cols-2 gap-3 xl:grid-cols-4" style={STAGGER}>
          {/* Ameya (20 Dec): on RKS this card is Outstanding payments, the same total as that report, and opens it */}
          {rksCo ? (
            <Stat label="Outstanding payments" value={owed === undefined ? undefined : owed === null ? '—' : inr(owed.inr)} tone={owed && owed.n ? 'danger' : undefined}
              note={owed === null ? 'Could not load' : owed ? `${plural(owed.n, 'invoice')} · ${plural(owed.customers, 'customer')}${owed.usd ? ` · ${usd(owed.usd)}` : ''}` : ''} to={'/finance/invoice-payments?iview=outstanding'} />
          ) : (
            <Stat label="Overdue receivables" value={ready ? inr(money!.overdueInr) : undefined} tone={ready && money!.overdueN ? 'danger' : undefined}
              note={ready ? `${plural(money!.overdueN, 'invoice')}${money!.overdueUsd ? ` · ${usd(money!.overdueUsd)}` : ''}` : ''} to={'/accounts?tab=ageing'} />
          )}
          <Stat label="Unbilled shipments" value={ready ? money!.unbilled : undefined} tone={ready && money!.unbilled ? 'warn' : undefined} note="Moving or delivered, no tax invoice" to={'/accounts'} />
          <Stat label="Containers under detention" value={ready ? underDetention : undefined} tone={ready && underDetention ? 'danger' : undefined} note="Still in the CFS after free days ran out" to={'/detention?view=over'} />
          <Stat label="Agent SOA open" value={ready ? money!.soaOpen : undefined} note="Draft or reopened months" to={'/soa'} />
        </div>
      </section>

      <div className="m-stagger grid grid-cols-1 gap-3 xl:grid-cols-[1.4fr_1fr]" style={STAGGER}>
        <Arriving bookings={ready ? base!.bookings : undefined} />
        <ByStage bookings={ready ? base!.bookings : undefined} rks />
      </div>

      <div className={`m-stagger grid grid-cols-2 gap-3 ${rksCo ? 'xl:grid-cols-5' : 'xl:grid-cols-3'}`} style={STAGGER}>
        <Stat label="Documents pending" value={ready ? base!.docsIncomplete.size : undefined} note="Checklist incomplete" tone={ready && base!.docsIncomplete.size ? 'warn' : undefined} to={'/freight?view=docs'} />
        {rksCo && (
          <Stat label="BL pending" value={bl === undefined ? undefined : bl === null ? '—' : bl.n}
            tone={bl && bl.red ? 'danger' : bl && bl.n ? 'warn' : undefined}
            note={bl === null ? 'Could not load' : bl ? (bl.red ? `${bl.red} red · not surrendered, released or handed in` : 'Not surrendered, released or handed in') : ''} to={'/freight?view=bl'} />
        )}
        {rksCo && <ReleaseHoldTile />}
        <RateTile fx={ready ? fx : undefined} rks onSaved={() => setFxTick((n) => n + 1)} />
        <TeuRing teu={ready ? base!.teu : undefined} one />
      </div>
    </OpsPage>
  )

  return (
    <OpsPage title={`${greeting()}${first ? `, ${first}` : ''}`} sub={`${todayLong()} · Admin view`}
      actions={<button type="button" className="ops-btn ops-btn-primary" onClick={() => nav('/freight?new=1')}>New booking</button>}>
      {err && <p className="ops-err">{err}</p>}
      <div className="m-stagger grid grid-cols-2 gap-3 xl:grid-cols-4" style={STAGGER}>
        <Stat label="Open bookings" value={ready ? liveB!.length : undefined} note={ready ? `${base!.bookings.filter((b) => (isoDay(b.created) ?? '').startsWith(todayIso().slice(0, 7))).length} made this month` : ''} to={'/freight?view=all'} />
        <Stat label="On board" value={ready ? transit : undefined} note="Sailed, not yet discharged" to={'/tracker?view=live'} />
        <Stat label="Free days ending" value={ready ? new Set(ending!.map((r) => r.ffId)).size : undefined} tone={ready && ending!.length ? 'warn' : undefined} note={ready ? `${plural(ending!.length, 'container')} within 3 days` : ''} to={'/detention?max=3'} />
        <Stat label="Approvals" value={ready ? approvals : undefined} tone={ready && approvals ? 'accent' : undefined} note="Waiting for your decision" to={'/approvals'} />
      </div>

      <section>
        <div className="mb-2 flex items-center gap-2"><h2 className="ops-h2">Money at risk</h2><AdminOnly /></div>
        <div className="m-stagger grid grid-cols-2 gap-3 xl:grid-cols-4" style={STAGGER}>
          <Stat label="Overdue receivables" value={ready ? inr(money!.overdueInr) : undefined} tone={ready && money!.overdueN ? 'danger' : undefined}
            note={ready ? `${plural(money!.overdueN, 'invoice')}${money!.overdueUsd ? ` · ${usd(money!.overdueUsd)}` : ''}` : ''} to={'/accounts'} />
          <Stat label="Unbilled shipments" value={ready ? money!.unbilled : undefined} tone={ready && money!.unbilled ? 'warn' : undefined} note="Moving or delivered, no tax invoice" to={'/accounts'} />
          <Stat label="Detention exposure" value={ready ? usd(money!.exposureUsd) : undefined} tone={ready && money!.exposureUsd ? 'danger' : undefined} note={ready ? `${plural(money!.exposureN, 'container')} past free days` : ''} to={'/detention'} />
          <Stat label="Agent SOA open" value={ready ? money!.soaOpen : undefined} note="Draft or reopened months" to={'/soa'} />
        </div>
      </section>

      <div className="m-stagger grid grid-cols-1 gap-3 xl:grid-cols-[1.4fr_1fr]" style={STAGGER}>
        <Attention rows={ready ? attention : undefined} />
        <div className="space-y-3">
          <Card title="SOA status" right={<AdminOnly />}>
            {!ready ? <div className="p-4"><Skel h={40} /></div> : (
              <div className="keep-grid grid grid-cols-3 gap-2 px-4 py-3 text-center">
                <button type="button" onClick={() => nav('/soa')}><div className="ops-stat-num"><CountUp value={money!.soa.draft} /></div><div className="ops-cap">Draft</div></button>
                <button type="button" onClick={() => nav('/soa')}><div className="ops-stat-num ops-warn"><CountUp value={money!.soa.reopened} /></div><div className="ops-cap">Reopened</div></button>
                <button type="button" onClick={() => nav('/soa')}><div className="ops-stat-num ops-success"><CountUp value={money!.soa.settled} /></div><div className="ops-cap">Settled</div></button>
              </div>
            )}
          </Card>
          {/* 1510 (change 5): parties an Admin allowed past the KYC block (30 days each); hidden while the block is off and the list is empty */}
          <KycOverridesCard />
          <ByStage bookings={ready ? base!.bookings : undefined} />
        </div>
      </div>

      <div className="m-stagger grid grid-cols-2 gap-3 xl:grid-cols-4" style={STAGGER}>
        <Stat label="Documents pending" value={ready ? base!.docsIncomplete.size : undefined} note="Checklist incomplete" tone={ready && base!.docsIncomplete.size ? 'warn' : undefined} to={'/freight?view=docs'} />
        <WarningsTile n={ready ? warnings : undefined} />
        <RateTile fx={ready ? fx : undefined} />
        <TeuRing teu={ready ? base!.teu : undefined} />
      </div>
    </OpsPage>
  )
}

/* ── Staff ───────────────────────────────────────────────── */

type TodayItem = { item_key: string; band: 'overdue' | 'today' | 'week'; title: string; detail: string; n: number; link: string; not_today_n: number; due_at?: string | null }
/** The one-click action of a "My day" row, from the item kind. */
function actionOf(key: string): string {
  const k = key.split(':')[0]
  // staff sweep 12 Dec: a warning (ETD passed, "warnings to fix", today's exchange rate) only goes away when it is fixed, so My day opens it
  // instead of offering Mark done, which hid it for the day while the warnings list still showed it
  if (k === 'etd_passed' || k === 'warnings' || k === 'fx_today') return 'Open'
  if (/notice|mail|send|pre_alert|digest/.test(k)) return 'Send'
  if (/doc|upload|bl|si/.test(k)) return 'Upload'
  if (/arriv|plan|pickup|delivery|free/.test(k)) return 'Plan'
  if (/remind|chase|soa|approval/.test(k)) return 'Remind'
  return 'Mark done'
}

/**
 * `extra` (Kinetic only, 18 Dec): NVOCC steps that join the same list, so Kinetic staff get one "My day". null = still reading.
 * RKS passes nothing and the list is exactly as before.
 */
export function MyDay({ extra }: { extra?: MyDayExtraRow[] | null } = {}) {
  const nav = useNavigate()
  const [items, setItems] = useState<TodayItem[] | undefined>(undefined)
  const load = useCallback(() => { void Promise.resolve(supabase.rpc('rks_today_items')).then(({ data }) => setItems(Array.isArray(data) ? (data as TodayItem[]) : []), () => setItems([])) }, [])
  useEffect(() => { load() }, [load])
  // RKS motion 30: a cleared row slides out (200 ms) before the list closes up; at once outside RKS or under reduce motion
  const [leaving, setLeaving] = useState<Set<string>>(() => new Set())
  const done = async (it: TodayItem) => {
    if (motionOn()) {
      setLeaving((cur) => new Set(cur).add(it.item_key))
      await new Promise((r) => window.setTimeout(r, 200))
      setLeaving((cur) => { const n = new Set(cur); n.delete(it.item_key); return n })
    }
    setItems((cur) => (cur ?? []).filter((x) => x.item_key !== it.item_key))
    await supabase.rpc('rks_today_mark', { p_key: it.item_key, p_title: it.title + (it.detail ? ` ${it.detail}` : ''), p_link: it.link, p_action: 'done' })
    load()
  }
  // steps due today, in time order: overdue first, then today, each by its due time when the item has one
  const rows = (items ?? []).filter((i) => i.band !== 'week').sort((a, b) => (a.band === b.band ? String(a.due_at ?? '').localeCompare(String(b.due_at ?? '')) : a.band === 'overdue' ? -1 : 1))
  const more = extra ?? []
  const shownN = rows.length + more.length
  const waiting = !items || extra === null
  const rank = (b: string) => (b === 'overdue' ? 0 : b === 'today' ? 1 : 2)
  // Kinetic: the NVOCC steps sit with the same band (late, today, then the next ones), after the items of that band
  const merged: ({ kind: 'item'; it: TodayItem } | { kind: 'nv'; nv: MyDayExtraRow })[] = [
    ...rows.map((it) => ({ kind: 'item' as const, it, r: rank(it.band) })), ...more.map((nv) => ({ kind: 'nv' as const, nv, r: rank(nv.band) })),
  ].sort((a, b) => a.r - b.r)
  return (
    <Card title="My day" right={!waiting ? <span className="ops-cap">{plural(shownN, 'step')}</span> : undefined}>
      {waiting ? <div className="space-y-3 p-4"><Skel h={26} /><Skel h={26} /><Skel h={26} /></div>
        : shownN === 0 ? <p className="ops-muted px-4 py-8 text-center">Nothing due today.</p>
          : merged.map((m) => {
            if (m.kind === 'nv') {
              const nv = m.nv
              return (
                <div key={nv.key} className="ops-row">
                  <span className="mono ops-cap w-12 shrink-0">{nv.when}</span>
                  <span className="min-w-0 flex-1"><span className={`block font-medium ${nv.band === 'overdue' ? 'ops-danger' : ''}`}>{nv.title}</span>{nv.detail && <span className="ops-cap block truncate">{nv.detail}</span>}</span>
                  <button type="button" className="ops-btn ops-btn-sm ops-btn-primary" onClick={() => nav(nv.link)}>Open</button>
                </div>
              )
            }
            const it = m.it
            const act = actionOf(it.item_key)
            return (
              <div key={it.item_key} className={`ops-row ${leaving.has(it.item_key) ? 'm-out-l pointer-events-none' : ''}`}>
                <span className="mono ops-cap w-12 shrink-0">{it.due_at ? fmtTime(it.due_at) : it.band === 'overdue' ? 'Late' : 'Today'}</span>
                <span className="min-w-0 flex-1"><span className={`block font-medium ${it.band === 'overdue' ? 'ops-danger' : ''}`}>{it.title}</span>{it.detail && <span className="ops-cap block truncate">{it.detail}</span>}</span>
                {act === 'Mark done'
                  ? <button type="button" className="ops-btn ops-btn-sm" onClick={() => void done(it)}>Mark done</button>
                  : <button type="button" className="ops-btn ops-btn-sm ops-btn-primary" onClick={() => nav(it.link || '/home')}>{act}</button>}
              </div>
            )
          })}
    </Card>
  )
}

/**
 * SQL 2130 (Ameya, 19 Dec): "a card ... on how many release bls left to come/ shipment on hold by agent for shipments which have
 * arrived at pod, when we click on the card it should show the bookings". RKS only, Admin and staff Home, in the documents row.
 * Opens Bookings > Release BL / on hold. Counts only; no money.
 */
function ReleaseHoldTile() {
  const [c, setC] = useState<{ n: number; hold: number } | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    void loadReleaseHold().then((r) => { if (live) setC(r.error ? null : releaseHoldCounts(r.rows)) })
    return () => { live = false }
  }, [])
  return (
    <Stat label="Arrived, release BL pending" value={c === undefined ? undefined : c === null ? '—' : c.n}
      tone={c && c.hold ? 'danger' : c && c.n ? 'warn' : undefined}
      note={c === null ? 'Could not load' : c ? releaseHoldNote(c) : ''} to={'/freight?view=release'} />
  )
}

function StaffHome() {
  const nav = useNavigate()
  const rks = useRksLook() // KR1 (PM answer 2): Kinetic opens on the RKS Home too, with its NVOCC section below
  const rksCo = useCompanyKind() === 'rks' // SQL 2130: the Release BL / on hold card is RKS only
  const [fxTick, setFxTick] = useState(0)
  const fx = useFx(fxTick)
  const user = useCurrentUser()
  const access = useAccess()
  const [base, setBase] = useState<Base | undefined>(undefined)
  const [free, setFree] = useState<FreeRow[] | null | undefined>(undefined)
  const [requests, setRequests] = useState<number | undefined>(undefined)
  const [err, setErr] = useState('')
  const warnings = useWarnings()
  // card review (20 Dec): BL pending on the staff Home too (no money); hidden when the list cannot be read
  const [bl, setBl] = useState<{ n: number; red: number } | null | undefined>(undefined)
  useEffect(() => {
    if (!rksCo) return
    let live = true
    void loadBlPending().then((r) => { if (live) setBl(r.error ? null : { n: r.rows.length, red: r.rows.filter((x) => x.red).length }) })
    return () => { live = false }
  }, [rksCo])

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        // staff read the free-days list without any money column (0611); no invoice, SOA or profit query is sent from here
        const [b, f, r] = await Promise.all([
          loadBase(), loadFreeDays(false),
          user?.id ? Promise.resolve(supabase.from('approvals').select('id', { count: 'exact', head: true }).eq('status', 'Pending').eq('requested_by', user.id)).then(({ count, error }) => (error ? 0 : count ?? 0)) : Promise.resolve(0),
        ])
        if (!live) return
        setBase(b); setFree(f.error ? null : f.rows); setRequests(r)
      } catch (e) { if (live) setErr(e instanceof Error ? e.message : String(e)) }
    })()
    return () => { live = false }
  }, [user?.id])

  const ready = !!base && free !== undefined
  const me = { id: user?.id, name: user?.name }
  const mine = useMemo(() => (base?.bookings ?? []).filter((b) => isLive(b) && isMine(b, me)), [base, me.id, me.name]) // eslint-disable-line react-hooks/exhaustive-deps
  const today = todayIso()
  const ending = free ? freeEnding(free, today) : []
  const byVessel = useMemo(() => {
    const m = new Map<string, { vessel: string; eta: string | null; refs: OpsBooking[] }>()
    for (const b of mine) {
      if (!b.vessel) continue
      const k = `${b.vessel}|${b.voyage}`
      const g = m.get(k) ?? { vessel: vesselVoyage(b.vessel, b.voyage), eta: b.eta, refs: [] }
      g.refs.push(b)
      m.set(k, g)
    }
    return [...m.values()].sort((a, b) => String(isoDay(a.eta) ?? '9999').localeCompare(String(isoDay(b.eta) ?? '9999')))
  }, [mine])
  const recent = readRecent()
  const first = firstName(user?.name)
  const canBookings = access.any((k) => k === 'bookings.list.view' || k === 'kbookings.ff_list.view' || k === 'rb.shipment.view')
  const liveAll = (base?.bookings ?? []).filter(isLive)

  // Final decisions (Home, RKS): no "Staff view" on the date line, no Warnings tile (the top bar icon has the count), the rate tile with
  // "Enter rate" for everyone, TEU as one figure, and every tile opens its own list.
  if (rks) return (
    <OpsPage title={`${greeting()}${first ? `, ${first}` : ''}`} sub={todayLong()}
      actions={canBookings ? <button type="button" className="ops-btn ops-btn-primary" onClick={() => nav('/freight?new=1')}>New booking</button> : undefined}>
      {err && <p className="ops-err">{err}</p>}
      <InHero><div className="rks-hero-kpis m-stagger grid grid-cols-2 gap-3 xl:grid-cols-4" style={STAGGER}>
        <Stat label="Open bookings" value={ready ? liveAll.length : undefined} note="Every live booking" to={'/freight?view=open'} />
        <Stat label="Arriving in 7 days" value={ready ? liveAll.filter((b) => { const d = isoDay(b.eta); return !!d && d >= today && d <= addDays(today, 7) }).length : undefined} note="POD ETA in the next 7 days" to={'/freight?view=arriving'} />
        <Stat label="Free days ending" value={ready ? (free === null ? '—' : new Set(ending.map((r) => r.ffId)).size) : undefined} tone={ready && ending.length ? 'warn' : undefined}
          note={ready ? (free === null ? 'List not ready yet' : `${plural(ending.length, 'container')} within 3 days`) : ''} to={'/detention?max=3'} />
        <Stat label="My requests" value={ready ? requests : undefined} note="Close requests waiting for an Admin" to={'/my-requests'} />
      </div></InHero>

      <div className="m-stagger grid grid-cols-1 gap-3 xl:grid-cols-[1.4fr_1fr]" style={STAGGER}>
        <MyDay />
        <div className="space-y-3">
          <Arriving bookings={ready ? base!.bookings : undefined} />
          <Card title="Recently opened">
            {recent.length === 0 ? <p className="ops-muted px-4 py-6 text-center">Bookings you open show here.</p>
              : recent.slice(0, 6).map((r) => (
                <button key={r.id} type="button" className="ops-row w-full text-left" onClick={() => nav(`/freight/${r.id}`)}>
                  <span className="mono font-medium">{r.ref}</span><span className="ops-cap min-w-0 flex-1 truncate">{r.customer}</span>
                </button>
              ))}
          </Card>
        </div>
      </div>

      {/* card review (20 Dec): Documents pending and BL pending; TEU moved to Reports; the USD rate shows only when today's is missing */}
      <div className="m-stagger grid grid-cols-2 gap-3 xl:grid-cols-4" style={STAGGER}>
        <Stat label="Documents pending" value={ready ? base!.docsIncomplete.size : undefined} note="Checklist incomplete" tone={ready && base!.docsIncomplete.size ? 'warn' : undefined} to={'/freight?view=docs'} />
        {rksCo && <ReleaseHoldTile />}
        {rksCo && bl !== null && (
          <Stat label="BL pending" value={bl === undefined ? undefined : bl.n} tone={bl && bl.red ? 'danger' : bl && bl.n ? 'warn' : undefined}
            note={bl ? (bl.red ? `${bl.red} red · not surrendered, released or handed in` : 'Not surrendered, released or handed in') : ''} to={'/freight?view=bl'} />
        )}
        {(() => { const u = fx?.items.find((x) => x.currency === 'USD'); return fx && !(u && u.rate_date === fx.today) ? <RateTile fx={fx} rks onSaved={() => setFxTick((n) => n + 1)} /> : null })()}
      </div>
    </OpsPage>
  )

  return (
    <OpsPage title={`${greeting()}${first ? `, ${first}` : ''}`} sub={`${todayLong()} · Staff view`}
      actions={canBookings ? <button type="button" className="ops-btn ops-btn-primary" onClick={() => nav('/freight?new=1')}>New booking</button> : undefined}>
      {err && <p className="ops-err">{err}</p>}
      <div className="m-stagger grid grid-cols-2 gap-3 xl:grid-cols-4" style={STAGGER}>
        <Stat label="My open bookings" value={ready ? mine.length : undefined} note="Made or last moved by you" to={'/freight?view=mine'} />
        <Stat label="Arriving this week" value={ready ? mine.filter((b) => arrivingThisWeek(b, today)).length : undefined} note="Your imports with POD ETA this week (Monday to Sunday)" to={'/freight?view=arriving&mine=1'} />
        <Stat label="Free days ending" value={ready ? (free === null ? '—' : new Set(ending.map((r) => r.ffId)).size) : undefined} tone={ready && ending.length ? 'warn' : undefined}
          note={ready ? (free === null ? 'List not ready yet' : `${plural(ending.length, 'container')} within 3 days`) : ''} to={'/detention?max=3'} />
        {/* 176: the Approvals page opens only for people allowed to see it; for anyone else the tile is not a link that bounces back to Home */}
        <Stat label="My requests" value={ready ? requests : undefined} note="Waiting for an Admin" to={access.can('appr.page.view') ? '/approvals' : undefined} />
      </div>

      <div className="m-stagger grid grid-cols-1 gap-3 xl:grid-cols-[1.4fr_1fr]" style={STAGGER}>
        <MyDay />
        <div className="space-y-3">
          <Card title="Your bookings by vessel">
            {!ready ? <div className="space-y-3 p-4"><Skel h={24} /><Skel h={24} /></div>
              : byVessel.length === 0 ? <p className="ops-muted px-4 py-6 text-center">None of your bookings has a vessel yet.</p>
                : byVessel.slice(0, 8).map((g) => (
                  <div key={g.vessel} className="ops-row">
                    <span className="min-w-0 flex-1"><span className="block font-medium">{g.vessel}</span><span className="ops-cap block truncate mono">{g.refs.map((r) => r.ref).join(', ')}</span></span>
                    <span className="ops-cap whitespace-nowrap">ETA {fmtDay(g.eta, true)}</span>
                  </div>
                ))}
          </Card>
          <Card title="Recently opened">
            {recent.length === 0 ? <p className="ops-muted px-4 py-6 text-center">Bookings you open show here.</p>
              : recent.slice(0, 6).map((r) => (
                <button key={r.id} type="button" className="ops-row w-full text-left" onClick={() => nav(`/freight/${r.id}`)}>
                  <span className="mono font-medium">{r.ref}</span><span className="ops-cap min-w-0 flex-1 truncate">{r.customer}</span>
                </button>
              ))}
          </Card>
        </div>
      </div>

      <div className="m-stagger grid grid-cols-2 gap-3 xl:grid-cols-4" style={STAGGER}>
        <Stat label="Documents pending" value={ready ? mine.filter((b) => base!.docsIncomplete.has(b.id)).length : undefined} note="Your bookings, checklist incomplete" to={'/freight?view=docs&mine=1'} />
        <WarningsTile n={ready ? warnings : undefined} />
        <TeuRing teu={ready ? base!.teu : undefined} />
      </div>
    </OpsPage>
  )
}
