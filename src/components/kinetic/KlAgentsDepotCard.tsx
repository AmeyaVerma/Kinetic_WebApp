import { useEffect, useState } from 'react'
import type { Booking } from '../../lib/types'
import { supabase } from '../../lib/supabaseClient'
import { isUuid } from '../../lib/uuid'
import { BkCard, Fact } from '../rks-booking/ui'
import { useAgentNames } from './KlPartiesCard'
import { useOwnEnds } from './useOwnPorts'
import { WE_ARE_AGENT } from '../../lib/klOwnPorts'

/**
 * Siddharth 18 Dec: origin agent, destination agent, depot and surveyor shown on the booking's Overview (read only).
 * They are edited on the Shipment tab (Parties card for the agents, "Depot, surveyor and CHA" for the rest).
 */
export function KlAgentsDepotCard({ booking, onEdit }: { booking: Booking; onEdit?: () => void }) {
  const agents = useAgentNames()
  const own = useOwnEnds(booking) // 26 Dec: at Nhava Sheva and Mundra we are the agent ourselves
  const [names, setNames] = useState<{ depot: string | null; ret: string | null; surveyor: string | null }>({ depot: null, ret: null, surveyor: null })
  const depotId = booking.depotId || booking.emptyYardId || null
  useEffect(() => {
    let live = true
    // only real database ids go to the server: an old seeded id (d6) made the whole read fail with HTTP 400
    const ids = [depotId, booking.returnDepotId].filter(isUuid)
    void Promise.all([
      ids.length ? supabase.from('empty_depots').select('id, name').in('id', ids) : Promise.resolve({ data: [] }),
      isUuid(booking.surveyorRefId) ? supabase.from('surveyors').select('id, name').eq('id', booking.surveyorRefId) : Promise.resolve({ data: [] }),
    ]).then(([d, s]) => {
      if (!live) return
      const dm = new Map(((d.data ?? []) as { id: string; name: string }[]).map((r) => [r.id, r.name]))
      const sv = ((s.data ?? []) as { name: string }[])[0]?.name ?? null
      setNames({ depot: depotId ? dm.get(depotId) ?? null : null, ret: booking.returnDepotId ? dm.get(booking.returnDepotId) ?? null : null, surveyor: sv })
    })
    return () => { live = false }
  }, [depotId, booking.returnDepotId, booking.surveyorRefId])
  const agent = (id: string | null | undefined) => (id ? agents?.get(id) ?? '…' : 'Not set')
  return (
    <BkCard title="Agents, depot and surveyor"
      action={onEdit ? <button type="button" className="bk-link text-[12px] font-semibold" onClick={onEdit}>Change on Shipment</button> : undefined}>
      <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
        <Fact label="Origin agent" value={own.pol ? WE_ARE_AGENT : agent(booking.originAgentId)} />
        <Fact label="Destination agent" value={own.pod ? WE_ARE_AGENT : agent(booking.podAgentId)} />
        <Fact label={booking.direction === 'Import' ? 'Empty return depot' : 'Empty pick-up depot'} value={(booking.direction === 'Import' ? names.ret : names.depot) ?? 'Not set'} />
        <Fact label="Surveyor" value={names.surveyor ?? 'Not set'} />
      </div>
    </BkCard>
  )
}
