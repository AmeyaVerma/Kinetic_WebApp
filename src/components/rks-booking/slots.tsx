import type { FfShipment } from '../../lib/types'
import { InvoicingPanel } from '../invoicing/InvoicingPanel'
import { RatesPanel, type RateLine } from '../ff/RateLines'
import { LaneMemory } from '../ff/LaneMemory'
import { CostingSheet } from '../ff/CostingSheet'
import { LockedPanel } from './ui'

/**
 * The Invoicing and Rates tab contents belong to track T5. T3 renders the slot only: these wrappers mount today's
 * panels unchanged so the tabs keep working, and T5 replaces what is inside them.
 */
export type Prefill = { lines: { name: string; chargeCodeId: string | null; amount: number; currency: string; qty?: number; unit?: string }[]; nonce: number }

export function InvoicingSlot({ shipment: f, admin, prefill }: { shipment: FfShipment; admin: boolean; prefill?: Prefill; onPrefill?: (p: Prefill) => void }) {
  // Ameya (Dec 12): staff must not see sell rates, so nothing prefills a staff invoice from the rates. Admins keep the prefill from the Rates tab.
  if (!f.dbId) return null
  return (
    <div data-slot="invoicing" className="space-y-5">
      <InvoicingPanel onHold={!!f.onHold} ff={{ id: f.dbId, ref: f.ref }} prefill={admin ? prefill : undefined} partyId={f.bookingPartyId ?? (f.customerId && /^[0-9a-f-]{36}$/i.test(f.customerId) ? f.customerId : null)} lane={{ mode: f.mode, origin: f.origin, destination: f.destination }} />
    </div>
  )
}

export function RatesSlot({ shipment: f, admin, canEdit, onPrefill }: { shipment: FfShipment; admin: boolean; canEdit: boolean; onPrefill?: (p: Prefill) => void }) {
  if (!admin) return <LockedPanel what="Rates" />
  return (
    // Siddharth 71: one Agent rates block, the one inside the rates panel (it was shown a second time below Lane memory)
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
      <div>
        <p className="bk-section mb-2">Costing review and vendor bills</p>
        <CostingSheet shipmentDbId={f.dbId} lastStepDone={!!f.lcClosed} />
      </div>
    </div>
  )
}
