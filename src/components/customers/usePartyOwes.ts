import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { customersOwe } from '../../lib/customersOwe'
import type { AccountDoc } from '../../lib/partyAccount'

export interface PartyDoc extends AccountDoc { id: string; no: string | null; date: string | null; due: string | null }
/** What stands on proformas for one customer: approved ones they can pay, and those without approval. */
export interface PartyProformas { n: number; inr: number; heldN: number; heldInr: number }

/** kr/066: the unpaid proformas of one customer, from the one figure of what customers owe. Null when it cannot be read or this person may not see it. */
export function usePartyProformas(partyId: string | null | undefined): PartyProformas | null {
  const [p, setP] = useState<PartyProformas | null>(null)
  useEffect(() => {
    setP(null)
    if (!partyId) return
    let live = true
    void customersOwe(true).then((o) => {
      if (!live || !o) return
      const pf = (o.rows ?? []).filter((r) => r.part === 'proforma' && r.party_id === partyId), held = (o.held?.rows ?? []).filter((r) => r.party_id === partyId)
      setP({ n: pf.length, inr: pf.reduce((a, r) => a + Number(r.inr), 0), heldN: held.length, heldInr: held.reduce((a, r) => a + Number(r.inr), 0) })
    }, () => undefined)
    return () => { live = false }
  }, [partyId])
  return p
}

/** Every sales document of the customer, for the balance on the Overview. Null before it is read, or for someone who does not see amounts. */
export function usePartyDocs(partyId: string): PartyDoc[] | null {
  const [d, setD] = useState<PartyDoc[] | null>(null)
  useEffect(() => {
    let live = true
    setD(null)
    void Promise.resolve(supabase.rpc('rks_customer_account', { p_party: partyId })).then(({ data, error }) => { if (live && !error) setD((data as { statement: PartyDoc[] | null } | null)?.statement ?? null) }, () => undefined)
    return () => { live = false }
  }, [partyId])
  return d
}
