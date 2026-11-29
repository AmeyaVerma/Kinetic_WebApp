import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Plus, Trash2 } from 'lucide-react'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { Field, Select, TextInput } from '../ui/Field'
import { MasterPicker } from '../masters/MasterPicker'
import { PartySearchField } from '../nvocc/PartySearchField'
import { LanePortField, laneKindOf, type LaneKind } from './LanePortField'
import { RateLinesEditor, rateTotalUsd, saveRateLines, type RateLine } from './RateLines'
import { useDataStore } from '../../store/useDataStore'
import { INCOTERMS } from '../../lib/ff'
import type { FfLegDraft, FfMode } from '../../lib/types'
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
export function RksBookingWizard({ open, onClose, onCreated, initialAgentId }: { open: boolean; onClose: () => void; onCreated: (id: string) => void; /** From an agent's detail: New booking with this agent. */ initialAgentId?: string | null }) {
  const createFfShipment = useDataStore((s) => s.createFfShipment)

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
  const [legs, setLegs] = useState<FfLegDraft[]>([])

  const [commodity, setCommodity] = useState('')
  const [hsCode, setHsCode] = useState('')
  const [packages, setPackages] = useState('')
  const [packageType, setPackageType] = useState('')
  const [grossWeight, setGrossWeight] = useState('')
  const [volume, setVolume] = useState('')
  const [incoterm, setIncoterm] = useState('FOB')
  const [hazardous, setHazardous] = useState(false)

  const [vessel, setVessel] = useState<Pick>(NONE)
  const [voyage, setVoyage] = useState('')
  const [polEta, setPolEta] = useState('')
  const [polEtd, setPolEtd] = useState('')
  const [podEta, setPodEta] = useState('')

  const [line, setLine] = useState<Pick>(NONE)
  const [lineBookingNo, setLineBookingNo] = useState('')
  const [agent, setAgent] = useState<Pick>(NONE)
  const [agentContact, setAgentContact] = useState('')
  const [hblTerms, setHblTerms] = useState('')
  const [mblTerms, setMblTerms] = useState('')

  const [awbNo, setAwbNo] = useState('')
  const [airline, setAirline] = useState('')
  const [flightNo, setFlightNo] = useState('')
  const [chargeableWeight, setChargeableWeight] = useState('')
  const [vehicleNo, setVehicleNo] = useState('')
  const [lrNumber, setLrNumber] = useState('')
  const [special, setSpecial] = useState('')
  const [daysOfCredit, setDaysOfCredit] = useState(0)
  const [rates, setRates] = useState<RateLine[]>([])
  const [busy, setBusy] = useState(false)

  const isAir = mode === 'Air'
  const isRoad = mode === 'Road'
  const isSea = !isAir && !isRoad
  const isMulti = mode === 'Multimodal'
  const kind: LaneKind = laneKindOf(mode)
  const portMaster: MasterKey = kind === 'air' ? 'air_port' : kind === 'road' ? 'icd' : 'sea_port'
  const legsOk = !isMulti || (legs.length > 0 && legs.every((l) => l.originPortId && l.destinationPortId))
  const cargoOk = isConsol || (commodity.trim() && packages.trim() && packageType.trim() && grossWeight.trim())
  const valid = !!bookingType && (isConsol || !!customer.name) && !!loading.name && !!destination.name && (isSea ? !!receipt.name : true) && legsOk && !!cargoOk
  const missing: string[] = []
  if (!bookingType) missing.push('Import or Export')
  if (!isConsol && !customer.name) missing.push('booking party')
  if (isSea && !receipt.name) missing.push('Port of Receipt')
  if (!loading.name) missing.push('Port of Loading')
  if (!destination.name) missing.push('Port of Destination')
  if (!cargoOk) missing.push('cargo (commodity, packages, package type, gross weight)')

  const changeMode = (m: FfMode) => {
    if (laneKindOf(m) !== laneKindOf(mode)) { setReceipt(NONE); setLoading(NONE); setDestination(NONE) }
    if (m !== 'Multimodal') setLegs([])
    setMode(m)
  }
  const newLeg = (): FfLegDraft => ({ mode: 'Sea', origin: '', originPortId: null, destination: '', destinationPortId: null, carrier: '', vesselOrFlight: '', etd: '', eta: '' })
  const patchLeg = (i: number, p: Partial<FfLegDraft>) => setLegs((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)))

  // New booking with this agent: the agent is filled in when the wizard opens
  useEffect(() => {
    if (!open || !initialAgentId) return
    void supabase.from('agents').select('id, name').eq('id', initialAgentId).maybeSingle().then(({ data }) => { if (data) setAgent({ id: data.id as string, name: data.name as string }) })
  }, [open, initialAgentId])

  const reset = () => {
    setBookingType(null); setMode('Sea FCL'); setIsConsol(false)
    setCustomer(NONE); setShipper(NONE); setConsignee(NONE); setNotify(NONE)
    setReceipt(NONE); setLoading(NONE); setDestination(NONE); setLegs([])
    setCommodity(''); setHsCode(''); setPackages(''); setPackageType(''); setGrossWeight(''); setVolume(''); setIncoterm('FOB'); setHazardous(false)
    setVessel(NONE); setVoyage(''); setPolEta(''); setPolEtd(''); setPodEta('')
    setLine(NONE); setLineBookingNo(''); setAgent(NONE); setAgentContact(''); setHblTerms(''); setMblTerms('')
    setAwbNo(''); setAirline(''); setFlightNo(''); setChargeableWeight(''); setVehicleNo(''); setLrNumber(''); setSpecial(''); setDaysOfCredit(0); setRates([])
  }

  const submit = async () => {
    if (!valid || busy) return
    setBusy(true)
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
        incoterm,
        sellAmount: isConsol ? 0 : Math.round(rateTotalUsd(rates) * 100) / 100,
        isConsolParent: isConsol,
        specialHandling: special || null,
        daysOfCredit,
        commodity: commodity.trim(),
        hsCode,
        packages: packages.trim(),
        packageType: packageType.trim(),
        grossWeightKg: grossWeight.trim(),
        volumeM3: volume ? Number(volume) : null,
        hazmatStatus: hazardous ? 'Haz' : 'Non-Haz',
        vesselName: isSea ? vessel.name || undefined : undefined,
        voyageNo: isSea ? voyage || undefined : undefined,
        polEta: isSea ? polEta || null : null,
        polEtd: isSea ? polEtd || null : null,
        podEta: isSea ? podEta || null : null,
        lineId: line.id,
        lineName: line.name || null,
        lineBookingNo: lineBookingNo || null,
        agentRef: agent.id,
        agentName: agent.name || null,
        agentContact: agentContact || null,
        hblFreightTerms: (hblTerms || null) as 'Prepaid' | 'Collect' | null,
        mblFreightTerms: (mblTerms || null) as 'Prepaid' | 'Collect' | null,
        carrierBookingRef: isSea ? lineBookingNo || null : null,
        awbNo: isAir ? awbNo : null,
        airline: isAir ? airline : null,
        flightNo: isAir ? flightNo : null,
        chargeableWeightKg: isAir && chargeableWeight ? Number(chargeableWeight) : null,
        vehicleNo: isRoad ? vehicleNo : null,
        lrNumber: isRoad ? lrNumber : null,
      },
      [], // Rates are sell only: no buy side is entered with a booking.
      isMulti ? legs : undefined,
    )
    if (rates.length > 0) {
      const dbId = await waitForDbId(id)
      if (dbId) await saveRateLines(dbId, [], rates)
    }
    setBusy(false)
    reset()
    onCreated(id)
  }

  return (
    <Modal
      open={open}
      onClose={() => { reset(); onClose() }}
      title="New booking"
      subtitle="Import or Export first. Every list below comes from a master; type a missing value and add it to the master from here."
      wide
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <p className="text-[11px] text-muted">{valid ? '' : `Still needed: ${missing.join(', ')}.`}</p>
          <Button disabled={!valid || busy} className="disabled:opacity-50" onClick={() => void submit()}>
            {busy ? 'Creating…' : 'Confirm booking'}
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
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
              <option>Sea FCL</option><option>Sea LCL</option><option>Air</option><option>Road</option><option>Multimodal</option>
            </Select>
          </Field>
          <Field label="LCL consolidation (parent/child structure)">
            <Select value={isConsol ? 'yes' : 'no'} onChange={(e) => setIsConsol(e.target.value === 'yes')}>
              <option value="no">No, single unit</option>
              <option value="yes">Yes, parent booking with child HBLs added later</option>
            </Select>
          </Field>
        </div>

        <Section title="Parties" hint="From the Parties master.">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {!isConsol && (
              <Field label="Booking party (customer)" required>
                <PartySearchField value={customer.name} roles={['Importer', 'Exporter']} commercialRole="Customer" placeholder="Search customer..." onSelect={(p) => setCustomer({ id: p.id, name: p.name })} />
              </Field>
            )}
            <Field label="Shipper"><PartySearchField value={shipper.name} roles={['Exporter']} commercialRole="Customer" placeholder="Search shipper..." onSelect={(p) => setShipper({ id: p.id, name: p.name })} /></Field>
            <Field label="Consignee"><PartySearchField value={consignee.name} roles={['Importer']} commercialRole="Customer" placeholder="Search consignee..." onSelect={(p) => setConsignee({ id: p.id, name: p.name })} /></Field>
            <Field label="Notify party"><PartySearchField value={notify.name} roles={['Importer', 'Exporter']} commercialRole="Customer" placeholder="Search notify party..." onSelect={(p) => setNotify({ id: p.id, name: p.name })} /></Field>
          </div>
        </Section>

        <Section title="Lane" hint={isAir ? 'From the airport master.' : isRoad ? 'From the cities and ICDs master.' : 'From the ports master.'}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Port of Receipt" required={isSea}>
              <MasterPicker master={portMaster} value={receipt.name} onPick={(p) => setReceipt({ id: p.id, name: p.name })} />
            </Field>
            <Field label="Port of Loading" required>
              <MasterPicker master={portMaster} value={loading.name} onPick={(p) => setLoading({ id: p.id, name: p.name })} />
            </Field>
            <Field label="Port of Destination" required>
              <MasterPicker master={portMaster} value={destination.name} onPick={(p) => setDestination({ id: p.id, name: p.name })} />
            </Field>
          </div>
        </Section>

        {isMulti && (
          <Section title="Legs" hint="One line per leg, in order. Each leg picks its places from the master that fits its mode.">
            <div className="space-y-3">
              {legs.map((l, i) => {
                const k: LaneKind = laneKindOf(l.mode)
                return (
                  <div key={i} className="grid grid-cols-1 gap-2 rounded-btn border border-line p-3 sm:grid-cols-6">
                    <Select value={l.mode} onChange={(e) => patchLeg(i, { mode: e.target.value as FfLegDraft['mode'], origin: '', originPortId: null, destination: '', destinationPortId: null })}>
                      <option>Sea</option><option>Air</option><option>Road</option>
                    </Select>
                    <div className="sm:col-span-2"><LanePortField kind={k} value={l.origin} placeholder="From..." onSelect={(p) => patchLeg(i, { origin: p.name, originPortId: p.id })} /></div>
                    <div className="sm:col-span-2"><LanePortField kind={k} value={l.destination} placeholder="To..." onSelect={(p) => patchLeg(i, { destination: p.name, destinationPortId: p.id })} /></div>
                    <button type="button" onClick={() => setLegs((ls) => ls.filter((_, j) => j !== i))} className="flex h-9 w-9 items-center justify-center rounded-btn text-accent-coral hover:bg-surface-2"><Trash2 size={15} /></button>
                    <TextInput placeholder={l.mode === 'Road' ? 'Transporter' : l.mode === 'Air' ? 'Airline' : 'Carrier'} value={l.carrier} onChange={(e) => patchLeg(i, { carrier: e.target.value })} />
                    <TextInput placeholder={l.mode === 'Road' ? 'Vehicle' : l.mode === 'Air' ? 'Flight' : 'Vessel / voyage'} value={l.vesselOrFlight} onChange={(e) => patchLeg(i, { vesselOrFlight: e.target.value })} />
                    <TextInput type="date" value={l.etd} onChange={(e) => patchLeg(i, { etd: e.target.value })} />
                    <TextInput type="date" value={l.eta} onChange={(e) => patchLeg(i, { eta: e.target.value })} />
                  </div>
                )
              })}
              <Button size="sm" variant="secondary" onClick={() => setLegs((ls) => [...ls, newLeg()])}><Plus size={13} /> Add leg</Button>
              {legs.length === 0 && <p className="text-[11px] text-muted">A multimodal booking needs at least one leg.</p>}
            </div>
          </Section>
        )}

        <Section title="Cargo" hint="Required: commodity, packages, package type and gross weight.">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Commodity" required><TextInput value={commodity} onChange={(e) => setCommodity(e.target.value)} placeholder="e.g. General cargo" /></Field>
            <Field label="Packages" required><TextInput value={packages} onChange={(e) => setPackages(e.target.value)} inputMode="numeric" /></Field>
            <Field label="Package type" required><MasterPicker master="package_type" value={packageType} onPick={(p) => setPackageType(p.name)} placeholder="Search package type..." /></Field>
            <Field label="Gross weight (kg)" required><TextInput value={grossWeight} onChange={(e) => setGrossWeight(e.target.value)} inputMode="decimal" /></Field>
            <Field label="Volume (cbm)"><TextInput value={volume} onChange={(e) => setVolume(e.target.value)} inputMode="decimal" /></Field>
            <Field label="HS code"><TextInput value={hsCode} onChange={(e) => setHsCode(e.target.value)} /></Field>
            <Field label="Incoterm"><Select value={incoterm} onChange={(e) => setIncoterm(e.target.value)}>{INCOTERMS.map((i) => <option key={i}>{i}</option>)}</Select></Field>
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
              <Field label="Voyage"><TextInput value={voyage} onChange={(e) => setVoyage(e.target.value)} /></Field>
              <span />
              <Field label="POL ETA"><TextInput type="date" value={polEta} onChange={(e) => setPolEta(e.target.value)} /></Field>
              <Field label="POL ETD"><TextInput type="date" value={polEtd} onChange={(e) => setPolEtd(e.target.value)} /></Field>
              <Field label="POD ETA"><TextInput type="date" value={podEta} onChange={(e) => setPodEta(e.target.value)} /></Field>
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
            <Field label="Agent contact"><TextInput value={agentContact} onChange={(e) => setAgentContact(e.target.value)} placeholder="Name, phone or email" /></Field>
          </div>
        </Section>

        <Section title="Freight terms" hint="Chosen per document; there is no default.">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="HBL freight terms"><Select value={hblTerms} onChange={(e) => setHblTerms(e.target.value)}><option value="">Not set</option><option>Prepaid</option><option>Collect</option></Select></Field>
            <Field label="MBL freight terms"><Select value={mblTerms} onChange={(e) => setMblTerms(e.target.value)}><option value="">Not set</option><option>Prepaid</option><option>Collect</option></Select></Field>
          </div>
        </Section>

        {(isAir || isRoad) && (
          <Section title={isAir ? 'Air' : 'Road'}>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {isAir && (
                <>
                  <Field label="AWB number"><TextInput value={awbNo} onChange={(e) => setAwbNo(e.target.value)} /></Field>
                  <Field label="Airline"><TextInput value={airline} onChange={(e) => setAirline(e.target.value)} /></Field>
                  <Field label="Flight number"><TextInput value={flightNo} onChange={(e) => setFlightNo(e.target.value)} /></Field>
                  <Field label="Chargeable weight (kg)"><TextInput value={chargeableWeight} onChange={(e) => setChargeableWeight(e.target.value)} inputMode="decimal" /></Field>
                </>
              )}
              {isRoad && (
                <>
                  <Field label="Vehicle number"><TextInput value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value)} /></Field>
                  <Field label="LR number"><TextInput value={lrNumber} onChange={(e) => setLrNumber(e.target.value)} /></Field>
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
