import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, Trash2 } from 'lucide-react'
import type { Party } from '../../../lib/types'
import { supabase } from '../../../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../../../store/useAuthStore'
import { useCompanyBrand } from '../../../lib/useCompanyBrand'
import { downloadPdf, downloadXlsx, sheetBrand } from '../../../lib/dsrDownload'
import { saveCapacity, lossLabel } from '../../../lib/enquiries'
import { useIsAdminView } from '../../../components/ui/AdminOnlyTag'
import { useKlMoney } from '../../../lib/klMoney'
import {
  bookingDay, customerKey, customerRhythm, daysToPay, freeDaysUsed, freeUseSummary, givenPerMonth, gpBy, istToday, laneKey, pct, portKey,
  shareOfWallet, transitDays, avg, dayN, type SBooking,
} from './klStrategy'
import { loadLaneCapacity, type LaneCap } from './klStrategyData'
import { customerReviewPack } from './klPacks'
import { Errors, Section, Tbl, Tile, dash, money, useStrategy } from './StrategyUi'

/**
 * Customer account tab on a Kinetic party page (19 Dec). For everyone who can open the party: volume, lanes, last booking against
 * their usual gap, free days used against given, boxes back on time, detention days and damage rate. Detention amounts need the
 * Money tick. Admin only: capacity and share of wallet, their lanes with other forwarders (party_lane_capacity), enquiries won and
 * lost, days to pay and GP. The customer review pack (Excel or PDF, no margins) is made here. No sales owner.
 */
export function KlCustomerAccountTab({ party }: { party: Party }) {
  const admin = useIsAdminView()
  const { seesAmounts } = useKlMoney()
  const { data, reload } = useStrategy(admin)
  const today = istToday()
  const me = useCurrentUser()
  const names = useMemo(() => new Set([party.displayName, party.legalName].map((x) => (x ?? '').trim().toUpperCase()).filter(Boolean)), [party])
  const mine = useMemo(() => (data?.bookings ?? []).filter((b) => b.partyId === party.id || (!b.partyId && names.has(b.partyName.toUpperCase()))), [data, party.id, names])
  const key = mine[0] ? customerKey(mine[0]) : party.id

  if (!data) return <p className="text-fs-body text-text-muted">Reading this customer's bookings…</p>
  const rhythm = customerRhythm(mine, today)[0]
  const last12 = mine.filter((b) => b.bookingDate && dayN(b.bookingDate) > dayN(today) - 365)
  const given = givenPerMonth(mine, today)
  const cap = data.capacity.get(party.id) ?? null
  const use = freeUseSummary(freeDaysUsed(mine, data.marks))
  const ids = new Set(mine.map((b) => b.id))
  const dnd = data.dnd.filter((r) => ids.has(r.bookingId))
  const overDays = dnd.reduce((s, r) => s + Math.max(0, r.over), 0)
  const billed = data.dndBilled.filter((x) => ids.has(x.bookingId))
  const waived = [...ids].reduce((s, id) => s + (data.waivedDays.get(id) ?? 0), 0)
  const released = new Set(mine.flatMap((b) => b.boxNos)).size
  const damaged = data.mnr.filter((m) => m.bookingId && ids.has(m.bookingId)).length
  const enq = data.enquiries.filter((e) => e.customerId === party.id || names.has(e.customer.trim().toUpperCase()))
  const won = enq.filter((e) => e.status === 'Won').length, lost = enq.filter((e) => e.status === 'Lost')
  const gp = admin ? gpBy(mine, data.charges, () => 'all') : []
  const pay = daysToPay(data.invoices.filter((i) => ids.has(i.bookingId)))
  const byLane = new Map<string, SBooking[]>()
  for (const b of mine) byLane.set(laneKey(b), [...(byLane.get(laneKey(b)) ?? []), b])
  const billedBy = new Map<string, { billed: number; collected: number }>()
  for (const x of billed) { const v = billedBy.get(x.currency) ?? { billed: 0, collected: 0 }; v.billed += x.amount; if (/paid|collected/i.test(x.status)) v.collected += x.amount; billedBy.set(x.currency, v) }

  return (
    <div className="space-y-4" data-testid="kl-customer-account">
      <Errors list={data.errors} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="Bookings" value={mine.length} sub={`${last12.length} in the last 12 months`} />
        <Tile label="Boxes a month" value={dash(given)} sub="average over the last 12 months" />
        <Tile label="Last booking" value={rhythm ? `${rhythm.sinceLast} days ago` : '—'} sub={rhythm?.usualGap != null ? `usually every ${Math.round(rhythm.usualGap)} days` : 'one booking so far'} tone={rhythm?.drifting ? 'warn' : undefined} />
        <Tile label="Free days used" value={use.boxes ? `${dash(use.usedAvg)} of ${dash(use.givenAvg)}` : '—'} sub={use.boxes ? `${use.boxes} boxes, ${dash(use.onTimePct, '%')} back on time` : 'no box back yet'} />
        <Tile label="Detention" value={`${overDays} days`} sub={`past free days, ${waived} days waived`} />
        <Tile label="Damage rate" value={dash(pct(damaged, released), '%')} sub={`${damaged} M&R jobs on ${released} boxes released`} />
        <Tile label="Transit" value={dash(avg(mine.map(transitDays).filter((x): x is number => x != null)), ' days')} sub="sailing to discharge" />
        {admin && <Tile admin label="Share of wallet" value={dash(shareOfWallet(given, cap), '%')} sub={cap ? `of ${cap} boxes a month` : 'capacity not set'} />}
        {admin && <Tile admin label="Days to pay" value={dash(pay.avg)} sub={pay.paid ? `worst ${pay.worst} days, ${pay.paid} paid` : 'no paid invoices yet'} />}
        {admin && <Tile admin label="Won and lost" value={`${won} / ${lost.length}`} sub={enq.length ? `${dash(pct(won, won + lost.length), '%')} win rate, ${enq.length} enquiries` : 'no enquiries yet'} to="/enquiries" />}
        {admin && gp.map((g) => <Tile key={g.currency} admin label={`GP (${g.currency})`} value={money(g.gp, g.currency)} sub={g.gpPerBox != null ? `${money(g.gpPerBox, g.currency)} a box` : undefined} />)}
      </div>

      {seesAmounts && (
        <Section title="Detention money" note="Billed and collected on this customer's bookings.">
          <Tbl head={['Currency', 'Billed', 'Collected', 'Days waived']} right={[1, 2, 3]} empty="No detention billed yet."
            rows={[...billedBy].map(([c, v]) => [c || '—', money(v.billed, c), money(v.collected, c), waived])} />
        </Section>
      )}

      <Section title="Lanes with us">
        <Tbl head={['Lane', 'Bookings', 'Boxes', 'Last sailing']} right={[1, 2]}
          rows={[...byLane].sort((a, b) => b[1].length - a[1].length).map(([l, x]) => [l, x.length, x.reduce((s, b) => s + b.boxes, 0), x.map(bookingDay).sort().pop() ?? '—'])} />
      </Section>

      {admin && <Capacity party={party} cap={cap} lanesWithUs={new Set(byLane.keys())} onSaved={reload} by={me?.name ?? null} />}

      {admin && lost.length > 0 && (
        <Section title="Enquiries lost" admin>
          <Tbl head={['Enquiry date', 'Lane', 'Reason', 'Lost to']} rows={lost.map((e) => [e.date, `${portKey(e.pol)} → ${portKey(e.pod)}`, lossLabel(e.lossReason) || '—', e.lostTo ?? '—'])} />
        </Section>
      )}

      <ReviewPack data={data} customer={{ key, name: party.displayName || party.legalName }} today={today} />

      <Section title={`Bookings (${mine.length})`}>
        <Tbl head={['Booking', 'Sails', 'Lane', 'Boxes']} right={[3]}
          rows={[...mine].sort((a, b) => bookingDay(b).localeCompare(bookingDay(a))).slice(0, 100).map((b) => [<Link className="text-accent hover:underline" to={`/nvocc/${b.ref}`}>{b.ref}</Link>, b.etd ?? '—', laneKey(b), b.boxes])} />
      </Section>
    </div>
  )
}

function Capacity({ party, cap, lanesWithUs, onSaved, by }: { party: Party; cap: number | null; lanesWithUs: Set<string>; onSaved: () => void; by: string | null }) {
  const [rows, setRows] = useState<LaneCap[] | null>(null)
  const [err, setErr] = useState('')
  const [total, setTotal] = useState(cap == null ? '' : String(cap))
  const blank = { direction: '', pol: '', pod: '', boxes: '', fwd: '', line: '', note: '' }
  const [f, setF] = useState(blank)
  const load = () => void loadLaneCapacity(party.id).then(setRows, (e: Error) => { setRows([]); setErr(/party_lane_capacity|schema cache|does not exist/i.test(e.message) ? 'Lane capacity switches on with the strategy update to the database.' : e.message) })
  useEffect(load, [party.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const saveTotal = async () => { const n = total.trim() === '' ? null : Math.max(0, Math.floor(Number(total))); const e = await saveCapacity(party.id, Number.isFinite(n as number) || n === null ? n : null, by); setErr(e ?? ''); if (!e) onSaved() }
  const add = async () => {
    if (!f.pol.trim() && !f.pod.trim()) { setErr('Give a POL or a POD for the lane.'); return }
    const { error } = await supabase.from('party_lane_capacity').insert({
      party_id: party.id, direction: f.direction || null, pol: f.pol.trim().toUpperCase() || null, pod: f.pod.trim().toUpperCase() || null,
      boxes_per_month: f.boxes.trim() === '' ? null : Math.max(0, Math.floor(Number(f.boxes) || 0)), current_forwarder: f.fwd.trim() || null, line: f.line.trim() || null, note: f.note.trim() || null, updated_by_name: by,
    })
    if (error) { setErr(error.message); return }
    setF(blank); setErr(''); load()
  }
  const remove = async (id: string) => { const { error } = await supabase.from('party_lane_capacity').delete().eq('id', id); if (error) setErr(error.message); else load() }
  const inp = 'rounded-input border border-border bg-surface px-2 py-1 text-fs-caption text-text'
  const ours = (r: LaneCap) => lanesWithUs.has(`${portKey(r.pol)} → ${portKey(r.pod)}`)
  return (
    <Section title="Their shipping with all forwarders" admin note="What they ship in total and on which lanes, so the team can quote the lanes they give to someone else.">
      <div className="flex flex-wrap items-center gap-2 px-5 pb-3">
        <label className="text-fs-caption text-text-2">Boxes a month, all forwarders
          <input className={`${inp} ml-2 w-20 text-right`} inputMode="numeric" value={total} onChange={(e) => setTotal(e.target.value.replace(/[^0-9]/g, ''))} /></label>
        <button type="button" className="rounded-btn border border-border px-3 py-1 text-fs-caption font-semibold text-text hover:bg-surface-head" onClick={() => void saveTotal()}>Save</button>
      </div>
      <Tbl head={['Lane', 'Direction', 'Boxes a month', 'Current forwarder', 'Line', 'With us?', '']} right={[2]} empty={rows ? 'No lanes entered yet.' : 'Reading…'}
        rows={(rows ?? []).map((r) => [`${portKey(r.pol)} → ${portKey(r.pod)}`, r.direction ?? '—', r.boxesPerMonth ?? '—', r.currentForwarder ?? '—', r.line ?? '—', ours(r) ? 'Yes' : 'Not yet',
          <button type="button" aria-label="Remove this lane" className="text-text-muted hover:text-chip-hold-fg" onClick={() => void remove(r.id)}><Trash2 size={13} aria-hidden="true" /></button>])} />
      <div className="flex flex-wrap items-center gap-2 px-5 py-3">
        <select aria-label="Direction" className={inp} value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value })}><option value="">Direction</option><option>Export</option><option>Import</option><option>Cross trade</option></select>
        <input aria-label="POL" placeholder="POL" className={`${inp} w-28`} value={f.pol} onChange={(e) => setF({ ...f, pol: e.target.value })} />
        <input aria-label="POD" placeholder="POD" className={`${inp} w-28`} value={f.pod} onChange={(e) => setF({ ...f, pod: e.target.value })} />
        <input aria-label="Boxes a month" placeholder="Boxes a month" inputMode="numeric" className={`${inp} w-28`} value={f.boxes} onChange={(e) => setF({ ...f, boxes: e.target.value.replace(/[^0-9]/g, '') })} />
        <input aria-label="Current forwarder" placeholder="Current forwarder" className={`${inp} w-40`} value={f.fwd} onChange={(e) => setF({ ...f, fwd: e.target.value })} />
        <input aria-label="Line" placeholder="Line" className={`${inp} w-28`} value={f.line} onChange={(e) => setF({ ...f, line: e.target.value })} />
        <button type="button" className="rounded-btn bg-primary px-3 py-1 text-fs-caption font-semibold text-primary-ink hover:bg-primary-hover" onClick={() => void add()}>Add lane</button>
        {err && <span className="text-fs-caption text-chip-hold-fg" role="alert">{err}</span>}
      </div>
    </Section>
  )
}

function ReviewPack({ data, customer, today }: { data: NonNullable<ReturnType<typeof useStrategy>['data']>; customer: { key: string; name: string }; today: string }) {
  const [range, setRange] = useState<'q' | 'fy'>('q')
  const [msg, setMsg] = useState('')
  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const logo = useCompanyBrand().logoUrl
  const fyFrom = Number(today.slice(5, 7)) >= 4 ? `${today.slice(0, 4)}-04-01` : `${Number(today.slice(0, 4)) - 1}-04-01`
  const p = range === 'q' ? { from: new Date((dayN(today) - 91) * 86_400_000).toISOString().slice(0, 10), to: today } : { from: fyFrom, to: today }
  const make = async (kind: 'xlsx' | 'pdf') => {
    const spec = customerReviewPack(data, customer, p, today, sheetBrand(companyName, logo))
    const name = `Review_${customer.name.replace(/[^A-Za-z0-9]+/g, '_').slice(0, 40)}_${today}`
    const e = kind === 'xlsx' ? await downloadXlsx(spec, `${name}.xlsx`) : await downloadPdf(spec, `${name}.pdf`)
    setMsg(e || 'Downloaded. Nothing was sent to the customer.')
  }
  const btn = 'inline-flex items-center gap-1.5 rounded-btn border border-border px-3 py-1 text-fs-caption font-semibold text-text hover:bg-surface-head'
  return (
    <Section title="Customer review pack" note="For the customer: boxes, lanes, transit, free days used and boxes back on time. No rates or margins.">
      <div className="flex flex-wrap items-center gap-2 px-5 pb-5">
        <select aria-label="Period" className="rounded-input border border-border bg-surface px-2 py-1 text-fs-caption text-text" value={range} onChange={(e) => setRange(e.target.value as 'q' | 'fy')}>
          <option value="q">Last 3 months</option><option value="fy">This financial year</option>
        </select>
        <button type="button" className={btn} onClick={() => void make('pdf')}><Download size={13} aria-hidden="true" />PDF</button>
        <button type="button" className={btn} onClick={() => void make('xlsx')}><Download size={13} aria-hidden="true" />Excel</button>
        <span className="text-fs-caption text-text-muted" role="status">{msg}</span>
      </div>
    </Section>
  )
}
