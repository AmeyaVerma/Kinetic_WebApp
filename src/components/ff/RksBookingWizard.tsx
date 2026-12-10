import { useCompanyKind } from '../../lib/company'
import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { Field, Select, TextInput } from '../ui/Field'
import { MasterPicker } from '../masters/MasterPicker'
import { PartySearchField } from '../nvocc/PartySearchField'
import { laneKindOf, type LaneKind } from './LanePortField'
import { RateLinesEditor, rateTotalUsd, saveRateLines, type RateLine } from './RateLines'
import { awaitFfInsert, useDataStore } from '../../store/useDataStore'
import { useIncoterms } from '../../lib/useMasterCodes'
import type { FfMode } from '../../lib/types'
import { upperRef } from '../../lib/entryRules'
import { HsCodesField } from './HsCodesField'
import { useCurrentUser } from '../../store/useAuthStore'
import type { MasterKey } from '../../lib/masterPickers'

/** A picked master value that may still wait for approval: the name is kept, the id only when the master has it. */
interface Pick { id: string | null; name: string }
const NONE: Pick = { id: null, name: '' }

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-card border border-line bg-surface-2/30 p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</p>
      {hint && <p className="mb-3 mt-0.5 text-[11px] text-muted">{hint}</p>}
      <div className={hint ? '' : 'mt-3'}>{children}</div>
    </div>
  )
}

const waitForDbId = async (ref: string): Promise<string | null> => {
  for (let i = 0; i < 40; i++) {
    const f = useDataStore.getState().ffShipments.find((x) => x.id === ref)
    if (f?.dbId) return f.dbId
    await new Promise((r) => setTimeout(r, 400))
  }
  return null
}

/**
 * The RKS "New booking" form (Phase 3). Import or Export first and required; Port of Receipt, Port of Loading and Port of
 * Destination from the ports master; cargo required (and no ETA/ETD in it); a Vessel section with POL ETA, POL ETD and POD ETA;
 * the shipping line and its booking number; the agent from RKS's own list; HBL and MBL freight terms; and Rates with sell only.
 * Every master-backed field is the one shared MasterPicker, so a value that is not in the master can be added from here.
 */
export function RksBookingWizard({ open, onClose, onCreated, initialAgentId, reuseOf }: { open: boolean; onClose: () => void; onCreated: (id: string) => void; /** From an agent's detail: New booking with this agent. */ initialAgentId?: string | null; /** Reuse booking: the same form, empty, saved into this existing booking (same number) with a reason. */ reuseOf?: { dbId: string; ref: string } | null }) {
  const createFfShipment = useDataStore((s) => s.createFfShipment)
  const fetchFfShipments = useDataStore((s) => s.fetchFfShipments)
  const [reuseReason, setReuseReason] = useState('')

  const [bookingType, setBookingType] = useState<'Import' | 'Export' | null>(null)
  const [mode, setMode] = useState<FfMode>('Sea FCL')
  const [isConsol, setIsConsol] = useState(false)

  const [customer, setCustomer] = useState<Pick>(NONE)
  const [shipper, setShipper] = useState<Pick>(NONE)
  const [consignee, setConsignee] = useState<Pick>(NONE)
  const [notify, setNotify] = useState<Pick>(NONE)

  const [receipt, setReceipt] = useState<Pick>(NONE)
  const [loading, setLoading] = useState<Pick>(NONE)
  const [destination, setDestination] = useState<Pick>(NONE)
  const [fpod, setFpod] = useState<Pick>(NONE) // Final Destination (optional), the same field as the DSR's FPOD

  const [commodity, setCommodity] = useState('')
  const [hsCode, setHsCode] = useState('')
  const [packages, setPackages] = useState('')
  const [packageType, setPackageType] = useState('')
  const [grossWeight, setGrossWeight] = useState('')
  const [volume, setVolume] = useState('')
  const [incoterm, setIncoterm] = useState('FOB')
  const incoterms = useIncoterms()
  const [hazardous, setHazardous] = useState(false)

  const [vessel, setVessel] = useState<Pick>(NONE)
  const [voyage, setVoyage] = useState('')
  // 7 Dec (Phase 6): the voyage comes from the vessel master; its dates fill the booking and are not typed.
  const [voyageId, setVoyageId] = useState<string | null>(null)
  const [voyages, setVoyages] = useState<{ id: string; voyage: string | null; pol: string | null; pod: string | null; pol_eta: string | null; pol_etd: string | null; pod_eta: string | null }[]>([])
  useEffect(() => {
    setVoyageId(null)
    if (!vessel.id) { setVoyages([]); return }
    let live = true
    void supabase.from('vessel_voyages').select('id, voyage, pol, pod, pol_eta, pol_etd, pod_eta').eq('vessel_id', vessel.id).order('pol_etd', { ascending: false, nullsFirst: false })
      .then(({ data }) => { if (live) setVoyages((data as typeof voyages) ?? []) })
    return () => { live = false }
  }, [vessel.id])
  const [addingVoyage, setAddingVoyage] = useState(false)
  const [voyageMsg, setVoyageMsg] = useState('')
  const [voyageForm, setVoyageForm] = useState({ voyage: '', pol_eta: '', pol_etd: '', pod_eta: '' })
  const addVoyageToMaster = async () => {
    if (!vessel.id) { setVoyageMsg('Pick the vessel first.'); return }
    if (!voyageForm.voyage.trim()) { setVoyageMsg('Voyage number is required.'); return }
    const vals: Record<string, string> = { vessel_id: vessel.id }
    for (const [k, v] of Object.entries(voyageForm)) if (v.trim()) vals[k] = k === 'voyage' ? v.trim().toUpperCase() : v.trim()
    const { data, error: e } = await supabase.rpc('rks_master_add', { p_table: 'vessel_voyages', p_values: vals })
    if (e) { setVoyageMsg(e.message); return }
    const v = data as { id: string; voyage: string; pol_eta?: string | null; pol_etd?: string | null; pod_eta?: string | null; pending?: boolean }
    setVoyages((list) => [...list, { id: v.id, voyage: v.voyage, pol: null, pod: null, pol_eta: v.pol_eta ?? null, pol_etd: v.pol_etd ?? null, pod_eta: v.pod_eta ?? null }])
    setVoyage(v.voyage); setVoyageId(v.id); setPolEta(v.pol_eta ?? ''); setPolEtd(v.pol_etd ?? ''); setPodEta(v.pod_eta ?? '')
    setVoyageMsg(v.pending ? 'Voyage added and picked. It is usable now and goes to an Admin for approval.' : 'Voyage added to the vessel master and picked.')
    setAddingVoyage(false); setVoyageForm({ voyage: '', pol_eta: '', pol_etd: '', pod_eta: '' })
  }
  const [polEta, setPolEta] = useState('')
  const [polEtd, setPolEtd] = useState('')
  const [podEta, setPodEta] = useState('')

  const [line, setLine] = useState<Pick>(NONE)
  const [lineBookingNo, setLineBookingNo] = useState('')
  const [agent, setAgent] = useState<Pick>(NONE)
  const [agentBookingNo, setAgentBookingNo] = useState('')
  const [hblTerms, setHblTerms] = useState('')
  const [mblTerms, setMblTerms] = useState('')

  const [awbNo, setAwbNo] = useState('')
  const [airline, setAirline] = useState('')
  const [flightNo, setFlightNo] = useState('')
  const [chargeableWeight, setChargeableWeight] = useState('')
  const [special, setSpecial] = useState('')
  const [daysOfCredit, setDaysOfCredit] = useState(0)
  const [rates, setRates] = useState<RateLine[]>([])
  // A22: smart defaults from this party's last bookings through the same port of loading (RKS only, suggestions only; one click applies them).
  type Sug = { n: number; agent?: { id: string; name: string } | null; line?: { id: string; name: string } | null; vessel?: { id: string; name: string } | null; incoterm?: string | null; free_days?: number | null; fpod?: { id: string | null; name: string } | null; commodity?: string | null }
  const [sug, setSug] = useState<Sug | null>(null)
  const [sugGone, setSugGone] = useState(false)
  useEffect(() => {
    setSug(null); setSugGone(false)
    if (isKinetic || !customer.id || !loading.id) return
    let live = true
    void (async () => { const { data } = await supabase.rpc('rks_booking_suggestions', { p_party: customer.id, p_pol: loading.id }); if (live && data && (data as Sug).n >= 2) setSug(data as Sug) })()
    return () => { live = false }
  }, [customer.id, loading.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const applySug = () => {
    if (!sug) return
    if (sug.agent && !agent.id) setAgent({ id: sug.agent.id, name: sug.agent.name })
    if (sug.line && !line.id) setLine({ id: sug.line.id, name: sug.line.name })
    if (sug.vessel && !vessel.id && isSea) setVessel({ id: sug.vessel.id, name: sug.vessel.name })
    if (sug.incoterm) setIncoterm(sug.incoterm)
    if (sug.fpod && !fpod.name) setFpod({ id: sug.fpod.id, name: sug.fpod.name })
    if (sug.commodity && !commodity.trim()) setCommodity(sug.commodity)
    setSugGone(true)
  }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const isAdmin = useCurrentUser()?.role === 'admin'
  const [waiver, setWaiver] = useState('')
  const [waiverMsg, setWaiverMsg] = useState('')
  const approveWithoutIec = async () => {
    setWaiverMsg('')
    const { error: e } = await supabase.rpc('waive_iec_gstin', { p_party: customer.id, p_reason: waiver })
    if (e) { setWaiverMsg(e.message); return }
    setError(''); setWaiver(''); setWaiverMsg('Approved. Press Confirm booking again.')
  }
  const [overdue, setOverdue] = useState<{ count: number; amount: number; invoices: string } | null>(null)
  const [creditInfo, setCreditInfo] = useState<{ limit: number; days: number } | null>(null)

  const isAir = mode === 'Air'
  const isSea = !isAir
  const kind: LaneKind = laneKindOf(mode)
  const portMaster: MasterKey = kind === 'air' ? 'air_port' : 'sea_port'
  // Kinetic's Final Destination comes from its own city/ICD list (KP0 answer 4); RKS keeps the port list. The id lands in the same fpod_port_id column.
  const isKinetic = useCompanyKind() === 'kinetic'
  const fpodMaster: MasterKey = kind !== 'air' && isKinetic ? 'icd' : portMaster
  // Spec A5/D2: only the commodity is required with the booking party, Import/Export, the mode and the three ports.
  const cargoOk = !!commodity.trim()
  const valid = (!reuseOf || !!reuseReason.trim()) && !!bookingType && (isConsol || !!customer.name) && !!receipt.name && !!loading.name && !!destination.name && cargoOk
  const missing: string[] = []
  if (!bookingType) missing.push('Import or Export')
  if (!isConsol && !customer.name) missing.push('booking party')
  if (!receipt.name) missing.push('Port of Receipt')
  if (!loading.name) missing.push('Port of Loading')
  if (!destination.name) missing.push('Port of Destination')
  if (!cargoOk) missing.push('commodity')
  if (reuseOf && !reuseReason.trim()) missing.push('reason')

  const changeMode = (m: FfMode) => {
    if (laneKindOf(m) !== laneKindOf(mode)) { setReceipt(NONE); setLoading(NONE); setDestination(NONE); setFpod(NONE) }
    // LCL consolidation belongs to Sea LCL only: switching away turns it off (a new booking has no child HBLs yet)
    if (m !== 'Sea LCL') setIsConsol(false)
    setMode(m)
  }

  // I2: a customer with an overdue Tax Invoice shows a red banner (a warning only; the server keeps a record on the booking)
  useEffect(() => {
    if (!customer.id) { setOverdue(null); return }
    void supabase.rpc('customer_overdue', { p_party: customer.id }).then(({ data }) => {
      const d = data as { count?: number; amount?: number; invoices?: string; credit_limit?: number; credit_days?: number } | null
      setCreditInfo(d && (d.credit_limit || d.credit_days) ? { limit: d.credit_limit ?? 0, days: d.credit_days ?? 0 } : null)
      if (d && (d.count ?? 0) > 0) void Promise.resolve(supabase.rpc('log_overdue_warning', { p_party: customer.id })).catch(() => undefined)
      setOverdue(d && (d.count ?? 0) > 0 ? { count: d.count ?? 0, amount: d.amount ?? 0, invoices: d.invoices ?? '' } : null)
    })
  }, [customer.id])

  // New booking with this agent: the agent is filled in when the wizard opens
  useEffect(() => {
    if (!open || !initialAgentId) return
    void supabase.from('agents').select('id, name').eq('id', initialAgentId).maybeSingle().then(({ data }) => { if (data) setAgent({ id: data.id as string, name: data.name as string }) })
  }, [open, initialAgentId])

  const reset = () => {
    setBookingType(null); setMode('Sea FCL'); setIsConsol(false)
    setCustomer(NONE); setShipper(NONE); setConsignee(NONE); setNotify(NONE)
    setReceipt(NONE); setLoading(NONE); setDestination(NONE); setFpod(NONE)
    setCommodity(''); setHsCode(''); setPackages(''); setPackageType(''); setGrossWeight(''); setVolume(''); setIncoterm('FOB'); setHazardous(false)
    setVessel(NONE); setVoyage(''); setPolEta(''); setPolEtd(''); setPodEta('')
    setLine(NONE); setLineBookingNo(''); setAgent(NONE); setAgentBookingNo(''); setHblTerms(''); setMblTerms('')
    setAwbNo(''); setAirline(''); setFlightNo(''); setChargeableWeight(''); setSpecial(''); setDaysOfCredit(0); setRates([]); setReuseReason('')
  }

  const submit = async () => {
    if (!valid || busy) return
    setError('')
    setBusy(true)
    if (reuseOf) {
      // Reuse booking: the server (reuse_booking) clears the old booking and saves this one into the same id and number.
      // An Admin's save applies at once; a Staff save goes to Approvals as a request.
      const payload = {
        mode, booking_type: bookingType, customer_id: customer.id, customer_name: isConsol ? 'Consolidation (multiple shippers)' : customer.name,
        booking_party_id: customer.id,
        shipper: shipper.name, shipper_party_id: shipper.id, consignee: consignee.name, consignee_party_id: consignee.id, notify_party: notify.name, notify_party_id: notify.id,
        origin: receipt.name || loading.name, origin_port_id: receipt.id ?? loading.id, port_of_loading: loading.name, port_of_loading_id: loading.id,
        destination: destination.name, destination_port_id: destination.id, fpod: fpod.name || null, fpod_port_id: fpod.id, incoterm,
        sell_amount: isConsol ? 0 : Math.round(rateTotalUsd(rates) * 100) / 100, is_consol_parent: isConsol, special_handling: special || null, days_of_credit: daysOfCredit,
        commodity: commodity.trim(), hs_code: hsCode, packages: packages.trim(), package_type: packageType.trim(), net_weight_kg: grossWeight.trim() && Number.isFinite(Number(grossWeight)) ? Number(grossWeight) : null,
        volume_m3: volume ? Number(volume) : null, hazmat_status: hazardous ? 'Haz' : 'Non-Haz',
        vessel_name: isSea ? vessel.name || null : null, voyage_no: isSea ? voyage || null : null, vessel_id: isSea ? vessel.id : null, voyage_id: isSea ? voyageId : null,
        pol_eta: isSea ? polEta || null : null, pol_etd: isSea ? polEtd || null : null, pod_eta: isSea ? podEta || null : null,
        line_id: line.id, line_name: line.name || null, line_booking_no: lineBookingNo || null,
        agent_ref: agent.id, agent_name: agent.name || null, agent_booking_no: agentBookingNo || null,
        hbl_freight_terms: hblTerms || null, mbl_freight_terms: mblTerms || null,
        carrier_booking_ref: isSea ? lineBookingNo || null : null,
        awb_no: isAir ? awbNo : null, airline: isAir ? airline : null, flight_no: isAir ? flightNo : null,
        chargeable_weight_kg: isAir && chargeableWeight ? Number(chargeableWeight) : null,
        rates: rates.map((r) => ({ item_id: r.itemId, item_name: r.itemName, sac_hsn: r.sac, quantity: r.quantity || 1, unit: r.unit || 'NOS', currency: r.currency, sell_rate: r.sellRate })),
      }
      const { data, error: e } = await supabase.rpc('reuse_booking', { p_id: reuseOf.dbId, p_new: payload, p_reason: reuseReason.trim() })
      setBusy(false)
      if (e) { setError(e.message); return }
      await fetchFfShipments()
      reset()
      onCreated(String(data ?? ''))
      return
    }
    const id = createFfShipment(
      {
        mode,
        bookingType,
        customerId: customer.id,
        customerName: isConsol ? 'Consolidation (multiple shippers)' : customer.name,
        bookingPartyId: customer.id,
        shipper: shipper.name, shipperPartyId: shipper.id,
        consignee: consignee.name, consigneePartyId: consignee.id,
        notifyParty: notify.name, notifyPartyId: notify.id,
        // Port of Receipt is the lane's origin; Port of Loading and Port of Destination are separate fields.
        origin: receipt.name || loading.name,
        originPortId: receipt.id ?? loading.id,
        portOfLoading: loading.name,
        portOfLoadingId: loading.id,
        destination: destination.name,
        destinationPortId: destination.id,
        fpod: fpod.name || undefined,
        fpodPortId: fpod.id,
        incoterm,
        sellAmount: isConsol ? 0 : Math.round(rateTotalUsd(rates) * 100) / 100,
        isConsolParent: isConsol,
        specialHandling: special || null,
        daysOfCredit,
        commodity: commodity.trim(),
        hsCode,
        packages: packages.trim(),
        packageType: packageType.trim(),
        netWeightKg: grossWeight.trim() && Number.isFinite(Number(grossWeight)) ? Number(grossWeight) : null,
        volumeM3: volume ? Number(volume) : null,
        hazmatStatus: hazardous ? 'Haz' : 'Non-Haz',
        vesselName: isSea ? vessel.name || undefined : undefined,
        voyageNo: isSea ? voyage || undefined : undefined,
        vesselId: isSea ? vessel.id : null,
        voyageId: isSea ? voyageId : null,
        polEta: isSea ? polEta || null : null,
        polEtd: isSea ? polEtd || null : null,
        podEta: isSea ? podEta || null : null,
        lineId: line.id,
        lineName: line.name || null,
        lineBookingNo: lineBookingNo || null,
        agentRef: agent.id,
        agentName: agent.name || null,
        agentBookingNo: agentBookingNo || null,
        hblFreightTerms: (hblTerms || null) as 'Prepaid' | 'Collect' | null,
        mblFreightTerms: (mblTerms || null) as 'Prepaid' | 'Collect' | null,
        carrierBookingRef: isSea ? lineBookingNo || null : null,
        awbNo: isAir ? awbNo : null,
        airline: isAir ? airline : null,
        flightNo: isAir ? flightNo : null,
        chargeableWeightKg: isAir && chargeableWeight ? Number(chargeableWeight) : null,
      },
      [], // Rates are sell only: no buy side is entered with a booking.
      undefined,
    )
    const outcome = await awaitFfInsert(id)
    if (!outcome.ok) {
      // the server refused the booking: say why and keep what was typed
      setBusy(false)
      setError(outcome.message)
      return
    }
    if (rates.length > 0) {
      const dbId = outcome.dbId || (await waitForDbId(outcome.id))
      if (dbId) await saveRateLines(dbId, [], rates)
    }
    setBusy(false)
    reset()
    onCreated(outcome.id)
  }

  return (
    <Modal
      open={open}
      onClose={() => { reset(); onClose() }}
      title={reuseOf ? `Reuse booking ${reuseOf.ref}` : 'New booking'}
      subtitle={reuseOf ? 'All fields start empty and are saved into this same booking, keeping its number. The old details are kept in the history and the old documents stay under Previous use.' : "Import or Export first. Required: commodity. Every list below comes from a master; type a missing value and add it to the master from here."}
      wide
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <p className={`text-[11px] ${error ? 'font-medium text-accent-coral' : 'text-muted'}`}>{error || (valid ? 'Required: commodity.' : `Still needed: ${missing.join(', ')}.`)}</p>
          <Button disabled={!valid || busy} why={busy ? 'Saving the booking' : `Still needed: ${missing.join(', ')}`} className="disabled:opacity-50" onClick={() => void submit()}>
            {busy ? (reuseOf ? 'Saving…' : 'Creating…') : reuseOf ? 'Confirm reuse' : 'Confirm booking'}
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        {reuseOf && (
          <Section title="Reason (required)" hint="Why is this booking being reused? It is logged with who and when, and shown to the Admin who approves it.">
            <TextInput value={reuseReason} onChange={(e) => setReuseReason(e.target.value)} placeholder="For example: customer cancelled, booking given to another customer" />
          </Section>
        )}
        <Section title="Import or Export" hint="Required. It decides the lifecycle and the documents that follow.">
          <div className="grid grid-cols-2 gap-3">
            {(['Export', 'Import'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setBookingType(t)}
                className={`rounded-btn border px-4 py-3 text-sm font-semibold transition-colors ${bookingType === t ? 'border-primary bg-primary text-white' : 'border-line bg-surface text-heading hover:bg-surface-2'}`}
              >
                {t}
              </button>
            ))}
          </div>
        </Section>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Mode">
            <Select value={mode} onChange={(e) => changeMode(e.target.value as FfMode)}>
              <option>Sea FCL</option><option>Sea LCL</option><option>Air</option>
            </Select>
          </Field>
          {mode === 'Sea LCL' && (
            <Field label="LCL consolidation (parent/child structure)">
              <Select value={isConsol ? 'yes' : 'no'} onChange={(e) => setIsConsol(e.target.value === 'yes')}>
                <option value="no">No, single unit</option>
                <option value="yes">Yes, parent booking with child HBLs added later</option>
              </Select>
            </Field>
          )}
        </div>

        {!isAdmin && /IEC and GSTIN are needed|tax or company ID before the first booking/.test(error) && <p className="text-xs font-medium text-wa">Ask Admin to approve this customer. Admin can add the customer without them, with a reason.</p>}
        {isAdmin && customer.id && /IEC and GSTIN are needed|tax or company ID before the first booking/.test(error) && (
          <div className="space-y-2 rounded-btn border border-line bg-surface-2/50 p-3">
            <p className="text-xs text-heading">IEC and GSTIN (or, for a foreign customer, its country and tax ID) are needed before the first booking. Add with a reason; the reason is kept on the customer and audited.</p>
            <div className="flex gap-2"><TextInput value={waiver} onChange={(e) => setWaiver(e.target.value)} placeholder="Reason (required)" /><Button size="sm" disabled={!waiver.trim()} onClick={() => void approveWithoutIec()}>Add with a reason</Button></div>
          </div>
        )}
        {waiverMsg && <p className="text-xs text-muted">{waiverMsg}</p>}
        {overdue && (
          <p className="rounded-btn border border-[#FECACA] bg-ers px-4 py-3 text-sm font-medium text-er">
            This customer has {overdue.count} overdue tax invoice{overdue.count === 1 ? '' : 's'} worth {overdue.amount.toLocaleString()}: {overdue.invoices}. You can still book; this is a warning and it is logged.{creditInfo ? ` Credit limit ${creditInfo.limit.toLocaleString()}, ${creditInfo.days} days.` : ''}
          </p>
        )}
        <Section title="Parties" hint="From the Parties master.">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {!isConsol && (
              <Field label="Booking party (customer)" required>
                <PartySearchField allowAdd value={customer.name} roles={['Importer', 'Exporter']} commercialRole="Customer" placeholder="Search customer..." onSelect={(p) => setCustomer({ id: p.id, name: p.name })} />
              </Field>
            )}
            <Field label="Shipper"><PartySearchField allowAdd value={shipper.name} roles={['Exporter']} commercialRole="Customer" placeholder="Search shipper..." onSelect={(p) => setShipper({ id: p.id, name: p.name })} /></Field>
            <Field label="Consignee"><PartySearchField allowAdd value={consignee.name} roles={['Importer']} commercialRole="Customer" placeholder="Search consignee..." onSelect={(p) => setConsignee({ id: p.id, name: p.name })} /></Field>
            <Field label="Notify party"><PartySearchField allowAdd value={notify.name} roles={['Importer', 'Exporter']} commercialRole="Customer" placeholder="Search notify party..." onSelect={(p) => setNotify({ id: p.id, name: p.name })} /></Field>
          </div>
        </Section>

        <Section title="Lane" hint={isAir ? 'From the airport master.' : 'From the ports master.'}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Port of Receipt" required>
              <MasterPicker master={portMaster} value={receipt.name} onPick={(p) => setReceipt({ id: p.id, name: p.name })} />
            </Field>
            <Field label="Port of Loading" required>
              <MasterPicker master={portMaster} value={loading.name} onPick={(p) => setLoading({ id: p.id, name: p.name })} />
            </Field>
            <Field label="Port of Destination" required>
              <MasterPicker master={portMaster} value={destination.name} onPick={(p) => setDestination({ id: p.id, name: p.name })} />
            </Field>
            <Field label="Final Destination">
              <MasterPicker master={fpodMaster} value={fpod.name} onPick={(p) => setFpod({ id: p.id, name: p.name })} />
            </Field>
          </div>
        </Section>

        {sug && !sugGone && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-primary/30 bg-primary/5 px-4 py-2.5 text-xs" data-testid="smart-defaults">
            <span className="text-body">Suggested from the last {sug.n} bookings of {customer.name} from {loading.name}: {[sug.agent && `agent ${sug.agent.name}`, sug.line && `line ${sug.line.name}`, sug.vessel && `vessel ${sug.vessel.name}`, sug.incoterm && `incoterm ${sug.incoterm}`, sug.free_days != null && `${sug.free_days} free days`, sug.fpod && `final destination ${sug.fpod.name}`, sug.commodity && `commodity ${sug.commodity}`].filter(Boolean).join(', ') || 'nothing common yet'}. Only empty boxes are filled; you can change any of them.</span>
            <span className="flex gap-2"><Button size="sm" onClick={applySug}>Use these</Button><Button size="sm" variant="ghost" onClick={() => setSugGone(true)}>No thanks</Button></span>
          </div>
        )}
        <Section title="Cargo" hint="Required: commodity. Packages, package type and weight can be added later; documents that need them will warn.">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Commodity" required help="What is being shipped, in plain words, for example Cotton garments. This is the only cargo detail that must be filled in."><TextInput value={commodity} onChange={(e) => setCommodity(e.target.value)} placeholder="e.g. General cargo" /></Field>
            <Field label="Packages"><TextInput value={packages} onChange={(e) => setPackages(e.target.value)} inputMode="numeric" /></Field>
            <Field label="Package type"><MasterPicker master="package_type" value={packageType} onPick={(p) => setPackageType(p.name)} placeholder="Search package type..." /></Field>
            <Field label="Net weight (kg)"><TextInput value={grossWeight} onChange={(e) => setGrossWeight(e.target.value)} inputMode="decimal" /></Field>
            <Field label="Volume (cbm)"><TextInput value={volume} onChange={(e) => setVolume(e.target.value)} inputMode="decimal" /></Field>
            <Field label="HS codes"><HsCodesField value={hsCode} onChange={setHsCode} /></Field>
            <Field label="Incoterm"><Select value={incoterm} onChange={(e) => setIncoterm(e.target.value)}>{incoterms.map((i) => <option key={i}>{i}</option>)}</Select></Field>
            <Field label="Hazardous">
              <Select value={hazardous ? 'yes' : 'no'} onChange={(e) => setHazardous(e.target.value === 'yes')}>
                <option value="no">Non-hazardous</option>
                <option value="yes">Hazardous, MSDS required</option>
              </Select>
            </Field>
          </div>
        </Section>

        {isSea && (
          <Section title="Vessel" hint="Vessel from the Vessels master. The dates are the vessel's schedule: arrival and departure at the port of loading, arrival at the port of destination.">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field label="Vessel name"><MasterPicker master="vessel" value={vessel.name} onPick={(p) => setVessel({ id: p.id, name: p.name })} /></Field>
              <Field label="Voyage">
                <TextInput
                  list="rks-wiz-voyages"
                  value={voyage}
                  placeholder={voyages.length ? 'Type or pick a voyage' : 'Type the voyage'}
                  onChange={(e) => {
                    const t = e.target.value
                    const v = voyages.find((x) => (x.voyage ?? '').toLowerCase() === t.trim().toLowerCase())
                    setVoyage(v?.voyage ?? t)
                    setVoyageId(v?.id ?? null)
                    if (v) { setPolEta(v.pol_eta ?? ''); setPolEtd(v.pol_etd ?? ''); setPodEta(v.pod_eta ?? '') }
                  }}
                />
                <datalist id="rks-wiz-voyages">
                  {voyages.map((v) => <option key={v.id} value={v.voyage ?? ''}>{v.pol || v.pod ? `${v.pol ?? '?'} → ${v.pod ?? '?'}` : ''}</option>)}
                </datalist>
              </Field>
              <div className="flex items-end pb-1">
                {vessel.id && !addingVoyage && <button type="button" className="text-[11px] text-primary underline" onClick={() => { setVoyageMsg(''); setAddingVoyage(true) }}>+ Add this voyage to the vessel master</button>}
                {voyageMsg && <span className="text-[11px] text-muted">{voyageMsg}</span>}
              </div>
              {addingVoyage && (
                <div className="col-span-full space-y-2 rounded-btn border border-primary/40 p-3">
                  <p className="text-[12px] font-semibold text-heading">Add a voyage to {vessel.name}</p>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {([['voyage', 'Voyage no. *', 'text'], ['pol_eta', 'POL ETA', 'date'], ['pol_etd', 'POL ETD', 'date'], ['pod_eta', 'POD ETA', 'date']] as const).map(([k, l, t]) => (
                      <label key={k} className="block text-[11px] text-muted">{l}<TextInput className="mt-0.5" type={t} value={voyageForm[k]} onChange={(e) => setVoyageForm((f) => ({ ...f, [k]: e.target.value }))} /></label>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => void addVoyageToMaster()}>{isAdmin ? 'Save to master' : 'Send for approval'}</Button>
                    <Button size="sm" variant="ghost" onClick={() => setAddingVoyage(false)}>Cancel</Button>
                  </div>
                </div>
              )}
              <Field label="POL ETA"><TextInput type="date" value={polEta} disabled={!!voyageId} onChange={(e) => setPolEta(e.target.value)} /></Field>
              <Field label="POL ETD"><TextInput type="date" value={polEtd} disabled={!!voyageId} onChange={(e) => setPolEtd(e.target.value)} /></Field>
              <Field label="POD ETA"><TextInput type="date" value={podEta} disabled={!!voyageId} onChange={(e) => setPodEta(e.target.value)} /></Field>
              {voyageId && <p className="col-span-full text-[11px] text-muted">The dates come from the vessel master; change them there. A voyage can also be added on the booking after it is saved.</p>}
            </div>
          </Section>
        )}

        {isSea && (
          <Section title="Line" hint="The shipping line from the Lines master, and the booking number the line gave us.">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Shipping line"><MasterPicker master="line" value={line.name} onPick={(p) => setLine({ id: p.id, name: p.name })} /></Field>
              <Field label="Line's booking number"><TextInput value={lineBookingNo} onChange={(e) => setLineBookingNo(e.target.value)} /></Field>
            </div>
          </Section>
        )}

        <Section title="Agent" hint="From RKS's own agent list.">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Agent"><MasterPicker master="agent" value={agent.name} onPick={(p) => setAgent({ id: p.id, name: p.name })} /></Field>
            <Field label="Agent booking no." help="The agent's own reference for this shipment. Up to 40 characters, saved in capitals."><TextInput value={agentBookingNo} maxLength={40} onChange={(e) => setAgentBookingNo(upperRef(e.target.value))} placeholder="The agent's own reference" /></Field>
          </div>
        </Section>

        <Section title="Freight terms" hint="Chosen per document; there is no default.">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="HBL freight terms"><Select value={hblTerms} onChange={(e) => setHblTerms(e.target.value)}><option value="">Not set</option><option>Prepaid</option><option>Collect</option></Select></Field>
            <Field label="MBL freight terms"><Select value={mblTerms} onChange={(e) => setMblTerms(e.target.value)}><option value="">Not set</option><option>Prepaid</option><option>Collect</option></Select></Field>
          </div>
        </Section>

        {isAir && (
          <Section title="Air">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {isAir && (
                <>
                  <Field label="AWB number"><TextInput value={awbNo} onChange={(e) => setAwbNo(e.target.value)} /></Field>
                  <Field label="Flight number"><TextInput value={flightNo} onChange={(e) => setFlightNo(e.target.value)} /></Field>
                  <Field label="Chargeable weight (kg)"><TextInput value={chargeableWeight} onChange={(e) => setChargeableWeight(e.target.value)} inputMode="decimal" /></Field>
                </>
              )}
            </div>
          </Section>
        )}

        <Section title="Rates" hint="What the customer is charged. Sell only; there is no buy side here.">
          <RateLinesEditor lines={rates} onChange={setRates} />
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Special handling"><TextInput value={special} onChange={(e) => setSpecial(e.target.value)} placeholder="None" /></Field>
            <Field label="Days of credit">
              <TextInput type="number" min={0} max={75} value={daysOfCredit || ''} onChange={(e) => setDaysOfCredit(Math.max(0, Math.min(75, +e.target.value || 0)))} placeholder="0" />
            </Field>
          </div>
        </Section>
      </div>
    </Modal>
  )
}
