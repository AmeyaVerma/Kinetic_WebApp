import { lazy, Suspense, useEffect, useState } from 'react'
import { pdf } from '@react-pdf/renderer'
import { Link } from 'react-router-dom'
import type { Booking } from '../../../lib/types'
import { supabase } from '../../../lib/supabaseClient'
import { fmtDateTime } from '../../../lib/dates'
import { bkDate as fmtDay, todayIst } from '../../rks-booking/ui'
import type { BlSnapshot } from '../../../lib/pdf/blSnapshot'
import { ContainerAttachSheet } from '../../../lib/pdf/templates/ContainerAttachSheet'
import { klBacksideBlob } from '../../../lib/pdf/blPdf'
import { downloadPdf } from '../../../lib/pdf/docVersions'
import type { BlBox } from '../../../lib/pdf/klBlEdits'
import { BlMasterLink } from '../../booking/BlMasterLink'
import { BlContainerSplit } from '../../booking/BlContainerSplit'
import { BlAmendments } from '../../booking/BlAmendments'
import { setSurrenderStep } from '../../../pages/kinetic/klRelease'
import type { BlChecks, BlVersion, KlBlRow } from './useKlBl'
import type { BoxDays } from '../../../lib/blWarn'
import { openInTab } from '../../../lib/openFile'
import { signedBl } from './blSignature'
import type { OurSignature } from './OurSignature'
import { BlPop } from './parts'
import { BlCorrectButtons, BlCorrectionList, type BlFinal } from './BlCorrect'

const SigningPanel = lazy(() => import('../../booking/SigningPanel').then((m) => ({ default: m.SigningPanel })))
type What = 'master' | 'split' | 'history' | 'amend' | 'sign'
const NAME: Record<string, string> = { consignor: 'Shipper', consignee: 'Consignee', notifyAddress: 'Notify party', vesselVoyage: 'Vessel and voyage', portOfLoading: 'Port of loading', portOfDischarge: 'Port of discharge', portOfReceipt: 'Port of receipt', finalPort: 'Final port of delivery', preCarriage: 'Pre-carriage', transhipment: 'Transhipment', deliveryAgent: 'Delivery agent', shippedOnBoard: 'Shipped on board', description: 'Description of goods', boxes: 'Containers', grossWeight: 'Gross weight', netWeight: 'Net weight', measurement: 'Measurement' }

/** Everything about a BL that is not needed every time. */
export function BlMore({ booking, row, all, snapshot, versions, admin, canWrite, blocked, checks, days, podIsOurs, onChanged, onReissue, onAddMaster, onBoxes, ours, onSend, final }: {
  booking: Booking; row: KlBlRow; all: KlBlRow[]; snapshot: BlSnapshot | null; versions: BlVersion[]; admin: boolean; canWrite: boolean; blocked: boolean; checks: BlChecks | null; /** the days the containers moved */ days: BoxDays[]; /** we are the agent at the port of discharge ourselves */ podIsOurs: boolean
  onChanged: () => Promise<void>; onReissue: (id: string) => Promise<void>; onAddMaster: () => void; /** print only these containers on this BL */ onBoxes: (nos: string[]) => void; /** our signature goes on with the approval; null: with the PIN, as before */ ours: OurSignature | null; /** a copy signed here goes to the customer (SQL 3820) */ onSend?: (blob: Blob, name: string) => Promise<string | null>; /** SQL 4074: a House BL that changes only by a correction; null: a Master BL, or not read */ final: BlFinal | null
}) {
  const [what, setWhat] = useState<What | null>(null), [err, setErr] = useState(''), [say, setSay] = useState(''), [scan, setScan] = useState(false)
  const issued = row.status === 'Issued' || row.status === 'Released', master = all.find((b) => b.role === 'Master' && b.status !== 'Cancelled')
  const give = async (make: () => Promise<Blob>, name: string) => { setErr(''); try { downloadPdf(await make(), name) } catch { setErr('The file could not be made just now. Try again.') } }
  const openFile = async (v: BlVersion) => {
    if (issued && ours?.state === 'on' && v.id === versions[0]?.id) { // the copy it was issued as: with our signature
      let why = ''
      const ok = await openInTab(async () => { const r = await signedBl(row.id); if ('blob' in r) return URL.createObjectURL(r.blob); why = r.why; return null })
      if (ok) return
      setErr(`This copy has no signature on it: ${why}`)
    }
    const { data, error } = v.storage_path ? await supabase.storage.from('generated-documents').createSignedUrl(v.storage_path, 300) : { data: null, error: true }
    if (error || !data) setErr('That copy could not be opened just now.'); else window.open(data.signedUrl, '_blank', 'noopener')
  }
  const onlyThese = async () => {
    const { data } = await supabase.from('bl_containers').select('container_no').eq('bl_id', row.id)
    const nos = ((data as { container_no: string }[] | null) ?? []).map((x) => x.container_no)
    if (!nos.length) { setErr('Tick the containers of this BL first.'); return }
    onBoxes(nos); setWhat(null); setSay(`Only ${nos.length} container${nos.length === 1 ? '' : 's'} print on this BL now.`)
  }
  const by = Object.entries((row.current_fields?.bl_edits_by ?? {}) as Record<string, { by: string | null; at: string | null }>).sort((a, b) => (b[1].at ?? '').localeCompare(a[1].at ?? ''))
  const b = (label: string, go: () => void, off = false, why?: string) => <button type="button" className="blm-btn" disabled={off} title={off ? why : undefined} onClick={() => { setErr(''); setSay(''); go() }}>{label}</button>

  return (
    <section className="blm-card" aria-label="More">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="mr-1 text-[15px] font-semibold text-text">More</h2>
        {b('Master BL', () => setWhat('master'))}
        {b('Container split', () => setWhat('split'))}
        {b('Attach sheet', () => void give(() => pdf(<ContainerAttachSheet snapshot={snapshot!} />).toBlob(), `${row.bl_number}_CONTAINER_SHEET.pdf`), !snapshot?.containers.length, 'No containers on this BL yet')}
        {b('Backside', () => void give(() => klBacksideBlob(snapshot?.backside), `${row.bl_number}_BACKSIDE.pdf`))}
        {issued && !final && b('Amendments', () => setWhat('amend'))}
        {final && canWrite && <BlCorrectButtons row={row} s={final} admin={admin} onDone={async (t) => { setSay(t); await onChanged() }} />}
        {admin && row.bl_type !== 'Draft' && b('Signing', () => setWhat('sign'), !issued, ours ? 'Opens once the BL is issued' : 'The BL is signed once it is issued')}
        {b(`History (${versions.length})`, () => setWhat('history'))}
      </div>
      {issued && row.role === 'House' && <AfterIssue row={row} booking={booking} checks={checks} admin={admin} sailed={days.some((x) => !!x.d.vessel_sailed)} canWrite={canWrite} onChanged={onChanged} />}
      <p role="status" className="text-[13.5px] text-text-2">{say && <span className="mt-3 block">{say}</span>}</p>
      {err && !what && <p role="alert" className="mt-3 text-[13.5px] text-danger">{err}</p>}

      <BlPop open={what === 'master'} onClose={() => setWhat(null)} wide title="Master BL">
        <BlMasterLink key={row.id + row.version} bl={row} all={all} disabled={!canWrite || issued} onChanged={onChanged} />
        {row.role === 'House' && <div className="mt-4">{master ? <Link className="blm-btn" to={`/nvocc/${encodeURIComponent(booking.id)}/bl/${master.id}`} replace onClick={() => setWhat(null)}>Open Master BL {master.bl_number}</Link>
          : canWrite && <button type="button" className="blm-btn" disabled={blocked} onClick={() => { setWhat(null); onAddMaster() }}>Add a Master BL</button>}</div>}
      </BlPop>
      <BlPop open={what === 'split'} onClose={() => { setWhat(null); void onChanged() }} wide title="Container split" subtitle="Which of the booking's containers belong to this BL"
        footer={canWrite && !issued && !final?.final ? <button type="button" className="blm-btn is-main" onClick={() => void onlyThese()}>Print only these on this BL</button> : undefined}>
        <BlContainerSplit booking={booking} blId={row.id} blRole={row.role} disabled={!canWrite || issued || !!final?.final} />
        {err && <p role="alert" className="mt-3 text-[13.5px] text-danger">{err}</p>}
      </BlPop>
      <BlPop open={what === 'history'} onClose={() => setWhat(null)} wide title={`History of ${row.bl_number ?? 'this BL'}`}>
        <h4 className="mb-2 text-[13.5px] font-semibold text-text">Issued copies</h4>
        {versions.length === 0 ? <p className="text-[13.5px] text-text-muted">None yet. Every issued copy is kept here.</p>
          : <table className="w-full text-[13.5px]"><thead><tr className="text-left text-text-muted"><th scope="col" className="py-1 font-medium">Copy</th><th scope="col" className="py-1 font-medium">Made</th><th scope="col"><span className="sr-only">Open</span></th></tr></thead>
            <tbody>{versions.map((v) => <tr key={v.id} className="border-t border-border"><td className="py-2">{v.version}</td><td>{fmtDateTime(v.generated_at)}</td><td className="text-right"><button type="button" className="blm-link" aria-label={`Open copy ${v.version}`} onClick={() => void openFile(v)}>Open</button></td></tr>)}</tbody></table>}
        {final && <BlCorrectionList list={final.list} />}
        <h4 className="mb-2 mt-5 text-[13.5px] font-semibold text-text">Typed on this BL</h4>
        {by.length === 0 ? <p className="text-[13.5px] text-text-muted">Nothing. It prints from the booking.</p>
          : <table className="w-full text-[13.5px]"><thead><tr className="text-left text-text-muted"><th scope="col" className="py-1 font-medium">Box</th><th scope="col" className="py-1 font-medium">Last changed by</th><th scope="col" className="py-1 font-medium">When</th></tr></thead>
            <tbody>{by.map(([k, v]) => <tr key={k} className="border-t border-border"><td className="py-2">{NAME[k] ?? k}</td><td>{v.by}</td><td>{v.at ? fmtDateTime(v.at) : ''}</td></tr>)}</tbody></table>}
        {err && <p role="alert" className="mt-3 text-[13.5px] text-danger">{err}</p>}
      </BlPop>
      <BlPop open={what === 'amend'} onClose={() => { setWhat(null); void onChanged() }} wide title="Amendments">
        <BlAmendments key={row.id} blId={row.id} currentAgentId={booking.podAgentId} currentFreightTerms={booking.freightTerms} podIsOurs={podIsOurs} disabled={!canWrite || blocked} onReissue={onReissue} />
      </BlPop>
      <BlPop open={what === 'sign'} onClose={() => setWhat(null)} wide title="Signing">
        {ours?.state === 'on' && <p className="mb-3 text-[13.5px] text-text-2">Our signature is already on this BL. Print BL gives the signed copy.{row.bl_type === 'Surrender' ? ' The surrender stamp is put on here, with your PIN; that copy carries both.' : ''}</p>}
        {row.bl_type === 'Original' && <label className="mb-3 flex min-h-[24px] items-center gap-2 text-[13.5px]"><input type="checkbox" checked={scan} onChange={(e) => setScan(e.target.checked)} />Scan copy, black and white</label>}
        {snapshot && row.bl_number && <Suspense fallback={<p className="text-[13.5px] text-text-muted">Loading…</p>}><SigningPanel snapshot={{ ...snapshot, printMode: scan ? 'Scan' : 'Original' }} blNumber={row.bl_number} blType={row.bl_type} bookingId={booking.dbId!} isAdmin={admin} onSend={onSend} /></Suspense>}
      </BlPop>
    </section>
  )
}

/** After the issue: released, the originals back, and where a surrender stands (as on the release gate before). Both marks are asked once: a released BL has no way back here, and the originals open the DO. */
function AfterIssue({ row, booking, checks, admin, sailed, canWrite, onChanged }: { row: KlBlRow; booking: Booking; checks: BlChecks | null; admin: boolean; /** a container of the booking is marked as sailed */ sailed: boolean; canWrite: boolean; onChanged: () => Promise<void> }) {
  const [s, setS] = useState<{ obl_returned_at: string | null; sent_at: string | null; confirmed_at: string | null } | null>(null), [msg, setMsg] = useState(''), [tick, setTick] = useState(0)
  const [ask, setAsk] = useState<'release' | 'back' | 'notback' | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    void supabase.from('kl_bl_surrenders').select('obl_returned_at, sent_at, confirmed_at').eq('bl_id', row.id).maybeSingle().then(({ data }) => { if (live) setS(data as typeof s) })
    return () => { live = false }
  }, [row.id, tick])
  const open = (k: typeof ask) => { setMsg(''); setErr(''); setAsk(k) }
  const act = async () => {
    setBusy(true); setErr('')
    if (ask === 'notback' && !admin) { // the same rule as the mark on the DO card (SQL 3521): once the DO is out on it, only an Admin takes it away
      const { data: out, error } = await supabase.from('kl_delivery_orders').select('id').eq('booking_id', booking.dbId!).is('voided_at', null).limit(1)
      if (error || out.length) { setBusy(false); setErr(error ? 'The DO could not be checked just now. Nothing was changed. Try again.' : 'The DO has already gone out on this mark. Only an Admin can take it away now.'); return }
    }
    const e = ask === 'release' ? (await supabase.rpc('kl_release_bl', { p_bl: row.id })).error?.message : await setSurrenderStep(row.id, 'obl_returned', ask === 'back')
    setBusy(false)
    if (e) { setErr(e); return }
    setMsg(ask === 'release' ? 'Marked as released.' : ask === 'back' ? 'Originals back. The BL is on the Surrendered list.' : 'The mark is taken away: the originals are not back.')
    setAsk(null); setTick((n) => n + 1); window.dispatchEvent(new Event('kl-release-changed')); await onChanged()
  }
  const surrendered = row.bl_type === 'Surrender' || (row.bl_type === 'Original' && !!s?.obl_returned_at)
  const p = checks?.paid, money = !p ? 'Payment could not be checked just now.' : p.problem ? p.problem : p.passed ? `Not paid: passed by ${p.passed.by ?? 'an Admin'}${p.passed.reason ? `, ${p.passed.reason}` : ''}.` : p.paid_on ? `Charges paid ${fmtDay(p.paid_on)}.` : 'Nothing is unpaid.'
  const etd = booking.etd?.slice(0, 10), early = !sailed && !!etd && etd > todayIst()
  const yes = ask === 'release' ? 'Mark released' : ask === 'back' ? 'All 3 are back' : 'Take the mark away'
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-border pt-4 text-[13.5px]">
      <p className="text-text-2">{row.status === 'Released' ? 'Released.' : 'Issued, not marked as released yet.'}{surrendered && ` ${s?.confirmed_at ? `Surrender confirmed by the agent ${fmtDateTime(s.confirmed_at)}.` : s?.sent_at ? `Surrender sent to the agent ${fmtDateTime(s.sent_at)}.` : 'Surrendered, not sent to the agent yet.'}`}</p>
      {canWrite && row.status === 'Issued' && <button type="button" className="blm-btn" onClick={() => open('release')}>Mark released</button>}
      {canWrite && row.bl_type === 'Original' && !s?.obl_returned_at && <button type="button" className="blm-btn" onClick={() => open('back')}>Originals back 3/3</button>}
      {canWrite && row.bl_type === 'Original' && s?.obl_returned_at && !s.sent_at && <button type="button" className="blm-link" onClick={() => open('notback')}>Not back after all</button>}
      {surrendered && <Link className="blm-link" to="/documents?tab=bl&sub=surrendered">Surrendered list</Link>}
      <p role="status" className="basis-full empty:hidden">{msg}</p>
      <BlPop open={!!ask} onClose={() => { if (!busy) setAsk(null) }} title={ask === 'release' ? `Mark ${row.bl_number} as released?` : ask === 'back' ? `Are all 3 originals of ${row.bl_number} back?` : `${row.bl_number}: the originals are not back?`} footer={<>
        <button type="button" className="blm-btn" disabled={busy} onClick={() => setAsk(null)}>Cancel</button><button type="button" className="blm-btn is-main" disabled={busy} data-first onClick={() => void act()}>{busy ? 'One moment…' : yes}</button></>}>
        <div className="space-y-2 text-[14px] text-text-2" data-testid="after-issue">
          {ask === 'release' && <><p>{row.bl_type} BL for <b className="text-text">{booking.bookingPartyName || 'the customer'}</b>, {booking.id}. It means the BL has been handed over.</p><p>{money}</p>
            {early && <p className="blm-warn">The ship has not sailed yet: ETD {fmtDay(etd)}.</p>}
            <p>Only an Admin can take a release back.</p></>}
          {ask === 'back' && <><p>Count the paper originals first: 3 of 3, for <b className="text-text">{booking.bookingPartyName || 'the customer'}</b>, {booking.id}.</p><p>{booking.direction === 'Import' ? 'With this mark the DO may go out.' : 'With this mark the surrender may be sent to the agent.'}</p></>}
          {ask === 'notback' && <p>The mark goes away, and the DO waits for the originals again.</p>}
        </div>
        {err && <p role="alert" className="mt-3 text-[13.5px] text-danger">{err}</p>}
      </BlPop>
    </div>
  )
}
export const boxesOf = (from: BlBox[], nos: string[]): BlBox[] => { const want = new Set(nos.map((n) => n.trim().toUpperCase())); return from.filter((b) => want.has(b.no.trim().toUpperCase())) }
