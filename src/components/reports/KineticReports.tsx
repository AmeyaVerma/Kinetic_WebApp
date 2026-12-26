import { useBackState } from '../../lib/backState'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ReportLayout } from './RksReports'
import { Select } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { useDataStore } from '../../store/useDataStore'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { fmtDate } from '../../lib/dates'
import { money } from '../../lib/invoiceCalc'
import { missedCutoffs } from '../../lib/cutoffs'
import { nvoccGp } from './reportData'
import type { Booking } from '../../lib/types'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { DateBox } from '../ui/DateInput'
import { profitTone } from '../../lib/profitTone'

/**
 * K12 (Kinetic): the reports Siddharth listed, all in the one report layout (filter card, four tiles, a chart, a table with Excel export).
 * Profit reports are Admin only (the charges table itself is Admin only in the database). Test bookings are left out unless the box is ticked.
 */
type Kind = 'volume' | 'profit' | 'blreg' | 'cutoffs' | 'dd' | 'payables' | 'soa' | 'space' | 'fleet' | 'reposition'
const KINDS: { key: Kind; label: string; admin?: boolean }[] = [
  { key: 'volume', label: 'Volume (bookings, containers, TEU)' },
  { key: 'profit', label: 'Profit per booking, container and TEU', admin: true },
  { key: 'blreg', label: 'BL register and BL drafts waiting' },
  { key: 'cutoffs', label: 'Cut-offs missed, rolled cargo, ETD slippage' },
  { key: 'space', label: 'Space with the lines: committed against booked' },
  { key: 'fleet', label: 'Fleet utilisation, idle days and leased boxes' },
  { key: 'reposition', label: 'Empty repositioning: empties against open bookings by port' },
  { key: 'dd', label: 'Detention and demurrage: exposure and recoveries' },
  { key: 'payables', label: 'Payables ageing', admin: true },
  { key: 'soa', label: 'SOA status and agents to settle', admin: true },
]
const DAY = 86_400_000

/** TEU of a booking: a 40 ft box counts 2, anything else 1. Container rows win; otherwise quantity times the booking's type. */
export function teuOf(b: Booking): { containers: number; teu: number } {
  const det = (b.containerDetails ?? []).filter((c) => (c.containerNo ?? '').trim() !== '' || (c.containerType ?? '').trim() !== '')
  const one = (t: string | null | undefined) => (/40|45/.test(t ?? '') ? 2 : 1)
  if (det.length > 0) return { containers: det.length, teu: det.reduce((a, c) => a + one(c.containerType || b.containerType), 0) }
  const q = b.containerQty ?? 0
  return { containers: q, teu: q * one(b.containerType) }
}

export function KineticReports() {
  const me = useCurrentUser()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const seesProfit = useIsAdminView()
  // 1240: profit is Admin only, also while an Admin previews someone
  const isAdmin = (viewAs ?? me?.role) === 'admin' && seesProfit
  const [kind, setKind] = useBackState<Kind>('kinetic-reports.kind', 'volume')
  const [showTest, setShowTest] = useBackState('kinetic-reports.showTest', false)
  const { bookings, charges, milestones, fetchBookings, fetchCharges } = useDataStore()
  useEffect(() => { void fetchBookings().then(() => fetchCharges()) /* charges are matched to bookings, so bookings come first */ }, [fetchBookings, fetchCharges])
  const base = useMemo(() => bookings.filter((b) => b.module === 'nvocc' && !b.demo && (showTest || !b.isTest)), [bookings, showTest])
  const options = KINDS.filter((k) => !k.admin || isAdmin)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-4">
        <label className="text-[11px] text-muted">Report
          <Select className="mt-1 w-96" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
            {options.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
          </Select>
        </label>
        {isAdmin && <label className="flex items-center gap-2 pb-2 text-xs text-muted"><input type="checkbox" className="accent-primary" checked={showTest} onChange={(e) => setShowTest(e.target.checked)} />Include test bookings</label>}
      </div>
      {kind === 'volume' && <VolumeReport base={base} />}
      {kind === 'profit' && isAdmin && <ProfitReport base={base} charges={charges} />}
      {kind === 'blreg' && <BlRegisterReport base={base} />}
      {kind === 'cutoffs' && <CutoffReport base={base} milestones={milestones} />}
      {kind === 'space' && <SpaceReport base={base} canEdit={['admin', 'staff', 'ops'].includes(String(viewAs ?? me?.role))} />}
      {kind === 'fleet' && <FleetUtilisationReport />}
      {kind === 'reposition' && <RepositionReport base={base} />}
      {kind === 'dd' && <DdReport base={base} />}
      {kind === 'payables' && isAdmin && <PayablesAgeingReport />}
      {kind === 'soa' && isAdmin && <SoaStatusReport />}
    </div>
  )
}

function useAgentNames() {
  const [names, setNames] = useState<Record<string, string>>({})
  useEffect(() => { void supabase.from('agents').select('id, name').then(({ data }) => setNames(Object.fromEntries(((data ?? []) as { id: string; name: string }[]).map((a) => [a.id, a.name])))) }, [])
  return names
}

const GROUPS = ['Lane', 'Customer', 'Shipping line', 'Agent', 'Month'] as const
type Group = (typeof GROUPS)[number]

function groupKey(b: Booking, g: Group, agents: Record<string, string>): string {
  if (g === 'Lane') return `${b.pol || '—'} → ${b.pod || '—'}`
  if (g === 'Customer') return b.bookingPartyName || '—'
  if (g === 'Shipping line') return b.shippingLine || '—'
  if (g === 'Agent') return agents[b.podAgentId ?? ''] || agents[b.destinationAgentId ?? ''] || agents[b.originAgentId ?? ''] || '—'
  return (b.bookingDate || b.etd || '').slice(0, 7) || '—'
}

function VolumeReport({ base }: { base: Booking[] }) {
  const [g, setG] = useState<Group>('Lane')
  const [dir, setDir] = useBackState('kinetic-reports.dir', '')
  const agents = useAgentNames()
  const rows = useMemo(() => {
    const m = new Map<string, { bookings: number; containers: number; teu: number }>()
    for (const b of base) {
      if (dir && b.direction !== dir) continue
      const k = groupKey(b, g, agents); const t = teuOf(b)
      const r = m.get(k) ?? { bookings: 0, containers: 0, teu: 0 }
      r.bookings += 1; r.containers += t.containers; r.teu += t.teu; m.set(k, r)
    }
    return [...m.entries()].sort((a, b) => b[1].teu - a[1].teu || b[1].bookings - a[1].bookings)
  }, [base, g, dir, agents])
  const tot = rows.reduce((a, [, r]) => ({ b: a.b + r.bookings, c: a.c + r.containers, t: a.t + r.teu }), { b: 0, c: 0, t: 0 })
  return (
    <ReportLayout title="Volume" hint="Bookings, containers and TEU (a 40 ft box counts 2). Pick how to group them."
      filters={<>
        <label className="text-[11px] text-muted">Group by<Select className="mt-1 w-44" value={g} onChange={(e) => setG(e.target.value as Group)}>{GROUPS.map((x) => <option key={x}>{x}</option>)}</Select></label>
        <label className="text-[11px] text-muted">Direction<Select className="mt-1 w-36" value={dir} onChange={(e) => setDir(e.target.value)}><option value="">Both</option><option>Export</option><option>Import</option></Select></label>
      </>}
      tiles={[{ label: 'Bookings', value: tot.b }, { label: 'Containers', value: tot.c }, { label: 'TEU', value: tot.t }, { label: g + ' groups', value: rows.length }]}
      chart={rows.slice(0, 8).map(([label, r]) => ({ label, value: r.teu }))}
      columns={[g, 'Bookings', 'Containers', 'TEU']} rows={rows.map(([k, r]) => [k, r.bookings, r.containers, r.teu])}
      exportName="kinetic-volume" empty="No bookings in this view." />
  )
}

function ProfitReport({ base, charges }: { base: Booking[]; charges: Parameters<typeof nvoccGp>[1] }) {
  const [g, setG] = useState<Group | 'Booking'>('Booking')
  const agents = useAgentNames()
  const byRef = useMemo(() => new Map(base.map((b) => [b.bookingRef, b])), [base])
  const gp = useMemo(() => nvoccGp(base, charges), [base, charges])
  const rows = useMemo(() => {
    const m = new Map<string, { cur: string; sell: number; buy: number; gp: number; containers: number; teu: number; seen: Set<string> }>()
    for (const r of gp) {
      const b = byRef.get(r.ref); if (!b) continue
      const k = g === 'Booking' ? r.ref : groupKey(b, g, agents)
      const key = `${k}|${r.currency}`
      const t = teuOf(b)
      const x = m.get(key) ?? { cur: r.currency, sell: 0, buy: 0, gp: 0, containers: 0, teu: 0, seen: new Set<string>() }
      x.sell += r.sell; x.buy += r.buy; x.gp += r.gp
      if (!x.seen.has(r.ref)) { x.seen.add(r.ref); x.containers += t.containers; x.teu += t.teu }
      m.set(key, x)
    }
    return [...m.entries()].map(([key, x]) => ({ k: key.split('|')[0], ...x })).sort((a, b) => b.gp - a.gp)
  }, [gp, byRef, g, agents])
  const usd = rows.filter((r) => r.cur === 'USD').reduce((a, r) => a + r.gp, 0)
  const inr = rows.filter((r) => r.cur === 'INR').reduce((a, r) => a + r.gp, 0)
  const per = (v: number, n: number) => (n > 0 ? money(v / n) : '—')
  return (
    <ReportLayout title="Profit (Admin only)" hint="Sell minus buy from the booking's charge lines, per booking, container and TEU. Each currency stays in its own row: no rate is invented."
      filters={<label className="text-[11px] text-muted">Group by<Select className="mt-1 w-44" value={g} onChange={(e) => setG(e.target.value as Group | 'Booking')}><option>Booking</option>{GROUPS.map((x) => <option key={x}>{x}</option>)}</Select></label>}
      tiles={[{ label: 'Rows', value: rows.length }, { label: 'Profit USD', value: money(usd), tone: profitTone(usd) }, { label: 'Profit INR', value: money(inr), tone: profitTone(inr) }, { label: 'TEU covered', value: rows.reduce((a, r) => a + r.teu, 0) }]}
      chart={rows.slice(0, 8).map((r) => ({ label: `${r.k} (${r.cur})`, value: Math.round(r.gp) }))}
      columns={[g, 'Currency', 'Sell', 'Buy', 'Profit', 'Containers', 'TEU', 'Profit / container', 'Profit / TEU']}
      rows={rows.map((r) => [r.k, r.cur, money(r.sell), money(r.buy), money(r.gp), r.containers, r.teu, per(r.gp, r.containers), per(r.gp, r.teu)])}
      cellClass={(i, j) => (j === 2 ? 'amt-sell' : j === 3 ? 'amt-buy' : j === 4 || (j === 7 && rows[i]?.containers) || (j === 8 && rows[i]?.teu) ? profitTone(rows[i]?.gp) : '')} profitChart
      exportName="kinetic-profit" empty="No booking has charge lines yet." />
  )
}

function BlRegisterReport({ base }: { base: Booking[] }) {
  const [rows, setRows] = useState<{ bl_number: string; booking_id: string | null; allocated_at: string; voided_at: string | null }[]>([])
  const [drafts, setDrafts] = useState<{ booking_id: string; status: string; lifecycle: string | null; created_at: string; bl_number: string | null }[]>([])
  const [show, setShow] = useBackState<'register' | 'drafts'>('kinetic-reports.show', 'register')
  useEffect(() => {
    void supabase.from('bl_number_register').select('bl_number, booking_id, allocated_at, voided_at').order('allocated_at', { ascending: false }).limit(2000).then(({ data }) => setRows((data ?? []) as never))
    void supabase.from('bls').select('booking_id, status, lifecycle, created_at, bl_number').eq('role', 'House').in('lifecycle', ['Draft', 'Edited', 'Awaiting approval']).limit(2000).then(({ data }) => setDrafts((data ?? []) as never))
  }, [])
  const ref = useMemo(() => new Map(base.map((b) => [b.id, b])), [base])
  const now = Date.now()
  const reg = rows.filter((r) => !r.booking_id || ref.has(r.booking_id))
  const dr = drafts.filter((d) => ref.has(d.booking_id)).map((d) => ({ ...d, age: Math.floor((now - new Date(d.created_at).getTime()) / DAY) })).sort((a, b) => b.age - a.age)
  const buckets = ['0-3 days', '4-7 days', '8-14 days', '15+ days']
  const bucketOf = (n: number) => (n <= 3 ? buckets[0] : n <= 7 ? buckets[1] : n <= 14 ? buckets[2] : buckets[3])
  const chart = buckets.map((b) => ({ label: b, value: dr.filter((d) => bucketOf(d.age) === b).length }))
  return (
    <ReportLayout title="BL register and drafts waiting" hint="Every BL number ever allocated (never reused), and BL drafts not yet issued with how long they have waited."
      filters={<label className="text-[11px] text-muted">Show<Select className="mt-1 w-56" value={show} onChange={(e) => setShow(e.target.value as 'register' | 'drafts')}><option value="register">BL register</option><option value="drafts">Drafts waiting (ageing)</option></Select></label>}
      tiles={[{ label: 'BL numbers allocated', value: rows.length }, { label: 'Voided', value: rows.filter((r) => r.voided_at).length }, { label: 'Drafts waiting', value: dr.length }, { label: 'Oldest draft (days)', value: dr[0]?.age ?? 0 }]}
      chart={chart}
      columns={show === 'register' ? ['BL number', 'Booking', 'Allocated', 'Status'] : ['Booking', 'BL number', 'Status', 'Days waiting']}
      rows={show === 'register' ? reg.map((r) => [r.bl_number, ref.get(r.booking_id ?? '')?.bookingRef ?? '—', fmtDate(r.allocated_at), r.voided_at ? 'Voided' : 'Active']) : dr.map((d) => [ref.get(d.booking_id)?.bookingRef ?? '—', d.bl_number ?? '(none yet)', d.lifecycle ?? d.status, d.age])}
      exportName="kinetic-bl-register" empty="Nothing to show." />
  )
}

function CutoffReport({ base, milestones }: { base: Booking[]; milestones: Parameters<typeof missedCutoffs>[1] }) {
  const [rolls, setRolls] = useState<{ booking_id: string; reason: string; old_etd: string | null; new_etd: string | null; rolled_at: string }[]>([])
  const [vgm, setVgm] = useState<Map<string, Set<string>>>(new Map())
  const [part, setPart] = useState<'missed' | 'rolled' | 'slip'>('missed')
  useEffect(() => {
    void supabase.from('booking_rolls').select('booking_id, reason, old_etd, new_etd, rolled_at').order('rolled_at', { ascending: false }).limit(2000).then(({ data }) => setRolls((data ?? []) as never))
    void supabase.from('booking_vgm').select('booking_id, container_no').limit(5000).then(({ data }) => {
      const m = new Map<string, Set<string>>()
      for (const r of (data ?? []) as { booking_id: string; container_no: string }[]) { const s = m.get(r.booking_id) ?? new Set<string>(); s.add(r.container_no.replace(/\s/g, '').toUpperCase()); m.set(r.booking_id, s) }
      setVgm(m)
    })
  }, [])
  const ref = useMemo(() => new Map(base.map((b) => [b.id, b])), [base])
  const missed = useMemo(() => base.flatMap((b) => {
    const nos = (b.containerDetails ?? []).map((c) => (c.containerNo ?? '').replace(/\s/g, '').toUpperCase()).filter(Boolean)
    const all = nos.length > 0 && nos.every((n) => vgm.get(b.id)?.has(n))
    return missedCutoffs(b, milestones.filter((m) => m.bookingId === b.id), all).map((m) => ({ b, ...m }))
  }), [base, milestones, vgm])
  const myRolls = rolls.filter((r) => ref.has(r.booking_id))
  const slip = useMemo(() => {
    const m = new Map<string, { n: number; days: number }>()
    for (const r of myRolls) {
      if (!r.old_etd || !r.new_etd) continue
      const line = ref.get(r.booking_id)?.shippingLine || '—'
      const x = m.get(line) ?? { n: 0, days: 0 }
      x.n += 1; x.days += (new Date(r.new_etd).getTime() - new Date(r.old_etd).getTime()) / DAY; m.set(line, x)
    }
    return [...m.entries()].sort((a, b) => b[1].days - a[1].days)
  }, [myRolls, ref])
  const byLabel = (rows: { label: string }[]) => { const m = new Map<string, number>(); for (const r of rows) m.set(r.label, (m.get(r.label) ?? 0) + 1); return [...m.entries()].map(([label, value]) => ({ label, value })) }
  return (
    <ReportLayout title="Cut-offs missed, rolled cargo, ETD slippage" hint="A cut-off is missed when its time has passed and its step is not done. Rolls come from the Rolled cargo block on the booking."
      filters={<label className="text-[11px] text-muted">Show<Select className="mt-1 w-64" value={part} onChange={(e) => setPart(e.target.value as 'missed' | 'rolled' | 'slip')}><option value="missed">Cut-offs missed now</option><option value="rolled">Rolled cargo</option><option value="slip">ETD slippage by line</option></Select></label>}
      tiles={[{ label: 'Cut-offs missed now', value: missed.length }, { label: 'Rolls recorded', value: myRolls.length }, { label: 'Bookings rolled', value: new Set(myRolls.map((r) => r.booking_id)).size }, { label: 'Avg slip (days)', value: slip.length ? (slip.reduce((a, [, x]) => a + x.days, 0) / Math.max(1, slip.reduce((a, [, x]) => a + x.n, 0))).toFixed(1) : '0' }]}
      chart={part === 'slip' ? slip.map(([label, x]) => ({ label, value: Math.round(x.days) })) : byLabel(missed.map((m) => ({ label: m.label })))}
      columns={part === 'missed' ? ['Booking', 'Customer', 'Cut-off', 'Was due'] : part === 'rolled' ? ['Booking', 'Rolled on', 'ETD was', 'ETD now', 'Reason'] : ['Shipping line', 'Rolls', 'Total slip (days)', 'Average (days)']}
      rows={part === 'missed' ? missed.map((m) => [m.b.bookingRef, m.b.bookingPartyName, m.label, fmtDate(m.at)])
        : part === 'rolled' ? myRolls.map((r) => [ref.get(r.booking_id)?.bookingRef ?? '—', fmtDate(r.rolled_at), fmtDate(r.old_etd), fmtDate(r.new_etd), r.reason])
        : slip.map(([line, x]) => [line, x.n, x.days.toFixed(1), (x.days / x.n).toFixed(1)])}
      exportName="kinetic-cutoffs" empty="Nothing here." />
  )
}

function DdReport({ base }: { base: Booking[] }) {
  const [rows, setRows] = useState<{ container_no: string; bl_no: string | null; days_used: number | null; free_days: number | null; amount: number | null; recovery: string | number | null; month_id: string }[]>([])
  const [months, setMonths] = useState<Record<string, { agent: string; month: string }>>({})
  const agents = useAgentNames()
  useEffect(() => {
    void supabase.from('soa_dd').select('container_no, bl_no, days_used, free_days, amount, recovery, month_id').limit(3000).then(({ data }) => setRows((data ?? []) as never))
    void supabase.from('soa_months').select('id, agent_id, month').limit(3000).then(({ data }) => setMonths(Object.fromEntries(((data ?? []) as { id: string; agent_id: string; month: string }[]).map((m) => [m.id, { agent: m.agent_id, month: m.month }]))))
  }, [])
  const exposure = useMemo(() => base.map((b) => {
    const free = b.freeDaysDest ?? 0; const arr = b.arrivalDate ?? b.eta
    if (free <= 0 || !arr) return null
    const used = Math.floor((Date.now() - new Date(arr).getTime()) / DAY)
    return used > free ? { b, over: used - free } : null
  }).filter(Boolean) as { b: Booking; over: number }[], [base])
  const rec = rows.reduce((a, r) => a + Number(r.amount ?? 0), 0)
  return (
    <ReportLayout title="Detention and demurrage" hint="Exposure: bookings past their destination free days. Recoveries: container lines in the SOAs' Detention and demurrage section."
      filters={<span className="text-xs text-muted">Waivers are decided on the Approvals page.</span>}
      tiles={[{ label: 'Bookings past free days', value: exposure.length }, { label: 'Containers in D&D recoveries', value: rows.length }, { label: 'Recovery amount (SOA lines)', value: money(rec) }, { label: 'Agents with recoveries', value: new Set(rows.map((r) => months[r.month_id]?.agent)).size }]}
      chart={exposure.slice(0, 8).map((e) => ({ label: e.b.bookingRef, value: e.over }))}
      columns={['Container', 'BL', 'Agent', 'SOA month', 'Free days', 'Days used', 'Amount']}
      rows={rows.map((r) => [r.container_no, r.bl_no ?? '—', agents[months[r.month_id]?.agent ?? ''] ?? '—', months[r.month_id]?.month ?? '—', r.free_days ?? '—', r.days_used ?? '—', money(Number(r.amount ?? 0))])}
      exportName="kinetic-dd" empty="No detention and demurrage lines in any SOA yet." />
  )
}

function PayablesAgeingReport() {
  const [rows, setRows] = useState<{ pi_no: string; vendor_name: string | null; booking_ref: string; due_date: string | null; balance: number }[]>([])
  const load = useCallback(async () => {
    const [a, b] = await Promise.all([supabase.rpc('payables_list'), supabase.rpc('payables_list_nvocc')])
    setRows([...((a.data ?? []) as never[]), ...((b.data ?? []) as never[])])
  }, [])
  useEffect(() => { void load() }, [load])
  const today = new Date().toISOString().slice(0, 10)
  const late = (r: { due_date: string | null }) => (r.due_date && r.due_date < today ? Math.floor((Date.now() - new Date(r.due_date).getTime()) / DAY) : 0)
  const bucket = (n: number) => (n === 0 ? 'Not due' : n <= 30 ? '1-30' : n <= 60 ? '31-60' : n <= 90 ? '61-90' : '90+')
  const order = ['Not due', '1-30', '31-60', '61-90', '90+']
  const sums = order.map((o) => ({ label: o, value: Math.round(rows.filter((r) => bucket(late(r)) === o).reduce((a, r) => a + Number(r.balance), 0)) }))
  return (
    <ReportLayout title="Payables ageing (Admin only)" hint="Approved vendor bills with a balance, by how late they are against the due date. Amounts are in rupees."
      filters={<span className="text-xs text-muted">Includes freight job and NVOCC bills.</span>}
      tiles={[{ label: 'Bills to pay', value: rows.length }, { label: 'Outstanding (INR)', value: money(rows.reduce((a, r) => a + Number(r.balance), 0)) }, { label: 'Overdue bills', value: rows.filter((r) => late(r) > 0).length }, { label: 'Oldest (days late)', value: Math.max(0, ...rows.map(late)) }]}
      chart={sums}
      columns={['Bill', 'Vendor', 'Booking', 'Due', 'Days late', 'Balance']}
      rows={rows.map((r) => [r.pi_no, r.vendor_name ?? '—', r.booking_ref, r.due_date ? fmtDate(r.due_date) : 'No due date', late(r), money(Number(r.balance))])}
      exportName="kinetic-payables-ageing" empty="Nothing to pay." />
  )
}

function SoaStatusReport() {
  const [rows, setRows] = useState<{ agent_id: string; month: string; status: string; net_payable: number | null; currency: string | null; finalised_at: string | null }[]>([])
  const agents = useAgentNames()
  useEffect(() => { void supabase.from('soa_months').select('agent_id, month, status, net_payable, currency, finalised_at').order('month', { ascending: false }).limit(2000).then(({ data }) => setRows((data ?? []) as never)) }, [])
  const open = rows.filter((r) => r.status !== 'Complete')
  const counts = new Map<string, number>(); for (const r of rows) counts.set(r.status, (counts.get(r.status) ?? 0) + 1)
  return (
    <ReportLayout title="SOA status and agents to settle (Admin only)" hint="Every SOA by status. Anything not Complete is still to settle."
      filters={<span className="text-xs text-muted">Open the SOA page to work on a month.</span>}
      tiles={[{ label: 'SOAs', value: rows.length }, { label: 'Not complete', value: open.length }, { label: 'Agents to settle', value: new Set(open.map((r) => r.agent_id)).size }, { label: 'Draft', value: counts.get('Draft') ?? 0 }]}
      chart={[...counts.entries()].map(([label, value]) => ({ label, value }))}
      columns={['Agent', 'Month', 'Status', 'Net payable', 'Finalised']}
      rows={rows.map((r) => [agents[r.agent_id] ?? '—', r.month, r.status, r.net_payable != null ? `${r.currency ?? ''} ${money(Number(r.net_payable))}` : '—', r.finalised_at ? fmtDate(r.finalised_at) : '—'])}
      exportName="kinetic-soa-status" empty="No SOAs yet." />
  )
}

const mondayOf = (iso: string): string => {
  const d = new Date(iso.slice(0, 10) + 'T00:00:00Z')
  const wd = (d.getUTCDay() + 6) % 7
  d.setUTCDate(d.getUTCDate() - wd)
  return d.toISOString().slice(0, 10)
}

/** K14: containers committed with each shipping line (per service and week) against what Kinetic actually booked on that line that week (by ETD). */
function SpaceReport({ base, canEdit }: { base: Booking[]; canEdit: boolean }) {
  const [rows, setRows] = useState<{ id: string; shipping_line: string; service: string; week_start: string; committed: number }[]>([])
  const [line, setLine] = useBackState('kinetic-reports.line', '')
  const [service, setService] = useState('')
  const [week, setWeek] = useState('')
  const [qty, setQty] = useState('')
  const [msg, setMsg] = useState('')
  const load = useCallback(async () => {
    const { data } = await supabase.from('line_space').select('id, shipping_line, service, week_start, committed').order('week_start', { ascending: false }).limit(1000)
    setRows((data ?? []) as never)
  }, [])
  useEffect(() => { void load() }, [load])
  const booked = useMemo(() => {
    const m = new Map<string, number>()
    for (const b of base) {
      if (!b.etd || !b.shippingLine) continue
      const k = `${b.shippingLine}|${mondayOf(b.etd)}`
      m.set(k, (m.get(k) ?? 0) + teuOf(b).containers)
    }
    return m
  }, [base])
  const add = async () => {
    setMsg('')
    const { error } = await supabase.from('line_space').upsert({ shipping_line: line.trim(), service: service.trim(), week_start: mondayOf(week), committed: Number(qty) }, { onConflict: 'tenant_id,shipping_line,service,week_start' })
    if (error) { setMsg(error.message); return }
    setLine(''); setService(''); setWeek(''); setQty(''); await load()
  }
  const data = rows.map((r) => { const b = booked.get(`${r.shipping_line}|${r.week_start}`) ?? 0; return { ...r, booked: b, left: r.committed - b } })
  return (
    <ReportLayout title="Space with the lines" hint="Containers committed with each line per service and week, against containers booked on that line with an ETD in that week. The week starts on Monday."
      filters={canEdit ? <>
        <input className="h-9 w-40 rounded-btn border border-line bg-surface px-2 text-sm" placeholder="Shipping line" value={line} onChange={(e) => setLine(e.target.value)} />
        <input className="h-9 w-32 rounded-btn border border-line bg-surface px-2 text-sm" placeholder="Service" value={service} onChange={(e) => setService(e.target.value)} />
        <DateBox className="h-9 rounded-btn border border-line bg-surface px-2 text-sm" value={week} onChange={(e) => setWeek(e.target.value)} />
        <input type="number" min="0" className="h-9 w-28 rounded-btn border border-line bg-surface px-2 text-sm" placeholder="Committed" value={qty} onChange={(e) => setQty(e.target.value)} />
        <button className="h-9 rounded-btn bg-primary px-3 text-sm font-semibold text-white disabled:opacity-40" disabled={!line.trim() || !week || !(Number(qty) >= 0) || qty === ''} onClick={() => void add()}>Save commitment</button>
        {msg && <span className="text-xs text-red-600">{msg}</span>}
      </> : <span className="text-xs text-muted">Ops and Admin record the commitments.</span>}
      tiles={[{ label: 'Commitments', value: data.length }, { label: 'Containers committed', value: data.reduce((a, r) => a + r.committed, 0) }, { label: 'Containers booked', value: data.reduce((a, r) => a + r.booked, 0) }, { label: 'Over-booked weeks', value: data.filter((r) => r.left < 0).length }]}
      chart={data.slice(0, 8).map((r) => ({ label: `${r.shipping_line} ${fmtDate(r.week_start)}`, value: r.booked }))}
      columns={['Line', 'Service', 'Week from', 'Committed', 'Booked', 'Left']}
      rows={data.map((r) => [r.shipping_line, r.service || '—', fmtDate(r.week_start), r.committed, r.booked, r.left])}
      exportName="kinetic-space" empty="No space commitments recorded yet." />
  )
}

/** K14: fleet utilisation. Idle days from the last activity, age, inspection due, and leased boxes with on-hire days and per-diem accrued. */
function FleetUtilisationReport() {
  const { containers, fetchContainers } = useDataStore()
  const [only, setOnly] = useBackState<'all' | 'leased' | 'idle' | 'inspection'>('kinetic-reports.only', 'all')
  useEffect(() => { void fetchContainers() }, [fetchContainers])
  const now = Date.now()
  const rows = useMemo(() => containers.map((c) => {
    const idle = c.lastActivityDate ? Math.floor((now - new Date(c.lastActivityDate).getTime()) / DAY) : null
    const from = c.onHireDate ? new Date(c.onHireDate).getTime() : null
    const to = c.offHireDate ? new Date(c.offHireDate).getTime() : now
    const onHire = from ? Math.max(0, Math.floor((to - from) / DAY)) : null
    const accrued = onHire !== null && c.perDiem ? onHire * c.perDiem : null
    const insp = c.inspectionDue ? Math.floor((new Date(c.inspectionDue).getTime() - now) / DAY) : null
    return { c, idle, onHire, accrued, insp }
  }).filter((r) => only === 'all' || (only === 'leased' && r.c.onHireDate) || (only === 'idle' && (r.idle ?? 0) > 180) || (only === 'inspection' && r.insp !== null && r.insp <= 60)), [containers, only, now])
  const leasedAccrued = rows.reduce((a, r) => a + (r.accrued ?? 0), 0)
  const active = containers.filter((c) => /hire|repair|use/i.test(c.hireStatus ?? c.status ?? '')).length
  return (
    <ReportLayout title="Fleet utilisation" hint="Idle days come from each container's last activity. On-hire days and per-diem need the on-hire date (and off-hire date) on the container's page under Fleet register."
      filters={<label className="text-[11px] text-muted">Show<Select className="mt-1 w-56" value={only} onChange={(e) => setOnly(e.target.value as typeof only)}><option value="all">Whole fleet</option><option value="leased">Leased boxes (on-hire date set)</option><option value="idle">Idle over 6 months</option><option value="inspection">Inspection due within 60 days</option></Select></label>}
      tiles={[{ label: 'Containers', value: containers.length }, { label: 'In use (hire / repair)', value: `${containers.length ? Math.round((active / containers.length) * 100) : 0}%` }, { label: 'Idle over 6 months', value: containers.filter((c) => c.lastActivityDate && now - new Date(c.lastActivityDate).getTime() > 180 * DAY).length }, { label: 'Per-diem accrued (leased shown)', value: money(leasedAccrued) }]}
      chart={Object.entries(containers.reduce<Record<string, number>>((m, c) => { const k = c.status || 'No status'; m[k] = (m[k] ?? 0) + 1; return m }, {})).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([label, value]) => ({ label, value }))}
      columns={['Container', 'Status', 'Location', 'Age (yrs)', 'Last cargo', 'Idle days', 'Inspection due', 'On-hire days', 'Per-diem accrued']}
      rows={rows.map((r) => [r.c.containerNo, r.c.status ?? '—', [r.c.port, r.c.depot].filter(Boolean).join(' · ') || '—', r.c.manufactureYear ? new Date().getFullYear() - r.c.manufactureYear : '—', r.c.lastCargo ?? '—', r.idle ?? '—', r.c.inspectionDue ? `${fmtDate(r.c.inspectionDue)}${r.insp !== null && r.insp < 0 ? ' (overdue)' : ''}` : '—', r.onHire ?? '—', r.accrued !== null ? `${r.c.perDiemCurrency ?? ''} ${money(r.accrued)}` : '—'])}
      exportName="kinetic-fleet-utilisation" empty="No containers match." />
  )
}

/** K15: empty repositioning. Empties sitting in each port (Gate In Empty or Available) against containers still needed by open export bookings loading there. */
function RepositionReport({ base }: { base: Booking[] }) {
  const { containers, fetchContainers } = useDataStore()
  useEffect(() => { void fetchContainers() }, [fetchContainers])
  const rows = useMemo(() => {
    const m = new Map<string, { have: number; need: number }>()
    const get = (k: string) => { const key = k.trim().toUpperCase() || 'NO PORT'; const v = m.get(key) ?? { have: 0, need: 0 }; m.set(key, v); return v }
    for (const c of containers) if (/^(gate in empty|available)$/i.test(c.status ?? '')) get(c.port ?? '').have += 1
    for (const b of base) if (b.direction === 'Export' && ['Booked', 'In Progress'].includes(b.workflowStatus ?? 'Booked') && !!b.etd && b.etd.slice(0, 10) >= new Date().toISOString().slice(0, 10)) get(b.pol ?? '').need += b.containerQty ?? 0
    return [...m.entries()].map(([port, v]) => ({ port, ...v, gap: v.have - v.need })).sort((a, b) => a.gap - b.gap)
  }, [containers, base])
  const move = rows.filter((r) => r.gap < 0).reduce((a, r) => a - r.gap, 0)
  return (
    <ReportLayout title="Empty repositioning" filters={null} hint="Empties = containers with status Gate In Empty or Available, counted by their port. Needed = containers on open export bookings (not cancelled or held, ETD today or later) loading at that port. A negative balance means empties must be moved in; a positive one means a surplus that can move out. This is a list for planning: nothing is moved from here."
      tiles={[{ label: 'Ports', value: rows.length }, { label: 'Empties on hand', value: rows.reduce((a, r) => a + r.have, 0) }, { label: 'Needed by open bookings', value: rows.reduce((a, r) => a + r.need, 0) }, { label: 'Short to move in', value: move }]}
      chart={rows.slice(0, 8).map((r) => ({ label: r.port, value: r.gap }))}
      columns={['Port', 'Empties on hand', 'Needed by open bookings', 'Balance', 'Action']}
      rows={rows.map((r) => [r.port, r.have, r.need, r.gap, r.gap < 0 ? `Move in ${-r.gap}` : r.gap > 0 ? `Surplus ${r.gap}` : 'Balanced'])}
      exportName="kinetic-empty-repositioning" empty="No empties or open export bookings." />
  )
}
