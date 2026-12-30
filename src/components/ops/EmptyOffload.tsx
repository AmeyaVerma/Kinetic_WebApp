import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, Download } from 'lucide-react'
import { readMnrBoxes } from '../../lib/mnrBoxes'
import type { MnrBox } from '../../lib/rksMnr'
import { OUT_UNTICKED, emptyOffload, leftWords, type Offload, type OffloadRow } from '../../lib/emptyOffload'
import { downloadXlsx, sheetBrand } from '../../lib/dsrDownload'
import { supabase } from '../../lib/supabaseClient'
import { useContainerRights } from '../../lib/containerRights'
import { Button } from '../ui/Button'
import { DateInput } from '../ui/DateInput'
import { Card } from './ui'
import { fmtDay, plural, todayIso } from './format'
import { MnrButton, MnrEmpty, MnrPanel, MnrToolbar } from '../rks-booking/mnrUi'
import { PhoneFold } from './HomeSections'
import { useMnrDo } from '../rks-booking/mnrDo'
import { Chip } from '../rks-booking/ui'

/** The bookings whose "DO release to CHA" is ticked. undefined while it is read, null when it could not be. */
export function useDoReleased(): Set<string> | null | undefined {
  const dos = useMnrDo()
  return useMemo(() => (dos ? new Set([...dos.values()].filter((d) => d.do_released_on).map((d) => d.ff_id)) : dos), [dos])
}

/** Empty offloading status (Siddharth, 23 Dec): in the Containers section of every RKS Home, on the MNR page (Capt. Khurana's too) and in Reports > MNR. Rules in lib/emptyOffload.ts. */
export function useEmptyOffload(enabled = true): Offload | null | undefined {
  const [boxes, setBoxes] = useState<MnrBox[] | null | undefined>(undefined)
  const released = useDoReleased()
  const [again, setAgain] = useState(0)
  useEffect(() => {
    if (!enabled) return
    let live = true
    void readMnrBoxes().then(({ data: b, error }) => { if (live) setBoxes(error ? null : (b as MnrBox[] | null) ?? []) }, () => { if (live) setBoxes(null) })
    return () => { live = false }
  }, [enabled, again])
  useEffect(() => { const on = () => setAgain((n) => n + 1); window.addEventListener(CHANGED, on); return () => window.removeEventListener(CHANGED, on) }, [])
  const data = useMemo(() => (boxes === null ? null : boxes === undefined || released === undefined ? undefined : emptyOffload(boxes, todayIso(), released)), [boxes, released])
  return enabled ? data : null
}
const CHANGED = 'mnr-return-dates'

/** The containers still out by their own last day (Siddharth, 24 Dec, "return countdown") and a way to correct the date. No detention cost: the lines' slabs are not known yet. */
function StillOut({ r, onSaved }: { r: OffloadRow; onSaved: () => void }) {
  const may = useContainerRights().dates
  const [edit, setEdit] = useState<number | null>(null)
  const [day, setDay] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (nos: string[]) => {
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('container_return_dates', { p_ff: r.ffId, p_dates: nos.map((no) => ({ no, valid: day })) })
    setBusy(false)
    if (error) setErr(`Not saved. ${error.message}`); else { setEdit(null); onSaved() }
  }
  return (
    <ul className="divide-y divide-border rounded-btn border border-border text-[13px]" data-testid="offload-due">
      {r.due.map((d, i) => (
        <li key={d.day ?? 'none'} className="px-3 py-2.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <p><b className="font-semibold tabular-nums text-text">{d.day ? fmtDay(d.day) : 'No last day'}</b> <span className={`font-medium ${toneOf(d)}`}>{d.day ? leftWords(d.left) : ''}</span> <span className="text-text-muted">· {plural(d.nos.length, 'container')}</span></p>
            {may && edit !== i && <button type="button" className="font-semibold text-link hover:underline" onClick={() => { setEdit(i); setDay(d.day ?? ''); setErr('') }}>{d.day ? 'Change date' : 'Set date'}</button>}
          </div>
          <p className="mt-1 break-words text-[12.5px] text-text-muted">{d.nos.join(', ')}</p>
          {edit === i && <div className="mt-2 flex flex-wrap items-center gap-2"><DateInput value={day} onChange={setDay} aria-label="Last day to return" className="w-44" /><Button size="sm" disabled={busy || !day} onClick={() => void save(d.nos)}>{busy ? 'Saving…' : 'Save'}</Button><Button size="sm" variant="ghost" onClick={() => setEdit(null)}>Cancel</Button>{err && <span role="alert" className="text-danger">{err}</span>}</div>}
        </li>
      ))}
    </ul>
  )
}

const toneOf = (r: { left: number | null }) => (r.left === null ? 'text-text-muted' : r.left < 0 ? 'text-danger' : r.left <= 3 ? 'text-warning' : 'text-text-muted')
const LastDay = ({ r }: { r: OffloadRow }) => <><span className="whitespace-nowrap font-semibold tabular-nums text-text">{r.lastDay ? fmtDay(r.lastDay) : '—'}</span><span className={`block text-[12px] font-medium ${toneOf(r)}`}>{leftWords(r.left)}</span></>

const doWord = (r: OffloadRow) => (r.doOut === null ? 'Could not be read' : r.unticked ? OUT_UNTICKED : r.doOut ? 'Released' : 'Not released')
const DoStatus = ({ r }: { r: OffloadRow }) => (r.doOut === null ? <span className="text-text-muted">{doWord(r)}</span> : <span className="whitespace-nowrap" data-testid="offload-do"><Chip kind={r.doOut && !r.unticked ? 'delivered' : 'customs'}>{doWord(r)}</Chip></span>)

export function EmptyOffloadTable({ data }: { data: Offload }) {
  const { rows, noDates } = data
  const [openId, setOpenId] = useState('')
  const onSaved = () => window.dispatchEvent(new Event(CHANGED))
  const to = (r: { ffId: string }) => `/mnr-tracking/${r.ffId}`
  return (
    <div data-testid="empty-offload">
      {!rows.length ? <p className="px-5 py-6 text-[13px] text-text-muted">No empty is waiting to be offloaded.</p> : <>
        <div className="overflow-x-auto max-md:hidden">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-border text-[12px] text-text-muted">
                {['Sr no.', 'Customer', 'Booking', 'DO status', 'Offloaded', 'Balance', 'Line', 'Loc', 'Last day'].map((h) => <th key={h} className="whitespace-nowrap px-2 py-2.5 font-medium first:pl-5 last:pr-4">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <Fragment key={r.ffId}><tr className={openId === r.ffId ? '' : 'border-b border-border'}>
                  <td className="py-2.5 pl-5 pr-2 tabular-nums text-text-muted">{i + 1}</td>
                  <td className="px-2 py-2.5 font-medium text-text">{r.customer || '—'}</td>
                  <td className="px-2 py-2.5"><span className="font-semibold tabular-nums text-text">{r.booked}</span><Link to={to(r)} className="block text-[12px] text-link hover:underline">{r.ref}</Link></td>
                  <td className="px-2 py-2.5"><DoStatus r={r} /></td>
                  <td className="px-2 py-2.5 tabular-nums text-text">{r.offloaded}</td>
                  <td className="px-2 py-2.5 font-semibold tabular-nums text-text">{r.balance}</td>
                  <td className="whitespace-nowrap px-2 py-2.5 text-text">{r.line || '—'}</td>
                  <td className="whitespace-nowrap px-2 py-2.5 text-text">{r.loc || '—'}</td>
                  <td className="py-2.5 pl-2 pr-4"><button type="button" className="flex items-start gap-1.5 text-left" aria-expanded={openId === r.ffId} aria-label={`Containers still out on ${r.ref}`} onClick={() => setOpenId(openId === r.ffId ? '' : r.ffId)} data-testid="offload-open"><span><LastDay r={r} />{r.due.length > 1 && <span className="block text-[12px] text-text-muted">{r.due.length} different days</span>}</span><ChevronDown size={15} aria-hidden="true" className={`mt-0.5 shrink-0 text-text-muted transition-transform ${openId === r.ffId ? 'rotate-180' : ''}`} /></button></td>
                </tr>
                {openId === r.ffId && <tr className="border-b border-border"><td colSpan={9} className="px-5 pb-4"><StillOut r={r} onSaved={onSaved} /></td></tr>}</Fragment>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="divide-y divide-border md:hidden">
          {rows.map((r) => (
            <li key={r.ffId}><button type="button" aria-expanded={openId === r.ffId} onClick={() => setOpenId(openId === r.ffId ? '' : r.ffId)} className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left">
              <span className="min-w-0">
                <span className="block text-[14px] font-semibold text-text">{r.customer || '—'}</span>
                <span className="block text-[12.5px] text-text-muted">{[r.ref, r.line, r.loc].filter(Boolean).join(' · ')}</span>
                <span className="mt-1 block text-[13px] tabular-nums text-text">{r.booked} booked · {r.offloaded} offloaded · <b>{r.balance} balance</b></span>
                <span className="mt-1.5 flex items-center gap-1.5 text-[12.5px] text-text-muted">DO <DoStatus r={r} /></span>
              </span>
              <span className="shrink-0 text-right text-[13px]"><LastDay r={r} />{r.due.length > 1 && <span className="block text-[12px] text-text-muted">{r.due.length} different days</span>}</span>
            </button>{openId === r.ffId && <div className="px-4 pb-4"><StillOut r={r} onSaved={onSaved} /><Link to={to(r)} className="mt-3 inline-block text-[13px] font-semibold text-link">Open on MNR</Link></div>}</li>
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
  const released = useDoReleased()
  const data = useMemo(() => emptyOffload(boxes, today, released ?? null), [boxes, today, released])
  const excel = async () => setMsg(await downloadXlsx({
    title: 'Empty offloading', ...sheetBrand(companyName, logo), heading: ['Empty offloading status', `As on ${fmtDay(today)}`], noGroups: true,
    cols: ['Sr no', 'Customer', 'Booking', 'Booking no.', 'DO status', 'Offloaded', 'Balance', 'Line', 'Loc', 'Last day'].map((label) => ({ label, group: 'MNR' })),
    rows: data.rows.map((r, i) => [String(i + 1), r.customer, r.booked, r.ref, doWord(r), r.offloaded, r.balance, r.line, r.loc, r.lastDay ? fmtDay(r.lastDay) : '']),
  }, `Empty_offloading_status_${today}.xlsx`))
  return (
    <div className="space-y-4">
      <MnrToolbar left={picker} right={<MnrButton onClick={() => void excel()} disabled={!data.rows.length}><Download size={15} aria-hidden="true" /> Excel</MnrButton>} />
      <MnrPanel footer={<p className="text-[11.5px] text-text-muted" role="status">{msg ? `${msg} · ` : ''}DO status: Released once "DO release to CHA" is ticked or a container is already out. Offloaded: the container has an Empty return date. Last day: the last free day of the containers still out. A booking leaves the list when every empty is back.</p>}>
        {data.rows.length || data.noDates.length ? <EmptyOffloadTable data={data} /> : <MnrEmpty title="No empty is waiting to be offloaded" />}
      </MnrPanel>
    </div>
  )
}
