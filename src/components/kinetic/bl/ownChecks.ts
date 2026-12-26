import { isTranshipped } from '../../../lib/pdf/buildBlSnapshot'
import { bkDate, todayIst } from '../../rks-booking/ui'
import type { Booking } from '../../../lib/types'
import type { BlSnapshot } from '../../../lib/pdf/blSnapshot'
import { blNumberLaneProblem, type PortRow } from '../../../lib/pdf/klBlNumber'
import { applyBlEdits, blEditDefaults, type BlBox, type BlEdits, type BlTextKey } from '../../../lib/pdf/klBlEdits'
import { boxProblems, emptyBoxes, weightProblems, weightText } from '../../../lib/pdf/klBlChecks'
import type { KlBlRow } from './useKlBl'

/** What one BL says now: what the booking prints, what was typed on this BL, and the two together. */
export function blNow(base: BlSnapshot, edits: BlEdits) {
  const from = blEditDefaults(applyBlEdits(base, edits.boxes ? { boxes: edits.boxes } : {})), now = applyBlEdits(base, edits)
  const val = <K extends BlTextKey>(k: K): string => edits[k] ?? from[k]
  return { from, now, val, boxes: edits.boxes ?? base.kl?.boxes ?? ([] as BlBox[]) }
}
export type BlNow = ReturnType<typeof blNow>

/** One line of "Check and issue" that is worked out from the BL itself; the maker adds the button that puts it right. */
export interface OwnCheck { id: string; title: string; ok: boolean; text: string }
const KEY: Record<string, BlTextKey> = { Shipper: 'consignor', Consignee: 'consignee', 'Notify party': 'notifyAddress', Vessel: 'vesselVoyage', Voyage: 'vesselVoyage', 'Port of loading': 'portOfLoading', 'Port of discharge': 'portOfDischarge', 'Description of goods': 'description' }

/** The checks of one BL, the same for the person who makes it (step 4) and for the Admin who approves it. */
export function ownChecks({ row, booking, ports, weDeliver, n, clash = 0 }: { row: KlBlRow; booking: Booking; ports: PortRow[]; /** Kinetic itself is the delivery agent there */ weDeliver: boolean; n: BlNow; /** boxes changed by two people */ clash?: number }) {
  const { val, now, boxes } = n
  const sob = val('shippedOnBoard'), late = sob > todayIst()
  const wrong = weightProblems(val('grossWeight'), val('netWeight'), val('description'), boxes)
  const gross = wrong.find((w) => w.what === 'gross'), net = wrong.find((w) => w.what === 'net'), packs = wrong.find((w) => w.what === 'packages')
  const box = boxProblems(boxes), empty = emptyBoxes(now), blanks = [...empty.parties, ...empty.route, ...empty.cargo]
  const lane = row.status === 'Draft' ? blNumberLaneProblem(row.bl_number, booking, ports) : null
  const named = (row.bl_type === 'Seaway' || row.bl_type === 'Express') && /^\s*TO\s+ORDER\b/i.test(now.consignee)
  const list: OwnCheck[] = [
    ...(blanks.length ? [{ id: 'blanks', title: 'Boxes still empty', ok: false, text: blanks.join(', ') }] : []),
    { id: 'sob', title: 'Shipped on board date', ok: !!sob && !late, text: !sob ? 'Not filled' : late ? `${bkDate(sob)} is still to come` : bkDate(sob) },
    { id: 'weights', title: 'Weights agree', ok: !wrong.length, text: !wrong.length ? `${val('grossWeight')} kg` : gross ? (gross.use && val('grossWeight') ? `${val('grossWeight')} on the BL, ${weightText(gross.use)} in the containers` : gross.text) : (net ? `Net weight: ${net.text.toLowerCase()}` : packs!.text) },
    { id: 'boxes', title: 'Containers and seals', ok: box.count > 0 && box.complete === box.count, text: box.count ? `${box.complete} of ${box.count} complete${box.complete < box.count ? `. ${box.rows.find(Boolean)}` : ''}` : 'No containers yet' },
    ...(!booking.podAgentId && !weDeliver && !val('deliveryAgent').trim() ? [{ id: 'agent', title: 'POD agent', ok: false, text: 'Not chosen on the booking' }] : []),
    ...(!booking.freightTerms ? [{ id: 'terms', title: 'Freight terms', ok: false, text: 'Prepaid or Collect is not chosen on the booking' }] : []),
    ...(isTranshipped(booking) && !now.routeOrTransshipment.trim() ? [{ id: 'via', title: 'Place of transhipment', ok: false, text: 'The booking is transhipped, and the port is not filled' }] : []),
    ...(lane ? [{ id: 'lane', title: 'BL number', ok: false, text: lane }] : []),
    ...(named ? [{ id: 'named', title: 'Named consignee', ok: false, text: `A ${row.bl_type} BL cannot be made out TO ORDER` }] : []),
    ...(clash ? [{ id: 'both', title: 'Changed by two people', ok: false, text: 'Choose which text stays' }] : []),
  ]
  return { list, sob, late, wrong, gross, net, packs, box, empty, named, firstBlank: blanks.length ? KEY[blanks[0]] : null }
}
