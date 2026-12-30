import { useShowAll } from '../../lib/exportAll'
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import type { NvJob } from '../../lib/klWork'
import { IGM_SHOW_DAYS, IGM_STEP, igmDue, igmWords, type IgmRow } from '../../lib/igmDue'
import { DueRow } from './DueRow'
import { NoEtaNote } from './NoEtaNote'
import { todayIso } from './format'
import type { HomePart } from './HomeSections'
import { Card } from './ui'

/**
 * "IGM to be filed" (Siddharth, 28 Dec): a card on the Kinetic Home of Admins and of whoever does the documents. The bookings, their stage and their ticks are the ones of
 * "My work today" (SQL 3700); only the IGM numbers are read here. The rules are in lib/igmDue.ts.
 */
type Extra = { vessel: string | null; voyage: string | null; igm: string | null; cross: boolean }
export interface IgmData { rows: (IgmRow & { job: NvJob; vessel: string | null; voyage: string | null })[]; noEta: { id: string; ref: string }[] }

/** `jobs`: already read by the page, or 'read' to read them here. undefined while loading; null when it could not be read or is not for this person (the card then hides). */
export function useIgmDue(jobs: NvJob[] | undefined | 'read', on: boolean): IgmData | null | undefined {
  const [own, setOwn] = useState<NvJob[] | null | undefined>(undefined)
  const [extra, setExtra] = useState<Map<string, Extra> | null | undefined>(undefined)
  const read = jobs === 'read'
  useEffect(() => {
    if (!on || !read) return
    let live = true
    void Promise.resolve(supabase.rpc('kl_my_work')).then(({ data, error }) => { if (live) setOwn(error ? null : ((data as { rows?: NvJob[] } | null)?.rows ?? [])) }, () => { if (live) setOwn(null) })
    return () => { live = false }
  }, [on, read])
  const list = read ? own : jobs
  useEffect(() => {
    if (!on || !list) return
    const ids = list.filter((j) => j.dir === 'Import' && j.stage < 6 && !j.ticks.includes(IGM_STEP)).map((j) => j.id)
    let live = true
    void (async () => {
      const got = new Map<string, Extra>()
      for (let i = 0; i < ids.length; i += 150) {
        const { data, error } = await supabase.from('bookings').select('id, igm_no, cross_trade, vessel_name, voyage_no').in('id', ids.slice(i, i + 150))
        if (error) { if (live) setExtra(null); return }
        for (const b of data as { id: string; igm_no: string | null; cross_trade: boolean | null; vessel_name: string | null; voyage_no: string | null }[]) got.set(b.id, { igm: b.igm_no, cross: !!b.cross_trade, vessel: b.vessel_name, voyage: b.voyage_no })
      }
      if (live) setExtra(got)
    })().catch(() => { if (live) setExtra(null) })
    return () => { live = false }
  }, [on, list])
  return useMemo(() => {
    if (!on || list === null || extra === null) return null
    if (!list || !extra) return undefined
    const by = new Map(list.map((j) => [j.id, j]))
    // a booking whose number could not be read is left out: it is never called "not filed" by mistake
    const r = igmDue(list.filter((j) => extra.has(j.id)).map((j) => ({ id: j.id, ref: j.ref, importing: j.dir === 'Import', crossTrade: extra.get(j.id)!.cross, held: j.held, stage: j.stage, eta: j.eta, ticked: j.ticks.includes(IGM_STEP), igmNo: extra.get(j.id)!.igm })), todayIso())
    return { rows: r.rows.map((x) => ({ ...x, job: by.get(x.id)!, vessel: extra.get(x.id)!.vessel, voyage: extra.get(x.id)!.voyage })), noEta: r.noEta }
  }, [on, list, extra])
}

const at = (ref: string) => `/nvocc/${encodeURIComponent(ref)}?tab=shipment`
const FIRST = 5

export function IgmToFileCard({ data, wide = true }: { data: IgmData | undefined; wide?: boolean }) {
  const [all, setAll] = useShowAll()
  const rows = data?.rows, shown = all ? rows : rows?.slice(0, FIRST)
  return (
    <Card title={<span className="inline-flex items-center gap-2">IGM to be filed{!!rows?.length && <span className={`rkc-pill rkc-pill-${rows.some((r) => r.red) ? 'danger' : 'warn'}`}>{rows.length}</span>}</span>}
      right={<span className="text-xs text-text-muted">{wide ? 'NVOCC imports arriving' : 'Arriving'} in {IGM_SHOW_DAYS} days or less, or arrived</span>}>
      <div className="rkc-pad" data-testid="igm-to-file">
        {!shown ? <div aria-busy="true"><span className="shimmer block h-10 rounded-chip" /><span className="shimmer mt-2 block h-10 rounded-chip" /></div>
          : !shown.length ? <p className="rkc-muted">The IGM is filed for every import arriving in {IGM_SHOW_DAYS} days or less, or arrived, that has an ETA.</p>
            : <ul className="rkc-week-list !mt-0">{shown.map((r) => (
              <li key={r.id}><DueRow wide={wide} r={{ id: r.id, ref: r.job.ref, customer: r.job.customer, vessel: r.vessel, voyage: r.voyage, pod: r.job.pod, eta: r.job.eta, late: r.red ? 1 : 0 }}
                to={at(r.job.ref)} title="Open the booking's Shipment tab and enter the IGM number" words="IGM not filed" arrival={igmWords(r)} /></li>))}</ul>}
        {rows && rows.length > FIRST && <button type="button" className="rkc-link !ml-0 min-h-10 sm:min-h-0" aria-expanded={all} onClick={() => setAll((v) => !v)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button>}
        {!!data?.noEta.length && <div className="rkc-note"><NoEtaNote ships={data.noEta} one="NVOCC import" to={(s) => at(s.ref)} /></div>}
      </div>
    </Card>
  )
}

/** The card as a part of a Home block: one short line once nothing is left, not drawn when it is not for this person. */
export const igmPart = (d: IgmData | null | undefined): HomePart | false => d !== null && { key: 'igm', n: d?.rows.length, node: (row) => <IgmToFileCard data={d} wide={row} />, done: d && !d.rows.length && !d.noEta.length ? { text: 'IGM: filed for every import that is near' } : null }
