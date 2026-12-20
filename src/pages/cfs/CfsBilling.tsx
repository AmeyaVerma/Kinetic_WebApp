import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { PageHeader } from '../../components/ui/PageHeader'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { toast } from '../../components/ui/Toast'
import { askText } from '../../components/ui/askText'
import { useYard } from '../../lib/cfs/yard'
import { useCfsTenant, useRows, daysBetween, fmtDate, inr, todayIso } from '../../lib/cfs/core'
import { Area, Card, Chip, ErrorLine, ExportBar, Input, Lab, Note, Pills, Select, Table, Td, Tr, useCan } from '../../components/cfs/ui'
import { AddChargeModal, AddZohoPartyModal, MasterPick, Pick } from '../../components/cfs/Pickers'
import { profitTone } from '../../lib/profitTone'
import { useUrlParam } from '../../lib/useUrlState'
import { useInTab } from '../../components/ui/inTab'
import { Stat } from '../../components/ops/ui'
import { FxHeroFigures } from '../../components/cfs/FxCards'
import { NotInZohoCard } from '../../components/cfs/NotInZoho'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'

export interface Inv { id: string; partner_code: string; invoice_no: string; invoice_date: string; job_order_id: string | null; lot_id: string | null; customer_id: string | null; customer_name: string; customer_gstin: string | null; customer_address: string | null; place_of_supply: string | null; bl_no: string | null; sac: string; gst_mode: 'intra' | 'inter' | 'none'; subtotal: number; cgst: number; sgst: number; igst: number; total: number; irn: string | null; status: 'draft' | 'issued' | 'cancelled'; cancel_reason: string | null; remarks: string | null; paid_amount: number; paid_on: string | null; needs_refresh?: boolean; created_at: string; zoho_ref?: string | null }
interface Note_ { id: string; kind: 'credit' | 'debit'; note_no: string; note_date: string; invoice_id: string | null; bill_id: string | null; partner_code: string | null; amount: number; gst: number; reason: string; status: 'pending' | 'approved' | 'rejected'; decided_by_name: string | null; created_by_name: string | null }
interface Bill { id: string; bill_no: string; bill_date: string; vendor_name: string; vendor_id: string | null; job_order_id: string | null; partner_code: string | null; description: string | null; subtotal: number; gst: number; total: number; paid_amount: number; paid_on: string | null; due_date: string | null }

const bucket = (d: number) => (d <= 30 ? 0 : d <= 60 ? 1 : d <= 90 ? 2 : 3)
const BUCKETS = ['0-30', '31-60', '61-90', '90+']

// =============================================================== list page: invoices, notes, ageing, margin
export function CfsInvoicesPage() {
  const nav = useNavigate(); const can = useCan(); const tenant = useCfsTenant(); const me = useAuthStore((s) => s.profile?.name ?? null)
  const y = useYard()
  const invs = useRows<Inv>('cfs_invoices', { order: 'invoice_date', limit: 5000 })
  const notes = useRows<Note_>('cfs_notes', { order: 'created_at', limit: 5000 })
  const bills = useRows<Bill>('cfs_bills', { limit: 5000 })
  // Ameya (19 Dec): the open tab stays in the address, so a reload keeps it (?sub= when shown inside a merged page's own ?tab=)
  const [tab, setTab] = useUrlParam<'inv' | 'notes' | 'age' | 'margin'>(useInTab() ? 'sub' : 'tab', 'inv', (v) => ['notes', 'age', 'margin'].includes(v))
  const [err, setErr] = useState<string | null>(null)
  const [noteOpen, setNoteOpen] = useState(false)
  const approved = (id: string) => notes.rows.filter((n) => n.invoice_id === id && n.status === 'approved').reduce((s, n) => s + (n.kind === 'credit' ? n.amount + n.gst : -(n.amount + n.gst)), 0)
  const due = (i: Inv) => i.status !== 'issued' ? 0 : i.total - i.paid_amount - approved(i.id)
  const live = invs.rows.filter((i) => i.status === 'issued')
  const showMargin = can('cfs.margin.view')
  const admin = useIsAdminView()
  const inTab = useInTab()
  const [onlyNoZoho, setOnlyNoZoho] = useState(false)
  const noZoho = live.filter((i) => !i.zoho_ref)
  const unpaid = live.filter((i) => due(i) > 0.5)
  const thisMonth = live.filter((i) => i.invoice_date.slice(0, 7) === todayIso().slice(0, 7))
  const shown = onlyNoZoho ? noZoho : invs.rows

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
      {!inTab && <FxHeroFigures>{[
        <Stat key="m" label="Issued this month" value={invs.loading ? undefined : thisMonth.length} note={admin && !invs.loading ? `₹ ${inr(thisMonth.reduce((s2, i) => s2 + i.total, 0))}` : 'Tax invoices'} onClick={() => { setOnlyNoZoho(false); setTab('inv') }} />,
        <Stat key="u" label="Waiting for payment" value={invs.loading ? undefined : unpaid.length} tone={unpaid.length ? 'warn' : undefined} note={admin && !invs.loading ? `₹ ${inr(unpaid.reduce((s2, i) => s2 + due(i), 0))} due` : 'Issued, not fully paid'} onClick={() => setTab('age')} />,
        <Stat key="z" label="Not in Zoho yet" value={invs.loading ? undefined : noZoho.length} tone={noZoho.length ? 'accent' : undefined} note={noZoho.length ? 'Issued, no Zoho entry' : 'All booked in Zoho'} onClick={() => { setOnlyNoZoho(true); setTab('inv') }} />,
        <Stat key="n" label="Notes to approve" value={notes.loading ? undefined : notes.rows.filter((n) => n.status === 'pending').length} note="Credit and debit notes" onClick={() => setTab('notes')} />,
      ]}</FxHeroFigures>}
      <ErrorLine msg={err ?? invs.error} />
      {noZoho.length > 0 && !inTab && <div className="mb-4 max-w-[720px]"><NotInZohoCard limit={3} onShowAll={() => { setOnlyNoZoho(true); setTab('inv') }} /></div>}
      <Pills value={tab} onChange={setTab} items={[{ key: 'inv', label: 'Invoices', n: invs.rows.length }, { key: 'notes', label: 'Credit and debit notes', n: notes.rows.length }, { key: 'age', label: 'Outstanding and payable' }, ...(showMargin ? [{ key: 'margin' as const, label: 'Margin (Admin)' }] : [])]} />
      {tab === 'inv' && (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[13px] text-mut"><span>Last number: {['MSWC', 'DRT'].map((c) => `${c} ${lastNo(c) ?? 'none yet'}`).join(' · ')}</span>
            <ExportBar name="sales-invoices" headers={['Invoice', 'Date', 'CFS', 'Customer', 'Taxable', 'GST', 'Total', 'Paid', 'Due', 'Status']} rows={invs.rows.map((i) => [i.invoice_no, i.invoice_date, i.partner_code, i.customer_name, i.subtotal, i.cgst + i.sgst + i.igst, i.total, i.paid_amount, due(i), i.status])} /></div>
          {onlyNoZoho && <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px] text-mut">Showing the {noZoho.length} issued invoices not in Zoho yet.<button type="button" className="font-semibold text-accent hover:underline" onClick={() => setOnlyNoZoho(false)}>Show all</button></div>}
          <Table head={['Invoice', 'Date', 'CFS', 'Customer', 'Total', 'Due', 'Status']} loading={invs.loading} empty={onlyNoZoho ? 'Every issued invoice is in Zoho.' : 'No invoices yet.'}>
            {shown.map((i) => <Tr key={i.id} onClick={() => nav(`/cfs/invoices/${i.id}`)}><Td bold>{i.invoice_no}</Td><Td>{fmtDate(i.invoice_date)}</Td><Td>{i.partner_code}</Td><Td>{i.customer_name}</Td><Td right>{inr(i.total)}</Td><Td right>{inr(due(i))}</Td><Td><Chip tone={i.status === 'cancelled' ? 'red' : i.status === 'draft' ? 'gray' : due(i) <= 0.5 ? 'green' : 'amber'}>{i.status === 'cancelled' ? 'Cancelled' : i.status === 'draft' ? 'Draft' : due(i) <= 0.5 ? 'Paid' : 'Due'}</Chip></Td></Tr>)}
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
        <Lab label="Invoice"><Pick noun="invoice" none="Choose…" value={inv} onChange={setInv} opts={invs.filter((i) => i.status === 'issued').map((i) => ({ id: i.id, name: i.invoice_no, sub: i.customer_name }))} /></Lab>
        <Lab label="Note number"><Input value={no} onChange={(e) => setNo(e.target.value)} /></Lab>
        <Lab label="Amount before GST"><Input inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} /></Lab>
        <Lab label="Reason (required)"><Area rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Lab>
      </div>
    </Modal>
  )
}

// =============================================================== purchase bills
export function CfsBillsPage() {
  const tenant = useCfsTenant(); const can = useCan(); const me = useAuthStore((s) => s.profile?.name ?? null)
  const bills = useRows<Bill>('cfs_bills', { order: 'bill_date', limit: 5000 })
  const vendors = useRows<{ id: string; name: string }>('cfs_vendors', { select: 'id, name', order: 'name', asc: true, limit: 2000 })
  const y = useYard()
  const [open, setOpen] = useState(false); const [err, setErr] = useState<string | null>(null)
  // 20 Dec: "+ Add new" from the vendor and charge pickers
  const [addV, setAddV] = useState<string | null>(null); const [addC, setAddC] = useState<{ row: number; text: string } | null>(null)
  const defs = useRows<{ id: string; code: string; name: string; sac: string; gst_rate: number; active: boolean }>('cfs_charges', { order: 'sort', asc: true })
  interface BL { charge_id: string; charge_code: string; description: string; container_id: string; qty: string; rate: string; gst_rate: string; sac: string }
  const blankLine = (): BL => ({ charge_id: '', charge_code: '', description: '', container_id: '', qty: '1', rate: '', gst_rate: '18', sac: '996711' })
  const [f, setF] = useState({ bill_no: '', bill_date: todayIso(), vendor: '', jo: '', desc: '', gst_mode: 'intra' })
  const [ls, setLs] = useState<BL[]>([blankLine()])
  const boxes = y.rows.filter((r) => r.jo.id === f.jo).map((r) => r.c)
  const sub = ls.reduce((t, l) => t + Number(l.qty || 0) * Number(l.rate || 0), 0)
  const gstAmt = f.gst_mode === 'none' ? 0 : ls.reduce((t, l) => t + Math.round(Number(l.qty || 0) * Number(l.rate || 0) * Number(l.gst_rate || 0)) / 100, 0)
  const pickCharge = (i: number, id: string) => { const d = defs.rows.find((x) => x.id === id); setLs(ls.map((l, j) => (j === i ? (d ? { ...l, charge_id: d.id, charge_code: d.code, description: d.name, gst_rate: String(d.gst_rate), sac: d.sac } : { ...blankLine(), qty: l.qty, rate: l.rate }) : l))) }
  const save = async () => {
    if (!tenant || !f.bill_no.trim() || !f.vendor.trim()) { setErr('The vendor and the vendor\'s bill number are needed.'); return }
    if (ls.some((l) => !l.description.trim() || !Number(l.rate))) { setErr('Every line needs a charge and a rate.'); return }
    const v = vendors.rows.find((x) => x.name === f.vendor); const j = y.list.find((x) => x.id === f.jo)
    const { error } = await supabase.rpc('cfs_save_bill', {
      p_bill: { bill_no: f.bill_no.trim(), bill_date: f.bill_date, vendor_id: v?.id ?? null, vendor_name: f.vendor.trim(), job_order_id: j?.id ?? null, description: f.desc || null, gst_mode: f.gst_mode, created_by_name: me },
      p_lines: ls.map((l) => ({ charge_id: l.charge_id || null, charge_code: l.charge_code || null, description: l.description, container_id: l.container_id || null, container_no: boxes.find((c) => c.id === l.container_id)?.container_no ?? null, sac: l.sac, qty: Number(l.qty || 1), rate: Number(l.rate), gst_rate: Number(l.gst_rate || 0) })),
    })
    if (error) { setErr(error.message.includes('duplicate') ? 'That vendor already has a bill with this number.' : error.message); return }
    toast('Bill saved'); setOpen(false); setErr(null); setF({ ...f, bill_no: '', desc: '' }); setLs([blankLine()]); bills.reload()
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
          <div className="grid gap-4 sm:grid-cols-2">
            <MasterPick label="Vendor" noun="vendor" value={f.vendor} opts={vendors.rows.map((v) => ({ id: v.id, name: v.name }))} onPick={(_id, n) => setF({ ...f, vendor: n })} onAdd={(t) => setAddV(t)} />
            <Lab label="Vendor's bill number"><Input value={f.bill_no} onChange={(e) => setF({ ...f, bill_no: e.target.value })} /></Lab>
            <Lab label="Vendor's bill date"><Input type="date" value={f.bill_date} onChange={(e) => setF({ ...f, bill_date: e.target.value })} /></Lab>
            <Lab label="Job order (for margin)"><Pick noun="job order" none="Not linked" value={f.jo} onChange={(v) => { setF({ ...f, jo: v }); setLs(ls.map((l) => ({ ...l, container_id: '' }))) }} opts={y.list.map((j) => ({ id: j.id, name: j.jo_no, sub: j.customer_name }))} /></Lab>
            <Lab label="GST"><Select value={f.gst_mode} onChange={(e) => setF({ ...f, gst_mode: e.target.value })}><option value="intra">CGST + SGST</option><option value="inter">IGST</option><option value="none">No GST</option></Select></Lab>
            <Lab label="Note"><Input value={f.desc} onChange={(e) => setF({ ...f, desc: e.target.value })} /></Lab>
          </div>
          <b className="mt-5 mb-2 block text-[13px]">Charges</b>
          <div className="space-y-2">{ls.map((l, i) => { const up = (k: keyof BL, v: string) => setLs(ls.map((x, j) => (j === i ? { ...x, [k]: v } : x)))
            return <div key={i} className="grid items-end gap-2 sm:grid-cols-[2fr_1.2fr_60px_90px_60px_auto]">
              <Pick noun="charge" placeholder="Charge…" value={l.charge_id} onChange={(v) => pickCharge(i, v)} opts={defs.rows.filter((d) => d.active).map((d) => ({ id: d.id, name: d.name }))} onAdd={(t) => setAddC({ row: i, text: t })} />
              <Select value={l.container_id} disabled={!f.jo} onChange={(e) => up('container_id', e.target.value)}><option value="">{f.jo ? 'All / no container' : 'Container (pick a job order)'}</option>{boxes.map((c) => <option key={c.id} value={c.id}>{c.container_no}</option>)}</Select>
              <Input aria-label="Qty" placeholder="Qty" value={l.qty} onChange={(e) => up('qty', e.target.value)} /><Input aria-label="Rate" placeholder="Rate" inputMode="decimal" value={l.rate} onChange={(e) => up('rate', e.target.value)} /><Input aria-label="GST %" placeholder="GST %" value={l.gst_rate} onChange={(e) => up('gst_rate', e.target.value)} />
              {ls.length > 1 ? <button className="text-[12px] text-mut hover:underline" onClick={() => setLs(ls.filter((_, j) => j !== i))}>Remove</button> : <span />}</div> })}</div>
          <div className="mt-2"><Button size="sm" variant="secondary" onClick={() => setLs([...ls, blankLine()])}>+ Add charge</Button></div>
          <div className="mt-4 space-y-0.5 text-right text-[13.5px]"><div>Before GST: {inr(sub)}</div><div>GST: {inr(gstAmt)}</div><div className="font-semibold">Total: {inr(sub + gstAmt)}</div></div>
        </Modal>
      )}
      {addV !== null && <AddZohoPartyModal table="cfs_vendors" initial={addV} onClose={() => setAddV(null)} onDone={(_id, n) => { setF((p) => ({ ...p, vendor: n })); vendors.reload(); setAddV(null) }} />}
      {addC && <AddChargeModal initial={addC.text} onClose={() => setAddC(null)} onDone={(d) => { const at = addC.row; setLs((p) => p.map((l, j) => (j === at ? { ...l, charge_id: d.id, charge_code: d.code, description: d.name, gst_rate: String(d.gst_rate), sac: d.sac } : l))); defs.reload(); setAddC(null) }} />}
    </>
  )
}

export { CfsInvoicePage } from './CfsInvoice'
