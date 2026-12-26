import { useBackState } from '../../lib/backState'
import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { PageHeader } from '../../components/ui/PageHeader'
import { Card } from '../../components/ui/Card'
import { Chip } from '../../components/ui/Chip'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { Loading } from '../../components/ui/Loading'
import { UploadButton } from '../../components/ui/UploadButton'
import { DialogFocus } from '../../components/kinetic/DialogFocus'
import { PortInvoiceForm, uploadPortFile } from '../../components/kinetic/port/PortInvoiceForm'
import { field, fieldBox, fieldLabel } from '../../components/agents/AgreementEditor'
import { fmtDate } from '../../lib/dates'
import { NotSwitchedOn } from './KlState'
import { klRpc } from './klRelease'
import { openStored } from './klAgency'
import { SPLIT_WORD, costWord, loadPortInvoices, money, type PortInvoice } from './klPort'
import { isNvCostType } from '../../lib/nvCostType'
import { useFeature } from '../../lib/features'

/**
 * Surveyor's port invoices at Kinetic (D9, SQL 3543). An invoice holds containers of several parties: only our containers' share is booked, on the bookings they
 * belong to, and stands once in the purchase invoices for the amount we pay. For accounts and Admins; no buy, sell or profit is shown here.
 */
const tap = 'max-md:min-h-[40px]'
export function PortInvoicesPage() {
  const [params, setParams] = useSearchParams()
  const adding = params.get('new') === '1', openId = params.get('id'), wanted = params.get('for'), more = useFeature('purchase_once')
  const [rows, setRows] = useState<PortInvoice[] | null>(null)
  const [state, setState] = useState<{ missing: boolean; error: string | null }>({ missing: false, error: null })
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [q, setQ] = useBackState('port-invoices-page.q', '')
  const load = useCallback(async () => { const r = await loadPortInvoices(); setState({ missing: r.missing, error: r.error }); setRows(r.rows) }, [])
  useEffect(() => { void load() }, [load])
  if (state.missing) return <NotSwitchedOn what="Port invoices" />
  if (adding) return <PortInvoiceForm start={isNvCostType(wanted) ? wanted : 'port'} onClose={() => setParams({}, { replace: true })} onSaved={async (text) => { setParams({}, { replace: true }); setMsg({ ok: true, text }); await load() }} />

  const want = q.trim().toLowerCase()
  const list = (rows ?? []).filter((r) => !want || [r.vendor, r.no, ...r.bookings.map((b) => b.ref)].some((x) => x.toLowerCase().includes(want)))
  const th = 'px-3 py-2.5 text-left text-fs-caption font-semibold text-text-2', td = 'px-3 py-2.5 align-top text-fs-body text-text'
  return (
    <div className="space-y-4" data-testid="port-invoices">
      <PageHeader title="Port invoices" subtitle={more ? "The surveyor's invoices, and slot, haulage or other bills over several bookings. Only our containers' share is booked" : "The surveyor's invoices. Only our containers' share is booked, on their bookings"}
        actions={<><input type="search" aria-label="Search vendor, invoice or booking" placeholder="Vendor, invoice or booking" className={`${fieldBox} w-56 max-md:w-full`} value={q} onChange={(e) => setQ(e.target.value)} /><Button className={tap} onClick={() => { setMsg(null); setParams({ new: '1' }) }}>Add an invoice</Button></>} />
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`rounded-card border bg-surface px-4 py-2.5 text-fs-body ${msg.ok ? 'border-border text-text' : 'border-border text-danger'}`}>{msg.text}</p>}
      {state.error && <p role="alert" className="text-fs-body text-danger">{state.error}</p>}
      {!rows ? <Loading /> : (
        <Card>
          {list.length === 0 ? <p className="px-5 py-10 text-center text-fs-body text-text-2">{rows.length ? 'Nothing found.' : 'No port invoices yet. Add one from its PDF, or type it.'}</p> : <>
            <div className="hidden overflow-x-auto md:block"><table className="w-full"><caption className="sr-only">Port invoices</caption>
              <thead><tr className="bg-surface-head"><th scope="col" className={th}>Invoice</th><th scope="col" className={th}>Bookings</th><th scope="col" className={`${th} text-right`}>Containers</th><th scope="col" className={`${th} text-right`}>Whole invoice</th><th scope="col" className={`${th} text-right`}>Our share with tax</th><th scope="col" className={th}>Payment</th></tr></thead>
              <tbody>{list.map((r) => (
                <tr key={r.id} className="border-t border-border hover:bg-surface-head">
                  <th scope="row" className={`${td} text-left font-normal`}><button type="button" className="font-semibold text-link hover:underline" onClick={() => setParams({ id: r.id })}>{r.no}</button><span className="block text-fs-caption text-text-2">{r.vendor}, {fmtDate(r.date)}{more ? `, ${costWord(r.cost).toLowerCase()}` : ''}</span></th>
                  <td className={td}><Refs r={r} /></td><td className={`${td} text-right tabular-nums`}>{r.ours} ours{r.others > 0 && <span className="block text-fs-caption text-text-2">others left out</span>}</td>
                  <td className={`${td} whitespace-nowrap text-right tabular-nums`}>{money(r.currency, r.total)}</td><td className={`${td} whitespace-nowrap text-right font-semibold tabular-nums`}>{money(r.currency, r.our_total)}</td><td className={td}><State r={r} /></td>
                </tr>))}</tbody></table></div>
            <ul className="divide-y divide-border md:hidden">{list.map((r) => (
              <li key={r.id} className="space-y-1 px-4 py-3 text-fs-body text-text"><p className="flex items-start justify-between gap-2"><button type="button" className="min-h-[40px] text-left font-semibold text-link" onClick={() => setParams({ id: r.id })}>{r.no}</button><b className="py-2 font-semibold tabular-nums">{money(r.currency, r.our_total)}</b></p>
                <p className="text-text-2">{r.vendor}, {fmtDate(r.date)} · {r.ours} of our containers · whole invoice {money(r.currency, r.total)}</p><p><Refs r={r} /></p><State r={r} /></li>))}</ul>
          </>}
        </Card>
      )}
      {openId && <Detail id={openId} onClose={() => setParams({}, { replace: true })} onChanged={async (text) => { setParams({}, { replace: true }); setMsg({ ok: true, text }); await load() }} />}
    </div>
  )
}
const Refs = ({ r }: { r: PortInvoice }) => <span className="flex flex-wrap gap-x-3 gap-y-1">{r.bookings.map((b) => <Link key={b.id} className="text-link hover:underline" to={`/nvocc/${b.ref}?tab=invoicing`}>{b.ref}</Link>)}</span>
const State = ({ r }: { r: PortInvoice }) => (!r.has_file ? <Chip variant="customs">File missing</Chip> : r.paid ? <Chip variant="delivered">Paid</Chip> : <Chip variant="booked">To pay</Chip>)

function Detail({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: (t: string) => Promise<void> }) {
  const [r, setR] = useState<PortInvoice | null>(null)
  const [err, setErr] = useState('')
  const [why, setWhy] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => { const x = await loadPortInvoices({ id }); setR(x.rows[0] ?? null); setErr(x.error ?? (x.rows.length ? '' : 'This invoice was not found.')) }, [id])
  useEffect(() => { void load() }, [load])
  const addFile = async (f: File) => {
    setBusy(true); setErr('')
    const up = await uploadPortFile(f)
    const e = up.error ?? (await klRpc('kl_port_invoice_file', { p_id: id, p_path: up.path, p_file: f.name })).error
    setBusy(false); if (e) setErr(e); else await onChanged('The file is added. Our share stands in the purchase invoices now.')
  }
  const remove = async () => { const e = (await klRpc('kl_port_invoice_remove', { p_id: id, p_reason: why })).error; if (e) setErr(e); else await onChanged('Taken off. Its costs are off the bookings too.') }
  return (
    <Modal open wide onClose={onClose} title={r ? `${r.no} of ${r.vendor}` : 'Port invoice'} subtitle={r ? `${r.cost && r.cost !== 'port' ? `${costWord(r.cost)} · ` : ''}${fmtDate(r.date)} · ${SPLIT_WORD[r.split]} · saved by ${r.by ?? 'somebody'}, ${fmtDate(r.at)}` : undefined}
      footer={<div className="flex w-full flex-wrap items-center justify-end gap-2">{err && <p role="alert" className="mr-auto text-fs-body text-danger">{err}</p>}
        {why !== null ? <><label className={`${fieldLabel} mr-auto min-w-[200px] flex-1`}>Reason for taking it off<input autoFocus className={field} value={why} onChange={(e) => setWhy(e.target.value)} /></label><Button variant="ghost" className={tap} onClick={() => setWhy(null)}>Keep it</Button><Button className={tap} disabled={!why.trim()} why="Type the reason" onClick={() => void remove()}>Take it off</Button></>
          : <>{r?.may_remove && !r.paid && <Button variant="ghost" className={tap} onClick={() => setWhy('')}>Take it off</Button>}{r?.path && <Button variant="secondary" className={tap} onClick={async () => { const e = await openStored(r.path!); if (e) setErr(e) }}>Open the file</Button>}{r && !r.has_file && <UploadButton busy={busy} onFile={(f) => void addFile(f)}>Add the file</UploadButton>}<Button className={tap} onClick={onClose}>Close</Button></>}</div>}>
      <DialogFocus />
      {!r ? (err ? null : <Loading />) : <div className="space-y-4 text-fs-body text-text">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">{([['Before tax', r.taxable, r.our_taxable], ['Tax', r.gst, r.our_gst], ['Total', r.total, r.our_total]] as const).map(([k, a, b]) => <div key={k}><dt className="text-fs-caption text-text-2">{k}</dt><dd className="font-semibold tabular-nums">{money(r.currency, b)} ours</dd><dd className="text-text-2 tabular-nums">of {money(r.currency, a)}</dd></div>)}</dl>
        {r.note && <p>{r.note}</p>}
        <div className="overflow-x-auto"><table className="w-full"><caption className="sr-only">Containers of the invoice</caption><thead><tr className="bg-surface-head text-left text-fs-caption text-text-2"><th scope="col" className="px-3 py-2">Container</th><th scope="col" className="px-3 py-2">Charge</th><th scope="col" className="px-3 py-2">Booking</th><th scope="col" className="px-3 py-2 text-right">Amount</th></tr></thead>
          <tbody>{(r.lines ?? []).map((l, i) => <tr key={i} className={`border-t border-border ${l.booking_id ? '' : 'text-text-2'}`}><td className="px-3 py-2">{l.container_no ?? 'No number'}{l.size && <span className="ml-1.5 text-text-2">{l.size}</span>}</td><td className="px-3 py-2">{l.charge}</td><td className="px-3 py-2">{l.ref ? <Link className="text-link hover:underline" to={`/nvocc/${l.ref}`}>{l.ref}</Link> : 'Other party, left out'}</td><td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(r.currency, l.amount)}</td></tr>)}</tbody></table></div>
      </div>}
    </Modal>
  )
}
