import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import type { FfShipment } from '../../lib/types'
import { InvoicingPanel } from '../invoicing/InvoicingPanel'
import { RatesPanel, type RateLine } from '../ff/RateLines'
import { LaneMemory } from '../ff/LaneMemory'
import { AgentRatesSection } from '../ff/AgentRatesSection'
import { CostingSheet } from '../ff/CostingSheet'
import { LockedPanel } from './ui'

/**
 * The Invoicing and Rates tab contents belong to track T5. T3 renders the slot only: these wrappers mount today's
 * panels unchanged so the tabs keep working, and T5 replaces what is inside them.
 */
export type Prefill = { lines: { name: string; chargeCodeId: string | null; amount: number; currency: string; qty?: number; unit?: string }[]; nonce: number }

export function InvoicingSlot({ shipment: f, admin, prefill, onPrefill }: { shipment: FfShipment; admin: boolean; prefill?: Prefill; onPrefill: (p: Prefill) => void }) {
  // Staff never see Rates, but Sell (not secret) still prefills their sales invoice. Buy and Rebate are never read here.
  const [asked, setAsked] = useState(false)
  useEffect(() => {
    if (admin || prefill || asked || !f.dbId) return
    setAsked(true)
    void supabase.from('ff_rate_lines').select('item_id, item_name, quantity, unit, currency, sell_rate').eq('ff_shipment_id', f.dbId).order('created_at').then(({ data }) => {
      const rows = (data as { item_id: string | null; item_name: string; quantity: number; unit: string; currency: string; sell_rate: number }[]) ?? []
      if (rows.length) onPrefill({ lines: rows.map((r) => ({ name: r.item_name, chargeCodeId: r.item_id, amount: Number(r.sell_rate), currency: r.currency, qty: Number(r.quantity), unit: r.unit })), nonce: Date.now() })
    })
  }, [admin, prefill, asked, f.dbId, onPrefill])
  if (!f.dbId) return null
  return (
    <div data-slot="invoicing" className="space-y-5">
      <InvoicingPanel onHold={!!f.onHold} ff={{ id: f.dbId, ref: f.ref }} prefill={prefill} partyId={f.bookingPartyId ?? (f.customerId && /^[0-9a-f-]{36}$/i.test(f.customerId) ? f.customerId : null)} lane={{ mode: f.mode, origin: f.origin, destination: f.destination }} />
    </div>
  )
}

export function RatesSlot({ shipment: f, admin, canEdit, onPrefill }: { shipment: FfShipment; admin: boolean; canEdit: boolean; onPrefill?: (p: Prefill) => void }) {
  if (!admin) return <LockedPanel what="Rates" />
  return (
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
      <AgentRatesSection shipmentDbId={f.dbId} agentId={f.agentRef ?? null} agentName={f.agentName ?? null} direction={f.bookingType ?? null} />
      <div>
        <p className="bk-section mb-2">Costing review and vendor bills</p>
        <CostingSheet shipmentDbId={f.dbId} lastStepDone={!!f.lcClosed} />
      </div>
    </div>
  )
}
