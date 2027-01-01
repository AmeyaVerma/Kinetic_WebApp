import { useSeesProfit } from '../../lib/cfs/profitView'
import { stopAtBadDate } from '../../lib/badDate'
import { useProformaStates } from '../../lib/cfs/proformaApproval'
import { useLinkGaps } from '../../lib/cfs/billSales'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { PageHeader } from '../../components/ui/PageHeader'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { toast } from '../../components/ui/Toast'
import { useYard } from '../../lib/cfs/yard'
import { useCfsTenant, useCfsUi, useConfig, useRows, daysBetween, fmtDate, inr, todayIso } from '../../lib/cfs/core'
import { Area, Card, Chip, ErrorLine, ExportBar, Input, Lab, Note, Pills, Select, Table, Td, Tr, useCan } from '../../components/cfs/ui'
import { Pick } from '../../components/cfs/Pickers'
import { profitTone } from '../../lib/profitTone'
import { useUrlParam } from '../../lib/useUrlState'
import { useInTab } from '../../components/ui/inTab'
import { Stat } from '../../components/ops/ui'
import { FxHeroFigures } from '../../components/cfs/FxCards'
import { TdsPendingCard } from '../../components/cfs/FxTds'
import { NotInZohoCard } from '../../components/cfs/NotInZoho'
import { otherTotal, useOtherBilling } from '../../lib/cfs/otherBilling'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { FxPdfButtons, useFedrexCompany } from '../../components/cfs/FxPdf'
import { fedrexNoteDoc, type FxNote } from '../../lib/cfs/fedrexDoc'
import { FxInvoiceReports, type View as ReportView } from './CfsInvoiceReports'
import { mergeSameItems } from '../../lib/cfs/mergeLines'
import { useBackState } from '../../lib/backState'
import { ageBucket, billCounts, billDue, creditByInvoice, invoiceDue, noteTotal, SMALL, toReceive } from '../../lib/cfs/money'
import { nextNumber, seriesKey } from '../../lib/cfs/numbers'
import { FxPaidSidebar, PAID_GREEN } from '../../components/cfs/FxPaidSidebar'
import type { Bill } from './CfsBills'
import { AdvancesTab } from './CfsAdvances'

export interface Inv { id: string; partner_code: string; invoice_no: string; invoice_date: string; job_order_id: string | null; lot_id: string | null; customer_id: string | null; customer_name: string; customer_gstin: string | null; customer_address: string | null; place_of_supply: string | null; bl_no: string | null; sac: string; gst_mode: 'intra' | 'inter' | 'none'; subtotal: number; cgst: number; sgst: number; igst: number; total: number; irn: string | null; status: 'draft' | 'issued' | 'cancelled'; cancel_reason: string | null; remarks: string | null; paid_amount: number; paid_on: string | null; needs_refresh?: boolean; created_at: string; zoho_ref?: string | null; proforma_no?: string | null; approved_at?: string | null; approve_note?: string | null; round_off?: number | null; due_date?: string | null; deleted_at?: string | null; delete_reason?: string | null; deleted_invoice_no?: string | null }
export interface Note_ { id: string; kind: 'credit' | 'debit'; note_no: string; note_date: string; invoice_id: string | null; bill_id: string | null; partner_code: string | null; amount: number; gst: number; total?: number | null; reason: string; reason_code?: string | null; status: 'pending' | 'approved' | 'rejected'; decided_by_name: string | null; created_by_name: string | null; gst_mode?: 'intra' | 'inter' | 'none'; cgst?: number; sgst?: number; igst?: number; party_name?: string | null; party_gstin?: string | null; party_address?: string | null; party_state?: string | null; place_of_supply?: string | null; remarks?: string | null }

const BUCKETS = ['0-30', '31-60', '61-90', '90+']

// =============================================================== list page: invoices, notes, ageing, margin
export function CfsInvoicesPage() {
  const nav = useNavigate(); const can = useCan(); const tenant = useCfsTenant(); const me = useAuthStore((s) => s.profile?.name ?? null)
  const y = useYard(); const cfg = useConfig()
  const allInvs = useRows<Inv>('cfs_invoices', { order: 'invoice_date', limit: 5000 })
  // 2440: a draft an Admin deleted stays in the table, hidden here; Admin sees it under Deleted drafts
  // the CFS picked on top holds here too, for every list, figure and Excel; a note or bill without a CFS shows under each
  const { cfs } = useCfsUi(); const mine = (p: string | null | undefined) => cfs === 'all' || !p || p === cfs
  const invs = useMemo(() => ({ ...allInvs, rows: allInvs.rows.filter((i) => !i.deleted_at && mine(i.partner_code)) }), [allInvs.rows, allInvs.loading, cfs]) // eslint-disable-line react-hooks/exhaustive-deps
  const deleted = allInvs.rows.filter((i) => i.deleted_at && mine(i.partner_code))
  const allNotes = useRows<Note_>('cfs_notes', { order: 'created_at', limit: 5000 })
  const allBills = useRows<Bill>('cfs_bills', { limit: 5000 })
  const bills = useMemo(() => ({ ...allBills, rows: allBills.rows.filter((b) => mine(b.partner_code)) }), [allBills.rows, allBills.loading, cfs]) // eslint-disable-line react-hooks/exhaustive-deps
  const notes = useMemo(() => ({ ...allNotes, rows: allNotes.rows.filter((n) => mine(n.partner_code ?? allInvs.rows.find((i) => i.id === n.invoice_id)?.partner_code ?? allBills.rows.find((b) => b.id === n.bill_id)?.partner_code)) }), [allNotes.rows, allNotes.loading, allInvs.rows, allBills.rows, cfs]) // eslint-disable-line react-hooks/exhaustive-deps
  // Ameya (19 Dec): the open tab stays in the address, so a reload keeps it (?sub= when shown inside a merged page's own ?tab=)
  const [tab, setTab] = useUrlParam<'inv' | 'advances' | 'notes' | 'reports' | 'age' | 'margin' | 'deleted'>(useInTab() ? 'sub' : 'tab', 'inv', (v) => ['advances', 'notes', 'reports', 'age', 'margin', 'deleted'].includes(v))
  const [err, setErr] = useState<string | null>(null)
  const [noteOpen, setNoteOpen] = useState<'' | 'credit' | 'debit'>('')
  const credits = useMemo(() => creditByInvoice(notes.rows), [notes.rows])
  const due = (i: Inv) => invoiceDue(i, credits)
  const [pay, setPay] = useState<Inv | null>(null); const [adding, setAdding] = useState(false)
  const live = invs.rows.filter((i) => i.status === 'issued')
  const showMargin = useSeesProfit()
  const admin = useIsAdminView()
  const inTab = useInTab()
  const [report, setReport] = useBackState<ReportView>('fx-inv-reports.view', 'status')
  const [onlyNoZoho, setOnlyNoZoho] = useBackState('cfs-billing.onlyNoZoho', false)
  const noZoho = live.filter((i) => !i.zoho_ref)
  const unpaid = live.filter((i) => due(i) > 0.5)
  const thisMonth = live.filter((i) => i.invoice_date.slice(0, 7) === todayIso().slice(0, 7))
  const [q, setQ] = useBackState('cfs-billing.q', ''); const [st, setSt] = useUrlParam<'all' | 'approve' | 'proforma' | 'due' | 'paid' | 'nobill' | 'cancelled'>('f', 'all', (v) => ['approve', 'proforma', 'due', 'paid', 'nobill', 'cancelled'].includes(v))
  const seeBills = can('cfs.bills.view'); const gaps = useLinkGaps(!seeBills, invs.rows); const noBill = new Set(gaps.no_bill.map((g) => g.id))
  const ap = useProformaStates(invs.rows); const standOf = new Map(ap.rows.map((r) => [r.invoice_id, r.status]))
  const waitWord = (i: Inv) => { const s = standOf.get(i.id); return s === 'Waiting' ? 'With approver' : s === 'Rejected' || (!s && i.approve_note) ? 'Sent back' : s === 'Changed' ? 'Send again' : 'Not sent' }
  const waits = (i: Inv) => i.status === 'draft' && !i.approved_at && cfg.map.proforma_approval !== 'off'
  const stateOf = (i: Inv) => (i.status === 'cancelled' ? 'cancelled' : i.status === 'draft' ? 'proforma' : due(i) < SMALL ? 'paid' : 'due')
  const noOf = (i: Inv) => (i.status === 'draft' ? i.proforma_no || i.invoice_no : i.invoice_no)
  const shown = (onlyNoZoho ? noZoho : invs.rows).filter((i) => (st === 'all' || (st === 'approve' ? waits(i) : st === 'nobill' ? noBill.has(i.id) : stateOf(i) === st)) && (!q || `${i.invoice_no} ${i.proforma_no ?? ''} ${i.customer_name} ${i.bl_no ?? ''} ${y.list.find((j) => j.id === i.job_order_id)?.jo_no ?? ''}`.toLowerCase().includes(q.toLowerCase())))

  const ageing = useMemo(() => {
    const m = new Map<string, number[]>()
    live.forEach((i) => { const d = due(i); if (d <= 0.5) return; const a = m.get(i.customer_name) ?? [0, 0, 0, 0]; a[ageBucket(daysBetween(i.invoice_date, todayIso()) ?? 0)] += d; m.set(i.customer_name, a) })
    return [...m.entries()].sort()
  }, [invs.rows, notes.rows]) // eslint-disable-line react-hooks/exhaustive-deps
  const payable = useMemo(() => {
    const m = new Map<string, number[]>()
    bills.rows.forEach((b) => { const d = billDue(b); if (d < SMALL) return; const a = m.get(b.vendor_name) ?? [0, 0, 0, 0]; a[ageBucket(daysBetween(b.bill_date, todayIso()) ?? 0)] += d; m.set(b.vendor_name, a) })
    return [...m.entries()].sort()
  }, [bills.rows])
  const other = useOtherBilling(showMargin && tab === 'margin')
  const margin = useMemo(() => y.list.map((j) => {
    const rev = live.filter((i) => i.job_order_id === j.id).reduce((s, i) => s + i.subtotal - notes.rows.filter((n) => n.invoice_id === i.id && n.status === 'approved').reduce((t, n) => t + (n.kind === 'credit' ? n.amount : -n.amount), 0), 0)
    const cost = bills.rows.filter((b) => b.job_order_id === j.id && billCounts(b)).reduce((s, b) => s + b.subtotal, 0)
    const n = y.rows.filter((r) => r.jo.id === j.id).length
    const oth = otherTotal(other.rows, j.id)
    return { j, rev, cost, oth, margin: rev - cost - oth, n }
  }).filter((x) => x.rev || x.cost || x.oth), [y.list, y.rows, invs.rows, bills.rows, notes.rows, other.rows]) // eslint-disable-line react-hooks/exhaustive-deps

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
  return (
    <>
      <PageHeader title="Sales invoices" subtitle="Proforma first, tax invoice once it is paid. Rates come from the customer’s tariff." actions={<><NewMenu items={[...(can('cfs.invoices.use') ? [['Proforma', 'Charges from the customer’s tariff; the tax invoice follows once it is paid', () => nav('/cfs/invoices/new')], ['Advance or deposit', 'Money a customer pays before there is an invoice', () => { setTab('advances'); setAdding(true) }]] : []), ...(can('cfs.bills.use') ? [['Purchase', 'Upload the vendor’s invoice', () => nav('/cfs/bills')]] : []), ...(can('cfs.notes.use') ? [['Debit note', 'Further charges against a tax invoice', () => setNoteOpen('debit')], ['Credit note', 'Reduce or cancel a tax invoice', () => setNoteOpen('credit')]] : [])] as [string, string, () => void][]} /></>} />
      {!inTab && <FxHeroFigures>{[
        <Stat key="m" label="Issued this month" value={invs.loading ? undefined : thisMonth.length} note={admin && !invs.loading ? `₹ ${inr(thisMonth.reduce((s2, i) => s2 + i.total, 0))}` : 'Tax invoices'} onClick={() => { setOnlyNoZoho(false); setTab('inv') }} />,
        <Stat key="u" label="Waiting for payment" value={invs.loading ? undefined : unpaid.length} tone={unpaid.length ? 'warn' : undefined} note={admin && !invs.loading ? `₹ ${inr(unpaid.reduce((s2, i) => s2 + due(i), 0))} due` : 'Issued, not fully paid'} onClick={() => setTab('age')} />,
        <Stat key="z" label="Not in Zoho yet" value={invs.loading ? undefined : noZoho.length} tone={noZoho.length ? 'accent' : undefined} note={noZoho.length ? 'Issued, no Zoho entry' : 'All booked in Zoho'} onClick={() => { setOnlyNoZoho(true); setTab('inv') }} />,
        <Stat key="n" label="Notes to approve" value={notes.loading ? undefined : notes.rows.filter((n) => n.status === 'pending').length} note="Credit and debit notes" onClick={() => setTab('notes')} />,
      ]}</FxHeroFigures>}
      <ErrorLine msg={err ?? invs.error} />
      <div className="mb-4 grid items-start gap-4 empty:hidden lg:grid-cols-2">{tab === 'inv' && <TdsPendingCard limit={3} again={allInvs.rows} onShowAll={() => { setReport('tds_pending'); setTab('reports') }} />}
        {noZoho.length > 0 && !inTab && <NotInZohoCard limit={3} onShowAll={() => { setOnlyNoZoho(true); setTab('inv') }} />}</div>
      <Pills value={tab} onChange={setTab} items={[{ key: 'inv', label: 'Invoices', n: invs.rows.length }, { key: 'advances', label: 'Advances and deposits' }, { key: 'notes', label: 'Credit and debit notes', n: notes.rows.length }, { key: 'reports', label: 'Reports' }, { key: 'age', label: 'Outstanding and payable' }, ...(showMargin ? [{ key: 'margin' as const, label: 'Margin' }] : []), ...(admin && deleted.length ? [{ key: 'deleted' as const, label: 'Deleted drafts', n: deleted.length }] : [])]} />
      {tab === 'inv' && (
        <>
          <div className="pill-row mb-4 flex flex-wrap items-center justify-between gap-2 text-[13px] text-mut"><div className="flex flex-wrap items-center gap-3"><Pills value={st} onChange={setSt} items={[{ key: 'all', label: 'All', n: invs.rows.length }, ...(cfg.map.proforma_approval !== 'off' ? [{ key: 'approve' as const, label: 'Not approved', n: invs.rows.filter(waits).length }] : []), ...(['proforma', 'due', 'paid', 'cancelled'] as const).map((k) => ({ key: k, label: { proforma: 'Proforma', due: 'To receive', paid: 'Paid', cancelled: 'Cancelled' }[k], n: invs.rows.filter((i) => stateOf(i) === k).length })), ...(seeBills ? [{ key: 'nobill' as const, label: 'No purchase bill', n: invs.rows.filter((i) => noBill.has(i.id)).length }] : [])]} /><Input className="max-w-[260px]" placeholder="Number, customer, BL or job order" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <span className="flex gap-2"><ExportBar name="sales-invoices" headers={['Invoice', 'Date', 'CFS', 'Customer', 'Taxable', 'GST', 'Total', 'Paid', 'Due', 'Status']} rows={shown.map((i) => [noOf(i), i.invoice_date, i.partner_code, i.customer_name, i.subtotal, i.cgst + i.sgst + i.igst, i.total, i.paid_amount, due(i), i.status])} /></span></div>
          {onlyNoZoho && <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px] text-mut">Showing the {noZoho.length} issued invoices not in Zoho yet.<button type="button" className="font-semibold text-accent hover:underline" onClick={() => setOnlyNoZoho(false)}>Show all</button></div>}
          <Table head={['Invoice', 'Date', 'CFS', 'Customer', 'Total', 'Due', 'Status', '']} loading={invs.loading} empty={onlyNoZoho ? 'Every issued invoice is in Zoho.' : q || st !== 'all' ? 'No invoice matches.' : 'No invoices yet.'}>
            {shown.map((i) => <Tr key={i.id} onClick={() => nav(`/cfs/invoices/${i.id}`)}><Td bold>{noOf(i)}</Td><Td>{fmtDate(i.invoice_date)}</Td><Td>{i.partner_code}</Td><Td>{i.customer_name}</Td><Td right>{inr(i.total)}</Td><Td right>{inr(toReceive(i, credits))}</Td><Td><Chip tone={i.status === 'cancelled' ? 'red' : waits(i) ? 'amber' : i.status === 'draft' ? 'gray' : due(i) <= 0.5 ? 'green' : 'amber'}>{i.status === 'cancelled' ? 'Cancelled' : waits(i) ? waitWord(i) : i.status === 'draft' ? (toReceive(i, credits) < SMALL ? 'Proforma paid' : i.paid_amount > 0 ? 'Proforma part paid' : 'Proforma') : due(i) <= 0.5 ? 'Paid' : i.paid_amount > 0 ? 'Part paid' : 'Due'}</Chip></Td><Td>{i.status !== 'cancelled' && can('cfs.invoices.use') && toReceive(i, credits) >= SMALL && <span onClick={(e) => e.stopPropagation()}><Button size="sm" className={PAID_GREEN} onClick={() => setPay(i)}>Paid</Button></span>}</Td></Tr>)}
          </Table>
        </>
      )}
      {tab === 'advances' && <AdvancesTab invs={allInvs.rows} adding={adding} onAdded={() => setAdding(false)} />}
      {tab === 'notes' && (
        <Table head={['Note', 'Date', 'Against', 'Total', 'Reason', 'Status', '', '']} empty="No notes.">
          {notes.rows.map((n) => <Tr key={n.id}><Td bold>{n.kind === 'credit' ? 'CN' : 'DN'} {n.note_no}</Td><Td>{fmtDate(n.note_date)}</Td><Td>{invs.rows.find((i) => i.id === n.invoice_id)?.invoice_no ?? bills.rows.find((b) => b.id === n.bill_id)?.bill_no ?? ''}</Td><Td right>{inr(noteTotal(n))}</Td><Td>{n.reason}</Td>
            <Td><Chip tone={n.status === 'approved' ? 'green' : n.status === 'rejected' ? 'red' : 'amber'}>{n.status}</Chip></Td>
            <Td>{n.status === 'pending' && can('cfs.approvals.use') && (n.kind === 'debit' || admin) && <div className="flex gap-1"><Button size="sm" onClick={() => decide(n, 'approved')}>Approve</Button><Button size="sm" variant="secondary" onClick={() => decide(n, 'rejected')}>Reject</Button></div>}{n.status === 'pending' && n.kind === 'credit' && !admin && <span className="text-[12.5px] text-mut">An Admin decides</span>}</Td>
            <Td><FxPdfButtons compact name={n.note_no} make={() => noteDoc(n)} /></Td></Tr>)}
        </Table>
      )}
      {tab === 'reports' && <FxInvoiceReports view={report} setView={setReport} invs={invs.rows} notes={notes.rows} />}
      {tab === 'deleted' && admin && (
        <Table head={['Number', 'CFS', 'Customer', 'Total', 'Deleted because', '']} empty="No deleted drafts.">
          {deleted.map((i) => <Tr key={i.id} onClick={() => nav(`/cfs/invoices/${i.id}`)}><Td bold>{i.deleted_invoice_no ?? i.invoice_no}</Td><Td>{i.partner_code}</Td><Td>{i.customer_name}</Td><Td right>{inr(i.total)}</Td><Td>{i.delete_reason}</Td><Td><span className="text-[12.5px] font-semibold text-accent">Open to restore</span></Td></Tr>)}
        </Table>
      )}
      {tab === 'age' && <div className="space-y-5">{ageTable('Outstanding from customers (by invoice age)', ageing)}{can('cfs.bills.view') && ageTable('Payable to vendors (by bill age)', payable)}</div>}
      {tab === 'margin' && showMargin && (
        <>
          <Note>Margin = invoiced amount before GST (less approved credit notes) minus purchase bills linked to the job order and its other billing. Per container is the job order margin split evenly. Only for the people who may see profit.</Note>
          <ErrorLine msg={other.error} />
          <Table head={['Job order', 'Customer', 'Invoiced', 'Bills', 'Other billing', 'Margin', 'Boxes', 'Per container']} empty="No invoices or bills linked to job orders yet.">
            {margin.map((m) => <Tr key={m.j.id} onClick={() => nav(`/cfs/job-orders/${m.j.id}`)}><Td bold>{m.j.jo_no}</Td><Td>{m.j.customer_name}</Td><Td right>{inr(m.rev)}</Td><Td right>{inr(m.cost)}</Td><Td right>{m.oth ? inr(m.oth) : ''}</Td><Td right><span className={profitTone(m.margin)}>{inr(m.margin)}</span></Td><Td right>{m.n}</Td><Td right>{m.n ? <span className={profitTone(m.margin / m.n)}>{inr(m.margin / m.n)}</span> : ''}</Td></Tr>)}
          </Table>
        </>
      )}
      {pay && <FxPaidSidebar what={{ side: 'in', inv: pay, credit: credits.get(pay.id) ?? 0 }} onClose={() => setPay(null)} onChanged={() => allInvs.reload()} />}
      {noteOpen && <NoteModal tenant={tenant!} me={me} invs={invs.rows} bills={can('cfs.bills.view') ? bills.rows : undefined} kind0={noteOpen} onClose={() => setNoteOpen('')} onDone={() => { setNoteOpen(''); notes.reload() }} />}
    </>
  )
}

/** "+ New" as in RKS Invoicing: proforma, purchase, debit note, credit note */
function NewMenu({ items }: { items: [string, string, () => void][] }) {
  const [open, setOpen] = useState(false); const wrap = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false) }; const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [open])
  if (!items.length) return null
  return (
    <div ref={wrap} className="relative"><Button aria-expanded={open} onClick={() => setOpen(!open)}>+ New ▾</Button>
      {open && <div role="menu" className="absolute right-0 z-30 mt-1 w-64 rounded-btn border border-line bg-surface p-1 shadow-lg">{items.map(([t, s, go]) => <button key={t} type="button" role="menuitem" className="block w-full rounded-btn px-3 py-2 text-left hover:bg-hov" onClick={() => { setOpen(false); go() }}><b className="block text-[13px] font-semibold text-ink">{t}</b><span className="text-xs text-mut">{s}</span></button>)}</div>}</div>
  )
}

const NOTE_REASONS: [string, string][] = [['rate', 'Rate difference'], ['storage_days', 'Storage days changed'], ['wrong_party', 'Wrong party billed'], ['not_given', 'Service not given'], ['duplicate', 'Charge billed twice'], ['discount', 'Discount agreed'], ['extra_days', 'Extra days after planned delivery'], ['other', 'Other']]

/** Credit or debit note the RKS way: against an issued invoice (or a purchase bill), with charge lines (GST rate from the charge master), a reason from the list
 *  and a credit cap at the invoice total (checked again by the server). Still needs approval before it counts (Fedrex rule). */
function NoteModal({ kind0, invs, bills, onClose, onDone }: { kind0: 'credit' | 'debit'; tenant: string; me: string | null; invs: Inv[]; bills?: Bill[]; onClose: () => void; onDone: () => void }) {
  const cfgPat = useRows<{ key: string; value: string | null }>('cfs_config')
  const defs = useRows<{ id: string; code: string; name: string; sac: string; gst_rate: number; active: boolean }>('cfs_charges', { order: 'sort', asc: true })
  const prior = useRows<Note_>('cfs_notes', { limit: 5000 })
  const [kind, setKind] = useState<'credit' | 'debit'>(kind0); const [against, setAgainst] = useState<'invoice' | 'bill'>('invoice'); const [inv, setInv] = useState(''); const [bill, setBill] = useState('')
  const [typedNo, setNo] = useState<string | null>(null); const [date, setDate] = useState(todayIso()); const [code, setCode] = useState('rate'); const [reason, setReason] = useState(''); const [remarks, setRemarks] = useState('')
  const [ls, setLs] = useState<{ code: string; description: string; qty: string; rate: string }[]>([{ code: '', description: '', qty: '1', rate: '' }])
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  const i = invs.find((x) => x.id === inv); const b = bills?.find((x) => x.id === bill)
  const mode = (against === 'invoice' ? i?.gst_mode : b?.gst_mode) ?? 'intra'; const since = (against === 'invoice' ? i?.invoice_date : b?.bill_date) ?? null
  const pc = (against === 'invoice' ? i?.partner_code : b?.partner_code) ?? ''
  const pattern = cfgPat.rows.find((r) => r.key === seriesKey(kind === 'credit' ? 'cn' : 'dn', pc))?.value ?? ''
  const no = typedNo ?? (pc ? nextNumber(pattern, prior.rows.filter((n) => n.kind === kind).map((n) => n.note_no), date) : '')
  const rateOf = (c: string) => (mode === 'none' ? 0 : Number(defs.rows.find((d) => d.code === c)?.gst_rate ?? 18))
  const sub = ls.reduce((t, l) => t + Number(l.qty || 0) * Number(l.rate || 0), 0)
  const tax = ls.reduce((t, l) => t + Math.round(Number(l.qty || 0) * Number(l.rate || 0) * rateOf(l.code)) / 100, 0)
  const credited = i ? prior.rows.filter((n) => n.invoice_id === i.id && n.kind === 'credit' && n.status !== 'rejected').reduce((t, n) => t + noteTotal(n), 0) : 0
  const room = i ? Math.max(i.total, i.total - Number((i as { round_off?: number | null }).round_off ?? 0)) - credited : null // an invoice rounded down can still be credited in full
  const save = async () => {
    setErr(null)
    if (stopAtBadDate()) return
    if (against === 'invoice' && !i) { setErr('Pick the invoice.'); return }
    if (against === 'bill' && !b) { setErr('Pick the purchase bill.'); return }
    if (!no.trim()) { setErr('Type the note number.'); return }
    if (no.trim().length > 16) { setErr(`A credit or debit note number has at most 16 characters (GST rule). This one has ${no.trim().length}.`); return }
    if (!/^[A-Za-z0-9/-]+$/.test(no.trim())) { setErr('A note number has only letters, digits, / and -.'); return }
    if (!date || date > todayIso()) { setErr('The note date cannot be in the future.'); return }
    if (since && date < since) { setErr(`The note date cannot be before the ${against === 'invoice' ? 'invoice' : 'bill'} (${fmtDate(since)}).`); return }
    if (ls.some((l) => !l.description.trim() || !(Number(l.qty) > 0) || !(Number(l.rate) > 0))) { setErr('Every line needs a charge, a quantity and a rate.'); return }
    const label = NOTE_REASONS.find(([k]) => k === code)?.[1] ?? 'Other'
    const why = code === 'other' ? reason.trim() : [label, reason.trim()].filter(Boolean).join(': ')
    if (!why) { setErr('Type the reason.'); return }
    if (kind === 'credit' && room != null && sub + tax > room + 0.005) { setErr(`Credit notes on ${i!.invoice_no} can come to ₹ ${inr(room)} more at most (the invoice total).`); return }
    setBusy(true)
    const { error } = await supabase.rpc('cfs_save_note', {
      p_note: { kind, note_no: no.trim(), note_date: date, invoice_id: against === 'invoice' ? i!.id : null, bill_id: against === 'bill' ? b!.id : null, reason: why, reason_code: code, remarks: remarks.trim() || null },
      p_lines: mergeSameItems(ls).map((l) => ({ charge_code: l.code || null, description: l.description.trim(), qty: Number(l.qty), rate: Number(l.rate) })),
    })
    setBusy(false)
    if (error) setErr(error.message.includes('duplicate') ? 'That note number is already used.' : error.message); else { toast('Note sent for approval'); onDone() }
  }
  return (
    <Modal open onClose={onClose} title="Credit or debit note" subtitle="Lines from the charge master, GST as on the invoice. A credit note needs an Admin’s approval before it counts, a debit note the approver’s. Notes are never deleted."
      footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => save()} disabled={busy}>{busy ? 'Saving…' : 'Send for approval'}</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Lab label="Kind"><Select value={kind} onChange={(e) => setKind(e.target.value as 'credit' | 'debit')}><option value="credit">Credit note (customer owes less)</option><option value="debit">Debit note (customer owes more)</option></Select></Lab>
        {bills && <Lab label="Against"><Select value={against} onChange={(e) => setAgainst(e.target.value as 'invoice' | 'bill')}><option value="invoice">A sales invoice</option><option value="bill">A purchase bill</option></Select></Lab>}
        {against === 'invoice'
          ? <Lab label="Invoice (issued)"><Pick noun="invoice" none="Choose…" value={inv} onChange={setInv} opts={invs.filter((x) => x.status === 'issued').map((x) => ({ id: x.id, name: x.invoice_no, sub: x.customer_name }))} /></Lab>
          : <Lab label="Purchase bill"><Pick noun="bill" none="Choose…" value={bill} onChange={setBill} opts={(bills ?? []).map((x) => ({ id: x.id, name: x.bill_no, sub: x.vendor_name }))} /></Lab>}
        <Lab label="Note number (next in the series)"><Input value={no} onChange={(e) => setNo(e.target.value)} placeholder={pattern || (kind === 'credit' ? 'FCN/26-27/0001' : 'FDN/26-27/0001')} />{no.trim().length > 16 && <span className="mt-1 block text-[12px] text-er">At most 16 characters (GST rule); this has {no.trim().length}.</span>}</Lab>
        <Lab label="Note date"><Input type="date" max={todayIso()} min={since ?? undefined} value={date} onChange={(e) => setDate(e.target.value)} /></Lab>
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

export { CfsBillsPage } from './CfsBills'
export { CfsInvoicePage } from './CfsInvoice'
