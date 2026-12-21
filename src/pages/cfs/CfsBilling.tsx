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
import { FxPdfButtons, useFedrexCompany } from '../../components/cfs/FxPdf'
import { fedrexBillDoc, fedrexNoteDoc, type FxNote } from '../../lib/cfs/fedrexDoc'
import { FxInvoiceReports } from './CfsInvoiceReports'
import { mergeSameItems } from '../../lib/cfs/mergeLines'
import { useBackState } from '../../lib/backState'

export interface Inv { id: string; partner_code: string; invoice_no: string; invoice_date: string; job_order_id: string | null; lot_id: string | null; customer_id: string | null; customer_name: string; customer_gstin: string | null; customer_address: string | null; place_of_supply: string | null; bl_no: string | null; sac: string; gst_mode: 'intra' | 'inter' | 'none'; subtotal: number; cgst: number; sgst: number; igst: number; total: number; irn: string | null; status: 'draft' | 'issued' | 'cancelled'; cancel_reason: string | null; remarks: string | null; paid_amount: number; paid_on: string | null; needs_refresh?: boolean; created_at: string; zoho_ref?: string | null; proforma_no?: string | null; round_off?: number | null; due_date?: string | null; deleted_at?: string | null; delete_reason?: string | null; deleted_invoice_no?: string | null }
export interface Note_ { id: string; kind: 'credit' | 'debit'; note_no: string; note_date: string; invoice_id: string | null; bill_id: string | null; partner_code: string | null; amount: number; gst: number; total?: number | null; reason: string; reason_code?: string | null; status: 'pending' | 'approved' | 'rejected'; decided_by_name: string | null; created_by_name: string | null; gst_mode?: 'intra' | 'inter' | 'none'; cgst?: number; sgst?: number; igst?: number; party_name?: string | null; party_gstin?: string | null; party_address?: string | null; party_state?: string | null; place_of_supply?: string | null; remarks?: string | null }
const noteTotal = (n: Note_) => (n.total && n.total > 0 ? n.total : n.amount + n.gst)
interface Bill { id: string; bill_no: string; bill_date: string; vendor_name: string; vendor_id: string | null; job_order_id: string | null; partner_code: string | null; description: string | null; subtotal: number; gst: number; total: number; paid_amount: number; paid_on: string | null; due_date: string | null; gst_mode?: 'intra' | 'inter' | 'none'; cgst?: number; sgst?: number; igst?: number; status?: 'entered' | 'approved' | 'rejected'; reject_reason?: string | null; decided_by_name?: string | null; tds_section?: string | null; tds_rate?: number | null; tds_amount?: number | null; net_payable?: number | null; created_by_name?: string | null }

const bucket = (d: number) => (d <= 30 ? 0 : d <= 60 ? 1 : d <= 90 ? 2 : 3)
const BUCKETS = ['0-30', '31-60', '61-90', '90+']

// =============================================================== list page: invoices, notes, ageing, margin
export function CfsInvoicesPage() {
  const nav = useNavigate(); const can = useCan(); const tenant = useCfsTenant(); const me = useAuthStore((s) => s.profile?.name ?? null)
  const y = useYard()
  const allInvs = useRows<Inv>('cfs_invoices', { order: 'invoice_date', limit: 5000 })
  // 2440: a draft an Admin deleted stays in the table, hidden here; Admin sees it under Deleted drafts
  const invs = { ...allInvs, rows: allInvs.rows.filter((i) => !i.deleted_at) }
  const deleted = allInvs.rows.filter((i) => i.deleted_at)
  const notes = useRows<Note_>('cfs_notes', { order: 'created_at', limit: 5000 })
  const bills = useRows<Bill>('cfs_bills', { limit: 5000 })
  // Ameya (19 Dec): the open tab stays in the address, so a reload keeps it (?sub= when shown inside a merged page's own ?tab=)
  const [tab, setTab] = useUrlParam<'inv' | 'notes' | 'reports' | 'age' | 'margin' | 'deleted'>(useInTab() ? 'sub' : 'tab', 'inv', (v) => ['notes', 'reports', 'age', 'margin', 'deleted'].includes(v))
  const [err, setErr] = useState<string | null>(null)
  const [noteOpen, setNoteOpen] = useState(false)
  const approved = (id: string) => notes.rows.filter((n) => n.invoice_id === id && n.status === 'approved').reduce((s, n) => s + (n.kind === 'credit' ? noteTotal(n) : -noteTotal(n)), 0)
  const due = (i: Inv) => i.status !== 'issued' ? 0 : i.total - i.paid_amount - approved(i.id)
  const live = invs.rows.filter((i) => i.status === 'issued')
  const showMargin = can('cfs.margin.view')
  const admin = useIsAdminView()
  const inTab = useInTab()
  const [onlyNoZoho, setOnlyNoZoho] = useBackState('cfs-billing.onlyNoZoho', false)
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

  const fx = useFedrexCompany()
  const noteDoc = async (n: Note_) => {
    const { data } = await supabase.from('cfs_note_lines').select('*').eq('note_id', n.id).order('sr')
    const inv = invs.rows.find((i) => i.id === n.invoice_id)
    const lines = (data as { description: string; sac: string | null; uom: string; qty: number; rate: number; amount: number; gst_rate: number; cgst: number; sgst: number; igst: number }[] | null)?.length
      ? (data as never[]) : [{ description: n.reason, sac: '996711', qty: 1, rate: n.amount, amount: n.amount, gst_rate: n.amount ? Math.round((n.gst / n.amount) * 100) : 0 }]
    const fn: FxNote = { kind: n.kind, note_no: n.note_no, note_date: n.note_date, status: n.status, reason: n.reason, party_name: n.party_name ?? inv?.customer_name ?? null, party_gstin: n.party_gstin ?? inv?.customer_gstin ?? null,
      party_address: n.party_address ?? inv?.customer_address ?? null, party_state: n.party_state ?? null, place_of_supply: n.place_of_supply ?? inv?.place_of_supply ?? null, gst_mode: n.gst_mode ?? inv?.gst_mode ?? 'intra',
      amount: n.amount, cgst: n.cgst ?? (inv?.gst_mode === 'intra' ? n.gst / 2 : 0), sgst: n.sgst ?? (inv?.gst_mode === 'intra' ? n.gst / 2 : 0), igst: n.igst ?? (inv?.gst_mode === 'inter' ? n.gst : 0), total: noteTotal(n), remarks: n.remarks ?? null }
    const j = y.list.find((x) => x.id === inv?.job_order_id)
    return fedrexNoteDoc(fn, lines, inv ? { ...(inv as unknown as Record<string, unknown>), invoice_no: inv.invoice_no, invoice_date: inv.invoice_date, jo_no: j?.jo_no ?? null, jo_type: j?.jo_type ?? null } : null, fx.co, fx.partner(n.partner_code ?? inv?.partner_code))
  }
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
      <PageHeader title="Sales invoices" subtitle="Numbers are typed per CFS. An issued invoice is frozen." actions={<>{can('cfs.notes.use') && <Button variant="secondary" onClick={() => setNoteOpen(true)}>+ Credit or debit note</Button>}{can('cfs.invoices.use') && <Button onClick={() => nav('/cfs/invoices/new')}>+ New invoice</Button>}</>} />
      {!inTab && <FxHeroFigures>{[
        <Stat key="m" label="Issued this month" value={invs.loading ? undefined : thisMonth.length} note={admin && !invs.loading ? `₹ ${inr(thisMonth.reduce((s2, i) => s2 + i.total, 0))}` : 'Tax invoices'} onClick={() => { setOnlyNoZoho(false); setTab('inv') }} />,
        <Stat key="u" label="Waiting for payment" value={invs.loading ? undefined : unpaid.length} tone={unpaid.length ? 'warn' : undefined} note={admin && !invs.loading ? `₹ ${inr(unpaid.reduce((s2, i) => s2 + due(i), 0))} due` : 'Issued, not fully paid'} onClick={() => setTab('age')} />,
        <Stat key="z" label="Not in Zoho yet" value={invs.loading ? undefined : noZoho.length} tone={noZoho.length ? 'accent' : undefined} note={noZoho.length ? 'Issued, no Zoho entry' : 'All booked in Zoho'} onClick={() => { setOnlyNoZoho(true); setTab('inv') }} />,
        <Stat key="n" label="Notes to approve" value={notes.loading ? undefined : notes.rows.filter((n) => n.status === 'pending').length} note="Credit and debit notes" onClick={() => setTab('notes')} />,
      ]}</FxHeroFigures>}
      <ErrorLine msg={err ?? invs.error} />
      {noZoho.length > 0 && !inTab && <div className="mb-4 max-w-[720px]"><NotInZohoCard limit={3} onShowAll={() => { setOnlyNoZoho(true); setTab('inv') }} /></div>}
      <Pills value={tab} onChange={setTab} items={[{ key: 'inv', label: 'Invoices', n: invs.rows.length }, { key: 'notes', label: 'Credit and debit notes', n: notes.rows.length }, { key: 'reports', label: 'Reports' }, { key: 'age', label: 'Outstanding and payable' }, ...(showMargin ? [{ key: 'margin' as const, label: 'Margin (Admin)' }] : []), ...(admin && deleted.length ? [{ key: 'deleted' as const, label: 'Deleted drafts', n: deleted.length }] : [])]} />
      {tab === 'inv' && (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[13px] text-mut"><span>Last number: {['MSWC', 'DRT'].map((c) => `${c} ${lastNo(c) ?? 'none yet'}`).join(' · ')}</span>
            <ExportBar name="sales-invoices" headers={['Invoice', 'Date', 'CFS', 'Customer', 'Taxable', 'GST', 'Total', 'Paid', 'Due', 'Status']} rows={invs.rows.map((i) => [i.invoice_no, i.invoice_date, i.partner_code, i.customer_name, i.subtotal, i.cgst + i.sgst + i.igst, i.total, i.paid_amount, due(i), i.status])} /></div>
          {onlyNoZoho && <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px] text-mut">Showing the {noZoho.length} issued invoices not in Zoho yet.<button type="button" className="font-semibold text-accent hover:underline" onClick={() => setOnlyNoZoho(false)}>Show all</button></div>}
          <Table head={['Invoice', 'Date', 'CFS', 'Customer', 'Total', 'Due', 'Status', '']} loading={invs.loading} empty={onlyNoZoho ? 'Every issued invoice is in Zoho.' : 'No invoices yet.'}>
            {shown.map((i) => <Tr key={i.id} onClick={() => nav(`/cfs/invoices/${i.id}`)}><Td bold>{i.invoice_no}</Td><Td>{fmtDate(i.invoice_date)}</Td><Td>{i.partner_code}</Td><Td>{i.customer_name}</Td><Td right>{inr(i.total)}</Td><Td right>{inr(due(i))}</Td><Td><Chip tone={i.status === 'cancelled' ? 'red' : i.status === 'draft' ? 'gray' : due(i) <= 0.5 ? 'green' : 'amber'}>{i.status === 'cancelled' ? 'Cancelled' : i.status === 'draft' ? 'Proforma' : due(i) <= 0.5 ? 'Paid' : i.paid_amount > 0 ? 'Part paid' : 'Due'}</Chip></Td><Td>{i.status === 'draft' && i.proforma_no ? <span className="text-[12px] text-mut">{i.proforma_no}</span> : null}</Td></Tr>)}
          </Table>
        </>
      )}
      {tab === 'notes' && (
        <Table head={['Note', 'Date', 'Against', 'Total', 'Reason', 'Status', '', '']} empty="No notes.">
          {notes.rows.map((n) => <Tr key={n.id}><Td bold>{n.kind === 'credit' ? 'CN' : 'DN'} {n.note_no}</Td><Td>{fmtDate(n.note_date)}</Td><Td>{invs.rows.find((i) => i.id === n.invoice_id)?.invoice_no ?? bills.rows.find((b) => b.id === n.bill_id)?.bill_no ?? ''}</Td><Td right>{inr(noteTotal(n))}</Td><Td>{n.reason}</Td>
            <Td><Chip tone={n.status === 'approved' ? 'green' : n.status === 'rejected' ? 'red' : 'amber'}>{n.status}</Chip></Td>
            <Td>{n.status === 'pending' && can('cfs.approvals.use') && <div className="flex gap-1"><Button size="sm" onClick={() => decide(n, 'approved')}>Approve</Button><Button size="sm" variant="secondary" onClick={() => decide(n, 'rejected')}>Reject</Button></div>}</Td>
            <Td><FxPdfButtons compact name={n.note_no} make={() => noteDoc(n)} /></Td></Tr>)}
        </Table>
      )}
      {tab === 'reports' && <FxInvoiceReports invs={invs.rows} notes={notes.rows} />}
      {tab === 'deleted' && admin && (
        <Table head={['Number', 'CFS', 'Customer', 'Total', 'Deleted because', '']} empty="No deleted drafts.">
          {deleted.map((i) => <Tr key={i.id} onClick={() => nav(`/cfs/invoices/${i.id}`)}><Td bold>{i.deleted_invoice_no ?? i.invoice_no}</Td><Td>{i.partner_code}</Td><Td>{i.customer_name}</Td><Td right>{inr(i.total)}</Td><Td>{i.delete_reason}</Td><Td><span className="text-[12.5px] font-semibold text-accent">Open to restore</span></Td></Tr>)}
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
      {noteOpen && <NoteModal tenant={tenant!} me={me} invs={invs.rows} bills={can('cfs.bills.view') ? bills.rows : undefined} onClose={() => setNoteOpen(false)} onDone={() => { setNoteOpen(false); notes.reload() }} />}
    </>
  )
}

const NOTE_REASONS: [string, string][] = [['rate', 'Rate difference'], ['storage_days', 'Storage days changed'], ['wrong_party', 'Wrong party billed'], ['not_given', 'Service not given'], ['duplicate', 'Charge billed twice'], ['discount', 'Discount agreed'], ['extra_days', 'Extra days after planned delivery'], ['other', 'Other']]

/** Credit or debit note the RKS way: against an issued invoice (or a purchase bill), with charge lines (GST rate from the charge master), a reason from the list
 *  and a credit cap at the invoice total (checked again by the server). Still needs approval before it counts (Fedrex rule). */
function NoteModal({ invs, bills, onClose, onDone }: { tenant: string; me: string | null; invs: Inv[]; bills?: Bill[]; onClose: () => void; onDone: () => void }) {
  const cfgPat = useRows<{ key: string; value: string | null }>('cfs_config')
  const defs = useRows<{ id: string; code: string; name: string; sac: string; gst_rate: number; active: boolean }>('cfs_charges', { order: 'sort', asc: true })
  const prior = useRows<Note_>('cfs_notes', { limit: 5000 })
  const [kind, setKind] = useState<'credit' | 'debit'>('credit'); const [against, setAgainst] = useState<'invoice' | 'bill'>('invoice'); const [inv, setInv] = useState(''); const [bill, setBill] = useState('')
  const [no, setNo] = useState(''); const [date, setDate] = useState(todayIso()); const [code, setCode] = useState('rate'); const [reason, setReason] = useState(''); const [remarks, setRemarks] = useState('')
  const [ls, setLs] = useState<{ code: string; description: string; qty: string; rate: string }[]>([{ code: '', description: '', qty: '1', rate: '' }])
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  const i = invs.find((x) => x.id === inv); const b = bills?.find((x) => x.id === bill)
  const mode = (against === 'invoice' ? i?.gst_mode : b?.gst_mode) ?? 'intra'
  const pc = (against === 'invoice' ? i?.partner_code : b?.partner_code) ?? ''
  const pattern = cfgPat.rows.find((r) => r.key === `${kind === 'credit' ? 'cn' : 'dn'}_pattern_${pc.toLowerCase()}`)?.value ?? ''
  const rateOf = (c: string) => (mode === 'none' ? 0 : Number(defs.rows.find((d) => d.code === c)?.gst_rate ?? 18))
  const sub = ls.reduce((t, l) => t + Number(l.qty || 0) * Number(l.rate || 0), 0)
  const tax = ls.reduce((t, l) => t + Math.round(Number(l.qty || 0) * Number(l.rate || 0) * rateOf(l.code)) / 100, 0)
  const credited = i ? prior.rows.filter((n) => n.invoice_id === i.id && n.kind === 'credit' && n.status !== 'rejected').reduce((t, n) => t + noteTotal(n), 0) : 0
  const room = i ? i.total - credited : null
  const save = async () => {
    setErr(null)
    if (against === 'invoice' && !i) { setErr('Pick the invoice.'); return }
    if (against === 'bill' && !b) { setErr('Pick the purchase bill.'); return }
    if (!no.trim()) { setErr('Type the note number.'); return }
    if (ls.some((l) => !l.description.trim() || !(Number(l.qty) > 0) || !(Number(l.rate) > 0))) { setErr('Every line needs a charge, a quantity and a rate.'); return }
    const label = NOTE_REASONS.find(([k]) => k === code)?.[1] ?? 'Other'
    const why = code === 'other' ? reason.trim() : [label, reason.trim()].filter(Boolean).join(': ')
    if (!why) { setErr('Type the reason.'); return }
    if (kind === 'credit' && room != null && sub + tax > room + 0.5) { setErr(`Credit notes on ${i!.invoice_no} can come to ₹ ${inr(room)} more at most (the invoice total).`); return }
    setBusy(true)
    const { error } = await supabase.rpc('cfs_save_note', {
      p_note: { kind, note_no: no.trim(), note_date: date, invoice_id: against === 'invoice' ? i!.id : null, bill_id: against === 'bill' ? b!.id : null, reason: why, reason_code: code, remarks: remarks.trim() || null },
      p_lines: mergeSameItems(ls).map((l) => ({ charge_code: l.code || null, description: l.description.trim(), qty: Number(l.qty), rate: Number(l.rate) })),
    })
    setBusy(false)
    if (error) setErr(error.message.includes('duplicate') ? 'That note number is already used.' : error.message); else { toast('Note sent for approval'); onDone() }
  }
  return (
    <Modal open onClose={onClose} title="Credit or debit note" subtitle="Lines from the charge master, GST as on the invoice. A note needs approval before it counts. Notes are never deleted."
      footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : 'Send for approval'}</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Lab label="Kind"><Select value={kind} onChange={(e) => setKind(e.target.value as 'credit' | 'debit')}><option value="credit">Credit note (customer owes less)</option><option value="debit">Debit note (customer owes more)</option></Select></Lab>
        {bills && <Lab label="Against"><Select value={against} onChange={(e) => setAgainst(e.target.value as 'invoice' | 'bill')}><option value="invoice">A sales invoice</option><option value="bill">A purchase bill</option></Select></Lab>}
        {against === 'invoice'
          ? <Lab label="Invoice (issued)"><Pick noun="invoice" none="Choose…" value={inv} onChange={setInv} opts={invs.filter((x) => x.status === 'issued').map((x) => ({ id: x.id, name: x.invoice_no, sub: x.customer_name }))} /></Lab>
          : <Lab label="Purchase bill"><Pick noun="bill" none="Choose…" value={bill} onChange={setBill} opts={(bills ?? []).map((x) => ({ id: x.id, name: x.bill_no, sub: x.vendor_name }))} /></Lab>}
        <Lab label="Note number (typed)"><Input value={no} onChange={(e) => setNo(e.target.value)} placeholder={pattern || 'FED/CN/MSW26-27/0001'} /></Lab>
        <Lab label="Note date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Lab>
        <Lab label="Reason"><Select value={code} onChange={(e) => setCode(e.target.value)}>{NOTE_REASONS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Lab>
        <Lab label={code === 'other' ? 'Reason (required)' : 'Detail (prints with the reason)'} wide><Area rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Lab>
      </div>
      {i && kind === 'credit' && <p className="mt-2 text-[12.5px] text-mut">Invoice total ₹ {inr(i.total)}{credited ? `, ₹ ${inr(credited)} already credited` : ''}. This note can be up to ₹ {inr(Math.max(0, room ?? 0))}.</p>}
      <b className="mt-5 mb-2 block text-[13px]">Lines</b>
      <div className="space-y-2">{ls.map((l, k) => { const up = (f: string, v: string) => setLs(ls.map((x, j) => (j === k ? { ...x, [f]: v } : x)))
        return <div key={k} className="grid items-end gap-2 sm:grid-cols-[1.4fr_1.6fr_60px_100px_auto]">
          <Pick noun="charge" placeholder="Charge…" value={l.code} onChange={(v) => { const d = defs.rows.find((x) => x.code === v); setLs(ls.map((x, j) => (j === k ? { ...x, code: v, description: d?.name ?? x.description } : x))) }} opts={defs.rows.filter((d) => d.active).map((d) => ({ id: d.code, name: d.name }))} />
          <Input placeholder="Description (prints)" value={l.description} onChange={(e) => up('description', e.target.value)} />
          <Input aria-label="Qty" placeholder="Qty" value={l.qty} onChange={(e) => up('qty', e.target.value)} />
          <Input aria-label="Rate" placeholder="Rate" inputMode="decimal" value={l.rate} onChange={(e) => up('rate', e.target.value)} />
          {ls.length > 1 ? <button type="button" className="text-[12px] text-mut hover:underline" onClick={() => setLs(ls.filter((_, j) => j !== k))}>Remove</button> : <span />}</div> })}</div>
      <div className="mt-2"><Button size="sm" variant="secondary" onClick={() => setLs([...ls, { code: '', description: '', qty: '1', rate: '' }])}>+ Add line</Button></div>
      <Lab label="Remarks (optional, prints under the lines)" wide><Input value={remarks} onChange={(e) => setRemarks(e.target.value)} /></Lab>
      <div className="mt-4 space-y-0.5 text-right text-[13.5px]"><div>Before GST: {inr(sub)}</div><div>GST: {inr(tax)}</div><div className="font-semibold">Note total: {inr(sub + tax)}</div></div>
    </Modal>
  )
}

// =============================================================== purchase bills
export function CfsBillsPage() {
  const tenant = useCfsTenant(); const can = useCan(); const me = useAuthStore((s) => s.profile?.name ?? null)
  const bills = useRows<Bill>('cfs_bills', { order: 'bill_date', limit: 5000 })
  const vendors = useRows<{ id: string; name: string; gstin: string | null; state: string | null; address?: string | null; tds_pct: number | null; tds_section: string | null; bank_name?: string | null; bank_account?: string | null; bank_ifsc?: string | null }>('cfs_vendors', { order: 'name', asc: true, limit: 2000 })
  const fx = useFedrexCompany()
  const [payB, setPayB] = useState<Bill | null>(null)
  const y = useYard()
  const [open, setOpen] = useState(false); const [err, setErr] = useState<string | null>(null)
  // 20 Dec: "+ Add new" from the vendor and charge pickers
  const [addV, setAddV] = useState<string | null>(null); const [addC, setAddC] = useState<{ row: number; text: string } | null>(null)
  const defs = useRows<{ id: string; code: string; name: string; sac: string; gst_rate: number; active: boolean }>('cfs_charges', { order: 'sort', asc: true })
  interface BL { charge_id: string; charge_code: string; description: string; container_id: string; qty: string; rate: string; gst_rate: string; sac: string }
  const blankLine = (): BL => ({ charge_id: '', charge_code: '', description: '', container_id: '', qty: '1', rate: '', gst_rate: '18', sac: '996711' })
  const [f, setF] = useState({ bill_no: '', bill_date: todayIso(), vendor: '', jo: '', desc: '', gst_mode: 'intra', tds_rate: '', tds_section: '', due_date: '' })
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
      p_bill: { bill_no: f.bill_no.trim(), bill_date: f.bill_date, due_date: f.due_date || null, vendor_id: v?.id ?? null, vendor_name: f.vendor.trim(), job_order_id: j?.id ?? null, description: f.desc || null, gst_mode: f.gst_mode, tds_rate: f.tds_rate === '' ? null : Number(f.tds_rate), tds_section: f.tds_section || null, created_by_name: me },
      p_lines: ls.map((l) => ({ charge_id: l.charge_id || null, charge_code: l.charge_code || null, description: l.description, container_id: l.container_id || null, container_no: boxes.find((c) => c.id === l.container_id)?.container_no ?? null, sac: l.sac, qty: Number(l.qty || 1), rate: Number(l.rate), gst_rate: Number(l.gst_rate || 0) })),
    })
    if (error) { setErr(error.message.includes('duplicate') ? 'That vendor already has a bill with this number.' : error.message); return }
    toast('Bill saved. It waits for approval before payment.'); setOpen(false); setErr(null); setF({ ...f, bill_no: '', desc: '' }); setLs([blankLine()]); bills.reload()
  }
  const decideBill = async (b: Bill, d: 'approve' | 'reject') => {
    const why = d === 'reject' ? await askText('Reason for rejecting this bill') : null
    if (d === 'reject' && !why) return
    const { error } = await supabase.rpc('cfs_decide_bill', { p_id: b.id, p_decision: d, p_reason: why })
    if (error) setErr(error.message); else { toast(d === 'approve' ? 'Bill approved' : 'Bill rejected'); bills.reload() }
  }
  const net = (b: Bill) => (b.net_payable != null && b.net_payable > 0 ? b.net_payable : b.total)
  const stOf = (b: Bill) => b.status === 'rejected' ? 'Rejected' : b.status === 'entered' ? 'To approve' : b.paid_amount >= net(b) - 0.5 ? 'Paid' : b.paid_amount > 0 ? 'Part paid' : 'Approved'
  const billDoc = async (b: Bill) => {
    const { data } = await supabase.from('cfs_bill_lines').select('*').eq('bill_id', b.id).order('sr')
    const v = vendors.rows.find((x) => x.id === b.vendor_id) ?? null
    const j = y.list.find((x) => x.id === b.job_order_id)
    const lines = (data as never[] | null)?.length ? (data as never[]) : [{ description: b.description ?? 'Bill', sac: '', qty: 1, rate: b.subtotal, amount: b.subtotal, gst_rate: b.subtotal ? Math.round((b.gst / b.subtotal) * 100) : 0 }]
    return fedrexBillDoc({ ...b, gst_mode: b.gst_mode ?? 'intra', cgst: b.cgst ?? 0, sgst: b.sgst ?? 0, igst: b.igst ?? 0 }, lines, v, j ? { jo_no: j.jo_no, bl_no: j.bl_no, igm_no: j.igm_no, vessel: j.vessel, consignee_name: j.consignee, cha_name: j.cha } : null, fx.co, fx.partner(b.partner_code))
  }
  return (
    <>
      <PageHeader title="Purchase bills" subtitle="Vendor bills (RKS purchase invoices): entered, approved, then paid. TDS comes from the vendor." actions={<>{<ExportBar name="purchase-bills" headers={['Bill', 'Date', 'Vendor', 'Job order', 'Total', 'TDS', 'Net payable', 'Paid', 'Status']} rows={bills.rows.map((b) => [b.bill_no, b.bill_date, b.vendor_name, y.list.find((j) => j.id === b.job_order_id)?.jo_no ?? '', b.total, b.tds_amount ?? 0, net(b), b.paid_amount, stOf(b)])} />}{can('cfs.bills.use') && <Button onClick={() => setOpen(true)}>+ New bill</Button>}</>} />
      <ErrorLine msg={err ?? bills.error} />
      <Table head={['Bill', 'Date', 'Vendor', 'Job order', 'Total', 'TDS', 'To pay', 'Status', '', '']} loading={bills.loading} empty="No bills yet.">
        {bills.rows.map((b) => { const st = stOf(b); const left = net(b) - b.paid_amount
          return <Tr key={b.id}><Td bold>{b.bill_no}</Td><Td>{fmtDate(b.bill_date)}</Td><Td>{b.vendor_name}</Td><Td>{y.list.find((j) => j.id === b.job_order_id)?.jo_no ?? ''}</Td><Td right>{inr(b.total)}</Td><Td right>{b.tds_amount ? inr(b.tds_amount) : ''}</Td><Td right>{st === 'Rejected' ? '' : inr(left)}</Td>
            <Td><Chip tone={st === 'Paid' ? 'green' : st === 'Rejected' ? 'red' : st === 'To approve' ? 'amber' : 'blue'}>{st}</Chip>{b.status === 'rejected' && b.reject_reason ? <div className="text-[12px] text-mut">{b.reject_reason}</div> : null}</Td>
            <Td>{b.status === 'entered' && can('cfs.approvals.use') && <div className="flex gap-1"><Button size="sm" onClick={() => void decideBill(b, 'approve')}>Approve</Button><Button size="sm" variant="secondary" onClick={() => void decideBill(b, 'reject')}>Reject</Button></div>}
              {(b.status ?? 'approved') === 'approved' && left > 0.5 && can('cfs.bills.use') && <Button size="sm" variant="secondary" onClick={() => setPayB(b)}>Record payment</Button>}</Td>
            <Td><FxPdfButtons compact name={`Purchase-${b.bill_no}`} make={() => billDoc(b)} /></Td></Tr> })}
      </Table>
      {open && (
        <Modal open onClose={() => setOpen(false)} title="New purchase bill" footer={<div className="flex gap-2"><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={save}>Save</Button></div>}>
          <ErrorLine msg={err} />
          <div className="grid gap-4 sm:grid-cols-2">
            <MasterPick label="Vendor" noun="vendor" value={f.vendor} opts={vendors.rows.map((v) => ({ id: v.id, name: v.name }))} onPick={(id, n) => { const v = vendors.rows.find((x) => x.id === id); setF({ ...f, vendor: n, tds_rate: v?.tds_pct != null ? String(v.tds_pct) : '', tds_section: v?.tds_section ?? '' }) }} onAdd={(t) => setAddV(t)} />
            <Lab label="Vendor's bill number"><Input value={f.bill_no} onChange={(e) => setF({ ...f, bill_no: e.target.value })} /></Lab>
            <Lab label="Vendor's bill date"><Input type="date" value={f.bill_date} onChange={(e) => setF({ ...f, bill_date: e.target.value })} /></Lab>
            <Lab label="Job order (for margin)"><Pick noun="job order" none="Not linked" value={f.jo} onChange={(v) => { setF({ ...f, jo: v }); setLs(ls.map((l) => ({ ...l, container_id: '' }))) }} opts={y.list.map((j) => ({ id: j.id, name: j.jo_no, sub: j.customer_name }))} /></Lab>
            <Lab label="GST"><Select value={f.gst_mode} onChange={(e) => setF({ ...f, gst_mode: e.target.value })}><option value="intra">CGST + SGST</option><option value="inter">IGST</option><option value="none">No GST</option></Select></Lab>
            <Lab label="Due date"><Input type="date" value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></Lab>
            <Lab label="TDS section"><Input value={f.tds_section} onChange={(e) => setF({ ...f, tds_section: e.target.value })} placeholder="194C" /></Lab>
            <Lab label="TDS % (from the vendor)"><Input inputMode="decimal" value={f.tds_rate} onChange={(e) => setF({ ...f, tds_rate: e.target.value })} placeholder="0" /></Lab>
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
          <div className="mt-4 space-y-0.5 text-right text-[13.5px]"><div>Before GST: {inr(sub)}</div><div>GST: {inr(gstAmt)}</div><div className="font-semibold">Total: {inr(sub + gstAmt)}</div>{Number(f.tds_rate) > 0 && <><div>TDS {f.tds_section} {f.tds_rate}%: {inr(Math.round((sub * Number(f.tds_rate)) / 100))}</div><div className="font-semibold">Net payable: {inr(sub + gstAmt - Math.round((sub * Number(f.tds_rate)) / 100))}</div></>}</div>
        </Modal>
      )}
      {payB && <BillPayModal bill={payB} due={net(payB) - payB.paid_amount} tenant={tenant!} me={me} onClose={() => setPayB(null)} onDone={() => { setPayB(null); bills.reload() }} />}
      {addV !== null && <AddZohoPartyModal table="cfs_vendors" initial={addV} onClose={() => setAddV(null)} onDone={(_id, n) => { setF((p) => ({ ...p, vendor: n })); vendors.reload(); setAddV(null) }} />}
      {addC && <AddChargeModal initial={addC.text} onClose={() => setAddC(null)} onDone={(d) => { const at = addC.row; setLs((p) => p.map((l, j) => (j === at ? { ...l, charge_id: d.id, charge_code: d.code, description: d.name, gst_rate: String(d.gst_rate), sac: d.sac } : l))); defs.reload(); setAddC(null) }} />}
    </>
  )
}

const PAY_MODES = ['NEFT/RTGS', 'IMPS', 'UPI', 'Cheque', 'DD', 'Cash', 'Other']
/** Payment against an approved bill (RKS purchase payments): kept one by one; a wrong one is voided with a reason, never deleted. */
function BillPayModal({ bill, due, tenant, me, onClose, onDone }: { bill: Bill; due: number; tenant: string; me: string | null; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ paid_on: todayIso(), mode: 'NEFT/RTGS', reference: '', amount: due.toFixed(2), note: '' })
  const [err, setErr] = useState<string | null>(null)
  const go = async () => {
    const amt = Number(f.amount) || 0
    if (amt <= 0) { setErr('Type the amount paid.'); return }
    if (amt > due + 0.5) { setErr(`That is more than the ₹ ${inr(due)} left to pay on this bill.`); return }
    if (!f.reference.trim() && f.mode !== 'Cash') { setErr('Type the UTR or cheque number.'); return }
    const { error } = await supabase.from('cfs_bill_payments').insert({ tenant_id: tenant, bill_id: bill.id, paid_on: f.paid_on, mode: f.mode, reference: f.reference.trim() || null, amount: amt, note: f.note.trim() || null, created_by_name: me })
    if (error) setErr(error.message); else { toast('Payment recorded'); onDone() }
  }
  return (
    <Modal open onClose={onClose} title={`Payment to ${bill.vendor_name}`} subtitle={`Bill ${bill.bill_no}: ₹ ${inr(due)} left to pay after TDS.`} footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void go()}>Save payment</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Lab label="Paid on"><Input type="date" value={f.paid_on} onChange={(e) => setF({ ...f, paid_on: e.target.value })} /></Lab>
        <Lab label="Mode"><Select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>{PAY_MODES.map((m) => <option key={m}>{m}</option>)}</Select></Lab>
        <Lab label="Amount (₹)"><Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Lab>
        <Lab label="UTR / cheque number"><Input className="font-mono" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value.toUpperCase() })} /></Lab>
        <Lab label="Note" wide><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Lab>
      </div>
    </Modal>
  )
}

export { CfsInvoicePage } from './CfsInvoice'
