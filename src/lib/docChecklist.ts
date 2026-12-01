import type { DocFile, SlotKey } from './ffDocs'
import type { FfShipment } from './types'

/**
 * E1.3: the documents each kind of RKS booking needs, and the lifecycle step that needs each one. A missing document warns (on the
 * Documents tab and on the step); only the MSDS of hazardous cargo blocks, and that block is enforced by the database
 * (tick_ff_step). Step names are the ones in the v3 lifecycle lists (migration 0186).
 */
export interface CheckItem { slot: SlotKey; label: string; step: string; blocks?: boolean }

const MSDS: CheckItem = { slot: 'MSDS', label: 'MSDS', step: 'Booking confirmed by customer', blocks: true }

const EXPORT_SEA = (cargoStep: string): CheckItem[] => [
  { slot: 'CI_PL', label: 'Invoice and packing list', step: cargoStep },
  { slot: 'SHIPPING_BILL', label: 'SB copy', step: 'Shipping bill filed' },
  { slot: 'SI', label: 'Shipping instruction (SI)', step: 'Shipping instructions received and HBL draft sent' },
  { slot: 'HBL_DRAFT', label: 'HBL draft', step: 'Shipping instructions received and HBL draft sent' },
  { slot: 'VGM', label: 'VGM', step: 'Gate-in at port, before the cut-off' },
  { slot: 'MBL', label: 'MBL', step: 'HBL and MBL released' },
  { slot: 'HBL', label: 'HBL', step: 'HBL and MBL released' },
]
const IMPORT_SEA: CheckItem[] = [
  { slot: 'CI_PL', label: 'Invoice and packing list', step: 'Pre-alert received from the overseas agent' },
  { slot: 'MBL', label: 'MBL', step: 'MBL and HBL checked' },
  { slot: 'HBL', label: 'HBL', step: 'MBL and HBL checked' },
  { slot: 'CAN', label: 'Cargo Arrival Notice', step: 'Arrival notice sent' },
  { slot: 'JOB_ORDER', label: 'Job order', step: 'Job order sent' },
  { slot: 'DO_REQUEST', label: 'Delivery Order request', step: 'DO released to the CHA' },
  { slot: 'DO', label: 'Delivery Order', step: 'DO released to customer' },
]

export function checklistFor(f: Pick<FfShipment, 'bookingType' | 'mode' | 'hazmatStatus'>): CheckItem[] {
  const air = f.mode === 'Air'
  let items: CheckItem[]
  if (f.bookingType === 'Import') {
    items = air
      ? [{ slot: 'AWB', label: 'Air waybill', step: 'Pre-alert and AWB checked' }, { slot: 'CI_PL', label: 'Invoice and packing list', step: 'Pre-alert and AWB checked' }, { slot: 'DO', label: 'Delivery Order', step: 'DO released' }]
      : IMPORT_SEA
  } else if (f.bookingType === 'Export') {
    items = air
      ? [{ slot: 'CI_PL', label: 'Invoice and packing list', step: 'Cargo received and weighed' }, { slot: 'AWB', label: 'Air waybill', step: 'House AWB prepared' }, { slot: 'SHIPPING_BILL', label: 'SB copy', step: 'Customs clearance' }]
      : EXPORT_SEA(f.mode === 'Sea LCL' ? 'Cargo received at the CFS' : 'Cargo ready and stuffing done')
  } else items = []
  return f.hazmatStatus === 'Haz' ? [MSDS, ...items] : items
}

export type ItemState = 'Missing' | 'Uploaded' | 'Approved'

/** Missing, Uploaded (or Issued) or Approved, from the current (not superseded) files of the slot. */
export function stateOf(slot: SlotKey, files: DocFile[]): ItemState {
  const live = files.filter((x) => x.slot === slot && x.status !== 'Superseded')
  if (live.length === 0) return 'Missing'
  return live.some((x) => x.approved_at) ? 'Approved' : 'Uploaded'
}

/** The documents a step still needs (for the warning on that step). */
export function missingForStep(step: string, f: Pick<FfShipment, 'bookingType' | 'mode' | 'hazmatStatus'>, files: DocFile[]): CheckItem[] {
  return checklistFor(f).filter((c) => c.step === step && stateOf(c.slot, files) === 'Missing')
}
