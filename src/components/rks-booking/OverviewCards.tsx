import { useCompanyKind } from '../../lib/company'
import { CallLink } from '../ui/CallLink'
import { fpodDiffersFrom } from '../../lib/fpod'
import { useEffect, useState } from 'react'
import { blankStandIns } from '../../lib/containerSlots'
import { AlertTriangle, FileWarning } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useLineTracking } from '../../lib/lineTracking'
import { containersLabel } from '../../lib/rksBookingStatus'
import { listFiles, type DocFile } from '../../lib/ffDocs'
import { checklistFor, docCounts, stateOf, type CheckItem } from '../../lib/docChecklist'
import type { FfShipment } from '../../lib/types'
import { BkCard, Chip, Fact, Skel, bkDate, todayIst } from './ui'
import type { BookingSteps } from './useBookingSteps'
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
 * 08 Overview: next step, parties, route and vessel, MBL, containers and documents (money and invoices are on the Invoicing tab, 20 Dec). The Activity log lives on History (12 Dec, Siddharth 5).
 * No sales owner and no credit limit anywhere on the booking.
 */
export function OverviewCards({ shipment: f, steps, go }: {
  shipment: FfShipment
  steps: BookingSteps
  canSeeInvoices?: boolean
  go: (tab: string) => void
}) {
  // sweep item 14: at Kinetic the next action shows once, in the header (with its Open lifecycle button), not again here
  // 19 Dec (Ameya): Zoho sales and purchases on the booking, for Admins and Sudarshan only (the server decides; RKS only)
  const zoho = useZohoBooksAccess()
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-3">
        {/* Kinetic shows the Next step card too (Siddharth, 21 Dec: match RKS) */}
        <NextStepCard f={f} steps={steps} onOpen={() => go('lifecycle')} />
        <PartiesCard f={f} />
        <RouteCard f={f} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <MblCard f={f} />
        <ContainersCard f={f} onOpen={() => go('container')} />
        <DocumentsCard f={f} onOpen={() => go('documents')} />
      </div>
      {/* 20 Dec (page plan, Ameya "Build it"): the Money and Invoices cards left the Overview. Money, invoices and Rates live on the
          Invoicing tab (profit was shown up to five times on one booking). */}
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
  // F195: a call icon beside a party with a saved number (RKS)
  const rks = useCompanyKind() === 'rks'
  const [phones, setPhones] = useState<Map<string, string | null>>(new Map())
  const ids = [f.bookingPartyId, f.shipperPartyId, f.consigneePartyId, f.notifyPartyId].filter(Boolean).join(',')
  useEffect(() => {
    if (!rks || !ids) return
    let on = true
    void supabase.from('parties').select('id, phone').in('id', ids.split(',')).then(({ data }) => { if (on) setPhones(new Map(((data as { id: string; phone: string | null }[] | null) ?? []).map((p) => [p.id, p.phone]))) })
    return () => { on = false }
  }, [rks, ids])
  const party = (label: string, name: string | null | undefined, id: string | null | undefined) => (
    <div className="relative">
      <Fact label={label} value={name} wrap />
      {name && id && phones.get(id) && <span className="absolute -top-0.5 right-0"><CallLink phone={phones.get(id)} name={name} /></span>}
    </div>
  )
  return (
    <BkCard title="Parties">
      <div className="grid grid-cols-2 gap-3">
        {party('Booking party', f.customerName, f.bookingPartyId)}
        <Fact label="Overseas agent" value={f.agentName} wrap />
        {party('Shipper', f.shipper, f.shipperPartyId)}
        {party('Consignee', f.consignee, f.consigneePartyId)}
        {party('Notify party', f.notifyParty, f.notifyPartyId)}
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
    if (!f.dbId || (f.freeDays == null && !f.doValidUpto)) { setFree(null); return }
    let live = true
    void supabase.rpc('ff_free_days', { p_ff: f.dbId }).then(({ data, error }) => { if (live) setFree(error ? null : (data as FreeDaysRow | null)) })
    return () => { live = false }
  }, [f.dbId, f.freeDays, f.doValidUpto])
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

interface FreeDaysRow { free_days: number | null; started: boolean; start?: string | null; end?: string | null; left?: number; ends_on?: string }

const fpodDiffers = (f: FfShipment) => fpodDiffersFrom(f.fpod, f.destination, f.fpodPortId, f.destinationPortId)

const addDays = (iso: string, n: number) => { const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

/**
 * Final decisions 14 Dec: the number of free days with the date they end. They start when the vessel arrives at POD, or at FPOD when FPOD differs.
 * Once started, the arrival day is day 1 (Siddharth, 23 Dec; SQL 2900); before that it is worked out from POD ETA (or FPOD ETA) and marked planned.
 */
function freeDaysText(f: FfShipment, free: FreeDaysRow | null): string {
  if (f.freeDays == null) return free?.ends_on ? `Not set. Last day to return ${bkDate(free.ends_on)}, from the DO` : ''
  const n = Number(f.freeDays)
  if (f.bookingType !== 'Import') return String(n)
  if (free?.started && free.start) return `${n}, end on ${bkDate(free.ends_on ?? addDays(free.start, n - 1))}`
  const eta = fpodDiffers(f) ? f.fpodEta : f.podEta
  return eta ? `${n}, end on ${bkDate(addDays(eta, n - 1))} (planned)` : String(n)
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
            <p className="bk-note bk-note-danger flex items-start gap-2"><AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />Still to upload: {missing.map((m) => m.label).join(', ')}.</p>
          ) : <p className="bk-note bk-note-ok">Every document needed to close is in.</p>}
        </div>
      )}
    </BkCard>
  )
}
