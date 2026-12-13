import { useCompanyKind } from '../../lib/company'
import { useEffect, useMemo, useState } from 'react'
import { isUuid } from '../../lib/uuid'
import { Trash2, Plus } from 'lucide-react'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { Field, Select, TextInput } from '../ui/Field'
import { AddableSelect } from '../ui/AddableSelect'
import { PartySearchField } from './PartySearchField'
import { VesselSearchField } from './VesselSearchField'
import { PortSearchField } from './PortSearchField'
import { useDataStore } from '../../store/useDataStore'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { supabase } from '../../lib/supabaseClient'
import type { ChargeLine, Direction, FreightTerms } from '../../lib/types'
import { ItemPickField } from '../invoicing/ItemSearch'

interface DraftCharge {
  chargeCodeId: string
  /** The Invoice Items master item's name, kept for display. */
  name: string
  amount: number
  currency: 'USD' | 'INR'
  vendorId: string | null
}


interface Props {
  open: boolean
  onClose: () => void
  onCreated: (bookingId: string) => void
}

export function NewBookingWizard({ open, onClose, onCreated }: Props) {
  const createBooking = useDataStore((s) => s.createBooking)
  const masters = useDataStore((s) => s.masters)
  const addMasterOption = useDataStore((s) => s.addMasterOption)
  const fetchContainerTypes = useDataStore((s) => s.fetchContainerTypes)
  const currentUser = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const isAdmin = (viewAsRole ?? currentUser?.role) === 'admin'
  const actor = currentUser?.name ?? 'Ops'
  const [step, setStep] = useState<1 | 2>(1)

  // Step 1 — header (doc §1 field grid)
  const [customerId, setCustomerId] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [direction, setDirection] = useState<Direction>('Export')
  const [bookingDate, setBookingDate] = useState(new Date().toISOString().slice(0, 10))
  const [principal, setPrincipal] = useState('Kinetic Line')
  const [shipper, setShipper] = useState('')
  const [consignee, setConsignee] = useState('')
  const [originAgentId, setOriginAgentId] = useState('')
  const [originAgentName, setOriginAgentName] = useState('')
  const [destAgentId, setDestAgentId] = useState('')
  const [destAgentName, setDestAgentName] = useState('')
  const [freeDaysOrigin, setFreeDaysOrigin] = useState(7)
  const [freeDaysDest, setFreeDaysDest] = useState(14)
  const [transitTime, setTransitTime] = useState(7)
  const [vesselId, setVesselId] = useState('')
  const [vesselName, setVesselName] = useState('')
  const [voyageNo, setVoyageNo] = useState('')
  const [etd, setEtd] = useState('')
  const [eta, setEta] = useState('')
  const [voyages, setVoyages] = useState<{ id: string; voyage: string | null; etd: string | null; eta: string | null }[]>([])
  const [portOfReceipt, setPortOfReceipt] = useState('')
  const [pol, setPol] = useState('')
  const [pod, setPod] = useState('')
  const [finalPlaceOfDischarge, setFinalPlaceOfDischarge] = useState('')
  // No default (spec v2). This used to start at 'Prepaid', so a booking could
  // be created -- and a BL issued -- Prepaid without anybody choosing it. Four
  // of the five live bookings read Prepaid for exactly that reason.
  const [freightTerms, setFreightTerms] = useState<FreightTerms | ''>('')
  const [surveyorId, setSurveyorId] = useState('')
  const [emptyYardId, setEmptyYardId] = useState('')
  const [containerType, setContainerType] = useState('40HC')
  const [containerQty, setContainerQty] = useState(1)
  const [commodity, setCommodity] = useState('')
  const [packages, setPackages] = useState(0)
  const [packageType, setPackageType] = useState('')
  const [packageTypeOptions, setPackageTypeOptions] = useState<{ code: string; label: string }[]>([])
  const [grossWeightKg, setGrossWeightKg] = useState(0)

  /* Depots and surveyors come from Master Data, never from a list kept in
     this form. The form used to hold its own 13 depots and 1 surveyor, so a
     booking stored an id that Master Data had never heard of and the Parties
     tab reported "No depots added yet" for a booking that plainly had one. */
  const [depotOptions, setDepotOptions] = useState<{ id: string; name: string }[]>([])
  const [surveyorOptions, setSurveyorOptions] = useState<{ id: string; name: string }[]>([])

  useEffect(() => {
    supabase
      .from('package_types')
      .select('code,name,common,active')
      .neq('active', false)
      .order('name', { ascending: true })
      .then(({ data }) => {
        // common types first, then the rest, shown as "Pallet (PX)"
        const rows = ((data ?? []) as { code: string; name: string | null; common: boolean }[]).map((r) => ({ code: r.code, common: !!r.common, label: r.name && r.name !== r.code ? `${r.name} (${r.code})` : r.code }))
        setPackageTypeOptions([...rows.filter((r) => r.common), ...rows.filter((r) => !r.common)])
      })
    supabase
      .from('empty_depots')
      .select('id,name')
      .order('name', { ascending: true })
      .then(({ data }) => setDepotOptions((data as { id: string; name: string }[]) ?? []))
    supabase
      .from('surveyors')
      .select('id,name')
      .order('name', { ascending: true })
      .then(({ data }) => setSurveyorOptions((data as { id: string; name: string }[]) ?? []))
    fetchContainerTypes()
  }, [fetchContainerTypes])

  // Step 2 — costing (doc §2)
  const [costingLaterTick, setCostingLater] = useState(false)
  const [chargeLines, setChargeLines] = useState<DraftCharge[]>([
    { chargeCodeId: '', name: '', amount: 0, currency: 'USD', vendorId: null },
  ])

  useEffect(() => {
    if (!isUuid(vesselId)) {
      setVoyages([])
      return
    }
    supabase
      .from('vessel_voyages')
      .select('id,voyage,etd,eta')
      .eq('vessel_id', vesselId)
      .order('eta', { ascending: false })
      .then(({ data }) => setVoyages((data as typeof voyages) ?? []))
  }, [vesselId])

  const rateTotal = useMemo(() => {
    // Demo total at a flat FX for display only (real FX comes from currency master later)
    const fx = (c: DraftCharge) => (c.currency === 'INR' ? c.amount / 84 : c.amount)
    return chargeLines.reduce((a, c) => a + fx(c), 0)
  }, [chargeLines])

  // Sea port name -> country, for the lane warning below.
  const [portCountry, setPortCountry] = useState<Record<string, string>>({})
  useEffect(() => {
    void (async () => {
      const { data } = await supabase.from('sea_ports').select('name, country').limit(2000)
      setPortCountry(Object.fromEntries(((data as { name: string; country: string | null }[]) ?? []).map((p) => [p.name, (p.country ?? '').toUpperCase()])))
    })()
  }, [])
  const isIndia = (name: string) => /^(IN|INDIA)$/.test(portCountry[name] ?? '')
  const known = (name: string) => name in portCountry
  const etaBeforeEtd = !!etd && !!eta && eta < etd
  // Warning only (default for Q13): an export loads at an Indian port, an import discharges at one.
  const laneWarning =
    direction === 'Export' && pol && known(pol) && !isIndia(pol)
      ? 'An Export must start at an Indian port, and the Port of Loading is not one.'
      : direction === 'Import' && pod && known(pod) && !isIndia(pod)
        ? 'An Import must end at an Indian port, and the Port of Destination is not one.'
        : null

  // K6: customer, POL, POD, container type and quantity are needed before a booking is saved as Booked, and the direction must match the ports.
  const step1Valid =
    !etaBeforeEtd &&
    !laneWarning &&
    !!pol &&
    !!pod &&
    !!customerId &&
    !!direction &&
    !!bookingDate &&
    !!principal.trim() &&
    !!originAgentId &&
    !!destAgentId &&
    !!vesselId &&
    !!freightTerms &&
    freeDaysOrigin >= 0 &&
    freeDaysDest >= 0 &&
    transitTime >= 0 &&
    !!surveyorId &&
    !!emptyYardId &&
    !!containerType &&
    containerQty >= 1

  // Full check #22: the disabled Next says which fields are still needed, in the order the form shows them.
  const step1Missing: string[] = [
    !customerId && 'booking party',
    !direction && 'direction',
    !bookingDate && 'booking date',
    !principal.trim() && 'principal',
    !originAgentId && 'origin agent',
    !destAgentId && 'destination agent',
    !vesselId && 'vessel',
    !pol && 'port of loading',
    !pod && 'port of destination',
    !freightTerms && 'freight terms',
    !(freeDaysOrigin >= 0) && 'free days (origin)',
    !(freeDaysDest >= 0) && 'free days (destination)',
    !(transitTime >= 0) && 'transit time',
    !surveyorId && 'surveyor',
    !emptyYardId && 'empty container yard',
    !containerType && 'container type',
    !(containerQty >= 1) && 'container quantity',
  ].filter((x): x is string => !!x)
  const step1Why = step1Valid ? '' : step1Missing.length
    ? `Still needed: ${step1Missing.join(', ')}.`
    : laneWarning ?? (etaBeforeEtd ? 'The ETA is before the ETD.' : '')

  const reset = () => {
    setStep(1)
    setCustomerId('')
    setCustomerName('')
    setShipper('')
    setConsignee('')
    setOriginAgentId('')
    setOriginAgentName('')
    setDestAgentId('')
    setDestAgentName('')
    setVesselId('')
    setVesselName('')
    setVoyageNo('')
    setEtd('')
    setEta('')
    setPortOfReceipt('')
    setPol('')
    setPod('')
    setFinalPlaceOfDischarge('')
    setChargeLines([
      { chargeCodeId: '', name: '', amount: 0, currency: 'USD', vendorId: null },
    ])
  }

  const [createError, setCreateError] = useState<string | null>(null)

  const hasPricedLine = chargeLines.some((c) => c.amount > 0 && c.chargeCodeId)

  // Credit limit against what the customer has unpaid (REQ-048). When it is over, the database saves the new
  // booking On hold and raises a credit-hold approval, so this line tells the booker what will happen.
  const [credit, setCredit] = useState<{ limit: number | null; cur: string; cia: boolean; used: number; over: boolean } | null>(null)
  // Z4: a yes/no overdue warning from Zoho, no figures; only for a customer whose terms are set, and only once Zoho has been checked.
  const [zohoOverdue, setZohoOverdue] = useState<{ overdue: boolean; invoices?: number } | null>(null)
  useEffect(() => {
    setZohoOverdue(null)
    if (!customerId) return
    void Promise.resolve(supabase.rpc('customer_overdue_flag', { p_party: customerId })).then(({ data }) => { if (data) setZohoOverdue(data as { overdue: boolean; invoices?: number }) })
  }, [customerId])
  useEffect(() => {
    setCredit(null)
    if (!customerId) return
    void (async () => {
      const { data } = await supabase.rpc('customer_credit', { p_party: customerId })
      const r = (data as { credit_limit: number | null; credit_currency: string | null; cash_in_advance: boolean; used_inr: number }[] | null)?.[0]
      if (!r) return
      let limitInr = r.credit_limit === null ? null : Number(r.credit_limit)
      if (limitInr !== null && r.credit_currency && r.credit_currency !== 'INR') {
        const { data: rate } = await supabase.rpc('fx_rate_on', { p_currency: r.credit_currency, p_date: new Date().toISOString().slice(0, 10) })
        limitInr = rate ? limitInr * Number(rate) : null
      }
      setCredit({ limit: r.credit_limit === null ? null : Number(r.credit_limit), cur: r.credit_currency ?? 'INR', cia: r.cash_in_advance, used: Number(r.used_inr), over: limitInr !== null && Number(r.used_inr) > limitInr })
    })()
  }, [customerId])

  // Kinetic money rule: staff never see or type sell or buy rates. Their booking is created "Costing later";
  // an Admin enters the charges on the booking.
  const staffNoRates = useCompanyKind() === 'kinetic' && !isAdmin
  const submit = async (laterOverride = false) => {
    setCreateError(null)
    if (!vesselId || !customerId) return
    const costingLater = laterOverride || costingLaterTick
    if (!hasPricedLine && !costingLater) {
      setCreateError('Enter at least one charge with an amount, or tick "Costing later".')
      return
    }
    const charges: Omit<ChargeLine, 'id' | 'bookingId'>[] = chargeLines
      .filter((c) => c.amount > 0 && c.chargeCodeId)
      .map((c) => ({
        chargeCodeId: c.chargeCodeId,
        chargeName: c.name || 'Charge',
        type: 'sell' as const,
        amount: c.amount,
        currency: c.currency,
        vendorId: c.vendorId,
      }))
    const id = await createBooking(
      {
        direction,
        bookingPartyId: customerId,
        bookingPartyName: customerName,
        bookingDate,
        principal,
        shipper,
        consignee,
        notifyParty: 'Same as consignee',
        originAgentId: originAgentId || null,
        destinationAgentId: destAgentId || null,
        freeDaysOrigin,
        freeDaysDest,
        transitTime,
        vesselId,
        vesselName,
        voyageNo,
        portOfReceipt,
        pol,
        pod,
        finalPlaceOfDischarge,
        etd,
        eta,
        freightTerms: freightTerms || null,
        // The documents read depotId / surveyorRefId; the older
        // emptyYardId / surveyorId are kept in step so both sides of the
        // booking agree rather than a CRO printing a blank depot.
        surveyorId: surveyorId || null,
        emptyYardId: emptyYardId || null,
        depotId: emptyYardId || null,
        surveyorRefId: surveyorId || null,
        containerType,
        containerQty,
        containerNos: [],
        costingLater: costingLater && !hasPricedLine,
        commodity,
        hsCode: '',
        packages,
        packageType,
        grossWeightKg,
        sealNo: '',
      },
      charges,
      { actor, isAdmin },
    )
    // A booking with no server-allocated reference is exactly the collision
    // this change exists to stop, so nothing is created rather than falling
    // back to a number made up in the browser.
    if (!id) {
      setCreateError(
        'Could not allocate a booking number. Nothing was created — check your connection and try again.',
      )
      return
    }

    reset()
    onCreated(id)
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        reset()
        onClose()
      }}
      title={step === 1 ? 'New booking — header' : 'New booking — costing'}
      subtitle={`Step ${step} of 2 · NVOCC module`}
      wide
      footer={
        <>
          {step === 2 && (
            <Button variant="secondary" onClick={() => setStep(1)}>
              Back
            </Button>
          )}
          {step === 1 ? (
            <div className="flex items-center gap-3">
              {step1Why && <p className="max-w-md text-right text-xs text-muted" role="status">{step1Why}</p>}
              {staffNoRates ? (
                <Button disabled={!step1Valid} title={step1Why || undefined} onClick={() => void submit(true)} className="disabled:opacity-50">
                  Create booking
                </Button>
              ) : (
              <Button disabled={!step1Valid} title={step1Why || undefined} onClick={() => setStep(2)} className="disabled:opacity-50">
                Next — costing
              </Button>
              )}
              {staffNoRates && createError && <p className="text-sm text-red-600">{createError}</p>}
            </div>
          ) : (
            <div className="flex items-center gap-3">
              {createError && <p className="text-sm text-red-600">{createError}</p>}
              <Button onClick={() => void submit()} disabled={!hasPricedLine && !costingLaterTick} className="disabled:opacity-50">
                Create booking
              </Button>
            </div>
          )}
        </>
      }
    >
      {step === 1 ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Booking party (Parties master)" required>
            <PartySearchField
              value={customerName}
              roles={['Importer', 'Exporter']}
              commercialRole="Customer"
              placeholder="Search customer…"
              onSelect={(p) => {
                setCustomerId(p.id)
                setCustomerName(p.name)
              }}
            />
          </Field>
          {zohoOverdue?.overdue && <p className="rounded-btn bg-was px-3 py-2 text-xs font-semibold text-wa sm:col-span-2">This customer has {zohoOverdue.invoices} overdue invoice{zohoOverdue.invoices === 1 ? '' : 's'} in Zoho. Check with Accounts before you confirm this booking.</p>}
          {credit && (
            <p className={`text-xs sm:col-span-2 ${credit.over ? 'text-accent-coral' : 'text-muted'}`}>
              {credit.cia ? 'This customer is cash in advance only. ' : ''}
              Credit limit {credit.limit === null ? 'not set' : `${credit.cur} ${credit.limit.toLocaleString('en-IN')}`}; unpaid invoice records ₹{credit.used.toLocaleString('en-IN')}.
              {credit.over ? ' The customer is over the limit: this booking will be saved On hold and sent for credit approval.' : ''}
            </p>
          )}
          <Field label="Direction" required>
            <Select value={direction} onChange={(e) => setDirection(e.target.value as Direction)}>
              <option>Export</option>
              <option>Import</option>
            </Select>
          </Field>
          <Field label="Booking date" required>
            <TextInput type="date" value={bookingDate} onChange={(e) => setBookingDate(e.target.value)} />
          </Field>
          <Field label="Principal" required>
            <TextInput value={principal} onChange={(e) => setPrincipal(e.target.value)} />
          </Field>
          <Field label="Shipper (Parties master)">
            <PartySearchField
              value={shipper}
              roles={['Exporter']}
              placeholder="Search shipper…"
              onSelect={(p) => setShipper(p.name)}
            />
          </Field>
          <Field label="Consignee (Parties master)">
            <PartySearchField
              value={consignee}
              roles={['Importer']}
              placeholder="Search consignee…"
              onSelect={(p) => setConsignee(p.name)}
            />
          </Field>
          <Field label="Origin agent (Parties master)" required>
            <PartySearchField
              value={originAgentName}
              roles={['Forwarder']}
              commercialRole="Agent"
              placeholder="Search agent…"
              onSelect={(p) => {
                setOriginAgentId(p.id)
                setOriginAgentName(p.name)
              }}
            />
          </Field>
          <Field label="Destination agent (Parties master)" required>
            <PartySearchField
              value={destAgentName}
              roles={['Forwarder']}
              commercialRole="Agent"
              placeholder="Search agent…"
              onSelect={(p) => {
                setDestAgentId(p.id)
                setDestAgentName(p.name)
              }}
            />
          </Field>
          <Field label="Vessel (Vessels master)" required>
            <VesselSearchField
              value={vesselName}
              onSelect={(v) => {
                setVesselId(v.id)
                setVesselName(v.name)
                setVoyageNo('')
                setEtd('')
                setEta('')
              }}
            />
          </Field>
          <Field label="Voyage no.">
            {voyages.length > 0 ? (
              <Select
                value={voyageNo}
                onChange={(e) => {
                  const v = voyages.find((x) => x.voyage === e.target.value)
                  setVoyageNo(e.target.value)
                  setEtd(v?.etd ?? etd)
                  setEta(v?.eta ?? eta)
                }}
              >
                <option value="">—</option>
                {voyages.map((v) => (
                  <option key={v.id} value={v.voyage ?? ''}>{v.voyage || '(untitled)'}</option>
                ))}
              </Select>
            ) : (
              <TextInput
                value={voyageNo}
                placeholder={vesselId ? 'No voyages on file' : 'Pick a vessel first'}
                onChange={(e) => setVoyageNo(e.target.value)}
              />
            )}
          </Field>
          <Field label="ETD (origin)">
            <TextInput type="date" value={etd} onChange={(e) => setEtd(e.target.value)} />
          </Field>
          <Field label="ETA (destination)">
            <TextInput type="date" value={eta} onChange={(e) => setEta(e.target.value)} />
          </Field>
          {etaBeforeEtd && <p className="text-xs text-accent-coral sm:col-span-2">ETA cannot be before ETD.</p>}
          {laneWarning && <p className="text-xs font-semibold text-red-600 sm:col-span-2">{laneWarning} Fix it before saving.</p>}
          <Field label="Port of Receipt (Sea Ports master)">
            <PortSearchField value={portOfReceipt} placeholder="Search port…" onSelect={setPortOfReceipt} />
          </Field>
          <Field label="Port of Loading (Sea Ports master)" required>
            <PortSearchField value={pol} placeholder="Search port…" onSelect={setPol} />
          </Field>
          <Field label="Port of Destination (Sea Ports master)" required>
            <PortSearchField value={pod} placeholder="Search port…" onSelect={setPod} />
          </Field>
          <Field label="Final Place of Discharge (Sea Ports master)">
            <PortSearchField value={finalPlaceOfDischarge} placeholder="Search port…" onSelect={setFinalPlaceOfDischarge} />
          </Field>
          <Field label="Freight terms" required>
            <Select
              value={freightTerms}
              onChange={(e) => setFreightTerms(e.target.value as FreightTerms | '')}
            >
              <option value="">— choose PREPAID or COLLECT —</option>
              <option>Prepaid</option>
              <option>Collect</option>
            </Select>
          </Field>
          <Field label="Free days (origin)" required>
            <TextInput type="number" value={freeDaysOrigin} onChange={(e) => setFreeDaysOrigin(+e.target.value)} />
          </Field>
          <Field label="Free days (destination)" required>
            <TextInput type="number" value={freeDaysDest} onChange={(e) => setFreeDaysDest(+e.target.value)} />
          </Field>
          <Field label="Transit time (days)" required>
            <TextInput type="number" value={transitTime} onChange={(e) => setTransitTime(+e.target.value)} />
          </Field>
          <Field label="Surveyor (Surveyors master)" required>
            <Select value={surveyorId} onChange={(e) => setSurveyorId(e.target.value)}>
              <option value="">—</option>
              {surveyorOptions.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Empty container yard (Depots master)" required>
            <Select value={emptyYardId} onChange={(e) => setEmptyYardId(e.target.value)}>
              <option value="">—</option>
              {depotOptions.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Container type / qty" required>
            <div className="flex gap-2 [&>*:first-child]:min-w-[11rem] [&>*:first-child]:flex-1">
              <AddableSelect
                value={containerType}
                onChange={setContainerType}
                addLabel="Add container type"
                options={masters.containerTypes.map((t) => ({ value: t, label: t }))}
                onAdd={(name) => addMasterOption('containerTypes', name)}
              />
              <TextInput type="number" min={1} value={containerQty} onChange={(e) => setContainerQty(+e.target.value)} />
            </div>
          </Field>
          <Field label="Commodity">
            <TextInput value={commodity} onChange={(e) => setCommodity(e.target.value)} placeholder="e.g. General cargo" />
          </Field>
          <Field label="Packages">
            <div className="flex gap-2">
              <TextInput type="number" value={packages} onChange={(e) => setPackages(+e.target.value)} />
              <Select value={packageType} onChange={(e) => setPackageType(e.target.value)}>
                <option value="">—</option>
                {packageTypeOptions.map((t) => (
                  <option key={t.code} value={t.code}>{t.label}</option>
                ))}
              </Select>
            </div>
          </Field>
          <Field label="Gross weight (kg)">
            <TextInput type="number" value={grossWeightKg} onChange={(e) => setGrossWeightKg(+e.target.value)} />
          </Field>
        </div>
      ) : (
        <div>
          <p className="mb-1 text-xs text-muted">
            Rate per charge line. Add ad-hoc lines in any currency.
          </p>
          {!isAdmin && (
            <p className="mb-3 text-xs text-accent-orange">
              This costing will go to Admin for approval before it appears on the charge sheet — the booking itself is created immediately.
            </p>
          )}
          <div className="space-y-2">
            {chargeLines.map((c, i) => (
              <div key={i} className="flex items-center gap-2">
                <div className="min-w-[min(14rem,100%)] flex-1">
                  <ItemPickField value={c.name} placeholder="Search charge item…" onPick={(it) => setChargeLines((ls) => ls.map((x, j) => (j === i ? { ...x, chargeCodeId: it.id, name: it.name, amount: x.amount || Number(it.default_rate) || 0 } : x)))} />
                </div>
                <TextInput
                  type="number"
                  placeholder="Amount"
                  value={c.amount || ''}
                  onChange={(e) => setChargeLines((ls) => ls.map((x, j) => (j === i ? { ...x, amount: +e.target.value } : x)))}
                />
                <Select
                  value={c.currency}
                  onChange={(e) => setChargeLines((ls) => ls.map((x, j) => (j === i ? { ...x, currency: e.target.value as 'USD' | 'INR' } : x)))}
                >
                  <option>USD</option>
                  <option>INR</option>
                </Select>
                <button
                  onClick={() => setChargeLines((ls) => ls.filter((_, j) => j !== i))}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-btn text-accent-coral hover:bg-surface-2"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
          <Button
            variant="secondary"
            size="sm"
            className="mt-3"
            onClick={() => setChargeLines((ls) => [...ls, { chargeCodeId: '', name: '', amount: 0, currency: 'USD', vendorId: null }])}
          >
            <Plus size={14} /> Add charge line
          </Button>
          <label className="mt-4 flex items-start gap-2 text-xs text-body">
            <input
              type="checkbox"
              checked={costingLaterTick}
              onChange={(e) => setCostingLater(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-acc"
            />
            <span>
              <span className="font-medium text-heading">Costing later.</span> Create the booking without a priced charge line.
              A BL cannot be issued until charges are entered and this is cleared.
            </span>
          </label>
          <div className="mt-5 rounded-btn border border-line bg-surface-2/60 p-4 text-sm">
            <span className="text-body">Rate total (indicative, USD eq.): </span>
            <span className="font-mono font-semibold text-primary">
              ${rateTotal.toFixed(0)}
            </span>
          </div>
        </div>
      )}
    </Modal>
  )
}
