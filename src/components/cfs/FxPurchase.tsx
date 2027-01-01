import { useSeesProfit } from '../../lib/cfs/profitView'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { Loading } from '../ui/Loading'
import { PdfPages } from '../ui/PdfPages'
import { toast } from '../ui/Toast'
import { DocCompare } from '../approvals/DocCompare'
import { fmtDate, inr, useRows } from '../../lib/cfs/core'
import { billDue, SMALL } from '../../lib/cfs/money'
import { linkChoices, setBillLink, useBillLinks, type BillLink, type LinkChoice } from '../../lib/cfs/billSales'
import { sideBySide } from '../../lib/cfs/billSide'
import { Card, Chip, ErrorLine, Input, Note, Table, Td, Tr, useCan } from './ui'
import { openCfsFile } from './FxPaidSidebar'
import { uploadProblem } from '../../lib/uploadRules'
import { useYard } from '../../lib/cfs/yard'
import { BillForm, type Bill } from '../../pages/cfs/CfsBills'

const billWord = (b: BillLink) => (b.status === 'entered' ? 'To approve' : billDue(b as never) < SMALL ? 'Paid' : b.paid_amount > 0 ? 'Part paid' : 'To pay')
const billTone = (w: string) => (w === 'Paid' ? 'green' : w === 'To approve' ? 'amber' : 'blue')
const TYPES = '.pdf,.jpg,.jpeg,.png'

/** On a sales invoice: the purchase bills that belong to it, their papers, and what was bought beside what is sold. Upload a new one or pick one already entered. */
export function SalePurchase({ inv, lines, boxes, closed }: { inv: { id: string; job_order_id: string | null; status: string }; lines: { charge_code?: string | null; description: string; amount: number }[]; boxes: string[]; closed: boolean }) {
  const can = useCan(); const see = can('cfs.bills.view'); const enter = can('cfs.bills.use') && !closed && !!inv.job_order_id && inv.status !== 'cancelled'
  const link = (can('cfs.bills.use') || can('cfs.invoices.use')) && !closed && !!inv.job_order_id && inv.status !== 'cancelled'
  const l = useBillLinks({ invoice: inv.id }, !see)
  const defs = useRows<{ code: string; applies_to: string | null }>('cfs_charges', { select: 'code, applies_to' })
  const [pick, setPick] = useState(false); const [open, setOpen] = useState(false); const [file, setFile] = useState<File | null>(null); const [err, setErr] = useState<string | null>(null); const input = useRef<HTMLInputElement>(null)
  const profit = useSeesProfit()
  if (!see) return null
  const off = async (b: BillLink) => { const r = await setBillLink(b.bill_id, inv.id, false); if (r.error) setErr(r.error); else { setErr(null); toast(r.said); l.reload() } }
  const side = sideBySide(l.rows, lines, boxes, (c) => defs.rows.find((d) => d.code === c)?.applies_to === 'purchase')
  const shared = l.rows.filter((b) => b.shared > 1)
  return (
    <div className="mb-5" data-testid="sale-purchase">
      <Card title="Purchase bills with this sale" pad={false} right={<span className="flex flex-wrap gap-2">
        {link && <Button size="sm" variant="secondary" onClick={() => setPick(true)}>Pick a bill</Button>}
        {enter && <><Button size="sm" onClick={() => input.current?.click()}>+ Upload a bill</Button>
          <input ref={input} type="file" accept={TYPES} className="hidden" aria-label="Purchase invoice for this sale" onChange={(e) => { const x = e.target.files?.[0]; e.target.value = ''; if (!x) return; const p = uploadProblem(x); if (p) setErr(`${x.name}: ${p}`); else { setErr(null); setFile(x) } }} /></>}</span>}>
        {(err || l.error) && <div className="p-3"><ErrorLine msg={err ?? l.error} /></div>}
        <Table head={['Bill', 'Date', 'Vendor', 'Taxable', 'Total', 'Status', 'Paper', '']} loading={l.loading} empty="No purchase bill with this sale yet. Upload the CFS’s bill, or pick one already entered.">
          {l.rows.map((b) => { const w = billWord(b); return (
            <Tr key={b.bill_id}><Td bold><Link to={`/cfs/bills?bill=${b.bill_id}`} className="text-acc hover:underline">{b.bill_no}</Link></Td><Td>{fmtDate(b.bill_date)}</Td><Td>{b.vendor}</Td><Td right>{inr(b.subtotal)}</Td><Td right>{inr(b.total)}</Td><Td><Chip tone={billTone(w)}>{w}</Chip></Td>
              <Td>{b.files.length ? b.files.map((x) => <button key={x.path} type="button" className="mr-2 text-acc hover:underline" onClick={() => void openCfsFile(x.path)}>{b.files.length > 1 ? x.name : 'Open'}</button>) : <span className="text-mut">None</span>}</Td>
              <Td>{link && <button type="button" className="text-[12.5px] text-mut hover:underline" onClick={() => void off(b)}>Unlink</button>}</Td></Tr>) })}
        </Table>
        {l.rows.length > 0 && <>
          <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-3 text-[13.5px]">{profit ? <span>Bought <b>₹ {inr(side.bought)}</b>, sold <b>₹ {inr(side.sold)}</b>, margin <b>₹ {inr(side.sold - side.bought)}</b> before GST</span> : <span>Bought <b>₹ {inr(side.bought)}</b> before GST</span>}
            {profit && side.sold > 0 && <Chip tone={side.sold >= side.bought ? 'green' : 'red'}>{Math.round(((side.sold - side.bought) / side.sold) * 1000) / 10}%</Chip>}
            {profit && side.rows.some((r) => r.word === 'below') && <Chip tone="red">Sold below cost</Chip>}{side.rows.some((r) => r.word === 'not sold') && <Chip tone="amber">Bought, not on the sale</Chip>}
            {profit && <button type="button" aria-expanded={open} className="font-medium text-acc hover:underline" onClick={() => setOpen(!open)}>{open ? 'Hide the charges' : 'Compare each charge'}</button>}</div>
          {profit && open && <div className="border-t border-line"><Table head={['Charge', 'Bought', 'Sold', 'Margin', '']}>
            {side.rows.map((r) => <Tr key={r.key}><Td>{r.name}</Td><Td right>{r.bought ? inr(r.bought) : ''}</Td><Td right>{r.sold ? inr(r.sold) : ''}</Td><Td right>{inr(r.sold - r.bought)}</Td>
              <Td>{r.word === 'below' ? <Chip tone="red">Sold below cost</Chip> : r.word === 'not sold' ? <Chip tone="amber">Not on the sale</Chip> : r.word === 'cost' ? <span className="text-[12.5px] text-mut">Cost only</span> : null}</Td></Tr>)}
            <Tr><Td bold>Total before GST</Td><Td right bold>{inr(side.bought)}</Td><Td right bold>{inr(side.sold)}</Td><Td right bold>{inr(side.sold - side.bought)}</Td><Td>{null}</Td></Tr>
          </Table></div>}
          {shared.length > 0 && <p className="px-4 py-3 text-[12.5px] text-mut">{shared.map((b) => b.bill_no).join(', ')} {shared.length === 1 ? 'is' : 'are'} on more than one sales invoice. Only the lines for these containers count here; lines without a container are split equally.</p>}
        </>}
      </Card>
      {pick && <LinkPick of={{ invoice: inv.id }} onClose={() => setPick(false)} onDone={() => { setPick(false); l.reload() }} />}
      {file && <BillUpload file={file} jo={inv.job_order_id!} invoice={inv.id} onClose={() => setFile(null)} onDone={() => { setFile(null); l.reload() }} />}
    </div>
  )
}

/** The purchase invoice form with its job order given: from a sale (the saved bill is linked to it) or from the job order itself. Without a file the bill is typed. */
export function BillUpload({ file, jo, invoice, onClose, onDone }: { file: File | null; jo: string; invoice?: string; onClose: () => void; onDone: () => void }) {
  const y = useYard(); const all = useRows<Bill>('cfs_bills', { order: 'bill_date', limit: 5000 })
  return <BillForm edit={null} paper={file} more={0} all={all.rows} y={y} jo={jo} onClose={onClose} onDone={async (id) => { if (id && invoice) { const r = await setBillLink(id, invoice, true); if (r.error) toast(`The bill is saved, not linked: ${r.error}`) } onDone() }} />
}

/** On a purchase bill: the sales invoice it belongs to. */
export function BillSale({ bill, onChanged }: { bill: { id: string; job_order_id: string | null; status?: string }; onChanged: () => void }) {
  const can = useCan(); const link = can('cfs.bills.use') || can('cfs.invoices.use'); const y = useYard()
  const l = useBillLinks({ bill: bill.id }, false, `${bill.job_order_id}${bill.status}`); const [pick, setPick] = useState(false); const [err, setErr] = useState<string | null>(null)
  const jo = y.all.find((j) => j.id === bill.job_order_id); const shut = !!jo?.closed
  if (bill.status === 'rejected') return null
  const off = async (b: BillLink) => { const r = await setBillLink(bill.id, b.invoice_id, false); if (r.error) setErr(r.error); else { setErr(null); toast(r.said); l.reload(); onChanged() } }
  return (
    <div className="mt-5" data-testid="bill-sale">
      <div className="flex items-center justify-between"><b className="text-[13px]">Sales invoice</b>{link && !shut && <Button size="sm" variant="secondary" onClick={() => setPick(true)}>{l.rows.length ? 'Link another' : 'Pick the sales invoice'}</Button>}</div>
      <ErrorLine msg={err ?? l.error} />
      <ul className="mt-2 space-y-1.5 text-[13px]">
        {l.rows.map((b) => <li key={b.invoice_id} className="flex flex-wrap items-center gap-3"><Chip tone={b.invoice_status === 'issued' ? 'green' : 'blue'} dot={false}>{b.invoice_status === 'issued' ? 'Tax invoice' : 'Proforma'}</Chip><Link to={`/cfs/invoices/${b.invoice_id}`} className="text-acc hover:underline">{b.invoice_no}</Link><span className="text-mut">{b.customer} · ₹ {inr(b.invoice_total)}{b.auto ? '' : b.by ? ` · linked by ${b.by}` : ''}</span>
          {link && !shut && <button type="button" className="text-mut hover:underline" onClick={() => void off(b)}>Unlink</button>}</li>)}
        {!l.loading && !l.rows.length && !l.error && <li className="text-mut">Not linked to a sales invoice yet.{jo && !shut && can('cfs.invoices.use') && <> <Link to={`/cfs/invoices/new?jo=${jo.id}`} className="text-acc hover:underline">Make the proforma of {jo.jo_no}</Link></>}</li>}
      </ul>
      {pick && <LinkPick of={{ bill: bill.id }} onClose={() => setPick(false)} onDone={() => { setPick(false); l.reload(); onChanged() }} />}
    </div>
  )
}

function LinkPick({ of, onClose, onDone }: { of: { invoice?: string; bill?: string }; onClose: () => void; onDone: () => void }) {
  const [rows, setRows] = useState<LinkChoice[] | null>(null); const [q, setQ] = useState(''); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  useEffect(() => { let live = true; void linkChoices(of).then((r) => { if (live) { setRows(r.rows); setErr(r.error) } }); return () => { live = false } }, [of.invoice, of.bill]) // eslint-disable-line react-hooks/exhaustive-deps
  const sale = !!of.bill; const shown = (rows ?? []).filter((r) => !q || `${r.no} ${r.who ?? ''}`.toLowerCase().includes(q.toLowerCase()))
  const take = async (r: LinkChoice) => { if (busy) return; setBusy(true); const x = await setBillLink(of.bill ?? r.id, of.invoice ?? r.id, true); setBusy(false); if (x.error) setErr(x.error); else { toast(x.said); onDone() } }
  return (
    <Modal open wide onClose={onClose} title={sale ? 'Pick the sales invoice' : 'Pick a purchase bill'} subtitle={sale ? 'Tap the one this bill belongs to.' : 'Bills of this job order first, then bills without a job order. A bill you pick from those goes onto this job order.'}>
      <ErrorLine msg={err} />
      {(rows?.length ?? 0) > 8 && <Input className="mb-3 max-w-[280px]" placeholder={sale ? 'Number or customer' : 'Bill number or vendor'} value={q} onChange={(e) => setQ(e.target.value)} />}
      <Table head={[sale ? 'Invoice' : 'Bill', 'Date', sale ? 'Customer' : 'Vendor', 'Total', '']} loading={rows === null} empty={sale ? 'No sales invoice to link. Make the proforma first.' : 'No bill to pick. Upload it instead.'}>
        {shown.map((r) => <Tr key={r.id} onClick={() => void take(r)}><Td bold>{r.no}</Td><Td>{fmtDate(r.date)}</Td><Td>{r.who}</Td><Td right>{inr(r.total)}</Td><Td>{sale || r.same_job ? '' : <Chip tone="gray">No job order</Chip>}</Td></Tr>)}
      </Table>
    </Modal>
  )
}

/** Deciding on a proforma: the purchase bill can be looked at beside it, as in RKS. */
export function FxPurchaseCompare({ invoiceId, main, phone, onSide }: { invoiceId: string; main: (lead?: ReactNode) => ReactNode; phone: boolean; onSide?: (on: boolean) => void }) {
  const l = useBillLinks({ invoice: invoiceId })
  const docs = l.rows.flatMap((b) => b.files.map((f) => ({ b, f })))
  return <DocCompare of={invoiceId} word="Proforma" main={main} phone={phone} onSide={onSide} problem={l.error ? 'Could not check for a purchase bill. Open this again before you decide.' : null}
    docs={() => docs.map(({ b, f }, i) => ({ id: f.path, name: `Purchase ${b.bill_no}${docs.filter((x) => x.b.bill_id === b.bill_id).length > 1 ? ` (${docs.slice(0, i + 1).filter((x) => x.b.bill_id === b.bill_id).length})` : ''}`, title: `${b.vendor ?? 'Vendor'} · ₹ ${inr(b.total)} · ${f.name}`, draw: (lead) => <Paper key={f.path} path={f.path} name={f.name} lead={lead} /> }))} />
}
/** One line for the person who decides: what it cost, what is made on it. */
export function PurchaseLine({ invoiceId, lines, boxes }: { invoiceId: string; lines: { charge_code?: string | null; description: string; amount: number }[]; boxes: string[] }) {
  const l = useBillLinks({ invoice: invoiceId }), profit = useSeesProfit()
  if (l.loading || l.error) return null
  if (!l.rows.length) return <p className="border-b border-border px-3 py-2 text-fs-table text-text-muted md:px-5">No purchase bill with this proforma yet.</p>
  const s = sideBySide(l.rows, lines, boxes, () => false)
  if (!profit) return <p className="border-b border-border px-3 py-2 text-fs-table text-text md:px-5">Bought ₹ {inr(s.bought)} before GST.</p>
  const low = s.rows.filter((r) => r.word === 'below').map((r) => r.name)
  return <p className="border-b border-border px-3 py-2 text-fs-table text-text md:px-5">Bought ₹ {inr(s.bought)}, sold ₹ {inr(s.sold)}, margin <b className={s.sold < s.bought ? 'text-danger' : ''}>₹ {inr(s.sold - s.bought)}</b> before GST.{low.length > 0 && <span className="text-danger"> Sold below cost: {low.join(', ')}.</span>}</p>
}
function Paper({ path, name, lead }: { path: string; name: string; lead: ReactNode }) {
  const [blob, setBlob] = useState<Blob | null>(null); const [img, setImg] = useState(''); const [bad, setBad] = useState(false)
  useEffect(() => {
    let live = true, url = ''
    void supabase.storage.from('cfs-files').download(path).then(({ data, error }) => {
      if (!live) return
      if (error || !data) setBad(true)
      else if (/\.(jpe?g|png)$/i.test(path) || data.type.startsWith('image/')) { url = URL.createObjectURL(data); setImg(url) } else setBlob(data)
    }, () => { if (live) setBad(true) })
    return () => { live = false; if (url) URL.revokeObjectURL(url) }
  }, [path])
  return (
    <>
      {(bad || img || !blob) && <div className="flex min-h-11 items-center border-b border-border px-2">{lead}</div>}
      {bad ? <div className="p-6"><Note tone="red">The purchase bill could not be opened.</Note></div>
        : img ? <div className="min-h-0 flex-1 overflow-auto bg-surface-head p-2"><a href={img} target="_blank" rel="noreferrer" title="Open full size"><img src={img} alt={name} className="mx-auto max-w-full bg-white shadow-card" /></a></div>
          : blob ? <PdfPages blob={blob} name={name} className="flex-1" lead={lead} /> : <div className="py-16"><Loading /></div>}
    </>
  )
}
