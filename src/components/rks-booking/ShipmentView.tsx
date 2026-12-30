import { useFeature } from '../../lib/features'
import { useEffect, useState, type ReactNode } from 'react'
import type { FfShipment } from '../../lib/types'
import { netWeightWarning, containerCount } from '../../lib/entryRules'
import { laneKindOf } from '../ff/LanePortField'
import type { MasterKey } from '../../lib/masterPickers'
import { HsCodesField } from '../ff/HsCodesField'
import { FieldPill } from '../ui/Field'
import { RksCustoms, RksExceptions, RksHazardous } from '../ff/RksBookingExtras'
import {
  IncotermF, JobOrderRow, MasterF, PartyF, SectorPill, SelectF, TextF, VesselVoyageF, useRksEdit,
} from '../ff/RksBookingTabs'
import { bkDate, BkCard, todayIst } from './ui'
import { igmDateProblem, igmNoProblem } from '../../lib/igmDue'
import { VesselOrder } from './TranshipVessels'
import { useTranshipVessels } from './useTranshipVessels'
import { useShipmentRollOver } from './useShipmentRollOver'
import { readStepsAndTicks } from '../../lib/bookingSteps'
import { useLifecycleVersion } from '../../lib/lifecycleProgress'
import { LineBookingNoWarning } from './LineBookingNoWarning'
import { DoValidNote } from './ContainerInfoView'
import { DateInput } from '../ui/DateInput'
import { cutoffAt, cutoffDay, cutoffTime } from '../../lib/rksCutoff'
import { CutoffWarning } from './CutoffWarning'

/** A short line under the IGM boxes; the save itself is not stopped. */
const IgmNote = ({ text }: { text: string | null }) => (text ? <p className="mt-0.5 text-[11px] font-medium text-wa" role="status">{text}</p> : null)

const MODES = ['Sea FCL', 'Sea LCL', 'Air']

function Grid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">{children}</div>
}

/**
 * 09 Shipment details (T3). Three cards: Parties, Routing, Cargo; then Booking and BL numbers and the rest of the booking's
 * fields, so nothing the old tab held is lost. Editing still goes through Edit / Save in the header (one save, one audit row).
 * A non-Admin changing the booking party, POL, POD or line sends it to Approvals; the old value stays until approved.
 * POD can never equal POL (Save refuses it). No Sales owner.
 */
export function ShipmentView({ shipment: f }: { shipment: FfShipment }) {
  const c = useRksEdit()
  const rksCo = useFeature('booking_small') // RKS always, Kinetic by its switch (C10)
  const kind = laneKindOf(c.val('mode') ?? f.mode)
  const portMaster: MasterKey = kind === 'air' ? 'air_port' : 'sea_port'
  const sea = kind === 'sea'
  const imp = c.val('bookingType') === 'Import'
  const exp = c.val('bookingType') === 'Export'
  // one load of the transhipment vessels, for the single vessel list in Routing (main vessel, then each transhipment, in order)
  const tranship = useTranshipVessels(sea ? f.dbId : null)
  const arrived = useArrivalTicks(sea && imp ? f.dbId : undefined)
  // 1995: Roll over beside Add transhipment vessel (same form and list as the lifecycle's)
  const roll = useShipmentRollOver(f, tranship, c.editing)
  // final decisions: warn per container, above 30,080 kg each (booking weight spread over its containers)
  const w = netWeightWarning(Number(c.val('netWeightKg') ?? 0), containerCount({ numberOfContainers: c.val('numberOfContainers') as string | undefined, containerTypes: c.val('containerTypes') as { n: number }[] | undefined }))
  // 44: the same rules Save applies, shown next to the field while editing
  const low = (v: unknown) => String(v ?? '').trim().toLowerCase()
  const pol = low(c.val('portOfLoading')), pod = low(c.val('destination')), origin = low(c.val('origin'))
  const podErr = c.editing && pol && pod && pol === pod ? 'POD cannot be the same as POL.' : undefined
  const fpodErr = c.editing && pol && low(c.val('fpod')) === pol ? 'FPOD cannot be the same as POL.' : undefined // F145
  const originErr = c.editing && pol && origin && origin !== pol && origin !== low(f.origin) ? 'POL must match the origin (port of receipt).' : undefined

  return (
    <div className="space-y-4">
      {/* staff sweep 12 Dec: removed the note "Changing the booking party, POL, POD ... goes to an Admin for approval". Since 0837 RKS staff
          change these directly; only closing a booking still needs an Admin. */}

      <BkCard title="Parties">
        <Grid>
          <PartyF label="Booking party" nameKey="customerName" idKey="bookingPartyId" roles={['Importer', 'Exporter']} />
          <PartyF label="Shipper" nameKey="shipper" idKey="shipperPartyId" roles={['Exporter']} />
          <PartyF label="Consignee" nameKey="consignee" idKey="consigneePartyId" roles={['Importer']} />
          <PartyF label="Notify party" nameKey="notifyParty" idKey="notifyPartyId" roles={['Importer', 'Exporter']} />
          {sea && <MasterF label="CHA" master="cha" nameKey="chaName" idKey="chaId" />}
          <MasterF label="Overseas agent" master="agent" nameKey="agentName" idKey="agentRef" />
          {sea && imp && <MasterF label="CFS" master="cfs" nameKey="cfsName" idKey="cfsId" />}
          {sea && imp && <JobOrderRow />}
        </Grid>
      </BkCard>

      <BkCard title="Routing">
        <Grid>
          <SelectF label="Import / Export" k="bookingType" options={['Import', 'Export']} blank="Not set" />
          <SelectF label="Mode" k="mode" noBlank options={MODES.includes(String(f.mode ?? '')) || !f.mode ? MODES : [String(f.mode), ...MODES]} />
          <MasterF label="Port of receipt" master={portMaster} nameKey="origin" idKey="originPortId" error={originErr} />
          <MasterF label="POL" master={portMaster} nameKey="portOfLoading" idKey="portOfLoadingId" error={originErr} />
          <MasterF label="POD" master={portMaster} nameKey="destination" idKey="destinationPortId" error={podErr} clearOnChange={sea ? 'terminal' : undefined} />
          <MasterF label="FPOD (final port)" master={portMaster} nameKey="fpod" idKey="fpodPortId" error={fpodErr} />
          {/* final decisions 14 Dec: FPOD ETA sits next to FPOD on every sea booking (it was on exports only, further down) */}
          {sea && <TextF label="FPOD ETA" k="fpodEta" type="date" />}
          {sea && <SectorPill />}
          {sea && <MasterF label="Line" master="line" nameKey="lineName" idKey="lineId" />}
          {sea && <VesselVoyageF />}
          {sea && exp && <CutoffF />}
          {sea && exp && rksCo && <LineCutoffF field="plannedSiCutoff" label="SI cut-off" />}
          {sea && exp && rksCo && <LineCutoffF field="plannedVgmCutoff" label="VGM cut-off" />}
          {sea && (
            <VesselOrder
              shipment={f}
              canEdit={c.canEdit}
              data={tranship}
              roll={roll}
              main={{
                vessel: String(c.val('vesselName') ?? ''), voyage: String(c.val('voyageNo') ?? ''),
                polEtd: String(c.val('polEtd') ?? ''), podEta: String(c.val('podEta') ?? ''), fpodEta: String(c.val('fpodEta') ?? ''),
              }}
            />
          )}
          {kind === 'air' && (<>
            <TextF label="Airline" k="airline" />
            <TextF label="Flight number" k="flightNo" />
          </>)}
        </Grid>
      </BkCard>

      <BkCard title="Cargo">
        <Grid>
          <TextF label="Commodity *" k="commodity" />
          {c.editing
            ? <div className="sm:col-span-2"><p className="bk-label mb-1">HS codes</p><HsCodesField value={String(c.val('hsCode') ?? '')} onChange={(v) => c.set({ hsCode: v })} /></div>
            : <TextF label="HS codes" k="hsCode" />}
          <TextF label="Packages" k="packages" />
          <MasterF label="Package type" master="package_type" nameKey="packageType" />
          <TextF label="Gross weight (kg)" k="grossWeightKg" type="number" />
          <TextF label="Net weight (kg)" k="netWeightKg" type="number" />
          <TextF label="Volume (cbm)" k="volumeM3" type="number" />
          <IncotermF />
          {sea && imp ? <TextF label="Free days at destination" k="freeDays" type="number" /> : sea && <FieldPill label="Free days at destination" value={f.freeDays != null ? String(f.freeDays) : ''} />}
          {kind === 'air' && <TextF label="Chargeable weight (kg)" k="chargeableWeightKg" type="number" />}
          {w && <p className="bk-caption col-span-full" style={{ color: 'var(--warning)' }}>{w}</p>}
        </Grid>
      </BkCard>

      <BkCard title="Booking and BL numbers">
        <Grid>
          <FieldPill label="Booking no." value={f.ref} />
          <FieldPill label="Created" value={bkDate(f.createdAt)} />
          <TextF label="Agent booking no." k="agentBookingNo" upper max={40} />
          {rksCo && <TextF label="Customer reference" k="customerReference" max={60} />}
          {sea && <div><TextF label="Line booking no." k="lineBookingNo" /><LineBookingNoWarning value={String(c.val('lineBookingNo') ?? '')} exclude={f.dbId} /></div>}
          {sea && <TextF label="MBL no." k="mblNo" upper dup="mbl" />}
          {sea && <TextF label="MBL date" k="mblDate" type="date" />}
          <TextF label="HBL no." k="hblNo" upper dup="hbl" />
          <TextF label="HBL date" k="hblDate" type="date" />
          {kind === 'air' && <TextF label="AWB number" k="awbNo" />}
          <SelectF label="HBL freight terms" k="hblFreightTerms" options={['Prepaid', 'Collect']} blank="Not set" />
          <SelectF label="MBL freight terms" k="mblFreightTerms" options={['Prepaid', 'Collect']} blank="Not set" />
        </Grid>
      </BkCard>

      {sea && (imp || exp) && (
        <BkCard title={imp ? 'Arrival' : 'Export'}>
          <Grid>
            {imp && (<>
              {/* final decisions 14 Dec: filled from the lifecycle ticks "Discharged at POD" and "Arrived at FPOD" (read only here) */}
              <FieldPill label="Arrived at POD" value={bkDate(arrived.pod) || 'Not yet'} />
              {arrived.fpodStep && <FieldPill label="Arrived at FPOD" value={bkDate(arrived.fpod) || 'Not yet'} />}
              <div><TextF label="IGM no." k="igmNo" />{c.editing && <IgmNote text={igmNoProblem(c.val('igmNo') as string | null)} />}</div>
              <div><TextF label="IGM date" k="igmDate" type="date" />{c.editing && <IgmNote text={igmDateProblem(c.val('igmDate') as string | null, todayIst())} />}</div>
              <TextF label="IGM item no." k="igmItemNo" />
              <TextF label="DO valid upto" k="doValidUpto" type="date" />
            </>)}
            {exp && (<>
              <TextF label="Co-loader" k="coLoader" />
              <TextF label="SI confirmed on" k="dsrSiConfirmed" type="date" />
              <TextF label="Documents received on" k="dsrDocsReceived" type="date" />
            </>)}
          </Grid>
          {imp && <DoValidNote value={f.doValidUpto} />}
        </BkCard>
      )}

      {/* final decisions 14 Dec: Days of credit is off the booking; it lives only on the customer master */}
      <BkCard title="Handling">
        <Grid>
          <TextF label="Special handling" k="specialHandling" />
        </Grid>
      </BkCard>

      <BkCard title={rksCo ? 'Hazardous and customs' : 'Hazardous, customs and exceptions'}>
        <div className="space-y-6">
          <RksHazardous shipment={f} editable={c.editing} draft={rksCo ? c : undefined} />
          <RksCustoms shipment={f} editable={c.editing} draft={rksCo ? c : undefined} />
          {/* F158: never used at RKS; vessel date changes are in History, with the days moved */}
          {!rksCo && <RksExceptions shipment={f} />}
        </div>
      </BkCard>
    </div>
  )
}

/** The dates the "Discharged at POD" and "Arrived at FPOD" lifecycle steps were ticked. fpodStep: this booking's list has the FPOD step (only when FPOD differs from POD). */
function useArrivalTicks(ffId: string | undefined): { pod: string | null; fpod: string | null; fpodStep: boolean } {
  const [out, setOut] = useState<{ pod: string | null; fpod: string | null; fpodStep: boolean }>({ pod: null, fpod: null, fpodStep: false })
  const version = useLifecycleVersion(ffId)
  useEffect(() => {
    if (!ffId) { setOut({ pod: null, fpod: null, fpodStep: false }); return }
    let live = true
    void readStepsAndTicks(ffId, version).then(({ steps: list, ticks }) => {
      if (!live) return
      const steps = list as { id: string; code?: string | null }[]
      const dateOf = (code: string) => {
        const id = steps.find((s) => s.code === code)?.id
        const t = id ? ticks.find((x) => x.step_id === id && !x.skipped) : undefined
        return t?.done_on ?? null
      }
      setOut({ pod: dateOf('imp_discharged'), fpod: dateOf('imp_fpod_arrived'), fpodStep: steps.some((s) => s.code === 'imp_fpod_arrived') })
    })
    return () => { live = false }
  }, [ffId, version])
  return out
}

/**
 * Ameya (20 Dec 2026): "you can add a cut off date while adding vessel, only for exports". The gate-in cut-off sits with the vessel and
 * its dates; it is saved as the end of that day in India (planned_cy_cutoff), which the MNR page, its daily list and the bell read.
 */
function CutoffF() {
  const c = useRksEdit()
  const v = c.val('plannedCyCutoff') as string | undefined, day = cutoffDay(v), time = cutoffTime(v) // siddharth, 30 Dec: cut-offs also have a time
  if (!c.editing) {
    return (
      <>
        <FieldPill label="Gate-in cut-off" value={day ? `${bkDate(day)}${time ? `, ${time}` : ''}` : ''} />
        <CutoffWarning shipment={c.shipment} className="col-span-full" />
      </>
    )
  }
  return (
    <div>
      <p className="bk-label mb-1">Gate-in cut-off</p>
      <div className="flex gap-2">
        <DateInput className="min-w-0 flex-1" aria-label="Gate-in cut-off, day" value={day} onChange={(d) => c.set({ plannedCyCutoff: cutoffAt(d, time) ?? '' })} />
        <input type="time" aria-label="Gate-in cut-off, hour" disabled={!day} className="w-[7.5rem] rounded-input border border-border bg-surface px-2 py-2 text-[13px] text-text disabled:opacity-50" value={time} onChange={(e) => c.set({ plannedCyCutoff: cutoffAt(day, e.target.value) ?? '' })} />
      </div>
      <p className="bk-caption mt-0.5">A warning shows if a container is not gated in by then. Without a time, the whole day counts.</p>
    </div>
  )
}

/** Audit F75 (RKS exports): the line's SI and VGM cut-off, day and hour. The bell reminds 48 and 24 hours before, until the step is ticked (SQL 3381). */
function LineCutoffF({ field, label }: { field: 'plannedSiCutoff' | 'plannedVgmCutoff'; label: string }) {
  const c = useRksEdit()
  const v = c.val(field) as string | undefined
  const day = cutoffDay(v), time = cutoffTime(v)
  if (!c.editing) return <FieldPill label={label} value={day ? `${bkDate(day)}${time ? `, ${time}` : ''}` : ''} />
  const save = (d: string, t: string) => c.set({ [field]: cutoffAt(d, t) ?? '' })
  return (
    <div>
      <p className="bk-label mb-1">{label}</p>
      <div className="flex gap-2">
        <DateInput className="min-w-0 flex-1" aria-label={`${label}, day`} value={day} onChange={(d) => save(d, time)} />
        <input type="time" aria-label={`${label}, hour`} disabled={!day} className="w-[7.5rem] rounded-input border border-border bg-surface px-2 py-2 text-[13px] text-text disabled:opacity-50" value={time} onChange={(e) => save(day, e.target.value)} />
      </div>
      <p className="bk-caption mt-0.5">A reminder comes 48 and 24 hours before.</p>
    </div>
  )
}
