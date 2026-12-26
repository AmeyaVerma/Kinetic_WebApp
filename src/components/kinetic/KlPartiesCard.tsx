import { useEffect, useMemo, useState } from 'react'
import type { Booking } from '../../lib/types'
import { supabase } from '../../lib/supabaseClient'
import { useDataStore } from '../../store/useDataStore'
import { useCurrentUser } from '../../store/useAuthStore'
import { BkCard } from '../rks-booking/ui'
import { EditableTextPill } from '../ui/EditableTextPill'
import { PodAgentPicker } from '../booking/PodAgentPicker'
import { KlPartyPill } from './KlPartyPill'
import { useBookingEdit, useFieldBinding } from '../booking/BookingEditContext'
import { useHasIssuedBl } from '../booking/useHasIssuedBl'
import { useOwnEnds } from './useOwnPorts'
import { WE_ARE_AGENT } from '../../lib/klOwnPorts'

/** Small marker beside a saved value that has no master record behind it (audit K-F23). */
export function NotLinked({ what = 'the master' }: { what?: string }) {
  return <span className="kl-marker" title={`This value was saved as text and is not linked to ${what}.`}>not linked to {what}</span>
}

/** Agent names from the Agents master, for the plain-text view and the "not in the Agents list" check. */
export function useAgentNames(): Map<string, string> | null {
  const [names, setNames] = useState<Map<string, string> | null>(null)
  useEffect(() => {
    let live = true
    void supabase.from('agents').select('id, name').then(({ data }) => {
      if (live) setNames(new Map(((data ?? []) as { id: string; name: string }[]).map((a) => [a.id, a.name])))
    })
    return () => { live = false }
  }, [])
  return names
}

/**
 * Parties on a Kinetic NVOCC booking, laid out like the RKS booking's parties card (audit row 011): booking party,
 * shipper, consignee and notify party, then one Origin agent and one Destination agent, both picked from the Agents
 * master only. The old free "Destination agent (legacy)" field is gone: the Destination agent is the POD agent that
 * prints in the BL's Overseas Agent box, and it is mirrored into the old column so letters and reports read the same.
 * An agent saved earlier from the parties list (a customer, not an agent) shows its saved name with a marker.
 */
export function KlPartiesCard({ booking }: { booking: Booking }) {
  const { updateContainerInfoField, requestBookingFieldChange, parties, fetchParties } = useDataStore()
  const me = useCurrentUser()
  const actor = me?.name ?? 'Ops'
  const { canEdit, editing, setField, valueOf } = useBookingEdit()
  const blLocked = useHasIssuedBl(booking.dbId)
  const agents = useAgentNames()
  const own = useOwnEnds(booking)
  useEffect(() => { if (parties.length === 0) fetchParties() }, [parties.length, fetchParties])
  const binding = useFieldBinding(booking, (field, label, value) =>
    canEdit
      ? updateContainerInfoField(booking.id, field as Parameters<typeof updateContainerInfoField>[1], value, actor)
      : requestBookingFieldChange(booking.id, field, label, value, actor),
  )
  const partyName = useMemo(() => new Map(parties.map((p) => [p.id, p.displayName])), [parties])

  const originId = (editing ? valueOf('originAgentId') : booking.originAgentId) ?? null
  const destId = (editing ? valueOf('podAgentId') : booking.podAgentId) ?? null
  const legacyDest = booking.destinationAgentId ?? null

  const agentNote = (id: string | null, fallbackId: string | null) => {
    if (!agents) return null
    if (id && agents.has(id)) return null
    const old = id ?? fallbackId
    if (!old) return null
    const saved = partyName.get(old)
    return (
      <span className="block text-[11px] text-text-muted">
        Saved as {saved ?? 'an entry'}<NotLinked what="the Agents list" />. Pick the agent again in Edit.
      </span>
    )
  }

  // 26 Dec (SQL 3545): at Nhava Sheva and Mundra we are the agent ourselves, so none is asked for. One saved there earlier can only be taken off.
  const ours = (id: string | null, locked: boolean, off: () => void) => (
    <>
      <p className="text-[13px] text-text">{WE_ARE_AGENT}</p>
      {id && <span className="block text-[11px] text-text-muted">{agents?.get(id) ?? 'An agent'} is still saved here and does not count.
        {editing && canEdit && !locked && <> <button type="button" className="bk-link font-semibold" onClick={off}>Take off</button></>}</span>}
    </>
  )

  const partyLinked = !!booking.bookingPartyId
  return (
    <BkCard title="Parties">
      {canEdit && !editing && <p className="mb-3 text-[12px] text-text-muted">Press Edit to change a party or an agent.</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          {/* Siddharth, 21 Dec (match RKS): search the Parties master, close matches first, Add to master when it is not there */}
          <KlPartyPill label="Booking party" value={binding.value('bookingPartyName')} canType={binding.canType}
            onPick={(p) => { binding.commit('bookingPartyName', 'Booking party', p.name); if (editing) setField('bookingPartyId', p.id) }}
            onText={(v) => binding.commit('bookingPartyName', 'Booking party', v)} />
          {!partyLinked && booking.bookingPartyName && <NotLinked />}
        </div>
        <KlPartyPill label="Shipper" value={binding.value('shipper')} canType={binding.canType} tagAs={['Shipper']}
          onPick={(p) => binding.commit('shipper', 'Shipper', p.name)} onText={(v) => binding.commit('shipper', 'Shipper', v)} />
        <KlPartyPill label="Consignee" value={binding.value('consignee')} canType={binding.canType} tagAs={['Consignee']}
          onPick={(p) => binding.commit('consignee', 'Consignee', p.name)} onText={(v) => binding.commit('consignee', 'Consignee', v)} />
        <KlPartyPill label="Notify party" value={binding.value('notifyParty')} canType={binding.canType} tagAs={['Notify']}
          onPick={(p) => binding.commit('notifyParty', 'Notify party', p.name)} onText={(v) => binding.commit('notifyParty', 'Notify party', v)} />

        <div className="space-y-1">
          <span className="block text-[11px] font-medium text-text-2">Origin agent</span>
          {own.pol ? ours(originId, false, () => setField('originAgentId', null)) : editing && canEdit
            ? <PodAgentPicker value={originId && agents?.has(originId) ? originId : null} onChange={(id) => setField('originAgentId', id)} />
            : <p className="text-[13px] text-text">{(originId && agents?.get(originId)) || (!originId ? 'Not set' : '')}</p>}
          {!own.pol && agentNote(originId, null)}
        </div>

        <div className="space-y-1">
          <span className="block text-[11px] font-medium text-text-2">Destination agent</span>
          {own.pod ? ours(destId ?? legacyDest, blLocked, () => { setField('podAgentId', null); setField('destinationAgentId', null) }) : editing && canEdit
            ? <PodAgentPicker value={destId} disabled={blLocked}
                onChange={(id) => { setField('podAgentId', id); setField('destinationAgentId', id) }} />
            : <p className="text-[13px] text-text">{(destId && agents?.get(destId)) || (!destId && !legacyDest ? 'Not set' : '')}</p>}
          {!own.pod && agentNote(destId, legacyDest)}
          <span className="block text-[11px] text-text-muted">Prints in the BL's overseas agent box.</span>
          {blLocked && editing && <span className="block text-[11px] text-chip-customs-fg">A BL is issued, so this is locked. Ask for a BL amendment on Documents.</span>}
        </div>

        <EditableTextPill label="Transshipment agent" value={binding.value('transshipmentAgent')} disabled={!binding.canType}
          onChange={(v) => binding.commit('transshipmentAgent', 'Transshipment agent', v)} />
      </div>
    </BkCard>
  )
}
