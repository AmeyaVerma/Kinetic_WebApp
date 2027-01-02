import { useEffect, useState } from 'react'
import { useAccess } from '../../lib/access'
import { nvDest, type NvDest } from '../../lib/klDestBoxes'
import { readKlBoxesTogether } from '../../lib/klBoxesTogether'
import { useOpsRole } from '../ops/role'

/** Whether this login may read the NVOCC containers at all: the same rule as the database (kl_mnr_boxes). undefined until the ticks are read. */
export function useMayReadNvBoxes(): boolean | undefined {
  const { admin } = useOpsRole(), access = useAccess()
  if (admin) return true
  if (!access.loaded) return undefined
  return access.any((k) => k === 'kbookings.nvocc_list.view' || k === 'kb.shipment.view' || k === 'kb.overview.view' || k === 'kl.dnd.view')
}

/** The NVOCC half of "Containers at destination". undefined while it loads; null when this login may not read the boxes or they could not be read. */
export function useNvDest(on: boolean): NvDest | null | undefined {
  const may = useMayReadNvBoxes()
  const [got, setGot] = useState<NvDest | null | undefined>(undefined)
  useEffect(() => {
    if (!on || !may) return
    let live = true
    void readKlBoxesTogether().then((r) => { if (live) setGot(r.rows ? nvDest(r.rows) : null) }, () => { if (live) setGot(null) })
    return () => { live = false }
  }, [on, may])
  return !on || may === false ? null : may === undefined ? undefined : got
}
