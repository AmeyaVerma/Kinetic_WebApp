import { useEffect, useMemo, useState } from 'react'
import type { Booking } from '../../lib/types'
import { BkCard, amount } from '../rks-booking/ui'
import { Button } from '../ui/Button'
import { Select, TextInput } from '../ui/Field'
import { AdminOnlyTag } from '../ui/AdminOnlyTag'
import { LockAsk } from '../rates/RateBoxes'
import { loadBookingSlots, matchSlotRate, saveBookingSlots } from '../../pages/kinetic/klSlot'
import { slotBoxCounts, slotRowTotal, slotTotals, type KlSlotRow } from '../../pages/kinetic/klSlotRules'

/** January change 3: a saved rate is locked for everyone while its box type is on the booking */
type Row = KlSlotRow & { fromSheet: boolean; locked?: boolean }
const CURRENCIES = ['USD', 'INR'] // the same two the Rates sheet takes, so the USD-equivalent totals stay right

/**
 * Slot cost on one NVOCC booking (SQL 2510), Admin only. One row per box type: boxes x rate per box. The rate fills itself
 * from the slot rate sheet (Settings > NVOCC rules > Slot rates) when a rate fits the lane; an Admin can type over it.
 * Save writes the rows and their buy lines in one step, so the margin above and on the NVOCC list is the real one.
 */
export function KlSlotCostCard({ booking, onSaved }: { booking: Booking; onSaved: () => void }) {
  const counts = useMemo(() => slotBoxCounts(booking), [booking])
  const [rows, setRows] = useState<Row[] | null>(null)
  const [saved, setSaved] = useState(false)
  const [missing, setMissing] = useState(false)
  const [busy, setBusy] = useState(false), [asking, setAsking] = useState(false)
  const [msg, setMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)

  useEffect(() => {
    if (!booking.dbId) return
    let live = true
    const id = booking.dbId
    void (async () => {
      const got = await loadBookingSlots(id)
      if (!live) return
      if (got.missing) { setMissing(true); setRows([]); return }
      if (got.rows.length) { setSaved(true); setRows(got.rows.map((r) => ({ ...r, fromSheet: !!r.rateId, locked: r.rate > 0 && (!counts.length || counts.some((c) => c.boxType === r.boxType)) }))); return }
      // nothing saved yet: one row per box type on the booking, rate from the sheet where one fits
      const base = counts.length ? counts : [{ boxType: '20GP', boxes: 0 }]
      const filled = await Promise.all(base.map(async (c) => {
        const m = await matchSlotRate(id, c.boxType)
        return { boxType: c.boxType, boxes: c.boxes, rate: m?.rate ?? 0, currency: m?.currency ?? 'USD', slotPartner: m?.slotPartner ?? '', rateId: m?.id ?? null, fromSheet: !!m }
      }))
      if (live) { setSaved(false); setRows(filled) }
    })()
    return () => { live = false }
  }, [booking.dbId, counts])

  const set = (i: number, patch: Partial<KlSlotRow>) => { setAsking(false); setRows((rs) => rs && rs.map((r, j) => (j === i ? { ...r, ...patch, rateId: 'rate' in patch || 'currency' in patch ? null : r.rateId, fromSheet: 'rate' in patch || 'currency' in patch ? false : r.fromSheet } : r))) }
  const totals = rows ? slotTotals(rows) : {}
  const bookedBoxes = counts.reduce((a, c) => a + c.boxes, 0)
  const rowBoxes = (rows ?? []).reduce((a, r) => a + (r.boxes || 0), 0)

  if (!booking.dbId) return null
  if (missing) return <BkCard title="Slot cost" tag={<AdminOnlyTag />}><p className="text-[13px] text-text-2">Slot cost is built but not switched on yet. It starts working once the slot cost database update (2510) is run.</p></BkCard>
  if (!rows) return <BkCard title="Slot cost" tag={<AdminOnlyTag />}><p className="text-[13px] text-text-muted">Loading…</p></BkCard>

  const newBuys = rows.filter((r) => !r.locked && r.boxes > 0 && r.rate > 0)
  const save = async () => {
    if (newBuys.length && !asking) { setMsg(null); setAsking(true); return }
    setBusy(true); setMsg(null)
    const err = await saveBookingSlots(booking.dbId!, rows)
    setBusy(false); setAsking(false)
    if (err) { setMsg({ tone: 'err', text: `Could not save: ${err}` }); return }
    setSaved(rows.some((r) => r.boxes > 0)); setRows((rs) => rs && rs.map((r) => ({ ...r, locked: r.boxes > 0 && r.rate > 0 })))
    setMsg({ tone: 'ok', text: 'Saved. The slot cost is now on the buy side, so the margin above is the real one.' })
    onSaved()
  }

  return (
    <BkCard title="Slot cost" tag={<AdminOnlyTag />}
      action={<Button size="sm" variant="secondary" onClick={() => setRows((rs) => [...(rs ?? []), { boxType: '40HC', boxes: 1, rate: 0, currency: 'USD', slotPartner: '', rateId: null, fromSheet: false }])}>Add box type</Button>}>
      <p className="mb-3 text-[12px] text-text-muted">
        What Kinetic pays the carrier for the slots its boxes take on this booking ({booking.pol || 'POL'} to {booking.pod || 'POD'}).
        {saved ? ' Saved on the buy side.' : ' Not saved yet, so the margin above leaves the slot out.'}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-[13px]">
          <thead className="text-[11px] uppercase tracking-wide text-text-muted">
            <tr><th className="py-2 pr-3">Box type</th><th className="py-2 pr-3">Boxes</th><th className="py-2 pr-3">Slot partner</th><th className="py-2 pr-3">Rate per box</th><th className="py-2 pr-3">Currency</th><th className="py-2 pr-3 text-right">Slot cost</th><th className="py-2" /></tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-border align-middle">
                <td className="py-2 pr-3"><TextInput className="w-24" aria-label="Box type" disabled={r.locked} value={r.boxType} onChange={(e) => set(i, { boxType: e.target.value.toUpperCase() })} /></td>
                <td className="py-2 pr-3"><TextInput className="w-20" type="number" min={0} aria-label="Boxes" value={r.boxes || ''} onChange={(e) => set(i, { boxes: Math.max(0, Math.floor(+e.target.value || 0)) })} /></td>
                <td className="py-2 pr-3"><TextInput className="w-40" aria-label="Slot partner" placeholder="Carrier selling the slot" value={r.slotPartner} onChange={(e) => set(i, { slotPartner: e.target.value })} /></td>
                <td className="py-2 pr-3">
                  <TextInput className="w-28" type="number" min={0} aria-label="Rate per box" disabled={r.locked} value={r.rate || ''} onChange={(e) => set(i, { rate: Math.max(0, +e.target.value || 0) })} />
                  {(r.locked || r.fromSheet) && <span className="ml-2 text-[11px] text-text-muted">{r.locked ? 'locked' : 'from rate sheet'}</span>}
                </td>
                <td className="py-2 pr-3"><Select aria-label="Currency" disabled={r.locked} value={r.currency} onChange={(e) => set(i, { currency: e.target.value })}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</Select></td>
                <td className="py-2 pr-3 text-right font-mono text-text">{amount(slotRowTotal(r), r.currency)}</td>
                <td className="py-2 text-right">{!r.locked && <button type="button" className="text-[12px] text-text-muted hover:text-text" onClick={() => setRows((rs) => rs && rs.filter((_, j) => j !== i))}>Remove</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-text">
          Total slot cost: <span className="font-semibold">{Object.entries(totals).map(([c, v]) => amount(v, c)).join(' + ') || '—'}</span>
          {bookedBoxes > 0 && rowBoxes < bookedBoxes && <span className="ml-2 text-[12px] text-chip-hold-fg">The booking has {bookedBoxes} boxes; these rows count {rowBoxes}.</span>}
        </p>
        {bookedBoxes > 0 && rowBoxes > bookedBoxes && <p className="bk-note bk-note-warn basis-full" role="status" data-testid="slot-too-many">More boxes than booked: these rows count {rowBoxes}, the booking has {bookedBoxes}. The slot cost would be too high. Check the boxes before you save.</p>}
        {!asking && <Button size="sm" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save slot cost'}</Button>}
      </div>
      {asking && newBuys.length > 0 && <div className="mt-3"><LockAsk buys={newBuys.map((r) => ({ type: r.boxType, cur: r.currency, buy: r.rate }))} busy={busy} onYes={() => void save()} onNo={() => setAsking(false)} /></div>}
      {msg && <p className={`mt-2 bk-note ${msg.tone === 'err' ? 'bk-note-danger' : ''}`} role="status">{msg.text}</p>}
    </BkCard>
  )
}
