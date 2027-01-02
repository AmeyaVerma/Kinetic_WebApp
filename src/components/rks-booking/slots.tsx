import { DepositsBox } from '../deposits/Deposits'
import { useEffect, useState, type ReactNode } from 'react'
import { TryAgain } from '../ui/ReadFailed'
import { supabase } from '../../lib/supabaseClient'
import type { FfShipment } from '../../lib/types'
import { InvoicingPanel } from '../invoicing/InvoicingPanel'
import { ReeferLocals } from '../invoicing/ReeferLocals'
import { reeferBoxes } from '../../lib/reeferLocals'
import { useCompanyKind } from '../../lib/company'
import { bookingLockedFor } from '../../lib/bookingLock'
import { useCurrentUser } from '../../store/useAuthStore'
import { RatesPanel, type RateLine } from '../ff/RateLines'
import { LaneMemory } from '../ff/LaneMemory'
import { CostingSheet } from '../ff/CostingSheet'
import { AdminOnlyTag, BkCard, LockedPanel } from './ui'
import { profitTone } from '../../lib/profitTone'
import { RollFigure } from '../ff/RollFigure'

/**
 * The Invoicing and Rates tab contents belong to track T5. T3 renders the slot only: these wrappers mount today's
 * panels unchanged so the tabs keep working, and T5 replaces what is inside them.
 */
export type Prefill = { lines: { name: string; chargeCodeId: string | null; amount: number; currency: string; qty?: number; unit?: string }[]; nonce: number }

export function InvoicingSlot({ shipment: f, admin, prefill, rates }: { shipment: FfShipment; admin: boolean; prefill?: Prefill; onPrefill?: (p: Prefill) => void; rates?: ReactNode }) {
  // Ameya (Dec 12): staff must not see sell rates, so nothing prefills a staff invoice from the rates. Admins keep the prefill from the Rates tab.
  // 15 Dec (final decisions): one tab. Admin sees the money line, the rates on top, the invoices, then the costing at the bottom; staff see
  // the invoices only (never buy, rebate or what is paid to the line; line invoices still go in as purchase bills).
  const kinetic = useCompanyKind() === 'kinetic', me = useCurrentUser()
  const shut = bookingLockedFor(f, String(me?.role) === 'admin')
  if (!f.dbId) return null
  const reefers = kinetic ? reeferBoxes({ pol: f.origin, types: f.containerTypes, type: f.containerType, size: f.sizeOfContainer, count: f.numberOfContainers }) : 0
  return (
    <div data-slot="invoicing" className="space-y-5">
      {admin && <BookingMoneyLine ffId={f.dbId} />}
      {admin && rates}
      <InvoicingPanel closed={shut} onHold={!!f.onHold} ff={{ id: f.dbId, ref: f.ref }} prefill={admin ? prefill : undefined} partyId={f.bookingPartyId ?? (f.customerId && /^[0-9a-f-]{36}$/i.test(f.customerId) ? f.customerId : null)} lane={{ mode: f.mode, origin: f.origin, destination: f.destination }} />
      <DepositsBox needed={kinetic && f.bookingType === 'Import'} booking={{ ff_id: f.dbId, booking_id: null, booking: f.ref, direction: f.bookingType ?? null, party_id: f.bookingPartyId ?? (f.customerId && /^[0-9a-f-]{36}$/i.test(f.customerId) ? f.customerId : null), party: f.customerName ?? null }} />
      {reefers > 0 && <ReeferLocals on={{ ff: f.dbId, ref: f.ref, boxes: reefers }} />}
      {admin && (
        <BkCard title="Costing">
          <CostingSheet shipmentDbId={f.dbId} lastStepDone={!!f.lcClosed} />
        </BkCard>
      )}
    </div>
  )
}

interface FinProfit { sales_inr: number | null; proforma_inr: number | null; cost_inr: number | null }
interface Parts { closed_on: string | null; freight_inr: number | null; local_inr: number | null; ancillary_inr: number | null; profit_inr: number | null; missing: string[] | null; local_missing: string[] | null; counts: boolean }
/**
 * One small line for Admins at the top of Invoicing: what is invoiced, and the booking's freight, local and ancillary profit (SQL 4083), the same figures as the
 * Profit page. It says in words when the booking is not closed yet, because only closed bookings count as profit. Where that is off, invoiced less bills stands.
 */
export function BookingMoneyLine({ ffId }: { ffId: string }) {
  const [m, setM] = useState<{ inv: number; cost: number; fin?: FinProfit; parts?: Parts } | 'failed' | null>(null), [turn, setTurn] = useState(0)
  useEffect(() => {
    let live = true
    void (async () => {
      const [own, split] = await Promise.all([supabase.rpc('rks_booking_profit', { p_booking: ffId }), supabase.rpc('booking_profit_parts', { p_booking: ffId })]), parts = split.error ? undefined : (split.data as Parts[] | null)?.[0], fin = own.error ? undefined : (own.data as FinProfit[] | null)?.[0]
      if (parts) { if (live) setM({ inv: Number(fin?.sales_inr ?? 0), cost: Number(fin?.cost_inr ?? 0), fin, parts }); return }
      const [i, b] = await Promise.all([
        supabase.from('invoices').select('type, doc_kind, status, locked_at, subtotal, currency, fx_rate').eq('ff_shipment_id', ffId),
        supabase.from('vendor_bills').select('amount_inr, status').eq('ff_shipment_id', ffId),
      ])
      if (i.error || b.error) { if (live) setM((o) => o ?? 'failed'); return }
      const rows = (i.data as { type: string | null; doc_kind: string | null; status: string | null; locked_at: string | null; subtotal: number | null; currency: string | null; fx_rate: number | null }[] | null) ?? []
      const inr = (r: (typeof rows)[number]) => Number(r.subtotal ?? 0) * (!r.currency || r.currency === 'INR' ? 1 : Number(r.fx_rate || 0))
      const inv = rows.filter((r) => r.type === 'AR' && r.locked_at && !['Cancelled', 'Void', 'Draft'].includes(String(r.status ?? '')))
        .reduce((a, r) => a + (r.doc_kind === 'Credit Note' ? -inr(r) : r.doc_kind === 'Tax Invoice' || r.doc_kind === 'Debit Note' ? inr(r) : 0), 0)
      const cost = ((b.data as { amount_inr: number | null; status: string | null }[] | null) ?? []).filter((x) => x.status !== 'Rejected').reduce((a, x) => a + Number(x.amount_inr ?? 0), 0)
      if (live) setM({ inv, cost })
    })()
    return () => { live = false }
  }, [ffId, turn])
  if (!m) return null
  if (m === 'failed') return <p className="flex flex-wrap items-center gap-3 text-[13px] text-text" role="alert">Invoiced, cost and profit could not be read just now. <TryAgain again={() => setTurn((n) => n + 1)} /></p>
  const f = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`
  const Fig = ({ label, v, tone, none }: { label: string; v: number | null | undefined; tone?: boolean; none?: string }) => <span>{label} <b className={`font-mono ${tone && v != null ? profitTone(Number(v)) : 'text-heading'}`}>{v == null ? <span className="font-sans text-muted">{none}</span> : <RollFigure value={f(Number(v))} />}</b></span>
  const p = m.parts, gaps = [...(p?.missing ?? []).filter((x) => x !== 'Booking not closed'), ...(p?.local_missing ?? [])]
  return (
    <p className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-body" data-testid="booking-money-line">
      <Fig label={m.fin && Number(m.fin.proforma_inr) > 0 ? 'Invoiced, proformas included' : 'Invoiced'} v={m.inv} />
      {p ? <>
        <Fig label="Freight profit" v={p.freight_inr} tone none="not known" />
        <Fig label="Local profit" v={p.local_inr} tone none="not known" />
        {Number(p.ancillary_inr ?? 0) !== 0 && <Fig label="Ancillary profit" v={p.ancillary_inr} tone />}
        {p.counts ? <Fig label="Profit" v={p.profit_inr} tone none="not known" /> : <span data-testid="booking-money-open">Profit <b className="text-heading">{p.closed_on ? 'Not complete' : 'Counted when the booking is closed'}</b></span>}
        {gaps.length > 0 && <span className="text-muted">Missing: {gaps.join(', ')}</span>}
      </> : <><Fig label="Cost from bills" v={m.cost} /><Fig label="Profit" v={m.inv - m.cost} tone /></>}
      <span className="text-muted">before GST</span> <AdminOnlyTag />
    </p>
  )
}

export function RatesSlot({ shipment: f, admin, canEdit, onPrefill }: { shipment: FfShipment; admin: boolean; canEdit: boolean; onPrefill?: (p: Prefill) => void }) {
  if (!admin) return <LockedPanel what="Rates" />
  return (
    // Siddharth 71: one Agent rates block. 15 Dec: costing moved to the bottom of Invoicing; lane memory stays as it is (the wider
    // "any customer on the same route" version was not taken)
    <div data-slot="rates" className="space-y-6">
      <RatesPanel
        shipmentDbId={f.dbId}
        canEdit={canEdit}
        admin
        agentId={f.agentRef ?? null}
        agentName={f.agentName ?? null}
        direction={f.bookingType ?? null}
        onPrefill={onPrefill ? (lines: RateLine[]) => onPrefill({ lines: lines.map((l) => ({ name: l.itemName, chargeCodeId: l.itemId, amount: l.sellRate, currency: l.currency, qty: l.quantity, unit: l.unit })), nonce: Date.now() }) : undefined}
      />
      {f.dbId && <LaneMemory shipmentDbId={f.dbId} />}
    </div>
  )
}
