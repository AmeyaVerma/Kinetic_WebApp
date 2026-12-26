import { useState } from 'react'
import { Loading } from '../../../../components/ui/Loading'
import { Banner, BTN, Empty, PAGE_SIZE, PageHead, Pager, PCard, P_TD, P_TH } from '../../../../components/portalShell/PortalShell'
import { loadTdrs, type AgentTdr as Tdr } from './agentApi'
import { routeText } from './agentWords'
import { bookingPath, day, useList, useTab } from './agentUtil'
import { BoxCount, DocButton, RefLink } from './bits'

/** Rule 6: the TDR of each vessel, with the BLs, the containers per BL and the BL copies. Staff press Send; nothing shows before that. */
export function AgentTdr() {
  useTab('TDR')
  const { rows, err } = useList(loadTdrs)
  const [page, setPage] = useState(0)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [docErr, setDocErr] = useState('')
  if (!rows) return <Loading />
  return (
    <>
      <PageHead title="TDR" note="Terminal departure reports, one per vessel, with the BLs and their containers." />
      {(err || docErr) && <Banner tone="bad">{err || docErr}</Banner>}
      {rows.length === 0 ? <PCard pad={false}><Empty>No TDR sent yet.</Empty></PCard> : (
        <div className="space-y-4">
          {rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((t, i) => <TdrCard key={t.id} t={t} open={open[t.id] ?? i === 0} onOpen={(v) => setOpen((x) => ({ ...x, [t.id]: v }))} onError={setDocErr} />)}
          <Pager page={page} total={rows.length} onPage={setPage} />
        </div>
      )}
    </>
  )
}

function Copy({ r, onError }: { r: NonNullable<Tdr['rows']>[number]; onError: (m: string) => void }) {
  if (r.doc_id) return <DocButton id={r.doc_id} name={`BL ${r.bl_no ?? r.ref}`} label="BL copy" onError={onError} />
  return r.follows ? <span className="whitespace-nowrap text-text-muted">BL copy follows</span> : null
}

function TdrCard({ t, open, onOpen, onError }: { t: Tdr; open: boolean; onOpen: (v: boolean) => void; onError: (m: string) => void }) {
  const name = [t.vessel, t.voyage].filter(Boolean).join(' ')
  const lines = t.rows ?? []
  const count = `${t.bls} BL${t.bls === 1 ? '' : 's'}, ${t.boxes} container${t.boxes === 1 ? '' : 's'}`
  return (
    <PCard pad={false}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4" data-testid="tdr">
        <div className="min-w-0 flex-1 basis-[240px]">
          <h2 className="text-[14px] font-semibold">{name || 'TDR'}</h2>
          <p className="text-[13px] text-text-muted">{routeText(t.pol, t.pod)}<span className="max-sm:hidden"> · </span><span className="max-sm:block">Sailed {day(t.sailed_on)} · {count}</span></p>
          <p className="text-fs-caption text-text-muted">Sent {day(t.sent_at)}{t.version > 1 && ` · Version ${t.version}, replaces the one before`}</p>
        </div>
        <div className="flex gap-2">
          <button type="button" className={BTN} aria-expanded={open} onClick={() => onOpen(!open)}>{open ? 'Hide BLs' : 'Show BLs'}</button>
          {t.doc_id && <DocButton id={t.doc_id} name={`TDR ${name}`} label="Download TDR" onError={onError} />}
        </div>
      </div>
      {open && (
        <>
          <div className="hidden overflow-x-auto border-t border-row-line md:block"><table className="w-full">
            <thead className="bg-surface-head"><tr><th className={P_TH}>BL</th><th className={P_TH}>Booking</th><th className={P_TH}>Containers</th><th className={P_TH}><span className="sr-only">BL copy</span></th></tr></thead>
            <tbody>{lines.map((r) => (
              <tr key={`${r.ref}${r.bl_no}`} className="border-t border-row-line">
                <td className={`${P_TD} font-mono`}>{r.bl_no || '-'}</td><td className={P_TD}><RefLink to={bookingPath(r.ref)}>{r.ref}</RefLink></td><td className={P_TD}><BoxCount n={r.boxes} text={r.box_text} /></td>
                <td className={`${P_TD} text-right`}><Copy r={r} onError={onError} /></td>
              </tr>))}
            </tbody>
          </table></div>
          <ul className="divide-y divide-row-line border-t border-row-line md:hidden">{lines.map((r) => (
            <li key={`${r.ref}${r.bl_no}`} className="flex items-center justify-between gap-3 px-5 py-3 text-[13px]">
              <div className="min-w-0"><p className="font-mono">{r.bl_no || '-'}</p><p><RefLink to={bookingPath(r.ref)}>{r.ref}</RefLink></p><p className="text-text-muted"><BoxCount n={r.boxes} text={r.box_text} /></p></div>
              <Copy r={r} onError={onError} />
            </li>))}
          </ul>
        </>
      )}
    </PCard>
  )
}
