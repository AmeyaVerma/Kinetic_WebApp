import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { OUT_UNTICKED } from '../../lib/emptyOffload'
import { doText, type MnrDo } from '../../lib/rksMnr'
import { Chip, bkDate } from './ui'

/** Every open import's DO by booking id (SQL 2940); undefined while loading, null when it could not be read. */
export function useMnrDo(): Map<string, MnrDo> | null | undefined {
  const [m, setM] = useState<Map<string, MnrDo> | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    const read = () => {
      if (document.visibilityState !== 'visible') return
      void Promise.resolve(supabase.rpc('rks_mnr_do')).then(({ data, error }) => { if (live) setM((was) => (error ? was ?? null : new Map(((data as MnrDo[] | null) ?? []).map((d) => [d.ff_id, d])))) }, () => { if (live) setM((was) => was ?? null) })
    }
    read()
    document.addEventListener('visibilitychange', read)
    return () => { live = false; document.removeEventListener('visibilitychange', read) }
  }, [])
  return m
}

/** The DO column of the MNR list: green once released to the customer, with the date. */
export function DoCell({ d, failed, out }: { d: MnrDo | undefined; failed: boolean; /** a container left the CFS or ICD, or came back empty */ out?: boolean }) {
  if (!d) return <span className="bk-muted">{failed ? 'Could not be read' : '–'}</span>
  return <span data-testid="mnr-do"><span className="whitespace-nowrap"><Chip kind={d.do_released_on ? 'delivered' : 'customs'}>{d.do_released_on ? 'Released' : out ? OUT_UNTICKED : 'Not released'}</Chip></span>
    {(d.do_released_on || d.do_received_on) && <span className="bk-caption mt-0.5 block">{d.do_released_on ? bkDate(d.do_released_on, true) : 'DO is with us'}</span>}</span>
}
/** The same on the booking's MNR page header. */
export function DoChip({ d, out }: { d: MnrDo | undefined; out?: boolean }) {
  return d ? <Chip kind={d.do_released_on ? 'delivered' : 'customs'}>DO: {doText(d, out)}{d.do_released_on ? ` ${bkDate(d.do_released_on)}` : ''}</Chip> : null
}
