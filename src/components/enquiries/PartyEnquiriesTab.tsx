import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AdminOnlyTag } from '../ui/AdminOnlyTag'
import { useCurrentUser } from '../../store/useAuthStore'
import { loadOpsRows, type OpsRow } from '../reports/ops/opsReportData'
import { todayIso } from '../ops/format'
import { EnquiryModal } from './EnquiryModal'
import { useCompanyKind } from '../../lib/company'
import { loadKlNvoccOpsRows } from '../kinetic/klEnquiries'
import { boxesLabel, laneOf, loadCapacity, loadEnquiries, lossLabel, saveCapacity, type Enquiry } from '../../lib/enquiries'
import { givenPerMonth, lossCounts, tallyNames, totalsOf, winBy } from './enquiryStats'
import type { Party } from '../../lib/types'

/**
 * RKS change 6 (19 Dec): the party page's Enquiries tab, Admin only (the page shows the tab only to an Admin, and the tables
 * refuse every other login). What this customer asks us for and what they give us: their monthly capacity against the boxes
 * they book with us, enquiries against bookings, their lanes and shippers, why we lose their enquiries, and the enquiry list.
 */

const box = 'rounded-card border border-line p-3'
const th = 'px-3 py-2'
const fmtDay = (d: string) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }) : '')

export function PartyEnquiriesTab({ party }: { party: Party }) {
  const me = useCurrentUser()
  const kinetic = useCompanyKind() === 'kinetic'
  const [enq, setEnq] = useState<Enquiry[] | null>(null)
  const [rows, setRows] = useState<OpsRow[] | null>(null)
  const [capacity, setCapacity] = useState('')
  const [savedCap, setSavedCap] = useState<number | null>(null)
  const [capMsg, setCapMsg] = useState('')
  const [err, setErr] = useState('')
  const [adding, setAdding] = useState(false)

  const names = useMemo(() => [party.legalName, party.displayName].map((n) => (n ?? '').trim().toLowerCase()).filter(Boolean), [party.legalName, party.displayName])
  const load = useCallback(async () => {
    setErr('')
    try {
      // Change 6 at Kinetic: NVOCC bookings count as bookings beside the freight jobs (RKS reads freight jobs only, as before)
      const [all, ops, cap, nv] = await Promise.all([loadEnquiries(), loadOpsRows(), loadCapacity([party.id]), kinetic ? loadKlNvoccOpsRows() : Promise.resolve([] as OpsRow[])])
      ops.rows.push(...nv)
      setEnq(all.filter((e) => e.customer_party_id === party.id || (!e.customer_party_id && names.includes(e.customer_name.trim().toLowerCase()))))
      setRows(ops.rows.filter((r) => r.customerId === party.id || (!r.customerId && names.includes(r.customer.trim().toLowerCase()))))
      const c = cap.get(party.id) ?? null
      setSavedCap(c); setCapacity(c == null ? '' : String(c))
    } catch (e) { setErr(e instanceof Error ? e.message : 'The enquiries could not be read.') }
  }, [party.id, names, kinetic])
  useEffect(() => { void load() }, [load])

  const t = totalsOf(enq ?? [])
  const given = givenPerMonth(rows ?? [], todayIso().slice(0, 7))
  const share = savedCap && savedCap > 0 ? Math.round((given.boxesPerMonth / savedCap) * 100) : null
  const losses = lossCounts(enq ?? []).filter((l) => l.n > 0)

  // Lanes: enquiries (won/lost/win rate) beside what they actually booked with us on that lane
  const lanes = useMemo(() => {
    const byLane = new Map(winBy(enq ?? [], laneOf).map((w) => [w.key, w]))
    const booked = new Map<string, { bookings: number; boxes: number }>()
    for (const r of rows ?? []) { const b = booked.get(r.lane) ?? { bookings: 0, boxes: 0 }; b.bookings += 1; b.boxes += r.containers; booked.set(r.lane, b) }
    return [...new Set([...byLane.keys(), ...booked.keys()])].map((lane) => ({ lane, w: byLane.get(lane), b: booked.get(lane) }))
      .sort((a, b) => (b.b?.boxes ?? 0) + (b.w?.enquiries ?? 0) - (a.b?.boxes ?? 0) - (a.w?.enquiries ?? 0))
  }, [enq, rows])
  const shippers = useMemo(() => {
    const fromEnq = new Map(tallyNames((enq ?? []).map((e) => e.shipper_name ?? '')))
    const fromBk = new Map(tallyNames((rows ?? []).map((r) => r.shipper)))
    return [...new Set([...fromEnq.keys(), ...fromBk.keys()])].map((s) => ({ s, e: fromEnq.get(s) ?? 0, b: fromBk.get(s) ?? 0 })).sort((a, b) => b.e + b.b - a.e - a.b).slice(0, 10)
  }, [enq, rows])

  const saveCap = async () => {
    const v = capacity.trim() === '' ? null : Number(capacity)
    if (v != null && !(Number.isInteger(v) && v >= 0)) { setCapMsg('Enter a whole number of boxes, or leave it empty.'); return }
    setCapMsg('Saving…')
    const why = await saveCapacity(party.id, v, me?.name ?? null)
    if (why) { setCapMsg(why); return }
    setSavedCap(v); setCapMsg('Saved.')
  }

  if (err) return <p className="text-sm text-danger" role="alert">{err}</p>
  if (!enq || !rows) return <p className="py-8 text-center text-xs text-muted">Reading the enquiries and bookings…</p>

  return (
    <div className="space-y-4" data-testid="party-enquiries">
      <div className="flex flex-wrap items-center gap-2">
        <AdminOnlyTag />
        <span className="text-xs text-muted">Enquiries for this customer and what they give us. Staff do not see this tab.</span>
        <button type="button" className="ml-auto rounded-btn bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90" onClick={() => setAdding(true)} data-testid="party-add-enquiry">Add enquiry</button>
      </div>

      <div className={`${box} grid gap-3 md:grid-cols-3`}>
        <div>
          <label className="text-[11px] font-medium text-muted" htmlFor="cap-boxes">Their monthly capacity (boxes a month, all forwarders)</label>
          <div className="mt-1 flex items-center gap-2">
            <input id="cap-boxes" inputMode="numeric" className="w-28 rounded-input border border-line bg-surface px-2.5 py-1.5 text-sm" value={capacity} onChange={(e) => { setCapacity(e.target.value); setCapMsg('') }} placeholder="e.g. 40" />
            <button type="button" className="rounded-btn border border-line px-3 py-1.5 text-xs hover:bg-surface-2" onClick={() => void saveCap()} disabled={capacity.trim() === (savedCap == null ? '' : String(savedCap))}>Save</button>
            {capMsg && <span className={`text-[11px] ${capMsg === 'Saved.' || capMsg === 'Saving…' ? 'text-muted' : 'text-danger'}`}>{capMsg}</span>}
          </div>
        </div>
        <div>
          <p className="text-[11px] font-medium text-muted">They give us</p>
          <p className="text-xl font-bold">{given.boxesPerMonth} <span className="text-xs font-normal text-muted">boxes a month</span></p>
          <p className="text-[11px] text-muted">{given.months ? `${given.boxes} boxes over the last ${given.months} month${given.months === 1 ? '' : 's'} with us` : 'No bookings in the last 12 months'}</p>
        </div>
        <div>
          <p className="text-[11px] font-medium text-muted">Our share of their volume</p>
          <p className="text-xl font-bold">{share == null ? '—' : `${share}%`}</p>
          <p className="text-[11px] text-muted">{savedCap ? `${given.boxesPerMonth} of ${savedCap} boxes a month` : 'Enter their capacity to see the share'}</p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {([['Enquiries', t.enquiries], ['Open', t.open], ['Won', t.won], ['Lost', t.lost], ['Win rate', t.winRate == null ? '—' : `${t.winRate}%`], ['Enquiries : bookings', `${t.enquiries} : ${rows.length}`]] as const).map(([l, n]) => (
          <div key={l} className={box}><p className="text-[11px] text-muted">{l}</p><p className="text-xl font-bold">{n}</p></div>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <div className={`${box} lg:col-span-2 overflow-x-auto`}>
          <p className="mb-1 text-xs font-semibold text-heading">Lanes</p>
          {lanes.length === 0 ? <p className="text-xs text-muted">No enquiries or bookings yet.</p> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-line text-[10px] uppercase tracking-wide text-muted"><th className={th}>Lane</th><th className={`${th} text-right`}>Enquiries</th><th className={`${th} text-right`}>Won</th><th className={`${th} text-right`}>Lost</th><th className={`${th} text-right`}>Win rate</th><th className={`${th} text-right`}>Bookings</th><th className={`${th} text-right`}>Boxes booked</th></tr></thead>
              <tbody>{lanes.slice(0, 15).map(({ lane, w, b }) => (
                <tr key={lane} className="border-b border-line last:border-0">
                  <td className={th}>{lane}</td><td className={`${th} text-right font-mono`}>{w?.enquiries ?? 0}</td><td className={`${th} text-right font-mono`}>{w?.won ?? 0}</td><td className={`${th} text-right font-mono`}>{w?.lost ?? 0}</td>
                  <td className={`${th} text-right font-mono`}>{w?.winRate == null ? '—' : `${w.winRate}%`}</td><td className={`${th} text-right font-mono`}>{b?.bookings ?? 0}</td><td className={`${th} text-right font-mono`}>{b?.boxes ?? 0}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
        <div className="space-y-3">
          <div className={box}>
            <p className="mb-1 text-xs font-semibold text-heading">Why we lost their enquiries</p>
            {losses.length === 0 ? <p className="text-xs text-muted">Nothing lost yet.</p> : losses.map((l) => (
              <p key={l.key} className="flex justify-between text-xs"><span>{l.label}</span><span className="font-mono">{l.n} <span className="text-muted">({l.boxes} boxes)</span></span></p>
            ))}
          </div>
          <div className={box}>
            <p className="mb-1 text-xs font-semibold text-heading">Shippers</p>
            {shippers.length === 0 ? <p className="text-xs text-muted">—</p> : (
              <>
                <p className="flex justify-between text-[10px] uppercase tracking-wide text-muted"><span>Shipper</span><span>Enquiries · bookings</span></p>
                {shippers.map((s) => <p key={s.s} className="flex justify-between gap-2 text-xs"><span className="truncate" title={s.s}>{s.s}</span><span className="whitespace-nowrap font-mono">{s.e} · {s.b}</span></p>)}
              </>
            )}
          </div>
        </div>
      </div>

      <div className="overflow-x-auto rounded-card border border-line">
        <table className="w-full min-w-[44rem] text-left text-sm">
          <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted"><th className={th}>Enquiry</th><th className={th}>Date</th><th className={th}>Lane</th><th className={th}>Boxes</th><th className={th}>Agent</th><th className={th}>Outcome</th></tr></thead>
          <tbody>
            {enq.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-xs text-muted">No enquiries for this customer yet. Add one with Add enquiry.</td></tr>}
            {enq.slice(0, 100).map((e) => (
              <tr key={e.id} className="border-b border-line last:border-0 hover:bg-surface-2/60">
                <td className="px-3 py-2 font-mono text-xs"><Link className="text-link hover:underline" to={`/enquiries?open=${e.id}`}>{e.enquiry_no}</Link></td>
                <td className="px-3 py-2 text-xs">{fmtDay(e.enquiry_date)}</td>
                <td className="px-3 py-2 text-xs">{laneOf(e)}{e.shipper_name ? <span className="block text-[10px] text-muted">Shipper: {e.shipper_name}</span> : null}</td>
                <td className="px-3 py-2 text-xs">{boxesLabel(e)}</td>
                <td className="px-3 py-2 text-xs">{e.agent_name ?? '—'}</td>
                <td className="px-3 py-2 text-xs">{e.status}{e.status === 'Lost' && e.loss_reason ? <span className="block text-[10px] text-muted">{lossLabel(e.loss_reason)}{e.loss_reason === 'rate' && e.wanted_rate != null ? `, lost to ${e.wanted_rate} ${e.quoted_currency}` : ''}</span> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <EnquiryModal open={adding} enquiry={null} presetCustomer={{ id: party.id, name: party.legalName || party.displayName }}
        onClose={() => setAdding(false)} onSaved={() => { setAdding(false); void load() }} />
    </div>
  )
}
