import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Mail } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Card, CardHeader } from '../../components/ui/Card'
import { Chip, type ChipVariant } from '../../components/ui/Chip'
import { DateInput } from '../../components/ui/DateInput'
import { TextInput } from '../../components/ui/Field'
import { Loading } from '../../components/ui/Loading'
import { PageHeader } from '../../components/ui/PageHeader'
import { PdfPages } from '../../components/ui/PdfPages'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { useAccess } from '../../lib/access'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { PORTAL_SITES } from '../../lib/portalHost'
import { useBackState } from '../../lib/backState'
import { useAuthStore } from '../../store/useAuthStore'
import { NotSwitchedOn } from './KlState'
import { todayIst } from './klHomeData'
import { blCount, callId, callState, copyGoes, isIssued, many, sailed, tdrMailLink, tdrTable, type TdrBl, type TdrCall } from './klTdr'
import { blCopy, loadTdrs, sendTdr, type BlCopy } from './klTdrData'

/**
 * TDR per vessel (docs/KINETIC_PORTAL_RULES.md, agent rule 6): the BLs of one vessel call for one POD agent, with the containers of each. One press sends it by mail
 * and puts it on the agent's portal, together with the copies of the issued BLs. Whoever may see the BL list may look; the Documents tick sends.
 */
type Show = 'send' | 'sent' | 'all'
const STATE: Record<ReturnType<typeof callState>, [ChipVariant, string]> = { send: ['customs', 'Not sent'], changed: ['hold', 'Changed since it was sent'], sent: ['delivered', 'Sent'] }
const th = 'px-4 py-2.5 text-left font-medium', td = 'px-4 py-3 align-top text-text', num = 'text-right tabular-nums'
const ship = (c: TdrCall) => [c.vessel, c.voyage].filter(Boolean).join(' ') || 'Vessel not set'
const back60 = () => new Date(Date.parse(todayIst()) - 60 * 86_400_000).toISOString().slice(0, 10)

export function TdrPage() {
  const [from, setFrom] = useBackState('kl-tdr.from', back60())
  const [show, setShow] = useBackState<Show>('kl-tdr.show', 'send')
  const [res, setRes] = useState<Awaited<ReturnType<typeof loadTdrs>> | null>(null)
  // the opened vessel stands in the address, so Back returns to the list
  const [params, setParams] = useSearchParams(), open = params.get('call')
  const go = (id: string | null) => setParams((p) => { const x = new URLSearchParams(p); if (id) x.set('call', id); else x.delete('call'); return x }, { replace: !id })
  const load = useCallback(async () => { if (from) setRes(await loadTdrs(from)) }, [from])
  useEffect(() => { void load() }, [load])
  const rows = useMemo(() => res?.rows ?? [], [res])
  const n = { send: rows.filter((r) => callState(r) !== 'sent').length, sent: rows.filter((r) => callState(r) === 'sent').length, all: rows.length }
  const list = rows.filter((r) => show === 'all' || (callState(r) === 'sent') === (show === 'sent'))
  const one = open ? rows.find((r) => callId(r) === open) : undefined
  if (res?.missing) return <NotSwitchedOn what="TDR" />
  if (one) return <OneCall key={open} call={one} onBack={() => go(null)} onSent={load} />
  return (
    <div className="space-y-5" data-testid="kl-tdr">
      <PageHeader title="TDR" subtitle="One report per vessel and agent, with the BLs and their containers" />
      <Card>
        <div className="flex flex-wrap items-end gap-3 px-4 py-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Which reports">
            {(['send', 'sent', 'all'] as const).map((k) => <Button key={k} size="sm" className="max-md:min-h-10" variant={show === k ? 'primary' : 'secondary'} aria-pressed={show === k} onClick={() => setShow(k)}>{{ send: 'To send', sent: 'Sent', all: 'All' }[k]} ({n[k]})</Button>)}
          </div>
          <label className="ml-auto flex items-center gap-2 text-fs-body text-text-2 max-md:ml-0">Sailed from<DateInput className="w-40" value={from} onChange={setFrom} aria-label="Sailed from" /></label>
        </div>
        {res?.error && <p role="alert" className="px-4 pb-3 text-fs-body text-danger">{res.error}</p>}
        {!res ? <div className="border-t border-border p-5"><Loading what="vessels" /></div> : !list.length ? <p className="border-t border-border px-4 py-10 text-center text-fs-body text-text-2">{show === 'send' && rows.length ? 'Every TDR is sent.' : 'No vessel here.'}</p> : <>
          <div className="hidden overflow-x-auto border-t border-border md:block"><table className="w-full text-fs-body">
            <thead className="bg-surface-head text-fs-caption text-text-2"><tr><th className={th}>Vessel</th><th className={th}>From and to</th><th className={th}>Sailed</th><th className={th}>Agent</th><th className={`${th} ${num}`}>BLs</th><th className={`${th} ${num}`}>Containers</th><th className={th}>TDR</th></tr></thead>
            <tbody>{list.map((c) => (
              <tr key={callId(c)} className="border-t border-border hover:bg-surface-head">
                <td className={td}><button type="button" className="text-left font-semibold text-link hover:underline" onClick={() => go(callId(c))}>{ship(c)}</button></td>
                <td className={td}>{c.pol} to {c.pod}</td><td className={`${td} whitespace-nowrap`}><Sailed c={c} /></td><td className={td}>{c.agent ?? <span className="text-danger">No agent chosen</span>}</td>
                <td className={`${td} ${num}`}>{blCount(c)}</td><td className={`${td} ${num}`}>{tdrTable(c.bls).boxes}</td><td className={td}><Where c={c} /></td>
              </tr>))}</tbody></table></div>
          <ul className="divide-y divide-border border-t border-border md:hidden">{list.map((c) => (
            <li key={callId(c)}><button type="button" className="block w-full space-y-1 px-4 py-3 text-left text-fs-body" onClick={() => go(callId(c))}>
              <span className="flex items-start justify-between gap-2"><span className="font-semibold text-text">{ship(c)}</span><Chip variant={STATE[callState(c)][0]}>{STATE[callState(c)][1]}</Chip></span>
              <span className="block text-text-2">{c.pol} to {c.pod}, <Sailed c={c} /></span>
              <span className="block text-text-2">{c.agent ?? 'No agent chosen'}, {many(blCount(c), 'BL')}, {many(tdrTable(c.bls).boxes, 'container')}</span>
            </button></li>))}</ul>
        </>}
      </Card>
    </div>
  )
}
const Sailed = ({ c }: { c: TdrCall }) => (sailed(c) ? <>{fmtDate(sailed(c))}</> : <>No date</>)
function Where({ c }: { c: TdrCall }) {
  const [v, t] = STATE[callState(c)]
  return <><Chip variant={v}>{t}</Chip>{c.sent && <span className="mt-1 block text-fs-caption text-text-2">{fmtDateTime(c.sent.sent_at)}{c.sent.by ? ` by ${c.sent.by}` : ''}</span>}</>
}

function OneCall({ call: c, onBack, onSent }: { call: TdrCall; onBack: () => void; onSent: () => Promise<void> }) {
  const tenant = useAuthStore((s) => s.activeCompanyId), admin = useIsAdminView(), { can } = useAccess(), may = admin || can('kb.documents.use')
  const [pdf, setPdf] = useState<Blob | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const [copies, setCopies] = useState<Record<string, BlCopy>>({}), [to, setTo] = useState(c.email ?? ''), [again, setAgain] = useState(false), [tries, setTries] = useState(0)
  const state = callState(c), key = JSON.stringify([c.bls, c.agent, sailed(c)]), wants = may && (state !== 'sent' || again)
  useEffect(() => {
    let on = true
    setPdf(null)
    void import('../../lib/pdf/kinetic/klTdrPdf').then((m) => m.tdrBlob(c)).then((b) => { if (on) setPdf(b) }, (e: unknown) => { if (on) setErr(e instanceof Error && e.message ? e.message : 'The TDR could not be made just now. Try again.') })
    return () => { on = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the paper follows what stands on it, not every reading of the list
  }, [key])
  // the copies are made before Send can be pressed, so staff see which BL goes along and why another does not
  useEffect(() => {
    if (!wants) return
    let on = true
    setCopies({})
    void (async () => { for (const b of c.bls.filter(copyGoes)) { const r = await blCopy(b.booking_id, b.bl_id!); if (!on) return; setCopies((m) => ({ ...m, [b.bl_id!]: r })) } })()
    return () => { on = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, wants, tries])
  const issued = c.bls.filter(copyGoes), ready = issued.flatMap((b) => { const r = copies[b.bl_id!]; return r && 'blob' in r ? [{ bl_id: b.bl_id!, ...r }] : [] })
  const making = issued.some((b) => !copies[b.bl_id!]), open = c.bls.filter((b) => b.bl_id && !isIssued(b)).length, none = c.bls.filter((b) => !b.bl_id && !b.hbl_no).length, outside = c.bls.filter((b) => !b.bl_id && b.hbl_no).length, changing = c.bls.filter((b) => isIssued(b) && b.amending), held = c.bls.filter((b) => b.held), failed = issued.some((b) => { const r = copies[b.bl_id!]; return !!r && 'why' in r }), mails = to.split(/[,;\s]+/).filter(Boolean), mailOk = mails.length > 0 && mails.every((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x))
  const why = !c.agent_id ? 'Choose the POD agent on the booking first' : !mailOk ? "Write the agent's email address" : making || !pdf ? 'The papers are being made' : failed ? 'A BL copy could not be made. The list below says why' : 'One moment'
  const send = async () => {
    if (!tenant || !pdf) return
    setBusy(true); setErr('')
    const r = await sendTdr(tenant, c, pdf, ready, to)
    if ('error' in r) setErr(r.error); else setAgain(false)
    await onSent() // also when it is refused: what the list says may have changed since
    setBusy(false)
  }
  const copyText = (b: TdrBl) => {
    if (!isIssued(b)) return <span className="text-warning">{b.bl_id ? 'Not issued yet, so no copy goes' : b.hbl_no ? 'Not made in the ERP, so no copy goes' : 'No BL yet, so no copy goes'}</span>
    if (b.amending) return <span className="text-warning">Being amended, so its copy does not go</span>
    if (b.held) return <span className="text-warning">Waits for payment, so its copy does not go</span>
    if (!wants) return <span className="text-text-2">Issued</span>
    const r = copies[b.bl_id!]
    return !r ? <span className="text-text-2">Being made</span> : 'why' in r ? <span className="text-danger">No copy: {r.why}</span> : r.note ? <span className="text-warning">The copy goes without our signature: {r.note}</span> : <span className="text-text-2">The copy goes along</span>
  }
  return (
    <div className="space-y-5" data-testid="kl-tdr-one">
      <button type="button" className="inline-flex min-h-6 items-center gap-1.5 text-fs-body font-semibold text-link hover:underline max-md:min-h-10" onClick={onBack}><ArrowLeft size={14} /> All vessels</button>
      <div><h2 className="flex flex-wrap items-center gap-3 text-xl font-bold text-text">{ship(c)}<Chip variant={STATE[state][0]}>{STATE[state][1]}</Chip></h2>
        <p className="mt-1 text-fs-body text-text-2">{c.pol} to {c.pod}, sailed {fmtDate(sailed(c))}</p></div>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <div className="min-w-0 space-y-5">
          <Card data-testid="tdr-send">
            <CardHeader title="Send to the agent" />
            <div className="space-y-3 px-5 pb-5 text-fs-body text-text">
              <p>{c.agent ? <b className="font-semibold">{c.agent}</b> : <span className="text-danger">No POD agent is chosen on these bookings.</span>}</p>
              {c.sent && <p className="text-text-2">Version {c.sent.version} sent {fmtDateTime(c.sent.sent_at)}{c.sent.by ? ` by ${c.sent.by}` : ''}.{c.paid_since ? ` BL ${c.paid_since} no longer waits for payment. Send the new version with the copy.` : state === 'changed' ? ' The BLs or containers changed after that. Send the new version.' : ''}</p>}
              {c.sent && <p role="status" className={c.sent.mail === 'queued' ? 'text-text-2' : 'text-warning'}>{c.sent.mail === 'queued' ? "It is on the agent's portal, and the mail is handed over for sending." : "It is on the agent's portal. The mail did not go, because the ERP has no mail sender yet."}</p>}
              {c.sent?.mail === 'not sent' && <a className="inline-flex min-h-10 items-center gap-2 rounded-btn border border-border px-3 font-semibold text-link hover:bg-surface-head" href={tdrMailLink(c, to.trim(), PORTAL_SITES.kinetic.host, fmtDate)}><Mail size={15} /> Write the mail in your own mail program</a>}
              {!may ? <p className="text-text-2">The Documents tick is needed to send it.</p> : wants ? <>
                <label className="block font-medium">Mail to<TextInput inputMode="email" className="mt-1" value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@company.com" /></label>
                {open > 0 && <p className="text-warning">{many(open, 'BL')} {open === 1 ? 'is' : 'are'} not issued yet, so {open === 1 ? 'its copy does' : 'their copies do'} not go. Send the new version once {open === 1 ? 'it is' : 'they are'} issued.</p>}
                {none > 0 && <p className="text-warning">{many(none, 'booking')} {none === 1 ? 'has' : 'have'} no BL yet.</p>}
                {outside > 0 && <p className="text-warning">{many(outside, 'BL')} {outside === 1 ? 'was' : 'were'} not made in the ERP. The TDR has the number from the booking. Send the copy yourself.</p>}
                {changing.length > 0 && <p className="text-warning">BL {changing.map((b) => b.bl_no).join(', ')} {changing.length === 1 ? 'is being amended, so its copy does' : 'are being amended, so their copies do'} not go. Send the new version after the re-issue.</p>}
                {held.length > 0 && <p className="text-warning">BL {held.map((b) => b.bl_no).join(', ')} {held.length === 1 ? 'waits' : 'wait'} for payment, so the copy does not go. The agent reads that it follows. Once it is paid, this vessel comes back under To send.</p>}
                {failed && !making && <p className="text-danger">A BL copy could not be made. <button type="button" className="font-semibold underline" onClick={() => setTries((n) => n + 1)}>Try again</button></p>}
                <Button className="disabled:opacity-50 max-md:min-h-10" disabled={busy || !c.agent_id || !mailOk || making || failed || !pdf} why={why} onClick={() => void send()}>{busy ? 'Sending…' : ready.length ? `Send TDR and ${ready.length === 1 ? '1 BL copy' : `${ready.length} BL copies`}` : 'Send TDR'}</Button>
              </> : <p><button type="button" className="font-semibold text-link hover:underline max-md:min-h-10" onClick={() => setAgain(true)}>Send a new version</button></p>}
              {err && <p role="alert" className="font-medium text-danger">{err}</p>}
            </div>
          </Card>
          <Card>
            <CardHeader title={`${many(blCount(c), 'BL')}, ${many(tdrTable(c.bls).boxes, 'container')}`} />
            <ul className="divide-y divide-border border-t border-border text-fs-body">{c.bls.map((b) => (
              <li key={b.bl_id ?? b.booking_id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-5 py-3">
                <span className="min-w-0"><Link className="font-semibold text-link hover:underline" to={`/nvocc/${encodeURIComponent(b.ref)}${b.bl_id ? `/bl/${b.bl_id}` : ''}`}>{b.bl_no ?? b.hbl_no ?? (b.bl_id ? 'BL without a number' : 'BL not made yet')}</Link><span className="block text-fs-caption text-text-2">Booking {b.ref}</span></span>
                <span className="text-right max-md:w-full max-md:text-left"><span className="block text-text">{b.box_text || many(b.boxes, 'container')}</span><span className="block text-fs-caption">{copyText(b)}</span></span>
              </li>))}</ul>
          </Card>
        </div>
        <Card className="min-w-0 overflow-hidden"><PdfPages blob={pdf} name="the TDR" className="h-[70vh]" /></Card>
      </div>
    </div>
  )
}
