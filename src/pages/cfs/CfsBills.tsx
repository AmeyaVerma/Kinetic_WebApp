import { stopAtBadDate } from '../../lib/badDate'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { PageHeader } from '../../components/ui/PageHeader'
import { Button } from '../../components/ui/Button'
import { DeleteButton } from '../../components/ui/DeleteButton'
import { Modal } from '../../components/ui/Modal'
import { UploadButton } from '../../components/ui/UploadButton'
import { toast } from '../../components/ui/Toast'
import { askText } from '../../components/ui/askText'
import { useYard } from '../../lib/cfs/yard'
import { fmtDate, inr, todayIso, useCfsTenant, useCfsUi, useConfig, useRows } from '../../lib/cfs/core'
import { billDue, billLeft, billNet, billStands, SMALL, tdsOf } from '../../lib/cfs/money'
import { noKey } from '../../lib/cfs/numbers'
import { billLines, blankBillLine, paperDiffers, vendorOnBill, type BillLine, type ChargeLite } from '../../lib/cfs/billRead'
import { linesOfFile } from '../../lib/lineInvoiceRead'
import { readLineInvoice, type LineInvoice } from '../../lib/lineInvoice'
import { uploadProblem } from '../../lib/uploadRules'
import { cleanContainer } from '../../lib/cfs/boxNo'
import { Chip, ErrorLine, ExportBar, Input, Lab, Note, Pills, Select, Table, Td, Tr, useCan } from '../../components/cfs/ui'
import { AddChargeModal, AddZohoPartyModal, Pick } from '../../components/cfs/Pickers'
import { FxPaidSidebar, openCfsFile, PAID_GREEN, safeName } from '../../components/cfs/FxPaidSidebar'
import { FxPdfButtons, useFedrexCompany } from '../../components/cfs/FxPdf'
import { fedrexBillDoc } from '../../lib/cfs/fedrexDoc'
import { Stat } from '../../components/ops/ui'
import { FxHeroFigures } from '../../components/cfs/FxCards'
import { buyTariffOn, expectedLines } from '../../lib/cfs/buyRates'
import { BillCheck, useBuyRates } from './CfsBuyRates'
import { useBackState } from '../../lib/backState'
import { useUrlParam } from '../../lib/useUrlState'
import { useBillLinks, useLinkGaps } from '../../lib/cfs/billSales'
import { BillSale } from '../../components/cfs/FxPurchase'

export interface Bill { id: string; bill_no: string; bill_date: string; vendor_name: string; vendor_id: string | null; job_order_id: string | null; partner_code: string | null; description: string | null; subtotal: number; gst: number; total: number; paid_amount: number; paid_on: string | null; due_date: string | null; gst_mode?: 'intra' | 'inter' | 'none'; cgst?: number; sgst?: number; igst?: number; status?: 'entered' | 'approved' | 'rejected'; reject_reason?: string | null; decided_by_name?: string | null; tds_section?: string | null; tds_rate?: number | null; tds_amount?: number | null; net_payable?: number | null; created_by_name?: string | null; created_at?: string; zoho_ref?: string | null }
interface Vendor { id: string; name: string; legal_name?: string | null; gstin: string | null; state: string | null; address?: string | null; tds_pct: number | null; tds_section: string | null; payment_terms?: number | null; bank_name?: string | null; bank_account?: string | null; bank_ifsc?: string | null }
interface BillFile { id: string; bill_id: string; kind: string; file_name: string; storage_path: string; removed_at: string | null; by_name: string | null; at: string }
type Fl = 'all' | 'entered' | 'due' | 'paid' | 'nosale' | 'rejected'
const TYPES = '.pdf,.jpg,.jpeg,.png'

export const billState = (b: Bill) => (b.status === 'rejected' ? 'Rejected' : b.status === 'entered' ? 'To approve' : billDue(b) < SMALL ? 'Paid' : b.paid_amount > 0 ? 'Part paid' : 'To pay')
const tone = (s: string) => (s === 'Paid' ? 'green' : s === 'Rejected' ? 'red' : s === 'To approve' ? 'amber' : 'blue')

/** Purchase invoices, the RKS way for a CFS: upload the vendor's bill, it is read and the form fills itself, someone else approves it, then it is paid from the
 *  Paid panel. The paper stays on the bill. */
export function CfsBillsPage() {
  const can = useCan(); const use = can('cfs.bills.use')
  const every = useRows<Bill>('cfs_bills', { order: 'bill_date', limit: 5000 }); const { cfs } = useCfsUi()
  // the CFS picked on top holds here too; a bill without a CFS shows under each
  const bills = { ...every, rows: cfs === 'all' ? every.rows : every.rows.filter((b) => !b.partner_code || b.partner_code === cfs) }
  const files = useRows<BillFile>('cfs_bill_files', { order: 'at', asc: true, limit: 20000 })
  const y = useYard()
  const [f, setF] = useUrlParam<Fl>('f', 'all', (v) => ['entered', 'due', 'paid', 'nosale', 'rejected'].includes(v)); const [q, setQ] = useBackState('cfs-bills.q', '')
  const [open, setOpen] = useUrlParam<string>('bill', '', () => true)
  const [queue, setQueue] = useState<File[]>([]); const [form, setForm] = useState<{ bill: Bill | null; jo?: string } | null>(null)
  const [err, setErr] = useState<string | null>(null); const pick = useRef<HTMLInputElement>(null)
  const links = useBillLinks({ all: true }, false, every.rows); const gaps = useLinkGaps(false, every.rows); const saleOf = (id: string) => links.rows.filter((l) => l.bill_id === id)
  const noSale = new Set(gaps.no_sale.map((g) => g.id))
  const joNo = (id: string | null) => y.all.find((j) => j.id === id)?.jo_no ?? ''
  const sets: Record<Fl, Bill[]> = { all: bills.rows, entered: bills.rows.filter((b) => b.status === 'entered'), due: bills.rows.filter((b) => (b.status ?? 'approved') === 'approved' && billDue(b) >= SMALL), paid: bills.rows.filter((b) => billState(b) === 'Paid'), rejected: bills.rows.filter((b) => b.status === 'rejected'), nosale: bills.rows.filter((b) => noSale.has(b.id)) }
  const rows = sets[f].filter((b) => !q || `${b.bill_no} ${b.vendor_name} ${joNo(b.job_order_id)} ${saleOf(b.id).map((l) => l.invoice_no).join(' ')}`.toLowerCase().includes(q.toLowerCase()))
  const paper = (id: string) => files.rows.find((x) => x.bill_id === id && x.kind === 'Vendor invoice' && !x.removed_at)
  const choose = (list: File[]) => {
    const bad = list.map((x) => ({ x, p: uploadProblem(x) ?? (/\.(pdf|jpe?g|png)$/i.test(x.name) ? null : 'Only a PDF, JPG or PNG can be read.') })).find((x) => x.p)
    if (bad) { setErr(`${bad.x.name}: ${bad.p}`); return }
    setErr(null); setQueue(list); setForm({ bill: null })
  }
  const next = () => { bills.reload(); files.reload(); const rest = queue.slice(1); setQueue(rest); setForm(rest.length ? { bill: null } : null) }
  const over = sets.due.filter((b) => (b.due_date ?? b.bill_date) < todayIso())
  const one = every.rows.find((b) => b.id === open)
  return (
    <>
      <PageHeader title="Purchase invoices" subtitle="Vendor bills: read from the paper, approved, then paid." actions={<>
        <ExportBar name="purchase-invoices" headers={['Bill', 'Date', 'Vendor', 'Job order', 'Sales invoice', 'CFS', 'Taxable', 'GST', 'Total', 'TDS', 'Net payable', 'Paid', 'Balance', 'Due date', 'Status']} rows={rows.map((b) => [b.bill_no, fmtDate(b.bill_date), b.vendor_name, joNo(b.job_order_id), saleOf(b.id).map((l) => l.invoice_no).join(', '), b.partner_code, b.subtotal, b.gst, b.total, b.tds_amount ?? 0, billNet(b), b.paid_amount, billLeft(b), fmtDate(b.due_date), billState(b)])} />
        {use && <><Button variant="secondary" onClick={() => { setQueue([]); setForm({ bill: null }) }}>+ Type a bill</Button><Button onClick={() => pick.current?.click()}>+ Upload purchase invoice</Button>
          <input ref={pick} type="file" multiple accept={TYPES} className="hidden" aria-label="Purchase invoice files" onChange={(e) => { const l = Array.from(e.target.files ?? []); e.target.value = ''; if (l.length) choose(l) }} /></>}</>} />
      <FxHeroFigures>{[
        <Stat key="a" label="To approve" value={bills.loading ? undefined : sets.entered.length} tone={sets.entered.length ? 'warn' : undefined} note="Entered, not decided" onClick={() => setF('entered')} />,
        <Stat key="p" label="To pay" value={bills.loading ? undefined : `₹ ${inr(sets.due.reduce((s, b) => s + billDue(b), 0))}`} note={`${sets.due.length} approved bill${sets.due.length === 1 ? '' : 's'}, after TDS`} onClick={() => setF('due')} />,
        <Stat key="o" label="Past the due date" value={bills.loading ? undefined : over.length} tone={over.length ? 'danger' : undefined} note={`₹ ${inr(over.reduce((s, b) => s + billDue(b), 0))}`} onClick={() => setF('due')} />,
        <Stat key="n" label="No paper attached" value={files.loading ? undefined : bills.rows.filter((b) => billStands(b) && !paper(b.id)).length} note="Vendor invoice not uploaded" onClick={() => setF('all')} />,
      ]}</FxHeroFigures>
      <ErrorLine msg={err ?? bills.error} />
      <div className="pill-row mb-4 flex flex-wrap items-center gap-3"><Pills value={f} onChange={setF} items={[{ key: 'all', label: 'All', n: sets.all.length }, { key: 'entered', label: 'To approve', n: sets.entered.length }, { key: 'due', label: 'To pay', n: sets.due.length }, { key: 'paid', label: 'Paid', n: sets.paid.length }, { key: 'nosale', label: 'Sale not made', n: sets.nosale.length }, { key: 'rejected', label: 'Rejected', n: sets.rejected.length }]} /><Input className="max-w-[260px]" placeholder="Bill, vendor or job order" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <Table head={['Bill', 'Date', 'Vendor', 'Job order', 'Sales invoice', 'Total', 'TDS', 'Balance', 'Due date', 'Paper', 'Status']} loading={bills.loading} empty={q || f !== 'all' ? 'No bill here.' : 'No purchase invoice yet. Upload the vendor’s bill and the form fills itself.'}>
        {rows.map((b) => { const st = billState(b); const late = st !== 'Paid' && (b.status ?? 'approved') === 'approved' && (b.due_date ?? '9') < todayIso(); return (
          <Tr key={b.id} onClick={() => setOpen(b.id)}><Td bold>{b.bill_no}</Td><Td>{fmtDate(b.bill_date)}</Td><Td>{b.vendor_name}</Td><Td>{joNo(b.job_order_id)}</Td><Td>{saleOf(b.id).length ? saleOf(b.id).map((l) => l.invoice_no).join(', ') : links.loading || st === 'Rejected' ? '' : noSale.has(b.id) ? <Chip tone="amber">Not made</Chip> : <Chip tone="gray">Not linked</Chip>}</Td><Td right>{inr(b.total)}</Td><Td right>{b.tds_amount ? inr(b.tds_amount) : ''}</Td><Td right>{st === 'Rejected' ? '' : inr(billLeft(b))}</Td>
            <Td>{late ? <Chip tone="red">{fmtDate(b.due_date)}</Chip> : fmtDate(b.due_date)}</Td><Td>{paper(b.id) ? <Chip tone="green">Attached</Chip> : <Chip tone="gray">None</Chip>}</Td><Td><Chip tone={tone(st)}>{st}</Chip></Td></Tr>) })}
      </Table>
      {one && !form && <BillView b={one} files={files.rows.filter((x) => x.bill_id === one.id)} joNo={joNo(one.job_order_id)} jo={y.all.find((j) => j.id === one.job_order_id) ?? null} boxes={one.job_order_id ? y.rows.filter((r) => r.jo.id === one.job_order_id).map((r) => ({ ...r.c, jo_type: r.jo.jo_type })) : null} onEdit={() => setForm({ bill: one })} onClose={() => setOpen('')} onChanged={() => { bills.reload(); files.reload() }} />}
      {form && <BillForm key={form.bill?.id ?? `${queue[0]?.name ?? 'typed'}-${queue.length}`} edit={form.bill} paper={queue[0] ?? null} more={Math.max(0, queue.length - 1)} all={every.rows} y={y} onClose={() => { setQueue([]); setForm(null) }} onDone={next} />}
    </>
  )
}

/** The bill as entered, its papers, the decision and the way to pay it. */
function BillView({ b, files, joNo, jo, boxes, onEdit, onClose, onChanged }: { b: Bill; files: BillFile[]; joNo: string; jo: ReturnType<typeof useYard>['list'][number] | null; boxes: ReturnType<typeof useYard>['rows'][number]['c'][] | null; onEdit: () => void; onClose: () => void; onChanged: () => void }) {
  const can = useCan(); const tenant = useCfsTenant(); const me = useAuthStore((s) => s.profile?.name ?? null); const fx = useFedrexCompany(); const nav = useNavigate()
  const [lines, setLines] = useState<{ id: string; charge_code: string | null; container_id: string | null; description: string; container_no: string | null; qty: number; rate: number; amount: number; gst_rate: number; gst_amount: number }[]>([]); const [err, setErr] = useState<string | null>(null); const [pay, setPay] = useState(false); const [busy, setBusy] = useState(false)
  useEffect(() => { void supabase.from('cfs_bill_lines').select('*').eq('bill_id', b.id).order('sr').then(({ data }) => setLines((data as typeof lines | null) ?? [])) }, [b.id, b.total, b.subtotal])
  const buy = useBuyRates(); const bt = buyTariffOn(buy.tariffs, b.vendor_id, b.bill_date)
  const st = billState(b); const use = can('cfs.bills.use')
  const decide = async (d: 'approve' | 'reject') => {
    const why = d === 'reject' ? await askText('Reason for rejecting this bill') : null
    if (d === 'reject' && !why) return
    const { error } = await supabase.rpc('cfs_decide_bill', { p_id: b.id, p_decision: d, p_reason: why })
    if (error) setErr(error.message); else { toast(d === 'approve' ? 'Bill approved. It can be paid now.' : 'Bill rejected'); onChanged() }
  }
  const doc = async () => {
    const { data } = await supabase.from('cfs_bill_lines').select('*').eq('bill_id', b.id).order('sr'); const { data: v } = b.vendor_id ? await supabase.from('cfs_vendors').select('*').eq('id', b.vendor_id).maybeSingle() : { data: null }
    const ls = (data as never[] | null)?.length ? (data as never[]) : [{ description: b.description ?? 'Bill', sac: '', qty: 1, rate: b.subtotal, amount: b.subtotal, gst_rate: b.subtotal ? Math.round((b.gst / b.subtotal) * 100) : 0 }]
    return fedrexBillDoc({ ...b, gst_mode: b.gst_mode ?? 'intra', cgst: b.cgst ?? 0, sgst: b.sgst ?? 0, igst: b.igst ?? 0 }, ls, v as Vendor | null, jo ? { jo_no: jo.jo_no, bl_no: jo.bl_no, igm_no: jo.igm_no, vessel: jo.vessel, consignee_name: jo.consignee, cha_name: jo.cha } : null, fx.co, fx.partner(b.partner_code))
  }
  const add = async (file: File) => { setBusy(true); const e = await keepBillFile(tenant!, b.id, file, files.some((x) => x.kind === 'Vendor invoice' && !x.removed_at) ? 'Other' : 'Vendor invoice', me); setBusy(false); if (e) setErr(e); else { toast('File attached'); onChanged() } }
  const drop = async (x: BillFile) => { const { error } = await supabase.from('cfs_bill_files').update({ removed_at: new Date().toISOString(), removed_by_name: me }).eq('id', x.id); if (error) return error.message; onChanged() }
  const Fact = ({ l, v }: { l: string; v: React.ReactNode }) => <div><p className="text-[12px] text-mut">{l}</p><p className="text-[13.5px] font-medium">{v || '-'}</p></div>
  return (
    <Modal open wide onClose={onClose} title={`Purchase invoice ${b.bill_no}`} subtitle={b.vendor_name} footer={<div className="flex flex-wrap justify-end gap-2">
      <FxPdfButtons compact name={`Purchase-${b.bill_no}`} make={doc} />
      {use && b.status !== 'approved' && b.paid_amount <= 0 && <Button variant="secondary" onClick={onEdit}>{b.status === 'rejected' ? 'Correct and send again' : 'Edit'}</Button>}
      {b.status === 'entered' && can('cfs.approvals.use') && <><Button variant="secondary" onClick={() => decide('reject')}>Reject</Button><Button onClick={() => decide('approve')}>Approve</Button></>}
      {(b.status ?? 'approved') === 'approved' && <Button className={billDue(b) >= SMALL && use ? PAID_GREEN : ''} variant={billDue(b) >= SMALL && use ? 'primary' : 'secondary'} onClick={() => setPay(true)}>{billDue(b) >= SMALL && use ? 'Paid' : 'Payments'}</Button>}</div>}>
      <ErrorLine msg={err} />
      {b.status === 'rejected' && <Note tone="red">Rejected by {b.decided_by_name}: {b.reject_reason}</Note>}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4"><Fact l="Status" v={<Chip tone={tone(st)}>{st}</Chip>} /><Fact l="Bill date" v={fmtDate(b.bill_date)} /><Fact l="Due date" v={fmtDate(b.due_date)} /><Fact l="Job order" v={joNo && <button type="button" className="text-acc hover:underline" onClick={() => nav(`/cfs/job-orders/${b.job_order_id}`)}>{joNo}</button>} />
        <Fact l="Total" v={`₹ ${inr(b.total)}`} /><Fact l={`TDS ${b.tds_section ?? ''} ${b.tds_rate ? `${b.tds_rate}%` : ''}`} v={`₹ ${inr(b.tds_amount ?? 0)}`} /><Fact l="Net payable" v={`₹ ${inr(billNet(b))}`} /><Fact l="Balance" v={`₹ ${inr(billLeft(b))}`} /></div>
      <div className="mt-5"><Table head={['Charge', 'Container', 'Qty', 'Rate', 'Amount', 'GST']}>{lines.map((l) => <Tr key={l.id}><Td>{l.description}</Td><Td mono>{l.container_no}</Td><Td right>{l.qty}</Td><Td right>{inr(l.rate)}</Td><Td right>{inr(l.amount)}</Td><Td right>{inr(l.gst_amount)}</Td></Tr>)}</Table></div>
      {bt && !buy.loading && lines.length > 0 && <BillCheck t={bt} rates={buy.of(bt.id)} lines={lines.map((l) => ({ ...l, qty: Number(l.qty), rate: Number(l.rate) }))} boxes={boxes} date={b.bill_date} />}
      <BillSale bill={b} onChanged={onChanged} />
      <div className="mt-5 flex items-center justify-between"><b className="text-[13px]">Papers</b>{use && <UploadButton variant="secondary" busy={busy} onFile={(x) => void add(x)}>+ Add file</UploadButton>}</div>
      <ul className="mt-2 space-y-1.5 text-[13px]">{files.filter((x) => !x.removed_at).map((x) => <li key={x.id} className="flex flex-wrap items-center gap-3"><Chip dot={false}>{x.kind}</Chip><button type="button" className="text-acc hover:underline" onClick={() => void openCfsFile(x.storage_path)}>{x.file_name}</button><span className="text-mut">{fmtDate(x.at)} · {x.by_name}</span>{use && <DeleteButton verb="Take off" what={x.file_name} onConfirm={() => drop(x)} />}</li>)}
        {!files.some((x) => !x.removed_at) && <li className="text-mut">No paper attached yet.</li>}</ul>
      {b.description && <p className="mt-4 text-[13px] text-mut">Note: {b.description}</p>}
      {pay && <FxPaidSidebar what={{ side: 'out', bill: b }} onClose={() => setPay(false)} onChanged={onChanged} />}
    </Modal>
  )
}

async function keepBillFile(tenant: string, billId: string, file: File, kind: string, me: string | null): Promise<string | null> {
  const p = uploadProblem(file); if (p) return `${file.name}: ${p}`
  const path = `${tenant}/bills/${billId}/${Date.now()}-${safeName(file.name)}`
  const up = await supabase.storage.from('cfs-files').upload(path, file, { contentType: file.type, upsert: false })
  if (up.error) return up.error.message
  const { error } = await supabase.from('cfs_bill_files').insert({ tenant_id: tenant, bill_id: billId, kind, file_name: file.name, storage_path: path, size_bytes: file.size, by_name: me })
  return error?.message ?? null
}

export function BillForm({ edit, paper, more, all, y, jo: given = '', onClose, onDone }: { edit: Bill | null; paper: File | null; more: number; all: Bill[]; y: ReturnType<typeof useYard>; /** the job order, when it is opened from a sales invoice */ jo?: string; onClose: () => void; /** the id of the bill that was saved; none when it was left out */ onDone: (id?: string) => void }) {
  const tenant = useCfsTenant(); const me = useAuthStore((s) => s.profile?.name ?? null); const cfg = useConfig()
  const vendors = useRows<Vendor>('cfs_vendors', { order: 'name', asc: true, limit: 2000 }); const defs = useRows<ChargeLite>('cfs_charges', { order: 'sort', asc: true })
  const [f, setF] = useState({ bill_no: edit?.bill_no ?? '', bill_date: edit?.bill_date ?? todayIso(), vendor: edit?.vendor_id ?? '', jo: edit?.job_order_id ?? given, desc: edit?.description ?? '', gst_mode: edit?.gst_mode ?? 'intra', tds_rate: edit?.tds_rate != null ? String(edit.tds_rate) : '', tds_section: edit?.tds_section ?? '', due_date: edit?.due_date ?? '' })
  const [ls, setLs] = useState<BillLine[]>([blankBillLine()]); const [err, setErr] = useState<string | null>(null)
  const [file, setFile] = useState<File | null>(paper); const [read, setRead] = useState<LineInvoice | null>(null); const [state, setState] = useState<'' | 'reading' | 'done' | 'none'>(paper ? 'reading' : '')
  const [addV, setAddV] = useState<string | null>(null); const [addC, setAddC] = useState<{ row: number; text: string } | null>(null); const [gstinOn, setGstinOn] = useState('')
  const ready = !vendors.loading && !defs.loading
  const v = vendors.rows.find((x) => x.id === f.vendor)
  const boxes = y.rows.filter((r) => r.jo.id === f.jo).map((r) => ({ ...r.c, jo_type: r.jo.jo_type }))

  useEffect(() => { if (edit) void supabase.from('cfs_bill_lines').select('*').eq('bill_id', edit.id).order('sr').then(({ data }) => { if (data?.length) setLs((data as Record<string, unknown>[]).map((l) => ({ charge_id: String(l.charge_id ?? ''), charge_code: String(l.charge_code ?? ''), description: String(l.description ?? ''), container_id: String(l.container_id ?? ''), qty: String(l.qty ?? 1), rate: String(l.rate ?? ''), gst_rate: String(l.gst_rate ?? 18), sac: String(l.sac ?? '996711') }))) }) }, [edit])
  const takeVendor = useCallback((x: Vendor, date: string) => setF((p) => ({ ...p, vendor: x.id, tds_rate: x.tds_pct != null ? String(x.tds_pct) : '', tds_section: x.tds_section ?? '', gst_mode: x.gstin ? (x.gstin.startsWith('27') ? 'intra' : 'inter') : p.gst_mode, due_date: p.due_date || (x.payment_terms ? new Date(Date.parse(date) + x.payment_terms * 86400000).toISOString().slice(0, 10) : '') })), [])

  // reading: vendor by GSTIN or name, number, dates, charges matched to the master, job order by its boxes or BL
  const doing = useRef<File | null>(null)
  useEffect(() => {
    if (!file || !ready || y.loading || doing.current === file) return
    doing.current = file; setState('reading')
    void (async () => {
      const text = await linesOfFile(file, file.name)
      const r = text ? readLineInvoice(text) : null
      if (doing.current !== file) return
      if (!text || !r) { setState('none'); return }
      const all_ = text.map((l) => l.text).join('\n')
      const vd = vendorOnBill(all_, vendors.rows, cfg.map.gstin) as Vendor | null
      setGstinOn(all_.toUpperCase().match(/\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]\b/g)?.find((g) => g !== (cfg.map.gstin ?? '').toUpperCase()) ?? '')
      const box = new Set(r.boxes.map(cleanContainer)); const hits = [...new Set(y.rows.filter((x) => box.has(cleanContainer(x.c.container_no))).map((x) => x.jo.id))]
      const byBl = r.bl ? y.list.filter((j) => (j.bl_no ?? '').replace(/\W/g, '').toUpperCase() === r.bl!.replace(/\W/g, '').toUpperCase()).map((j) => j.id) : []
      const jo = byBl.length === 1 ? byBl[0] : hits.length === 1 ? hits[0] : ''
      const date = r.date && r.date <= todayIso() ? r.date : ''
      setRead(r); setState(r.no || r.total !== null || r.taxable !== null ? 'done' : 'none')
      setF((p) => ({ ...p, bill_no: r.no ?? p.bill_no, bill_date: date || p.bill_date, due_date: r.due ?? p.due_date, jo: given || jo || p.jo })); setOther(given && jo && jo !== given ? y.all.find((j) => j.id === jo)?.jo_no ?? '' : '')
      if (vd) takeVendor(vd, date || todayIso())
      setLs(billLines(r, defs.rows, text.map((l) => l.text)))
    })()
  }, [file, ready, y.loading]) // eslint-disable-line react-hooks/exhaustive-deps

  const n = (s: string) => Number(s || 0)
  const buy = useBuyRates(); const bt = buyTariffOn(buy.tariffs, f.vendor, f.bill_date || todayIso()); const theJo = y.list.find((j) => j.id === f.jo) ?? null
  const [other, setOther] = useState('') // the paper names another job order than the sale it was opened from
  const [fillNote, setFillNote] = useState<string[]>([])
  const fromRates = () => {
    const got = expectedLines(bt!, buy.of(bt!.id), boxes, theJo!, f.bill_date || todayIso()); setFillNote(got.notes)
    if (!got.lines.length) { setErr('Nothing can be worked out from the rates for these boxes.'); return }
    if (ls.some((l) => n(l.rate) > 0) && !window.confirm('Put the charges by the rates in place of the lines now on the form?')) return
    setErr(null); setLs(got.lines.map((l) => { const d = defs.rows.find((x) => x.code === l.charge_code); return { ...blankBillLine(), charge_id: d?.id ?? '', charge_code: l.charge_code, description: d?.name ?? l.label, container_id: l.container_id, qty: String(l.qty), rate: String(l.rate), gst_rate: String(d?.gst_rate ?? 18), sac: d?.sac ?? '996711' } }))
  }
  const sub = ls.reduce((t, l) => t + n(l.qty) * n(l.rate), 0); const gst = f.gst_mode === 'none' ? 0 : ls.reduce((t, l) => t + Math.round(n(l.qty) * n(l.rate) * n(l.gst_rate)) / 100, 0); const tds = tdsOf(sub, n(f.tds_rate))
  const same = all.find((b) => b.id !== edit?.id && !!f.bill_no.trim() && noKey(b.bill_no) === noKey(f.bill_no) && (b.vendor_id ? b.vendor_id === f.vendor : b.vendor_name === v?.name))
  const away = read ? read.boxes.filter((b) => !y.rows.some((r) => cleanContainer(r.c.container_no) === cleanContainer(b))) : []
  const warn = [...(other ? [`The boxes or BL on this paper belong to job order ${other}, not to this sale.`] : []), ...(read ? paperDiffers(read, sub, gst) : []), ...(same ? [`${v?.name} already has bill ${same.bill_no} of ${fmtDate(same.bill_date)}, ₹ ${inr(same.total)}.`] : []), ...(away.length ? [`On the paper but not in this app: ${away.join(', ')}.`] : []), ...(state === 'done' && !f.vendor ? [`The vendor was not recognised${gstinOn ? ` (GSTIN ${gstinOn})` : ''}. Pick it, or add it to the master.`] : [])]
  const pickCharge = (i: number, id: string) => { const d = defs.rows.find((x) => x.id === id); setLs(ls.map((l, j) => (j === i ? (d ? { ...l, charge_id: d.id, charge_code: d.code, description: d.name, gst_rate: String(d.gst_rate), sac: d.sac } : { ...l, charge_id: '', charge_code: '' }) : l))) }
  const saved = useRef<string | null>(null)
  const save = async () => {
    if (stopAtBadDate(document)) return
    setErr(null)
    if (!v) { setErr('Pick the vendor.'); return }
    if (!f.bill_no.trim()) { setErr('Type the vendor’s bill number.'); return }
    if (!f.bill_date || f.bill_date > todayIso()) { setErr('The bill date cannot be in the future.'); return }
    if (f.due_date && f.due_date < f.bill_date) { setErr('The due date cannot be before the bill date.'); return }
    if (same) { setErr(`This bill is already entered: ${v.name} has bill ${same.bill_no} of ${fmtDate(same.bill_date)}.`); return }
    if (f.gst_mode !== 'none' && ls.some((l) => !(n(l.gst_rate) >= 0 && n(l.gst_rate) <= 18))) { setErr('GST cannot be more than 18%.'); return }
    if (ls.some((l) => !l.description.trim() || !(n(l.rate) > 0) || !(n(l.qty) > 0))) { setErr('Every line needs a charge, a quantity and a rate.'); return }
    if (!saved.current) {
      const { data, error } = await supabase.rpc('cfs_save_bill', {
        p_bill: { id: edit?.id, bill_no: f.bill_no.trim(), bill_date: f.bill_date, due_date: f.due_date || null, vendor_id: v.id, vendor_name: v.name, job_order_id: f.jo || null, description: f.desc.trim() || null, gst_mode: f.gst_mode, tds_rate: f.tds_rate === '' ? 0 : n(f.tds_rate), tds_section: f.tds_section || null, created_by_name: me },
        p_lines: ls.map((l) => ({ charge_id: l.charge_id || null, charge_code: l.charge_code || null, description: l.description.trim(), container_id: l.container_id || null, container_no: boxes.find((c) => c.id === l.container_id)?.container_no ?? null, sac: l.sac, qty: n(l.qty), rate: n(l.rate), gst_rate: n(l.gst_rate) })),
      })
      if (error) { setErr(error.message.includes('duplicate') ? 'That vendor already has a bill with this number.' : error.message); return }
      saved.current = data as string
    }
    if (file) { const e = await keepBillFile(tenant!, saved.current, file, 'Vendor invoice', me); if (e) { setErr(`The bill is saved, but its file is not: ${e} Press Save to try the file again.`); return } }
    toast('Saved. It waits for approval before payment.'); onDone(saved.current)
  }
  return (
    <Modal open wide onClose={onClose} title={edit ? `Edit bill ${edit.bill_no}` : 'New purchase invoice'} subtitle={paper ? `${paper.name}${more ? ` · ${more} more after this one` : ''}` : 'Upload the bill to fill the form, or type it.'} footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button>{more > 0 && <Button variant="secondary" onClick={() => onDone()}>Leave this one out</Button>}<Button onClick={save} disabled={state === 'reading'}>{more ? 'Save and next' : 'Save'}</Button></div>}>
      <ErrorLine msg={err} />
      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-[10px] border border-dashed border-line p-3 text-[13px]"><UploadButton variant="secondary" busy={state === 'reading'} onFile={(x) => { const p = uploadProblem(x); if (p) setErr(p); else { setErr(null); setRead(null); setFile(x) } }}>{file ? 'Choose another file' : 'Choose the vendor’s invoice'}</UploadButton>
        <span role="status" className="text-mut">{state === 'reading' ? 'Reading the invoice…' : state === 'done' ? 'Filled from the invoice. Check it before saving.' : state === 'none' ? 'Nothing could be read. Type the details; the file is still attached.' : 'PDF, JPG or PNG. It stays on the bill.'}</span>{file && <span className="truncate font-medium">{file.name}</span>}</div>
      {warn.map((w) => <Note key={w} tone="amber">{w}</Note>)}
      <div className="grid gap-4 sm:grid-cols-3">
        <Lab label="Vendor"><Pick noun="vendor" placeholder="Pick the vendor…" value={f.vendor} onChange={(id) => { const x = vendors.rows.find((k) => k.id === id); if (x) takeVendor(x, f.bill_date); else setF({ ...f, vendor: '' }) }} opts={vendors.rows.map((x) => ({ id: x.id, name: x.name, sub: x.gstin }))} onAdd={(t) => setAddV(t)} /></Lab>
        <Lab label="Vendor’s bill number"><Input value={f.bill_no} onChange={(e) => setF({ ...f, bill_no: e.target.value })} /></Lab>
        <Lab label="Bill date"><Input type="date" max={todayIso()} value={f.bill_date} onChange={(e) => setF({ ...f, bill_date: e.target.value })} /></Lab>
        <Lab label="Job order"><Pick noun="job order" none="Not linked" disabled={!!given} value={f.jo} onChange={(x) => { setF({ ...f, jo: x }); setLs(ls.map((l) => ({ ...l, container_id: '' }))) }} opts={y.list.map((j) => ({ id: j.id, name: j.jo_no, sub: j.customer_name }))} /></Lab>
        <Lab label="GST"><Select value={f.gst_mode} onChange={(e) => setF({ ...f, gst_mode: e.target.value as 'intra' })}><option value="intra">CGST + SGST</option><option value="inter">IGST</option><option value="none">No GST</option></Select></Lab>
        <Lab label="Due date"><Input type="date" min={f.bill_date || undefined} value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></Lab>
        <Lab label="TDS section"><Input value={f.tds_section} onChange={(e) => setF({ ...f, tds_section: e.target.value.toUpperCase() })} placeholder="194C" /></Lab>
        <Lab label="TDS % (from the vendor)"><Input inputMode="decimal" value={f.tds_rate} onChange={(e) => setF({ ...f, tds_rate: e.target.value })} placeholder="0" /></Lab>
        <Lab label="Note"><Input value={f.desc} onChange={(e) => setF({ ...f, desc: e.target.value })} /></Lab>
      </div>
      <b className="mb-2 mt-5 block text-[13px]">Charges</b>
      <div className="space-y-2">{ls.map((l, i) => { const up = (k: keyof BillLine, x: string) => setLs(ls.map((o, j) => (j === i ? { ...o, [k]: x } : o))); return (
        <div key={i} className="grid items-end gap-2 sm:grid-cols-[1.5fr_1.6fr_1.2fr_60px_100px_60px_auto]">
          <Pick noun="charge" placeholder="Charge…" value={l.charge_id} onChange={(x) => pickCharge(i, x)} opts={defs.rows.filter((d) => d.active && (d.applies_to !== 'sales' || d.id === l.charge_id)).map((d) => ({ id: d.id, name: d.name }))} onAdd={(t) => setAddC({ row: i, text: t || l.description })} />
          <Input aria-label="Description" placeholder="Description" value={l.description} onChange={(e) => up('description', e.target.value)} />
          <Select aria-label="Container" value={l.container_id} disabled={!f.jo} onChange={(e) => up('container_id', e.target.value)}><option value="">{f.jo ? 'All containers' : 'Pick a job order'}</option>{boxes.map((c) => <option key={c.id} value={c.id}>{c.container_no}</option>)}</Select>
          <Input aria-label="Qty" placeholder="Qty" inputMode="decimal" value={l.qty} onChange={(e) => up('qty', e.target.value)} /><Input aria-label="Rate" placeholder="Rate" inputMode="decimal" value={l.rate} onChange={(e) => up('rate', e.target.value)} /><Input aria-label="GST %" placeholder="GST %" value={l.gst_rate} onChange={(e) => up('gst_rate', e.target.value)} />
          {ls.length > 1 ? <button type="button" className="pb-2 text-[12px] text-mut hover:underline" onClick={() => setLs(ls.filter((_, j) => j !== i))}>Remove</button> : <span />}</div>) })}</div>
      <div className="mt-2"><Button size="sm" variant="secondary" onClick={() => setLs([...ls, blankBillLine()])}>+ Add charge</Button>{bt && theJo && boxes.length > 0 && !buy.loading && <Button size="sm" variant="secondary" className="ml-2" onClick={fromRates}>Fill from the {bt.partner_code} rates</Button>}</div>
      {fillNote.map((w) => <Note key={w} tone="amber">{w}</Note>)}
      {f.gst_mode !== 'none' && ls.some((l) => l.gst_rate.trim() && ![5, 18].includes(n(l.gst_rate))) && <Note tone="amber">GST on a line is not 5% or 18%. Save it only if the vendor’s paper says so.</Note>}
      <div className="mt-4 space-y-0.5 text-right text-[13.5px]"><div>Before GST: {inr(sub)}</div><div>GST: {inr(gst)}</div><div className="font-semibold">Total: {inr(sub + gst)}</div>{tds > 0 && <><div>TDS {f.tds_section} {f.tds_rate}%: {inr(tds)}</div><div className="font-semibold">Net payable: {inr(sub + gst - tds)}</div></>}</div>
      {bt && !buy.loading && <BillCheck t={bt} rates={buy.of(bt.id)} lines={ls.map((l) => ({ charge_code: l.charge_code || null, description: l.description || 'Line without a charge', container_id: l.container_id || null, qty: n(l.qty), rate: n(l.rate) }))} boxes={f.jo ? boxes : null} date={f.bill_date || todayIso()} />}
      {addV !== null && <AddZohoPartyModal table="cfs_vendors" initial={addV} gstin={gstinOn} onClose={() => setAddV(null)} onDone={(id) => { vendors.reload(); setF((p) => ({ ...p, vendor: id })); setAddV(null) }} />}
      {addC && <AddChargeModal initial={addC.text} onClose={() => setAddC(null)} onDone={(d) => { const at = addC.row; setLs((p) => p.map((l, j) => (j === at ? { ...l, charge_id: d.id, charge_code: d.code, description: d.name, gst_rate: String(d.gst_rate), sac: d.sac } : l))); defs.reload(); setAddC(null) }} />}
    </Modal>
  )
}
