import type { Booking } from '../../lib/types'
import { bookingTypeLabel } from '../../lib/bookingType'
import { istDay } from '../../lib/dates'
import { deriveStatus } from '../../lib/milestones'
import { useDataStore } from '../../store/useDataStore'
import { boxLinesOf, boxLinesText, boxTotal } from '../../components/nvocc/nvoccRules'
import { klBoxNos } from '../../components/kinetic/klLifecycleSteps'
import { loadBookingStatuses, nextStepFor, type KlBookingStatus } from './klBookings'
import { loadNvExtras, type NvExtras, type NvItem } from './klNvData'

const uniq = (l: string[]) => l.filter((n, i, a) => !!n && a.indexOf(n) === i)

/** The first planned cut-off on the booking (CY cut-off, gate close, SI cut-off), from the booking's own cut-off fields. */
function cutoffOf(b: Booking): string | null { return b.plannedCyCutoff || b.plannedGateClose || b.plannedSiCutoff || null }

/** One row per booking, from what the list reads: for the page, and for the number beside a saved view. */
export function nvItemsOf(shown: Booking[], stMap: Map<string, KlBookingStatus>, milestones: ReturnType<typeof useDataStore.getState>['milestones'], extras: NvExtras | null, agentNames: Map<string, string> | null): NvItem[] {
  return shown.map((b) => {
    const s = b.dbId ? stMap.get(b.dbId) : undefined
    const status = s?.status ?? deriveStatus(b.direction, milestones.filter((x) => x.bookingId === b.id), b.cancelled)
    const lines = boxLinesOf(b)
    const qty = boxTotal(lines)
    const type: 'Import' | 'Export' = b.direction === 'Import' ? 'Import' : 'Export'
    const sub = !s || !qty ? '' : type === 'Import' ? (s.picked ? `${s.picked} attached` : 'Agent booking')
      : s.returned && s.returned === s.picked ? 'Returned' : s.picked ? (status === 'Gated in' || status === 'BL approved' ? `${s.atPort} of ${qty} gated in` : `${s.picked} of ${qty} out`)
      : `${s.allocated} of ${qty} allocated`
    const id = b.dbId ?? ''
    const depotIds = uniq([b.depotId ?? '', b.emptyYardId ?? '', b.returnDepotId ?? '', ...(extras?.croDepots.get(id) ?? [])])
    const agentIds = uniq([b.originAgentId ?? '', b.podAgentId ?? ''])
    return {
      b, id: b.id, dbId: b.dbId ?? null, ref: b.bookingRef, customer: b.bookingPartyName ?? '', type, typeLabel: bookingTypeLabel(b), status,
      boxText: boxLinesText(lines), boxSub: sub, qty, allocated: s ? s.allocated : null,
      boxNos: uniq([...klBoxNos(b, extras?.boxes.get(id) ?? []), ...(b.containerNos ?? []).map((n) => n.trim().toUpperCase())]),
      boxTypes: lines.map((l) => l.type),
      hbl: (extras?.hbls.get(id) ?? []).join(', ') || b.hblNo || '', mbl: b.mblNo ?? '',
      cros: extras?.cros.get(id) ?? [], dos: uniq([...(extras?.dos.get(id) ?? []), b.doNumber ?? '']),
      agents: agentIds.map((a) => agentNames?.get(a) ?? '').filter(Boolean),
      depots: depotIds.map((d) => extras?.depotNames.get(d) ?? '').filter(Boolean),
      next: nextStepFor(status, b.direction, s, qty, { hasHbl: extras ? !!(extras.hbls.get(id)?.length || b.hblNo) : undefined, doOut: !!(extras?.dos.get(id)?.length || b.doNumber), sailDue: !!b.etd && istDay(b.etd) < istDay(new Date()) }), cutoff: type === 'Export' ? cutoffOf(b) : null,
      vessel: [b.vesselName, b.voyageNo].filter(Boolean).join(' '), line: b.shippingLine ?? '', pol: b.pol ?? '', pod: b.pod ?? '', fpod: b.finalPlaceOfDischarge ?? '',
      etd: b.etd || null, eta: b.eta || null, shipper: b.shipper ?? '', consignee: b.consignee ?? '', created: b.createdAt ?? '', isTest: !!b.isTest,
    }
  })
}

/** The NVOCC bookings of one customer (by the customer's record; by name only where a booking has no record on it), for the arrival sheet on the customer's page. */
export async function loadPartyNvItems(partyId: string, name: string): Promise<NvItem[]> {
  if (!useDataStore.getState().bookings.length) await useDataStore.getState().fetchBookings()
  const { bookings, milestones } = useDataStore.getState(), key = name.trim().toLowerCase()
  const mine = bookings.filter((b) => b.module === 'nvocc' && !b.demo && !b.isTest && (b.bookingPartyId ? b.bookingPartyId === partyId : !!key && (b.bookingPartyName ?? '').trim().toLowerCase() === key))
  if (!mine.length) return []
  const ids = mine.map((b) => b.dbId).filter(Boolean) as string[]
  const [st, extras] = await Promise.all([loadBookingStatuses(ids), loadNvExtras(ids)])
  return nvItemsOf(mine, st.map, milestones, extras, null)
}
