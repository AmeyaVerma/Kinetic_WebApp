import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Download } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import type { MnrBox } from '../../lib/rksMnr'
import { emptyOffload, leftWords, type Offload, type OffloadRow } from '../../lib/emptyOffload'
import { downloadXlsx, sheetBrand } from '../../lib/dsrDownload'
import { Card } from './ui'
import { fmtDay, plural, todayIso } from './format'
import { MnrButton, MnrEmpty, MnrPanel, MnrToolbar } from '../rks-booking/mnrUi'
import { PhoneFold } from './HomeSections'

/** Empty offloading status (Siddharth, 23 Dec): in the Containers section of every RKS Home, on the MNR page (Capt. Khurana's too) and in Reports > MNR. Rules in lib/emptyOffload.ts. */
export function useEmptyOffload(enabled = true): Offload | null | undefined {
  const [data, setData] = useState<Offload | null | undefined>(undefined)
  useEffect(() => {
    if (!enabled) { setData(null); return }
    let live = true
    void Promise.resolve(supabase.rpc('rks_mnr_boxes')).then(({ data: b, error }) => { if (live) setData(error ? null : emptyOffload((b as MnrBox[] | null) ?? [], todayIso())) }, () => { if (live) setData(null) })
    return () => { live = false }
  }, [enabled])
  return enabled ? data : null
}

const toneOf = (r: OffloadRow) => (r.left === null ? 'text-text-muted' : r.left < 0 ? 'text-danger' : r.left <= 3 ? 'text-warning' : 'text-text-muted')
const LastDay = ({ r }: { r: OffloadRow }) => <><span className="whitespace-nowrap font-semibold tabular-nums text-text">{r.lastDay ? fmtDay(r.lastDay) : '—'}</span><span className={`block text-[12px] font-medium ${toneOf(r)}`}>{leftWords(r.left)}</span></>

export function EmptyOffloadTable({ data }: { data: Offload }) {
  const { rows, noDates } = data
  const to = (r: { ffId: string }) => `/mnr-tracking/${r.ffId}`
  return (
    <div data-testid="empty-offload">
      {!rows.length ? <p className="px-5 py-6 text-[13px] text-text-muted">No empty is waiting to be offloaded.</p> : <>
        <div className="overflow-x-auto max-md:hidden">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-border text-[12px] text-text-muted">
                {['Sr no.', 'Customer', 'Booking', 'Offloaded', 'Balance', 'Line', 'Loc', 'Last day'].map((h) => <th key={h} className="px-4 py-2.5 font-medium">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.ffId} className="border-b border-border last:border-0">
                  <td className="px-4 py-2.5 tabular-nums text-text-muted">{i + 1}</td>
                  <td className="px-4 py-2.5 font-medium text-text">{r.customer || '—'}</td>
                  <td className="px-4 py-2.5"><span className="font-semibold tabular-nums text-text">{r.booked}</span><Link to={to(r)} className="block text-[12px] text-link hover:underline">{r.ref}</Link></td>
                  <td className="px-4 py-2.5 tabular-nums text-text">{r.offloaded}</td>
                  <td className="px-4 py-2.5 font-semibold tabular-nums text-text">{r.balance}</td>
                  <td className="px-4 py-2.5 text-text">{r.line || '—'}</td>
                  <td className="px-4 py-2.5 text-text">{r.loc || '—'}</td>
                  <td className="px-4 py-2.5"><LastDay r={r} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="divide-y divide-border md:hidden">
          {rows.map((r) => (
            <li key={r.ffId}><Link to={to(r)} className="flex items-start justify-between gap-3 px-4 py-3">
              <span className="min-w-0">
                <span className="block text-[14px] font-semibold text-text">{r.customer || '—'}</span>
                <span className="block text-[12.5px] text-text-muted">{[r.ref, r.line, r.loc].filter(Boolean).join(' · ')}</span>
                <span className="mt-1 block text-[13px] tabular-nums text-text">{r.booked} booked · {r.offloaded} offloaded · <b>{r.balance} balance</b></span>
              </span>
              <span className="shrink-0 text-right text-[13px]"><LastDay r={r} /></span>
            </Link></li>
          ))}
        </ul>
      </>}
      {noDates.length > 0 && <p className="border-t border-border px-4 py-2.5 text-[12px] text-text-muted" data-testid="offload-no-dates">
        {plural(noDates.length, 'booking')} past ETA with no dates on MNR yet, so not counted: {noDates.map((b, i) => <span key={b.ffId}>{i > 0 && ', '}<Link to={to(b)} className="text-link hover:underline">{b.ref}</Link></span>)}
      </p>}
    </div>
  )
}

/** The table as a card: Home > Containers and the MNR page. */
export function EmptyOffloadCard({ data, to }: { data: Offload | undefined; to?: string }) {
  return (
    <Card title="Empty offloading status" right={to ? <Link className="ops-link" to={to}>Report</Link> : undefined}>
      {data ? <EmptyOffloadTable data={data} /> : <div className="p-4" aria-busy="true"><span className="shimmer block h-10 rounded-chip" /></div>}
    </Card>
  )
}

/** The staff Home and the MNR page: folded under its name on a phone. Hidden where this person cannot read the containers. */
export function EmptyOffloadHome({ data, to }: { data: Offload | null | undefined; to?: string }) {
  if (data === null) return null
  return (
    <PhoneFold id="offload" title="Empty offloading status" n={data?.rows.length}>
      <EmptyOffloadCard data={data} to={to} />
    </PhoneFold>
  )
}

/** Reports > MNR > Empty offloading status, with Excel in the columns of his sheet. */
export function EmptyOffloadReport({ boxes, today, companyName, logo, picker }: { boxes: MnrBox[]; today: string; companyName: string; logo: string | null | undefined; picker?: ReactNode }) {
  const [msg, setMsg] = useState('')
  const data = emptyOffload(boxes, today)
  const excel = async () => setMsg(await downloadXlsx({
    title: 'Empty offloading', ...sheetBrand(companyName, logo), heading: ['Empty offloading status', `As on ${fmtDay(today)}`], noGroups: true,
    cols: ['Sr no', 'Customer', 'Booking', 'Booking no.', 'Offloaded', 'Balance', 'Line', 'Loc', 'Last day'].map((label) => ({ label, group: 'MNR' })),
    rows: data.rows.map((r, i) => [String(i + 1), r.customer, r.booked, r.ref, r.offloaded, r.balance, r.line, r.loc, r.lastDay ? fmtDay(r.lastDay) : '']),
  }, `Empty_offloading_status_${today}.xlsx`))
  return (
    <div className="space-y-4">
      <MnrToolbar left={picker} right={<MnrButton onClick={() => void excel()} disabled={!data.rows.length}><Download size={15} aria-hidden="true" /> Excel</MnrButton>} />
      <MnrPanel footer={<p className="text-[11.5px] text-text-muted" role="status">{msg ? `${msg} · ` : ''}Offloaded: the container has an Empty return date. Last day: the last free day of the containers still out. A booking leaves the list when every empty is back.</p>}>
        {data.rows.length || data.noDates.length ? <EmptyOffloadTable data={data} /> : <MnrEmpty title="No empty is waiting to be offloaded" />}
      </MnrPanel>
    </div>
  )
}
