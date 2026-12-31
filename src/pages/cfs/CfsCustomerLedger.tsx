import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card, Chip, ErrorLine, ExportBar, Input, Table, Td, Tr } from '../../components/cfs/ui'
import { FxPdfButtons, useFedrexCompany } from '../../components/cfs/FxPdf'
import { useBackState } from '../../lib/backState'
import { supabase } from '../../lib/supabaseClient'
import type { Advance, AdvLeft } from '../../lib/cfs/advances'
import { fmtDate, inr, todayIso, useRows } from '../../lib/cfs/core'
import { customerLedger, type FxEntry, type LAdv, type LInv, type LNote, type LRc } from '../../lib/cfs/customerLedger'
import { fedrexLedgerDoc } from '../../lib/cfs/fedrexDoc'
import { fyOf } from '../../lib/cfs/numbers'
import { amt, balanceMeaning, buildLedger, drCr } from '../../lib/partyLedger'

/** A customer's ledger in the customer master: what they owe, what credit they have with us, and every invoice, note, payment, advance and refund with a running balance. */
export function CustomerLedger({ id, name, gstin }: { id: string; name: string; gstin: string | null }) {
  // names merged into this one: invoices of closed job orders stay under the old name (cfs_master_merge)
  const merged = useRows<{ id: string; merged_into: string }>('cfs_customers', { select: 'id, merged_into', build: (q) => q.not('merged_into', 'is', null), limit: 5000 })
  const ids = useMemo(() => { const out = [id]; for (const x of out) for (const m of merged.rows) if (m.merged_into === x && !out.includes(m.id)) out.push(m.id); return out }, [id, merged.rows])
  const own = { build: (q: any) => q.in('customer_id', ids), deps: [ids.join()], limit: 10000 } // eslint-disable-line @typescript-eslint/no-explicit-any
  const inv = useRows<LInv>('cfs_invoices', { select: 'id, invoice_no, proforma_no, invoice_date, status, total, paid_amount, deleted_at', ...own }); const adv = useRows<LAdv>('cfs_advances', own)
  const notes = useRows<LNote>('cfs_notes', { limit: 20000 }); const rc = useRows<LRc>('cfs_receipts', { limit: 20000 })
  const fx = useFedrexCompany(); const today = todayIso()
  const [from, setFrom] = useBackState('fx-ledger.from', `${fyOf(today)}-04-01`); const [to, setTo] = useBackState('fx-ledger.to', today)
  const c = useMemo(() => customerLedger(inv.rows, notes.rows, rc.rows, adv.rows), [inv.rows, notes.rows, rc.rows, adv.rows])
  const l = useMemo(() => buildLedger(c.entries, null, from, to), [c, from, to])
  const loading = merged.loading || inv.loading || adv.loading || notes.loading || rc.loading; const err = merged.error ?? inv.error ?? adv.error ?? notes.error ?? rc.error
  const rows = (l.rows as (FxEntry & { balance: number })[]); const cells = rows.map((r) => [fmtDate(r.date), r.label, r.ref, r.note ?? '', amt(r.debit), amt(r.credit), drCr(r.balance)])
  const bal = (n: number): [number, string] => [Math.abs(Math.round(n * 100) / 100), n > 0.004 ? 'Dr' : n < -0.004 ? 'Cr' : '']
  const credit = Math.round((c.held + c.extra) * 100) / 100
  const box = (label: string, n: number, sub: string, tone = '') => <div className="rounded-[12px] border border-line px-4 py-3"><p className="text-[12.5px] text-mut">{label}</p><p className={`font-mono text-[17px] font-semibold ${tone}`}>₹ {inr(n)}</p><p className="text-[12px] text-mut">{sub}</p></div>
  const parts = [c.held ? `₹ ${inr(c.held)} advance or deposit` : '', c.extra ? `₹ ${inr(c.extra)} paid too much or on a cancelled invoice` : ''].filter(Boolean)
  if (err) return <ErrorLine msg={err} />
  return (
    <>
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        {box('Owes on tax invoices', c.owes, 'today', c.owes ? 'text-er' : '')}
        {box('Credit free to use', credit, `${parts.join(', ') || 'none'}${c.proforma ? `. Besides that, ₹ ${inr(c.proforma)} is paid on proformas` : ''}`, credit ? 'text-ok' : '')}
        {box(c.net > 0 ? 'Still to receive' : 'Net credit', Math.abs(c.net), c.net > 0 ? 'after all money we hold' : c.net < 0 ? 'in the customer’s favour, proforma payments included' : 'nothing either way')}
      </div>
      <DepositsOf ids={ids} />
      <div className="mb-3 flex flex-wrap items-end gap-3 text-[13px]">
        <label className="text-mut">From <Input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
        <label className="text-mut">To <Input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
        <span className="flex flex-wrap items-center gap-2 sm:ml-auto"><ExportBar name={`fedrex-ledger-${name}`} headers={['Date', 'Type', 'Reference', 'Details', 'Debit', 'Credit', 'Balance', 'Dr / Cr']} money={[4, 5, 6]} rows={[['', '', 'Opening balance', '', '', '', ...bal(l.opening)], ...rows.map((r) => [fmtDate(r.date), r.label, r.ref, r.note ?? '', r.debit || '', r.credit || '', ...bal(r.balance)]), ['', '', 'Closing balance', '', l.totalDebit || '', l.totalCredit || '', ...bal(l.closing)]]} />
          {!loading && !fx.loading && <FxPdfButtons make={() => ({ paper: fedrexLedgerDoc({ name, gstin, from, to, opening: drCr(l.opening), rows: cells, debit: amt(l.totalDebit), credit: amt(l.totalCredit), closing: drCr(l.closing), meaning: balanceMeaning(l.closing, name).replace('₹', 'INR ') }, fx.co) })} name={`Ledger-${name}`} label="statement" />}</span>
      </div>
      <Card title={`Closing balance ${drCr(l.closing)}`} right="Dr: the customer owes us. Cr: we hold the customer’s money." pad={false}>
        <Table head={['Date', 'Type', 'Reference', 'Debit', 'Credit', 'Balance']} loading={loading} empty="Nothing in this period.">
          {[<Tr key="open"><Td /><Td /><Td bold>Opening balance</Td><Td /><Td /><Td right bold>{drCr(l.opening)}</Td></Tr>,
            ...rows.map((r, k) => <Tr key={k}><Td>{fmtDate(r.date)}</Td><Td><Chip dot={false} tone={r.credit ? 'green' : 'gray'}>{r.label}</Chip></Td><Td>{r.inv ? <Link to={`/cfs/invoices/${r.inv}`} className="text-acc hover:underline">{r.ref}</Link> : <Link to="/cfs/invoices?tab=advances" className="text-acc hover:underline">{r.ref}</Link>}{r.note && <span className="block text-[12px] text-mut">{r.note}</span>}</Td><Td right>{amt(r.debit)}</Td><Td right>{amt(r.credit)}</Td><Td right bold>{drCr(r.balance)}</Td></Tr>)]}
        </Table>
      </Card>
    </>
  )
}

/** The customer's security deposits with their job order (SQL 4073); nothing is shown while there is none. They are used on an invoice or given back under Sales invoices, Advances. */
function DepositsOf({ ids }: { ids: string[] }) {
  const own = { build: (q: any) => q.in('customer_id', ids).eq('kind', 'deposit').is('voided_at', null), deps: [ids.join()], order: 'received_on', limit: 1000 } // eslint-disable-line @typescript-eslint/no-explicit-any
  const dep = useRows<Advance>('cfs_advances', own), jobs = useRows<{ id: string; jo_no: string | null }>('cfs_job_orders', { select: 'id, jo_no', limit: 10000 })
  const [left, setLeft] = useState<AdvLeft[]>([])
  useEffect(() => { let live = true; void supabase.rpc('cfs_advances_left').then(({ data }) => { if (live) setLeft((data as AdvLeft[] | null) ?? []) }); return () => { live = false } }, [])
  if (!dep.rows.length) return null
  const rest = (a: Advance) => Number(left.find((x) => x.id === a.id)?.left_amount ?? 0)
  return (
    <div className="mb-4"><Card title="Security deposits" right={`₹ ${inr(dep.rows.reduce((s, a) => s + rest(a), 0))} with us`} pad={false}>
      <Table head={['Number', 'Job order', 'Received', 'UTR / reference', 'Amount', 'With us']} empty="None.">
        {dep.rows.map((a) => <Tr key={a.id}><Td bold>{a.adv_no}</Td><Td>{a.job_order_id ? <Link className="text-acc hover:underline" to={`/cfs/job-orders/${a.job_order_id}`}>{jobs.rows.find((j) => j.id === a.job_order_id)?.jo_no ?? 'Job order'}</Link> : ''}</Td><Td>{fmtDate(a.received_on)}</Td><Td mono>{a.reference}</Td><Td right>{inr(Number(a.amount))}</Td><Td right bold>{inr(rest(a))}</Td></Tr>)}
      </Table></Card></div>
  )
}
