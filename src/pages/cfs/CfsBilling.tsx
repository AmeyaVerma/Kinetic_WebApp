import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { PageHeader } from '../../components/ui/PageHeader'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { toast } from '../../components/ui/Toast'
import { askText } from '../../components/ui/askText'
import { useYard } from '../../lib/cfs/yard'
import { useCfsTenant, useConfig, usePartners, useRows, daysBetween, fmtDate, inr, todayIso, type Container } from '../../lib/cfs/core'
import { draftCharges, draftFromCounts, inWords, type TAddon, type TLine } from '../../lib/cfs/charges'
import { Area, Card, Chip, ErrorLine, ExportBar, Input, Lab, Note, Pills, Select, Table, Td, Tr, useCan } from '../../components/cfs/ui'
import { profitTone } from '../../lib/profitTone'

export interface Inv { id: string; partner_code: string; invoice_no: string; invoice_date: string; job_order_id: string | null; lot_id: string | null; customer_id: string | null; customer_name: string; customer_gstin: string | null; customer_address: string | null; place_of_supply: string | null; bl_no: string | null; sac: string; gst_mode: 'intra' | 'inter' | 'none'; subtotal: number; cgst: number; sgst: number; igst: number; total: number; irn: string | null; status: 'draft' | 'issued' | 'cancelled'; cancel_reason: string | null; remarks: string | null; paid_amount: number; paid_on: string | null; needs_refresh?: boolean; created_at: string }
interface InvLine { id: string; invoice_id: string; sr: number; description: string; container_no: string | null; sac: string | null; qty: number; rate: number; amount: number; tariff_note: string | null }
interface Note_ { id: string; kind: 'credit' | 'debit'; note_no: string; note_date: string; invoice_id: string | null; bill_id: string | null; partner_code: string | null; amount: number; gst: number; reason: string; status: 'pending' | 'approved' | 'rejected'; decided_by_name: string | null; created_by_name: string | null }
interface Bill { id: string; bill_no: string; bill_date: string; vendor_name: string; vendor_id: string | null; job_order_id: string | null; partner_code: string | null; description: string | null; subtotal: number; gst: number; total: number; paid_amount: number; paid_on: string | null; due_date: string | null }

const tail = (no: string) => { const m = no.match(/(\d+)\D*$/); return m ? Number(m[1]) : null }
const bucket = (d: number) => (d <= 30 ? 0 : d <= 60 ? 1 : d <= 90 ? 2 : 3)
const BUCKETS = ['0-30', '31-60', '61-90', '90+']

// =============================================================== list page: invoices, notes, ageing, margin
export function CfsInvoicesPage() {
  const nav = useNavigate(); const can = useCan(); const tenant = useCfsTenant(); const me = useAuthStore((s) => s.profile?.name ?? null)
  const y = useYard()
  const invs = useRows<Inv>('cfs_invoices', { order: 'invoice_date', limit: 5000 })
  const notes = useRows<Note_>('cfs_notes', { order: 'created_at', limit: 5000 })
  const bills = useRows<Bill>('cfs_bills', { limit: 5000 })
  const [tab, setTab] = useState<'inv' | 'notes' | 'age' | 'margin'>('inv')
  const [err, setErr] = useState<string | null>(null)
  const [noteOpen, setNoteOpen] = useState(false)
  const approved = (id: string) => notes.rows.filter((n) => n.invoice_id === id && n.status === 'approved').reduce((s, n) => s + (n.kind === 'credit' ? n.amount + n.gst : -(n.amount + n.gst)), 0)
  const due = (i: Inv) => i.status !== 'issued' ? 0 : i.total - i.paid_amount - approved(i.id)
  const live = invs.rows.filter((i) => i.status === 'issued')
  const showMargin = can('cfs.margin.view')

  const ageing = useMemo(() => {
    const m = new Map<string, number[]>()
    live.forEach((i) => { const d = due(i); if (d <= 0.5) return; const a = m.get(i.customer_name) ?? [0, 0, 0, 0]; a[bucket(daysBetween(i.invoice_date, todayIso()) ?? 0)] += d; m.set(i.customer_name, a) })
    return [...m.entries()].sort()
  }, [invs.rows, notes.rows]) // eslint-disable-line react-hooks/exhaustive-deps
  const payable = useMemo(() => {
    const m = new Map<string, number[]>()
    bills.rows.forEach((b) => { const d = b.total - b.paid_amount; if (d <= 0.5) return; const a = m.get(b.vendor_name) ?? [0, 0, 0, 0]; a[bucket(daysBetween(b.bill_date, todayIso()) ?? 0)] += d; m.set(b.vendor_name, a) })
    return [...m.entries()].sort()
  }, [bills.rows])
  const margin = useMemo(() => y.list.map((j) => {
    const rev = live.filter((i) => i.job_order_id === j.id).reduce((s, i) => s + i.subtotal, 0)
    const cost = bills.rows.filter((b) => b.job_order_id === j.id).reduce((s, b) => s + b.subtotal, 0)
    const n = y.rows.filter((r) => r.jo.id === j.id).length
    return { j, rev, cost, margin: rev - cost, n }
  }).filter((x) => x.rev || x.cost), [y.list, y.rows, invs.rows, bills.rows]) // eslint-disable-line react-hooks/exhaustive-deps

  const decide = async (n: Note_, status: 'approved' | 'rejected') => {
    const { error } = await supabase.from('cfs_notes').update({ status, decided_by_name: me }).eq('id', n.id)
    if (error) setErr(error.message); else { toast(`Note ${status}`); notes.reload() }
  }
  const ageTable = (title: string, data: [string, number[]][]) => (
    <Card title={title} pad={false}>
      <Table head={['Name', ...BUCKETS, 'Total']} empty="Nothing outstanding.">
        {data.map(([n, a]) => <Tr key={n}><Td bold>{n}</Td>{a.map((v, i) => <Td key={i} right>{v ? inr(v) : ''}</Td>)}<Td right bold>{inr(a.reduce((s, x) => s + x, 0))}</Td></Tr>)}
        {data.length > 0 && <Tr><Td bold>Total</Td>{[0, 1, 2, 3].map((i) => <Td key={i} right bold>{inr(data.reduce((s, [, a]) => s + a[i], 0))}</Td>)}<Td right bold>{inr(data.reduce((s, [, a]) => s + a.reduce((x, v) => x + v, 0), 0))}</Td></Tr>}
      </Table>
    </Card>
  )
  const lastNo = (code: string) => invs.rows.filter((i) => i.partner_code === code).sort((a, b) => b.created_at.localeCompare(a.created_at))[0]?.invoice_no
  return (
    <>
      <PageHeader title="Sales invoices" subtitle="Numbers are typed by hand per CFS and never repeat. An issued invoice is frozen: cancel it with a reason or raise a note." actions={<>{can('cfs.notes.use') && <Button variant="secondary" onClick={() => setNoteOpen(true)}>+ Credit or debit note</Button>}{can('cfs.invoices.use') && <Button onClick={() => nav('/cfs/invoices/new')}>+ New invoice</Button>}</>} />
      <ErrorLine msg={err ?? invs.error} />
      <Pills value={tab} onChange={setTab} items={[{ key: 'inv', label: 'Invoices', n: invs.rows.length }, { key: 'notes', label: 'Credit and debit notes', n: notes.rows.length }, { key: 'age', label: 'Outstanding and payable' }, ...(showMargin ? [{ key: 'margin' as const, label: 'Margin (Admin)' }] : [])]} />
      {tab === 'inv' && (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[13px] text-mut"><span>Last number: {['MSWC', 'DRT'].map((c) => `${c} ${lastNo(c) ?? 'none yet'}`).join(' · ')}</span>
            <ExportBar name="sales-invoices" headers={['Invoice', 'Date', 'CFS', 'Customer', 'Taxable', 'GST', 'Total', 'Paid', 'Due', 'Status']} rows={invs.rows.map((i) => [i.invoice_no, i.invoice_date, i.partner_code, i.customer_name, i.subtotal, i.cgst + i.sgst + i.igst, i.total, i.paid_amount, due(i), i.status])} /></div>
          <Table head={['Invoice', 'Date', 'CFS', 'Customer', 'Total', 'Due', 'Status']} loading={invs.loading} empty="No invoices yet.">
            {invs.rows.map((i) => <Tr key={i.id} onClick={() => nav(`/cfs/invoices/${i.id}`)}><Td bold>{i.invoice_no}</Td><Td>{fmtDate(i.invoice_date)}</Td><Td>{i.partner_code}</Td><Td>{i.customer_name}</Td><Td right>{inr(i.total)}</Td><Td right>{inr(due(i))}</Td><Td><Chip tone={i.status === 'cancelled' ? 'red' : i.status === 'draft' ? 'gray' : due(i) <= 0.5 ? 'green' : 'amber'}>{i.status === 'cancelled' ? 'Cancelled' : i.status === 'draft' ? 'Draft' : due(i) <= 0.5 ? 'Paid' : 'Due'}</Chip></Td></Tr>)}
          </Table>
        </>
      )}
      {tab === 'notes' && (
        <Table head={['Note', 'Date', 'Against', 'Amount', 'Reason', 'Status', '']} empty="No notes.">
          {notes.rows.map((n) => <Tr key={n.id}><Td bold>{n.kind === 'credit' ? 'CN' : 'DN'} {n.note_no}</Td><Td>{fmtDate(n.note_date)}</Td><Td>{invs.rows.find((i) => i.id === n.invoice_id)?.invoice_no ?? bills.rows.find((b) => b.id === n.bill_id)?.bill_no ?? ''}</Td><Td right>{inr(n.amount + n.gst)}</Td><Td>{n.reason}</Td>
            <Td><Chip tone={n.status === 'approved' ? 'green' : n.status === 'rejected' ? 'red' : 'amber'}>{n.status}</Chip></Td>
            <Td>{n.status === 'pending' && can('cfs.approvals.use') && <div className="flex gap-1"><Button size="sm" onClick={() => decide(n, 'approved')}>Approve</Button><Button size="sm" variant="secondary" onClick={() => decide(n, 'rejected')}>Reject</Button></div>}</Td></Tr>)}
        </Table>
      )}
      {tab === 'age' && <div className="space-y-5">{ageTable('Outstanding from customers (by invoice age)', ageing)}{can('cfs.bills.view') && ageTable('Payable to vendors (by bill age)', payable)}</div>}
      {tab === 'margin' && showMargin && (
        <>
          <Note>Margin = invoiced amount before GST minus purchase bills linked to the job order. Per container is the job order margin split evenly. Admin only.</Note>
          <Table head={['Job order', 'Customer', 'Invoiced', 'Bills', 'Margin', 'Boxes', 'Per container']} empty="No invoices or bills linked to job orders yet.">
            {margin.map((m) => <Tr key={m.j.id} onClick={() => nav(`/cfs/job-orders/${m.j.id}`)}><Td bold>{m.j.jo_no}</Td><Td>{m.j.customer_name}</Td><Td right>{inr(m.rev)}</Td><Td right>{inr(m.cost)}</Td><Td right><span className={profitTone(m.margin)}>{inr(m.margin)}</span></Td><Td right>{m.n}</Td><Td right>{m.n ? <span className={profitTone(m.margin / m.n)}>{inr(m.margin / m.n)}</span> : ''}</Td></Tr>)}
          </Table>
        </>
      )}
      {noteOpen && <NoteModal tenant={tenant!} me={me} invs={invs.rows} onClose={() => setNoteOpen(false)} onDone={() => { setNoteOpen(false); notes.reload() }} />}
    </>
  )
}

function NoteModal({ tenant, me, invs, onClose, onDone }: { tenant: string; me: string | null; invs: Inv[]; onClose: () => void; onDone: () => void }) {
  const [kind, setKind] = useState<'credit' | 'debit'>('credit'); const [inv, setInv] = useState(''); const [no, setNo] = useState(''); const [amt, setAmt] = useState(''); const [reason, setReason] = useState(''); const [err, setErr] = useState<string | null>(null)
  const save = async () => {
    const i = invs.find((x) => x.id === inv)
    if (!i || !no.trim() || !Number(amt) || !reason.trim()) { setErr('Invoice, note number, amount and reason are all needed.'); return }
    const rate = i.gst_mode === 'none' ? 0 : 0.18
    const { error } = await supabase.from('cfs_notes').insert({ tenant_id: tenant, kind, note_no: no.trim(), invoice_id: i.id, partner_code: i.partner_code, amount: Number(amt), gst: Math.round(Number(amt) * rate * 100) / 100, reason: reason.trim(), created_by_name: me })
    if (error) setErr(error.message.includes('duplicate') ? 'That note number is already used.' : error.message); else { toast('Note sent for approval'); onDone() }
  }
  return (
    <Modal open onClose={onClose} title="Credit or debit note" subtitle="A note needs Admin approval before it counts. Notes are never deleted." footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Send for approval</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4">
        <Lab label="Kind"><Select value={kind} onChange={(e) => setKind(e.target.value as 'credit' | 'debit')}><option value="credit">Credit note</option><option value="debit">Debit note</option></Select></Lab>
        <Lab label="Invoice"><Select value={inv} onChange={(e) => setInv(e.target.value)}><option value="">Choose…</option>{invs.filter((i) => i.status === 'issued').map((i) => <option key={i.id} value={i.id}>{i.invoice_no} · {i.customer_name}</option>)}</Select></Lab>
        <Lab label="Note number"><Input value={no} onChange={(e) => setNo(e.target.value)} /></Lab>
        <Lab label="Amount before GST"><Input inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} /></Lab>
        <Lab label="Reason (required)"><Area rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Lab>
      </div>
    </Modal>
  )
}

// =============================================================== one invoice: new or view
interface DLine { description: string; container_no: string; container_id: string | null; qty: string; rate: string; note: string }
export function CfsInvoicePage() {
  const { id } = useParams(); const isNew = !id || id === 'new'
  const nav = useNavigate(); const can = useCan(); const tenant = useCfsTenant(); const me = useAuthStore((s) => s.profile?.name ?? null)
  const cfg = useConfig(); const partners = usePartners(); const y = useYard()
  const invs = useRows<Inv>('cfs_invoices', { limit: 5000 })
  const tariffs = useRows<{ id: string; storage_rate: number | null }>('cfs_tariffs', { select: 'id, storage_rate', limit: 2000 })
  const tLines = useRows<TLine>('cfs_tariff_lines', { limit: 5000 }); const tAdd = useRows<TAddon>('cfs_tariff_addons', { limit: 5000 })
  const customers = useRows<{ id: string; name: string; gstin: string | null; address: string | null }>('cfs_customers', { select: 'id, name, gstin, address', order: 'name', asc: true, limit: 2000 })
  const [inv, setInv] = useState<Inv | null>(null); const [saved, setSaved] = useState<InvLine[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [f, setF] = useState({ partner_code: '', invoice_no: '', invoice_date: todayIso(), jo: '', lot: '', gst_mode: 'intra', place: 'Maharashtra (27)', irn: '', remarks: '', sac: '996521' })
  const [lines, setLines] = useState<DLine[]>([])
  const [lots, setLots] = useState<{ id: string; lot_no: number }[]>([])
  const [editing, setEditing] = useState(false); const [rev, setRev] = useState(0)

  useEffect(() => { if (isNew) return; void (async () => {
    const a = await supabase.from('cfs_invoices').select('*').eq('id', id).maybeSingle(); setInv(a.data as Inv | null)
    const b = await supabase.from('cfs_invoice_lines').select('*').eq('invoice_id', id).order('sr'); setSaved((b.data as InvLine[]) ?? [])
  })() }, [id, isNew, rev])
  const jo = y.list.find((j) => j.id === f.jo)
  useEffect(() => { if (jo) void supabase.from('cfs_lots').select('id, lot_no').eq('job_order_id', jo.id).order('lot_no').then((r) => setLots((r.data as { id: string; lot_no: number }[]) ?? [])) }, [jo?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const last = invs.rows.filter((i) => i.partner_code === f.partner_code).sort((a, b) => b.created_at.localeCompare(a.created_at))[0]?.invoice_no
  const gap = (() => { const a = tail(f.invoice_no), b = last ? tail(last) : null; return a != null && b != null && a !== b + 1 ? `Last number for ${f.partner_code} is ${last}. This one is not the next in order.` : null })()
  const dup = invs.rows.some((i) => i.partner_code === f.partner_code && i.id !== inv?.id && i.invoice_no.trim().toLowerCase() === f.invoice_no.trim().toLowerCase())

  const draft = () => {
    if (!jo) return
    const boxes: Container[] = y.rows.filter((r) => r.jo.id === jo.id && (!f.lot || r.c.lot_id === f.lot)).map((r) => r.c)
    const out: DLine[] = []
    boxes.forEach((c) => {
      const over = c.cfs_in_date ? Math.max(0, (daysBetween(c.cfs_in_date, c.cfs_out_date ?? todayIso()) ?? 0) + 1 - (c.free_days ?? 0)) : 0
      const useCounts = jo.cu_rms_n + jo.cu_below25_n + jo.cu_above25_n + jo.cu_destuff_n + jo.cu_load_n + jo.cu_scan_n > 0
      const d = draftCharges(useCounts ? { ...c, rms: false, below25: false, above25: false, scanning: false, destuff_load: null } : c, jo, tLines.rows, tAdd.rows, c.free_days != null ? over : 0, tariffs.rows.find((t) => t.id === jo.tariff_id)?.storage_rate ?? null)
      d.rows.forEach((r) => out.push({ description: r.label, container_no: c.container_no, container_id: c.id, qty: '1', rate: r.amount == null ? '' : String(r.amount), note: r.amount == null ? 'no price in tariff' : '' }))
    })
    if (jo.cu_rms_n + jo.cu_below25_n + jo.cu_above25_n + jo.cu_destuff_n + jo.cu_load_n + jo.cu_scan_n > 0) {
      draftFromCounts({ rms: jo.cu_rms_n, below25: jo.cu_below25_n, above25: jo.cu_above25_n, destuff: jo.cu_destuff_n, load: jo.cu_load_n, scan: jo.cu_scan_n }, boxes[0]?.size ?? null, jo.tariff_id, tAdd.rows)
        .forEach((r) => out.push({ description: r.label, container_no: '', container_id: null, qty: '1', rate: r.amount == null ? '' : String(r.amount), note: r.amount == null ? 'no price in tariff: type it' : '' }))
    }
    setLines(out)
  }
  const sub = lines.reduce((s, l) => s + Number(l.qty || 0) * Number(l.rate || 0), 0)
  const half = Math.round(sub * 9) / 100
  const cg = f.gst_mode === 'intra' ? half : 0; const sg = cg; const ig = f.gst_mode === 'inter' ? Math.round(sub * 18) / 100 : 0
  const total = Math.round((sub + cg + sg + ig) * 100) / 100

  const save = async () => {
    setErr(null)
    if (!tenant || !jo) { setErr('Choose a CFS and a job order.'); return }
    if (!f.invoice_no.trim()) { setErr('Type the invoice number.'); return }
    if (dup) { setErr(`Invoice number ${f.invoice_no} already exists for ${f.partner_code}.`); return }
    if (!lines.length) { setErr('The invoice has no lines.'); return }
    if (lines.some((l) => !l.description.trim())) { setErr('Every line needs a description.'); return }
    const cu = customers.rows.find((c) => c.name === jo.customer_name)
    const { data, error } = await supabase.rpc('cfs_save_invoice', {
      p_invoice: { id: editing ? inv?.id : undefined, partner_code: f.partner_code, invoice_no: f.invoice_no.trim(), invoice_date: f.invoice_date, job_order_id: jo.id, lot_id: f.lot || null, customer_id: jo.customer_id, customer_name: jo.customer_name ?? '', customer_gstin: cu?.gstin ?? null, customer_address: cu?.address ?? null, place_of_supply: f.place, bl_no: jo.bl_no, sac: f.sac, gst_mode: f.gst_mode, irn: f.irn || null, remarks: f.remarks || null, created_by_name: me },
      p_lines: lines.map((l) => ({ description: l.description, container_id: l.container_id, container_no: l.container_no, qty: Number(l.qty || 1), rate: Number(l.rate || 0), note: l.note })),
    })
    if (error) { setErr(error.message.includes('duplicate') ? `Invoice number ${f.invoice_no} already exists for ${f.partner_code}.` : error.message); return }
    toast('Draft saved: review it, then issue it'); if (editing) { setEditing(false); setRev((x) => x + 1); return }
    nav(`/cfs/invoices/${data as string}`, { replace: true })
  }
  const cancel = async () => {
    if (!inv) return
    const why = await askText('Reason for cancelling this invoice')
    if (!why) return
    const { error } = await supabase.from('cfs_invoices').update({ status: 'cancelled', cancel_reason: why }).eq('id', inv.id)
    if (error) setErr(error.message); else { toast('Invoice cancelled'); nav('/cfs/invoices') }
  }
  const issue = async () => {
    if (!inv) return
    const { error } = await supabase.rpc('cfs_issue_invoice', { p_id: inv.id })
    if (error) setErr(error.message); else { toast('Invoice issued and frozen'); setInv({ ...inv, status: 'issued' }) }
  }
  const pay = async () => {
    if (!inv) return
    const v = await askText(`Amount received (due ${inr(inv.total - inv.paid_amount)})`)
    if (!v || !Number(v)) return
    const { error } = await supabase.from('cfs_invoices').update({ paid_amount: inv.paid_amount + Number(v), paid_on: todayIso() }).eq('id', inv.id)
    if (error) setErr(error.message); else { toast('Payment noted'); setInv({ ...inv, paid_amount: inv.paid_amount + Number(v) }) }
  }

  const startEdit = () => {
    if (!inv) return
    setF({ partner_code: inv.partner_code, invoice_no: inv.invoice_no, invoice_date: inv.invoice_date, jo: inv.job_order_id ?? '', lot: inv.lot_id ?? '', gst_mode: inv.gst_mode, place: inv.place_of_supply ?? '', irn: inv.irn ?? '', remarks: inv.remarks ?? '', sac: inv.sac })
    setLines(saved.map((l) => ({ description: l.description, container_no: l.container_no ?? '', container_id: null, qty: String(l.qty), rate: String(l.rate), note: l.tariff_note ?? '' })))
    setEditing(true)
  }
  if (!isNew && inv && !editing) {
    const p = partners.rows.find((x) => x.code === inv.partner_code)
    return (
      <>
        <div className="mb-1 text-[13px] text-mut print:hidden"><Link to="/cfs/invoices" className="hover:underline">Sales invoices</Link> / {inv.invoice_no}</div>
        <PageHeader title={`Invoice ${inv.invoice_no}`} subtitle={`${inv.customer_name} · ${inv.partner_code}`} actions={<>{inv.status === 'draft' && can('cfs.invoices.use') && <><Button variant="secondary" onClick={startEdit}>Edit draft</Button><Button onClick={issue}>Issue invoice</Button></>}{inv.status === 'issued' && can('cfs.invoices.use') && <Button variant="secondary" onClick={pay}>Record payment</Button>}{inv.status !== 'cancelled' && can('cfs.invoices.use') && <Button variant="secondary" onClick={cancel}>{inv.status === 'draft' ? 'Cancel draft' : 'Cancel invoice'}</Button>}<Button variant="secondary" onClick={() => window.print()}>Print / PDF</Button></>} />
        <ErrorLine msg={err} />
        {inv.status === 'draft' && <Note tone="amber">Draft: not yet issued. Check the lines, then press Issue invoice. After issue the invoice is frozen.{inv.needs_refresh ? ' Customs counts changed after this draft was made: edit the draft and re-draft the lines so they match.' : ''}</Note>}
        {inv.status === 'cancelled' && <Note tone="red">Cancelled: {inv.cancel_reason}</Note>}
        <Card>
          <div className="grid gap-4 sm:grid-cols-2 text-[13.5px]">
            <div><b className="text-[16px]">{cfg.map.legal_name || 'Fedrex Terminals'}</b><p className="text-mut">{cfg.map.head_office}</p><p className="text-mut">GSTIN {cfg.map.gstin || '(set in Settings)'} · PAN {cfg.map.pan || '(set in Settings)'}</p></div>
            <div className="sm:text-right"><b>TAX INVOICE</b><p>No. {inv.invoice_no}</p><p>Date {fmtDate(inv.invoice_date)}</p>{inv.irn && <p className="text-mut">IRN {inv.irn}</p>}</div>
            <div><span className="text-mut">Billed to</span><p className="font-semibold">{inv.customer_name}</p><p className="text-mut">{inv.customer_address}</p><p className="text-mut">GSTIN {inv.customer_gstin || '-'} · Place of supply {inv.place_of_supply}</p></div>
            <div className="sm:text-right"><span className="text-mut">BL no</span><p>{inv.bl_no}</p><span className="text-mut">CFS</span><p>{p?.name ?? inv.partner_code}</p></div>
          </div>
          <div className="mt-4 overflow-x-auto"><table className="w-full text-[13.5px]"><thead><tr className="border-b border-line text-left text-[11.5px] uppercase text-mut"><th className="py-2">Sr</th><th>Description</th><th>Container</th><th>SAC</th><th className="text-right">Qty</th><th className="text-right">Rate</th><th className="text-right">Amount</th></tr></thead>
            <tbody>{saved.map((l) => <tr key={l.id} className="border-b border-line"><td className="py-2">{l.sr}</td><td>{l.description}</td><td className="font-mono">{l.container_no}</td><td>{l.sac}</td><td className="text-right">{l.qty}</td><td className="text-right">{inr(l.rate)}</td><td className="text-right">{inr(l.amount)}</td></tr>)}</tbody></table></div>
          <div className="mt-3 ml-auto max-w-[320px] space-y-1 text-[13.5px]"><Row l="Taxable value" v={inv.subtotal} />{inv.cgst > 0 && <Row l="CGST 9%" v={inv.cgst} />}{inv.sgst > 0 && <Row l="SGST 9%" v={inv.sgst} />}{inv.igst > 0 && <Row l="IGST 18%" v={inv.igst} />}<Row l="Total" v={inv.total} bold />{inv.paid_amount > 0 && <Row l="Received" v={inv.paid_amount} />}</div>
          <p className="mt-3 text-[13px]"><b>Amount in words:</b> {inWords(inv.total)}</p>
          {inv.remarks && <p className="mt-2 text-[13px] text-mut">{inv.remarks}</p>}
          <p className="mt-4 text-[12.5px] text-mut">Bank: {cfg.map.bank_name || '(set in Settings)'}</p>
        </Card>
      </>
    )
  }

  const partnerList = partners.rows.filter((x) => x.active)
  const candidates = y.list.filter((j) => (!f.partner_code || j.partner_code === f.partner_code) && (!j.invoiced || j.id === f.jo))
  return (
    <>
      <div className="mb-1 text-[13px] text-mut"><Link to="/cfs/invoices" className="hover:underline">Sales invoices</Link> / New</div>
      <PageHeader title="New sales invoice" subtitle="Choose the CFS and the job order, draft the lines from the tariff, check the prices, then type the invoice number." actions={<Button onClick={save}>Save as draft</Button>} />
      <ErrorLine msg={err} />
      {gap && <Note tone="amber">{gap}</Note>}
      {dup && <Note tone="red">Invoice number {f.invoice_no} already exists for {f.partner_code}.</Note>}
      <Card title="Invoice" right={f.partner_code ? `Last number for ${f.partner_code}: ${last ?? 'none yet'}` : ''}>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Lab label="CFS"><Select value={f.partner_code} onChange={(e) => setF({ ...f, partner_code: e.target.value, jo: '' })}><option value="">Choose…</option>{partnerList.map((p) => <option key={p.code} value={p.code}>{p.code}</option>)}</Select></Lab>
          <Lab label="Invoice number (typed)"><Input value={f.invoice_no} onChange={(e) => setF({ ...f, invoice_no: e.target.value })} placeholder="FTM/26-27/0885" /></Lab>
          <Lab label="Invoice date"><Input type="date" value={f.invoice_date} onChange={(e) => setF({ ...f, invoice_date: e.target.value })} /></Lab>
          <Lab label="Job order"><Select value={f.jo} onChange={(e) => { setF({ ...f, jo: e.target.value, lot: '' }); setLines([]) }}><option value="">Choose…</option>{candidates.map((j) => <option key={j.id} value={j.id}>{j.jo_no} · {j.customer_name}</option>)}</Select></Lab>
          <Lab label="Lot (partial delivery)"><Select value={f.lot} onChange={(e) => setF({ ...f, lot: e.target.value })}><option value="">Whole job order</option>{lots.map((l) => <option key={l.id} value={l.id}>Lot {l.lot_no}</option>)}</Select></Lab>
          <Lab label="GST"><Select value={f.gst_mode} onChange={(e) => setF({ ...f, gst_mode: e.target.value })}><option value="intra">CGST 9% + SGST 9%</option><option value="inter">IGST 18%</option><option value="none">No GST</option></Select></Lab>
          <Lab label="SAC"><Input value={f.sac} onChange={(e) => setF({ ...f, sac: e.target.value })} /></Lab>
          <Lab label="Place of supply"><Input value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })} /></Lab>
          <Lab label="IRN (optional)"><Input value={f.irn} onChange={(e) => setF({ ...f, irn: e.target.value })} /></Lab>
        </div>
        <div className="mt-4"><Button variant="secondary" onClick={draft} disabled={!jo}>Draft lines from the tariff</Button></div>
      </Card>
      {lines.length > 0 && (
        <Card className="mt-5" title="Lines" pad={false}>
          <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-[13.5px]"><thead><tr className="border-b border-line text-left text-[11.5px] uppercase text-mut"><th className="px-4 py-3">Description</th><th>Container</th><th>Qty</th><th>Rate</th><th className="text-right">Amount</th><th /></tr></thead>
            <tbody>{lines.map((l, i) => { const up = (k: keyof DLine, v: string) => setLines(lines.map((x, j) => (j === i ? { ...x, [k]: v } : x)))
              return <tr key={i} className="border-b border-line"><td className="px-4 py-2"><Input value={l.description} onChange={(e) => up('description', e.target.value)} />{l.note && <span className="text-[12px] text-wa">{l.note}</span>}</td><td className="font-mono text-[12.5px]">{l.container_no}</td><td className="px-1"><Input className="w-[70px]" value={l.qty} onChange={(e) => up('qty', e.target.value)} /></td><td className="px-1"><Input className="w-[110px]" value={l.rate} onChange={(e) => up('rate', e.target.value)} /></td><td className="px-4 text-right">{inr(Number(l.qty || 0) * Number(l.rate || 0))}</td><td className="px-2"><button className="text-[12px] text-mut hover:underline" onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</button></td></tr> })}</tbody></table></div>
          <div className="space-y-1 border-t border-line p-4 text-[13.5px] sm:ml-auto sm:max-w-[340px]"><Row l="Taxable value" v={sub} />{cg > 0 && <Row l="CGST 9%" v={cg} />}{sg > 0 && <Row l="SGST 9%" v={sg} />}{ig > 0 && <Row l="IGST 18%" v={ig} />}<Row l="Total" v={total} bold /><p className="pt-1 text-[12px] text-mut">{inWords(total)}</p></div>
        </Card>
      )}
    </>
  )
}
const Row = ({ l, v, bold }: { l: string; v: number; bold?: boolean }) => <div className={`flex justify-between ${bold ? 'border-t border-line pt-1 font-semibold' : ''}`}><span>{l}</span><span>{inr(v)}</span></div>

// =============================================================== purchase bills
export function CfsBillsPage() {
  const tenant = useCfsTenant(); const can = useCan(); const me = useAuthStore((s) => s.profile?.name ?? null)
  const bills = useRows<Bill>('cfs_bills', { order: 'bill_date', limit: 5000 })
  const vendors = useRows<{ id: string; name: string }>('cfs_vendors', { select: 'id, name', order: 'name', asc: true, limit: 2000 })
  const y = useYard()
  const [open, setOpen] = useState(false); const [err, setErr] = useState<string | null>(null)
  const [f, setF] = useState({ bill_no: '', bill_date: todayIso(), vendor: '', jo: '', desc: '', sub: '', gst: '' })
  const save = async () => {
    if (!tenant || !f.bill_no.trim() || !f.vendor.trim() || !Number(f.sub)) { setErr('Bill number, vendor and amount are needed.'); return }
    const v = vendors.rows.find((x) => x.name === f.vendor); const j = y.list.find((x) => x.id === f.jo)
    const { error } = await supabase.from('cfs_bills').insert({ tenant_id: tenant, bill_no: f.bill_no.trim(), bill_date: f.bill_date, vendor_id: v?.id ?? null, vendor_name: f.vendor.trim(), job_order_id: j?.id ?? null, partner_code: j?.partner_code ?? null, description: f.desc || null, subtotal: Number(f.sub), gst: Number(f.gst || 0), total: Number(f.sub) + Number(f.gst || 0), created_by_name: me })
    if (error) { setErr(error.message.includes('duplicate') ? 'That vendor already has a bill with this number.' : error.message); return }
    toast('Bill saved'); setOpen(false); setErr(null); setF({ ...f, bill_no: '', sub: '', gst: '', desc: '' }); bills.reload()
  }
  const pay = async (b: Bill) => {
    const v = await askText(`Amount paid (due ${inr(b.total - b.paid_amount)})`)
    if (!v || !Number(v)) return
    const { error } = await supabase.from('cfs_bills').update({ paid_amount: b.paid_amount + Number(v), paid_on: todayIso() }).eq('id', b.id)
    if (error) setErr(error.message); else bills.reload()
  }
  return (
    <>
      <PageHeader title="Purchase bills" subtitle="Vendor bills for CFS handling, transport and the rest, linked to a job order so margin can be worked out." actions={<>{<ExportBar name="purchase-bills" headers={['Bill', 'Date', 'Vendor', 'Job order', 'Total', 'Paid']} rows={bills.rows.map((b) => [b.bill_no, b.bill_date, b.vendor_name, y.list.find((j) => j.id === b.job_order_id)?.jo_no ?? '', b.total, b.paid_amount])} />}{can('cfs.bills.use') && <Button onClick={() => setOpen(true)}>+ New bill</Button>}</>} />
      <ErrorLine msg={err ?? bills.error} />
      <Table head={['Bill', 'Date', 'Vendor', 'Job order', 'Total', 'Due', '']} loading={bills.loading} empty="No bills yet.">
        {bills.rows.map((b) => <Tr key={b.id}><Td bold>{b.bill_no}</Td><Td>{fmtDate(b.bill_date)}</Td><Td>{b.vendor_name}</Td><Td>{y.list.find((j) => j.id === b.job_order_id)?.jo_no ?? ''}</Td><Td right>{inr(b.total)}</Td><Td right>{inr(b.total - b.paid_amount)}</Td><Td>{b.total - b.paid_amount > 0.5 && can('cfs.bills.use') && <Button size="sm" variant="secondary" onClick={() => pay(b)}>Record payment</Button>}</Td></Tr>)}
      </Table>
      {open && (
        <Modal open onClose={() => setOpen(false)} title="New purchase bill" footer={<div className="flex gap-2"><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={save}>Save</Button></div>}>
          <ErrorLine msg={err} />
          <div className="grid gap-4">
            <Lab label="Vendor"><Input list="cfs-vend" value={f.vendor} onChange={(e) => setF({ ...f, vendor: e.target.value })} /><datalist id="cfs-vend">{vendors.rows.map((v) => <option key={v.id} value={v.name} />)}</datalist></Lab>
            <Lab label="Bill number"><Input value={f.bill_no} onChange={(e) => setF({ ...f, bill_no: e.target.value })} /></Lab>
            <Lab label="Bill date"><Input type="date" value={f.bill_date} onChange={(e) => setF({ ...f, bill_date: e.target.value })} /></Lab>
            <Lab label="Job order (for margin)"><Select value={f.jo} onChange={(e) => setF({ ...f, jo: e.target.value })}><option value="">Not linked</option>{y.list.map((j) => <option key={j.id} value={j.id}>{j.jo_no} · {j.customer_name}</option>)}</Select></Lab>
            <Lab label="Description"><Input value={f.desc} onChange={(e) => setF({ ...f, desc: e.target.value })} /></Lab>
            <Lab label="Amount before GST"><Input inputMode="decimal" value={f.sub} onChange={(e) => setF({ ...f, sub: e.target.value })} /></Lab>
            <Lab label="GST"><Input inputMode="decimal" value={f.gst} onChange={(e) => setF({ ...f, gst: e.target.value })} /></Lab>
          </div>
        </Modal>
      )}
    </>
  )
}
