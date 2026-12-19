import { useEffect, useState } from 'react'
import { blankStandIns } from '../../lib/containerSlots'
import { AlertTriangle, ArrowRight, FileWarning } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useLineTracking } from '../../lib/lineTracking'
import { containersLabel } from '../../lib/rksBookingStatus'
import { listFiles, type DocFile } from '../../lib/ffDocs'
import { checklistFor, docCounts, stateOf, type CheckItem } from '../../lib/docChecklist'
import type { FfShipment } from '../../lib/types'
import { agentProfit, bookingRebate, loadAgentRateRows, loadBookingPrepaid, loadPartyNames, rebateLabel, savedAgentRate, type AgentRateRow } from '../../lib/agentRates'
import { AdminOnlyTag, BkCard, Chip, Fact, Skel, amount, bkDate, inr, todayIst, useIsAdmin } from './ui'
import type { BookingSteps } from './useBookingSteps'
import { profitTone } from '../../lib/profitTone'
import { useCompanyKind } from '../../lib/company'
import { useZohoBooksAccess } from '../../lib/zohoBooks'
import { Link } from 'react-router-dom'
import { CutoffWarning } from './CutoffWarning'
import { cutoffDay } from '../../lib/rksCutoff'
import { ArrowUpRight } from 'lucide-react'

/** Import: the documents needed before the arrival notice (T3 brief, Documents). 1018 (Ameya 14 Dec): MBL and HBL only, no invoice or packing list. */
export const BEFORE_ARRIVAL_NOTICE: { slot: CheckItem['slot']; label: string }[] = [
  { slot: 'MBL', label: 'MBL' },
  { slot: 'HBL', label: 'HBL' },
]

/**
 * 08 Overview: next step, parties, route and vessel, MBL, containers, then money (Admin only), invoices and documents. The Activity log lives on History (12 Dec, Siddharth 5).
 * No sales owner and no credit limit anywhere on the booking.
 */
export function OverviewCards({ shipment: f, steps, canSeeInvoices, go }: {
  shipment: FfShipment
  steps: BookingSteps
  canSeeInvoices: boolean
  go: (tab: string) => void
}) {
  const admin = useIsAdmin()
  // sweep item 14: at Kinetic the next action shows once, in the header (with its Open lifecycle button), not again here
  const kinetic = useCompanyKind() === 'kinetic'
  // 19 Dec (Ameya): Zoho sales and purchases on the booking, for Admins and Sudarshan only (the server decides; RKS only)
  const zoho = useZohoBooksAccess()
  return (
    <div className="space-y-4">
      <div className={`grid gap-4 ${kinetic ? 'lg:grid-cols-2' : 'lg:grid-cols-3'}`}>
        {!kinetic && <NextStepCard f={f} steps={steps} onOpen={() => go('lifecycle')} />}
        <PartiesCard f={f} />
        <RouteCard f={f} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <MblCard f={f} />
        <ContainersCard f={f} onOpen={() => go('container')} />
        <DocumentsCard f={f} onOpen={() => go('documents')} />
      </div>
      {/* Siddharth 69: the last row is drawn only when it has a card, and one card on its own takes the full width (no half-empty row for staff) */}
      {(admin || canSeeInvoices) && (
        <div className={`grid gap-4 ${admin && canSeeInvoices ? 'lg:grid-cols-2' : ''}`}>
          {admin && <MoneyCard f={f} />}
          {canSeeInvoices && <InvoicesCard f={f} onOpen={() => go('invoicing')} />}
        </div>
      )}
      {/* card review (Ameya 20 Dec: "i dont want zoho data to be shown anywhere else other than finance"): the Zoho sales and purchases
          card moved to Finance's page for this booking; here only a link to it, with no Zoho figures */}
      {zoho.show && f.dbId && (
        <Link to={`/finance/booking/${f.dbId}`} className="group flex items-center justify-between gap-3 rounded-[14px] border border-border bg-surface px-4 py-3 text-[13px] text-text-2 transition hover:border-accent hover:text-text" data-testid="booking-zoho-in-finance">
          <span>Zoho sales and purchases for this booking are in Finance</span>
          <ArrowUpRight size={15} className="text-text-muted transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-accent" />
        </Link>
      )}
    </div>
  )
}

function NextStepCard({ f, steps, onOpen }: { f: FfShipment; steps: BookingSteps; onOpen: () => void }) {
  return (
    <BkCard title="Next step" action={<button type="button" className="bk-link text-[12px] font-semibold" onClick={onOpen}>Open lifecycle</button>}>
      {!f.bookingType ? (
        <p className="bk-muted text-[13px]">Choose Import or Export on Shipment to start the lifecycle.</p>
      ) : !steps.ready ? (
        <div className="space-y-2"><Skel h={18} /><Skel w="60%" /></div>
      ) : steps.total === 0 ? (
        <p className="bk-muted text-[13px]">No lifecycle steps are set up for this booking yet.</p>
      ) : !steps.next ? (
        <p className="text-[13px]">Every step is done{steps.lastOn ? ` (last on ${bkDate(steps.lastOn)})` : ''}.</p>
      ) : (
        <div className="space-y-3">
          <p className="text-[15px] font-semibold" style={{ color: 'var(--bk-text)' }}>{steps.nextName}</p>
          {/* final decisions 14 Dec: no "Owner: Documentation" tag; everyone owns every booking */}
          <div className="grid grid-cols-2 gap-3">
            {/* staff sweep 12 Dec: the header says "Step 3 of 28" (3 done); this card said "4 of 28" for the same booking */}
            <Fact label="Steps done" value={`${steps.done} of ${steps.total}`} />
            {/* staff sweep 12 Dec: the due text was cut to "21/08/2026 (planned, no..." in the half-width cell; it wraps now */}
            <Fact label="Due" value={<span className="block whitespace-normal">{dueFor(steps)}</span>} />
          </div>
        </div>
      )}
    </BkCard>
  )
}

/** Final decisions 14 Dec: the next step's own planned date (set on the lifecycle, filled from ETD / ETA), or "No date set". No guess from the vessel dates. */
function dueFor(steps: BookingSteps): string {
  if (!steps.nextPlanned) return 'No date set'
  return `${bkDate(steps.nextPlanned)}${steps.nextPlanned < todayIst() ? ' (late)' : ''}`
}

function PartiesCard({ f }: { f: FfShipment }) {
  return (
    <BkCard title="Parties">
      <div className="grid grid-cols-2 gap-3">
        <Fact label="Booking party" value={f.customerName} wrap />
        <Fact label="Overseas agent" value={f.agentName} wrap />
        <Fact label="Shipper" value={f.shipper} wrap />
        <Fact label="Consignee" value={f.consignee} wrap />
        <Fact label="Notify party" value={f.notifyParty} wrap />
        <Fact label="Line" value={f.lineName} wrap />
        {f.chaName && <Fact label="CHA" value={f.chaName} wrap />}
        {f.cfsName && <Fact label="CFS" value={f.cfsName} wrap />}
      </div>
    </BkCard>
  )
}

function RouteCard({ f }: { f: FfShipment }) {
  const [trackUrl, setTrackUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!f.vesselName) { setTrackUrl(null); return }
    void supabase.from('vessels').select('tracking_url').eq('name', f.vesselName).not('tracking_url', 'is', null).limit(1).maybeSingle()
      .then(({ data, error }) => setTrackUrl(!error && data && /^https?:\/\//i.test((data as { tracking_url: string }).tracking_url) ? (data as { tracking_url: string }).tracking_url : null))
  }, [f.vesselName])
  const lineUrl = useLineTracking()(f.lineName, f.mblNo)
  const [free, setFree] = useState<FreeDaysRow | null>(null)
  useEffect(() => {
    if (!f.dbId || f.freeDays == null) { setFree(null); return }
    let live = true
    void supabase.rpc('ff_free_days', { p_ff: f.dbId }).then(({ data, error }) => { if (live) setFree(error ? null : (data as FreeDaysRow | null)) })
    return () => { live = false }
  }, [f.dbId, f.freeDays])
  return (
    <BkCard title="Route and vessel">
      <div className="grid grid-cols-2 gap-3">
        <Fact label="POL" value={f.portOfLoading || f.origin} wrap />
        <Fact label="POD" value={f.destination} wrap />
        {f.fpod && <Fact label="FPOD (final port)" value={f.fpod} wrap />}
        {f.mode !== 'Air' && f.mode !== 'Road' && <Fact label="Vessel / voyage" value={[f.vesselName, f.voyageNo].filter(Boolean).join(' / ')} wrap />}
        <Fact label="POL ETD" value={bkDate(f.polEtd)} />
        <Fact label="POD ETA" value={bkDate(f.podEta)} />
        {/* Ameya 20 Dec: exports carry a gate-in cut-off, entered with the vessel */}
        {f.bookingType === 'Export' && f.mode !== 'Air' && f.mode !== 'Road' && <Fact label="Gate-in cut-off" value={bkDate(cutoffDay(f.plannedCyCutoff))} />}
        {/* final decisions 14 Dec: when FPOD differs from POD, FPOD ETA shows as well as POD ETA */}
        {fpodDiffers(f) && <Fact label="FPOD ETA" value={bkDate(f.fpodEta)} />}
        <Fact label="Incoterm" value={f.incoterm} />
        <Fact label="Free days at destination" value={freeDaysText(f, free)} wrap />
      </div>
      <CutoffWarning shipment={f} className="mt-3" />
      {(lineUrl || trackUrl) && (
        <div className="mt-3 flex flex-wrap gap-3 text-[12px]">
          {lineUrl && <a className="bk-link" href={lineUrl} target="_blank" rel="noopener noreferrer">Track with the line</a>}
          {trackUrl && <a className="bk-link" href={trackUrl} target="_blank" rel="noopener noreferrer">Track vessel</a>}
        </div>
      )}
    </BkCard>
  )
}

interface FreeDaysRow { free_days: number; started: boolean; start?: string; end?: string | null; left?: number; ends_on?: string }

const low = (v: string | null | undefined) => String(v ?? '').trim().toLowerCase()
/** FPOD set and not the same port as POD. */
const fpodDiffers = (f: FfShipment) => !!low(f.fpod) && low(f.fpod) !== low(f.destination)

const addDays = (iso: string, n: number) => { const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

/**
 * Final decisions 14 Dec: the number of free days with the date they end. They start when the vessel arrives at POD, or at FPOD when FPOD differs.
 * Once started, the end is the arrival date plus the free days; before that it is worked out from POD ETA (or FPOD ETA) and marked planned.
 */
function freeDaysText(f: FfShipment, free: FreeDaysRow | null): string {
  if (f.freeDays == null) return ''
  const n = Number(f.freeDays)
  if (f.bookingType !== 'Import') return String(n)
  if (free?.started && free.start) return `${n}, end on ${bkDate(free.ends_on ?? addDays(free.start, n))}`
  const eta = fpodDiffers(f) ? f.fpodEta : f.podEta
  return eta ? `${n}, end on ${bkDate(addDays(eta, n))} (planned)` : String(n)
}

function MblCard({ f }: { f: FfShipment }) {
  return (
    <BkCard title="MBL and HBL">
      <div className="grid grid-cols-2 gap-3">
        <Fact label="MBL no." value={f.mblNo} mono />
        <Fact label="MBL date" value={bkDate(f.mblDate)} />
        <Fact label="HBL no." value={f.hblNo} mono />
        <Fact label="HBL date" value={bkDate(f.hblDate)} />
        <Fact label="MBL freight terms" value={f.mblFreightTerms} />
        <Fact label="HBL freight terms" value={f.hblFreightTerms} />
        {f.bookingType === 'Import' && <Fact label="IGM no." value={f.igmNo} mono />}
        {f.bookingType === 'Import' && <Fact label="IGM date" value={bkDate(f.igmDate)} />}
      </div>
    </BkCard>
  )
}

function ContainersCard({ f, onOpen }: { f: FfShipment; onOpen: () => void }) {
  const [rows, setRows] = useState<{ container_no: string | null; size_type: string | null }[] | null>(null)
  const land = f.mode === 'Air' || f.mode === 'Road'
  useEffect(() => {
    if (!f.dbId || land) return
    void supabase.from('ff_containers').select('container_no, size_type').eq('ff_shipment_id', f.dbId).order('container_no')
      .then(({ data }) => setRows(blankStandIns((data as { container_no: string | null; size_type: string | null }[]) ?? [])))
  }, [f.dbId, land])
  if (land) {
    return (
      <BkCard title="Cargo">
        <div className="grid grid-cols-2 gap-3">
          <Fact label="Packages" value={f.packages} />
          <Fact label="Gross weight (kg)" value={f.grossWeightKg} />
        </div>
      </BkCard>
    )
  }
  return (
    <BkCard title="Containers" action={<button type="button" className="bk-link text-[12px] font-semibold" onClick={onOpen}>Container info</button>}>
      <p className="mb-2 text-[13px]" style={{ color: 'var(--bk-text)' }}>{containersLabel(f) || 'No containers yet'}</p>
      {rows === null ? <Skel h={40} /> : rows.length === 0 ? (
        <p className="bk-muted text-[12px]">No container numbers entered.</p>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {rows.slice(0, 8).map((r, i) => <li key={`${r.container_no}-${i}`}><Chip kind="outline"><span className="bk-mono">{r.container_no || 'Number not set'}</span>{r.size_type ? ` · ${r.size_type}` : ''}</Chip></li>)}
          {rows.length > 8 && <li className="bk-caption self-center">and {rows.length - 8} more</li>}
        </ul>
      )}
      {(f.sealNo || f.customSealNo) && <p className="bk-caption mt-2">Seals: <span className="bk-mono">{[f.sealNo, f.customSealNo].filter(Boolean).join(' / ')}</span></p>}
    </BkCard>
  )
}

function DocumentsCard({ f, onOpen }: { f: FfShipment; onOpen: () => void }) {
  const [files, setFiles] = useState<DocFile[] | null>(null)
  useEffect(() => {
    if (!f.dbId) return
    void listFiles(f.dbId).then(setFiles)
  }, [f.dbId])
  const items = checklistFor(f, files)
  const missing = files ? items.filter((c) => c.mandatory && stateOf(c.slot, files) === 'Missing' && !(c.either && stateOf(c.either, files) !== 'Missing')) : []
  // staff sweep 12 Dec: count like the Documents tab ("Documents 5/6" = mandatory), not every optional slot ("5 of 18")
  const counts = docCounts(items, files ?? [])
  const beforeCan = f.bookingType === 'Import' && files ? BEFORE_ARRIVAL_NOTICE.filter((d) => stateOf(d.slot, files) === 'Missing') : []
  return (
    <BkCard title="Documents" action={<button type="button" className="bk-link text-[12px] font-semibold" onClick={onOpen}>Open documents</button>}>
      {!f.bookingType ? <p className="bk-muted text-[13px]">The checklist starts once Import or Export is chosen.</p> : files === null ? <Skel h={40} /> : (
        <div className="space-y-2 text-[13px]">
          <p style={{ color: 'var(--bk-text)' }}>Mandatory <span className="font-semibold">{counts.mandDone} of {counts.mandTotal}</span> uploaded <span className="bk-caption">· {counts.done} of {counts.total} in all</span></p>
          {beforeCan.length > 0 && (
            <p className="bk-note bk-note-warn flex items-start gap-2"><FileWarning size={14} className="mt-0.5 shrink-0" aria-hidden="true" />Before the arrival notice: {beforeCan.map((d) => d.label).join(', ')}.</p>
          )}
          {missing.length > 0 ? (
            <p className="bk-note bk-note-danger flex items-start gap-2"><AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />Needed before close: {missing.map((m) => m.label).join(', ')}.</p>
          ) : <p className="bk-note bk-note-ok">Every document needed to close is in.</p>}
        </div>
      )}
    </BkCard>
  )
}

type RateRow = AgentRateRow

/** Admin only. The component is not mounted for staff, so ff_agent_rates is never queried for them (the database also returns no rows). */
function MoneyCard({ f }: { f: FfShipment }) {
  const [m, setM] = useState<{ sell: number; buy: number; rebate: number; rebateLabel: string; fx: number | null; fxDate: string | null; usdOnly: boolean } | null>(null)
  useEffect(() => {
    if (!f.dbId) return
    let live = true
    void Promise.all([
      supabase.rpc('agent_rates_context', { p_ship: f.dbId }),
      loadAgentRateRows([f.dbId]),
      loadBookingPrepaid(f.dbId),
      supabase.from('fx_rates').select('rate_inr, rate_date').eq('currency', 'USD').order('rate_date', { ascending: false }).limit(1).maybeSingle(),
    ]).then(async ([ctx, rates, prepaid, fx]) => {
      // 1975: who the rebate is from or to (blank party on From = the agent)
      const br = bookingRebate(rates as RateRow[])
      const names = await loadPartyNames([br.partyId])
      if (!live) return
      const qty = new Map(((ctx.data as { types?: { type: string; qty: number }[] } | null)?.types ?? []).map((t) => [t.type, Number(t.qty)]))
      const rate = fx.data ? Number((fx.data as { rate_inr: number }).rate_inr) : null
      const toInr = (n: number, cur: string) => (cur === 'INR' ? n : rate ? n * rate : 0)
      let sell = 0, buy = 0, rebate = 0
      for (const r of rates as RateRow[]) {
        const q = qty.get(r.container_type) ?? Number(r.saved_qty ?? 0)
        const u = savedAgentRate(r, prepaid)   // 16 Dec: every figure as typed; rebate 0 on prepaid
        sell += toInr(q * u.sell, r.currency)
        buy += toInr(q * u.buy, r.currency)
        rebate += toInr(q * u.rebate, r.currency)
      }
      const usdOnly = !rate && (rates as RateRow[]).some((r) => r.currency !== 'INR')
      setM({ sell, buy, rebate, rebateLabel: rebateLabel(br.dir, br.partyId ? names.get(br.partyId) : f.agentName), fx: rate, fxDate: fx.data ? (fx.data as { rate_date: string }).rate_date : null, usdOnly })
    })
    return () => { live = false }
  }, [f.dbId, f.agentName])
  const profit = m ? agentProfit(m.sell, m.buy) : 0
  const margin = m && m.sell ? Math.round((profit / m.sell) * 1000) / 10 : null
  return (
    <BkCard title="Money" tag={<AdminOnlyTag />}>
      {!m ? <Skel h={60} /> : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <Fact label="Sell" value={<span className="amt-sell">{inr(m.sell)}</span>} mono />
            <Fact label="Buy" value={<span className="amt-buy">{inr(m.buy)}</span>} mono />
            <Fact label={m.rebateLabel} value={<span className="amt-rebate">{inr(m.rebate)}</span>} mono />
            <Fact label="Profit" value={<span className={profitTone(profit)}>{inr(profit)}</span>} mono />
            <Fact label="Margin" value={margin == null ? '' : <span className={profitTone(margin)}>{margin}%</span>} mono />
          </div>
          <p className="bk-caption mt-2">
            {m.usdOnly ? 'No USD rate entered yet, so USD lines are left out.' : m.fx ? `In INR at today's USD rate ${amount(m.fx, 'INR')} (rate of ${bkDate(m.fxDate)}).` : 'All lines are in INR.'}
          </p>
        </>
      )}
    </BkCard>
  )
}

interface Inv { id: string; erp_ref: string | null; invoice_no: string | null; doc_kind: string; status: string; currency: string; grand_total: number | null; invoice_date: string }

function InvoicesCard({ f, onOpen }: { f: FfShipment; onOpen: () => void }) {
  const [inv, setInv] = useState<Inv[] | null>(null)
  useEffect(() => {
    if (!f.dbId) return
    void supabase.from('invoices').select('id, erp_ref, invoice_no, doc_kind, status, currency, grand_total, invoice_date').eq('ff_shipment_id', f.dbId).order('created_at', { ascending: false })
      .then(({ data }) => setInv((data as Inv[]) ?? []))
  }, [f.dbId])
  return (
    <BkCard title="Invoices" action={<button type="button" className="bk-link flex items-center gap-1 text-[12px] font-semibold" onClick={onOpen}>Open invoicing <ArrowRight size={12} aria-hidden="true" /></button>}>
      {inv === null ? <Skel h={40} /> : inv.length === 0 ? <p className="bk-muted text-[13px]">Nothing invoiced yet.</p> : (
        <div className="overflow-x-auto">
        <table className="bk-table">
          <thead><tr><th>Number</th><th>Kind</th><th>Date</th><th>Status</th><th className="text-right">Total</th></tr></thead>
          <tbody>
            {inv.slice(0, 6).map((r) => (
              <tr key={r.id}>
                <td className="bk-mono">{r.erp_ref ?? r.invoice_no ?? 'Draft'}</td>
                <td>{r.doc_kind}</td>
                <td>{bkDate(r.invoice_date, true)}</td>
                <td>{r.status}</td>
                <td className="bk-mono text-right">{r.grand_total == null ? '' : amount(Number(r.grand_total), r.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
    </BkCard>
  )
}
