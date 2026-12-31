// No proforma and no tax invoice without the BL on the job order (Siddharth, 31 Dec). The database refuses it too (3925); this says so before anything is typed.
import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useCan } from '../../components/cfs/ui'
import { isBlFile } from './mail'

export const noBlText = (joNo: string) => `Upload the BL on job order ${joNo} first. No proforma or tax invoice is made without it.`
/** null while it is being read, or when this person may not see the files: then the database decides */
export function useHasBl(jo: string | null): boolean | null {
  const [r, setR] = useState<{ jo: string; has: boolean | null } | null>(null)
  const can = useCan(); const sees = can('cfs.jo.view') || can('cfs.noc.view') || can('cfs.reports.view') // the ticks that open cfs_jo_files
  useEffect(() => {
    if (!jo || !sees) return
    let on = true
    const read = () => void supabase.from('cfs_jo_files').select('kind').eq('job_order_id', jo).then(({ data, error }) => { if (on) setR({ jo, has: error ? null : (data as { kind: string }[]).some((x) => isBlFile(x.kind)) }) })
    read(); window.addEventListener('focus', read) // the BL uploaded in another tab
    return () => { on = false; window.removeEventListener('focus', read) }
  }, [jo, sees])
  return r && r.jo === jo ? r.has : null
}
