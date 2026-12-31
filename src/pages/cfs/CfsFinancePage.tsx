import { otherTotal, useOtherBilling } from '../../lib/cfs/otherBilling'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Link, useSearchParams } from 'react-router-dom'
import { PageHeader } from '../../components/ui/PageHeader'
import { Tabs } from '../../components/ui/Tabs'
import { useCurrentUser } from '../../store/useAuthStore'
import { useCfsUi, useConfig, useRows, daysBetween, fmtDate, inr, todayIso } from '../../lib/cfs/core'
import { Card, Chip, ErrorLine, ExportBar, Note, Table, Td, Tile, Tr, useCan } from '../../components/cfs/ui'
import { useCredits } from '../../lib/cfs/useCredits'
import { billCounts, billDue, invoiceDue, SMALL } from '../../lib/cfs/money'
import { Stat } from '../../components/ops/ui'
import { YearLedgerCard } from '../../components/yearEnd/YearLedgers'
import { CfsZohoNotClosed } from '../../components/cfs/ZohoNotClosed'
import { FxHeroFigures } from '../../components/cfs/FxCards'

interface Inv { id: string; invoice_no: string; invoice_date: string; partner_code: string; customer_name: string; subtotal: number; cgst: number; sgst: number; igst: number; gst_mode: string; total: number; paid_amount: number; paid_on: string | null; status: string; job_order_id: string | null }
interface Bill { id: string; bill_no: string; bill_date: string; vendor_name: string; partner_code: string | null; subtotal: number; gst: number; total: number; paid_amount: number; due_date: string | null; job_order_id: string | null; zoho_ref: string | null }
interface BillX { status: string | null; net_payable: number | null; tds_amount: number | null }
interface Txn { id: string; txn_date: string; narration: string | null; debit: number; credit: number; match_status: string | null }

const sum = (a: number[]) => a.reduce((s, x) => s + x, 0)

/** Finance (the RKS Finance page for a CFS). Built on the invoices, bills, receipts and bank lines in this app; once Fedrex's own Zoho Books is connected,
 *  balances and the bank feed come from Zoho and this page says so. Until then a banner says it is not connected. Profit is Admin only. */
export function CfsFinancePage() {
  const can = useCan(); const cfg = useConfig(); const { cfs } = useCfsUi()
  const admin = useCurrentUser()?.role === 'admin'
  const [sp, setSp] = useSearchParams()
  const inv = useRows<Inv>('cfs_invoices', { select: 'id, invoice_no, invoice_date, partner_code, customer_name, subtotal, cgst, sgst, igst, gst_mode, total, paid_amount, paid_on, status, job_order_id', order: 'invoice_date', limit: 20000 })
  const bills = useRows<Bill & BillX>('cfs_bills', { select: 'id, bill_no, bill_date, vendor_name, partner_code, subtotal, gst, total, paid_amount, due_date, job_order_id, zoho_ref, status, net_payable, tds_amount', order: 'bill_date', limit: 20000 })
  const bank = useRows<Txn>('cfs_bank_txns', { select: 'id, txn_date, narration, debit, credit, match_status', order: 'txn_date', limit: 2000 })
  const jos = useRows<{ id: string; jo_no: string; customer_name: string | null; partner_code: string | null }>('cfs_job_orders', { select: 'id, jo_no, customer_name, partner_code', limit: 20000 }); const joOf = useMemo(() => new Map(jos.rows.map((j) => [j.id, j])), [jos.rows])
  const { credits, rows: notes } = useCredits()
  const other = useOtherBilling(useIsAdminView())
  const [held, setHeld] = useState<number | null>(null)
  useEffect(() => { void supabase.rpc('cfs_advances_left').then(({ data }) => { if (data) setHeld((data as { left_amount: number }[]).reduce((s, x) => s + Number(x.left_amount), 0)) }) }, [])
  const t = todayIso()
  const zohoOn = (cfg.map.zoho_switch ?? 'off') === 'on'
  const sec = sp.get('s') ?? 'home'
  const go = (s: string) => { const n = new URLSearchParams(sp); n.set('s', s); setSp(n, { replace: true }) }

  const d = useMemo(() => {
    const keep = (p: string | null) => cfs === 'all' || !p || p === cfs
    const issued = inv.rows.filter((i) => i.status === 'issued' && keep(i.partner_code))
    const open = issued.filter((i) => invoiceDue(i, credits) >= SMALL)
    const due = (i: Inv) => invoiceDue(i, credits)
    // approved notes against a tax invoice change sales and GST in the month of the note: a credit note takes away, a debit note adds
    const nt = notes.filter((n) => n.status === 'approved' && n.invoice_id && issued.some((i) => i.id === n.invoice_id)).map((n) => { const s = n.kind === 'credit' ? -1 : 1; const i = issued.find((x) => x.id === n.invoice_id)!; const g = Number(n.gst ?? 0); const old = !(n.cgst || n.sgst || n.igst); return { on: n.note_date, jo: i.job_order_id, sub: s * Number(n.amount ?? 0), gst: s * g, cgst: s * (old ? (i.gst_mode === 'intra' ? g / 2 : 0) : Number(n.cgst ?? 0)), sgst: s * (old ? (i.gst_mode === 'intra' ? g / 2 : 0) : Number(n.sgst ?? 0)), igst: s * (old ? (i.gst_mode === 'inter' ? g : 0) : Number(n.igst ?? 0)) } })
    const age = (i: Inv) => daysBetween(i.invoice_date, t) ?? 0
    const bl = bills.rows.filter((b) => keep(b.partner_code) && billCounts(b))
    const payable = bl.filter((b) => billDue(b) >= SMALL)
    const month = t.slice(0, 7)
    const fyStart = Number(t.slice(5, 7)) >= 4 ? `${t.slice(0, 4)}-04-01` : `${Number(t.slice(0, 4)) - 1}-04-01`
    const fy = issued.filter((i) => i.invoice_date >= fyStart)
    const byJo = new Map<string, { billed: number; cost: number }>()
    fy.forEach((i) => { if (!i.job_order_id) return; const e = byJo.get(i.job_order_id) ?? { billed: 0, cost: 0 }; e.billed += i.subtotal; byJo.set(i.job_order_id, e) })
    nt.filter((n) => n.on >= fyStart).forEach((n) => { if (!n.jo) return; const e = byJo.get(n.jo) ?? { billed: 0, cost: 0 }; e.billed += n.sub; byJo.set(n.jo, e) })
    bl.filter((b) => b.bill_date >= fyStart).forEach((b) => { if (!b.job_order_id) return; const e = byJo.get(b.job_order_id) ?? { billed: 0, cost: 0 }; e.cost += b.subtotal; byJo.set(b.job_order_id, e) })
    const oth = other.rows.filter((o) => o.spent_on >= fyStart && keep(joOf.get(o.job_order_id)?.partner_code ?? null))
    oth.forEach((o) => { const e = byJo.get(o.job_order_id) ?? { billed: 0, cost: 0 }; e.cost += Number(o.amount); byJo.set(o.job_order_id, e) })
    return {
      othFy: otherTotal(oth), issued, open, due, age, bl, payable, wait: bills.rows.filter((b) => keep(b.partner_code) && b.status === 'entered'), fy, byJo, nt,
      sales: sum(issued.filter((i) => i.invoice_date.startsWith(month)).map((i) => i.subtotal)) + sum(nt.filter((n) => n.on.startsWith(month)).map((n) => n.sub)),
      salesFy: sum(fy.map((i) => i.subtotal)) + sum(nt.filter((n) => n.on >= fyStart).map((n) => n.sub)),
      recv: sum(open.map(due)), over30: sum(open.filter((i) => age(i) > 30).map(due)),
      pay: sum(payable.map(billDue)), payOver: sum(payable.filter((b) => (b.due_date ?? b.bill_date) < t).map(billDue)),
      gstOut: sum(issued.filter((i) => i.invoice_date.startsWith(month)).map((i) => i.cgst + i.sgst + i.igst)) + sum(nt.filter((n) => n.on.startsWith(month)).map((n) => n.gst)),
      gstIn: sum(bl.filter((b) => b.bill_date.startsWith(month)).map((b) => b.gst)),
      costFy: sum(bl.filter((b) => b.bill_date >= fyStart).map((b) => b.subtotal)),
      unmatched: bank.rows.filter((x) => !x.match_status || x.match_status === 'none' || x.match_status === 'suggested').length,
      notInZoho: bl.filter((b) => !b.zoho_ref).length,
    }
  }, [inv.rows, bills.rows, bank.rows, notes, credits, cfs, t, other.rows, joOf])

  const tabs = [
    { key: 'home', label: 'Home' }, { key: 'sales', label: 'Sales' }, { key: 'receivables', label: 'Receivables', badge: d.open.length || undefined }, { key: 'payables', label: 'Payables', badge: d.payable.length || undefined },
    { key: 'purchases', label: 'Purchases' }, { key: 'bank', label: 'Bank' }, { key: 'taxes', label: 'Taxes' }, ...(admin ? [{ key: 'profit', label: 'Profit' }] : []), { key: 'reports', label: 'Reports' },
  ]
  return (
    <>
      <PageHeader title="Finance" subtitle="Sales, money owed, bills, bank and GST." />
      <FxHeroFigures>{[
        <Stat key="s" label="Sales this month (taxable)" value={inv.loading ? undefined : `₹ ${inr(d.sales)}`} note={`₹ ${inr(d.salesFy)} this financial year`} onClick={() => go('sales')} />,
        <Stat key="r" label="Customers owe" value={inv.loading ? undefined : `₹ ${inr(d.recv)}`} tone={d.over30 > 0 ? 'warn' : undefined} note={`₹ ${inr(d.over30)} over 30 days`} onClick={() => go('receivables')} />,
        <Stat key="p" label="We owe vendors" value={bills.loading ? undefined : `₹ ${inr(d.pay)}`} tone={d.payOver > 0 ? 'danger' : undefined} note={`₹ ${inr(d.payOver)} past due date`} onClick={() => go('payables')} />,
        <Stat key="g" label="GST this month" value={inv.loading ? undefined : `₹ ${inr(d.gstOut - d.gstIn)}`} note={`₹ ${inr(d.gstOut)} on sales less ₹ ${inr(d.gstIn)} on bills`} onClick={() => go('taxes')} />,
      ]}</FxHeroFigures>
      <ErrorLine msg={inv.error ?? bills.error} />
      {!zohoOn && <Note tone="amber">Fedrex's Zoho Books is not connected yet. Figures come from the invoices, bills and payments in this app. Once Ameya connects it, balances and the bank feed come from Zoho, and this note goes away.</Note>}
      <div className="mb-4"><Tabs tabs={tabs} active={sec} onChange={go} /></div>
      <div role="tabpanel" key={sec} className="space-y-4">
        {sec === 'home' && (<>
          <CfsZohoNotClosed connected={zohoOn} />
          <YearLedgerCard />
          <div className="g12-66 grid">
            <Card title="Waiting on you">
              <ul className="space-y-2 text-[13.5px]">
                <li className="flex justify-between gap-3"><span>Bank lines not matched yet</span><Link to="/cfs/bank" className="font-semibold text-acc hover:underline">{d.unmatched}</Link></li>
                <li className="flex justify-between gap-3"><span>Purchase bills not linked to Zoho</span><Link to="/cfs/bills" className="font-semibold text-acc hover:underline">{d.notInZoho}</Link></li>
                <li className="flex justify-between gap-3"><span>Invoices unpaid over 30 days</span><button type="button" className="font-semibold text-acc hover:underline" onClick={() => go('receivables')}>{d.open.filter((i) => d.age(i) > 30).length}</button></li>
                {held !== null && can('cfs.invoices.view') && <li className="flex justify-between gap-3"><span>Customer advances and deposits in hand</span><Link to="/cfs/invoices?tab=advances" className="font-semibold text-acc hover:underline">₹ {inr(held)}</Link></li>}
              </ul>
            </Card>
            <Card title="Latest payments received">
              <ul className="space-y-2 text-[13.5px]">{d.issued.filter((i) => i.paid_on).sort((a, b) => (b.paid_on ?? '').localeCompare(a.paid_on ?? '')).slice(0, 6).map((i) => <li key={i.id} className="flex justify-between gap-3"><span className="truncate">{i.customer_name} · {i.invoice_no}</span><span className="whitespace-nowrap text-mut">₹ {inr(i.paid_amount)} · {fmtDate(i.paid_on)}</span></li>)}
                {!d.issued.some((i) => i.paid_on) && <li className="text-mut">No payment recorded yet.</li>}</ul>
            </Card>
          </div>
        </>)}
        {sec === 'sales' && (
          <Table head={['Invoice', 'Date', 'CFS', 'Customer', 'Taxable', 'GST', 'Total', 'Status']} loading={inv.loading} empty="No invoices yet.">
            {[...d.issued].reverse().map((i) => <Tr key={i.id}><Td bold><Link to={`/cfs/invoices/${i.id}`} className="text-acc hover:underline">{i.invoice_no}</Link></Td><Td>{fmtDate(i.invoice_date)}</Td><Td>{i.partner_code}</Td><Td>{i.customer_name}</Td><Td right>{inr(i.subtotal)}</Td><Td right>{inr(i.cgst + i.sgst + i.igst)}</Td><Td right>{inr(i.total)}</Td><Td><Chip tone={d.due(i) < 0.5 ? 'green' : 'amber'}>{d.due(i) < 0.5 ? 'Paid' : i.paid_amount > 0 ? 'Part paid' : 'Unpaid'}</Chip></Td></Tr>)}
          </Table>
        )}
        {sec === 'receivables' && (<>
          <div className="flex justify-end gap-2"><ExportBar name="Receivables" headers={['Customer', 'Invoice', 'Date', 'Days', 'Due']} rows={d.open.map((i) => [i.customer_name, i.invoice_no, fmtDate(i.invoice_date), d.age(i), d.due(i)])} /></div>
          <Table head={['Customer', 'Invoice', 'Date', 'Days', 'Total', 'Received', 'Due']} empty="Nothing owed. Every issued invoice is paid.">
            {[...d.open].sort((a, b) => d.age(b) - d.age(a)).map((i) => <Tr key={i.id} red={d.age(i) > 90}><Td>{i.customer_name}</Td><Td bold><Link to={`/cfs/invoices/${i.id}`} className="text-acc hover:underline">{i.invoice_no}</Link></Td><Td>{fmtDate(i.invoice_date)}</Td><Td right>{d.age(i)}</Td><Td right>{inr(i.total)}</Td><Td right>{inr(i.paid_amount)}</Td><Td right bold>{inr(d.due(i))}</Td></Tr>)}
          </Table>
        </>)}
        {(sec === 'payables' || sec === 'purchases') && d.wait.length > 0 && <Note tone="amber">{d.wait.length} bill{d.wait.length === 1 ? '' : 's'} of ₹ {inr(sum(d.wait.map((b) => b.total)))} wait{d.wait.length === 1 ? 's' : ''} for approval and {d.wait.length === 1 ? 'is' : 'are'} not counted here. <Link to="/cfs/bills" className="font-semibold hover:underline">Purchase bills</Link></Note>}
        {sec === 'payables' && (
          <Table head={['Vendor', 'Bill', 'Bill date', 'Due date', 'Total', 'TDS', 'Paid', 'Balance']} empty="No unpaid purchase bill.">
            {[...d.payable].sort((a, b) => (a.due_date ?? a.bill_date).localeCompare(b.due_date ?? b.bill_date)).map((b) => <Tr key={b.id} red={(b.due_date ?? b.bill_date) < t}><Td>{b.vendor_name}</Td><Td bold>{b.bill_no}</Td><Td>{fmtDate(b.bill_date)}</Td><Td>{fmtDate(b.due_date)}{(b.due_date ?? b.bill_date) < t && <> <Chip tone="red">Overdue</Chip></>}</Td><Td right>{inr(b.total)}</Td><Td right>{b.tds_amount ? inr(b.tds_amount) : ''}</Td><Td right>{inr(b.paid_amount)}</Td><Td right bold>{inr(billDue(b))}</Td></Tr>)}
          </Table>
        )}
        {sec === 'purchases' && (
          <Table head={['Bill', 'Date', 'Vendor', 'CFS', 'Taxable', 'GST', 'Total', 'Zoho']} empty="No purchase bill yet.">
            {[...d.bl].reverse().map((b) => <Tr key={b.id}><Td bold>{b.bill_no}</Td><Td>{fmtDate(b.bill_date)}</Td><Td>{b.vendor_name}</Td><Td>{b.partner_code}</Td><Td right>{inr(b.subtotal)}</Td><Td right>{inr(b.gst)}</Td><Td right>{inr(b.total)}</Td><Td>{b.zoho_ref ? <Chip tone="green">Linked</Chip> : <Chip tone="amber">Not linked</Chip>}</Td></Tr>)}
          </Table>
        )}
        {sec === 'bank' && (<>
          <Note>Bank lines are matched on the Bank page. With Zoho connected the feed comes from Zoho Books.</Note>
          <Table head={['Date', 'Narration', 'Money in', 'Money out', 'Match']} empty="No bank lines yet.">
            {[...bank.rows].reverse().slice(0, 200).map((x) => <Tr key={x.id}><Td>{fmtDate(x.txn_date)}</Td><Td className="max-w-[520px] truncate">{x.narration}</Td><Td right>{x.credit ? inr(x.credit) : ''}</Td><Td right>{x.debit ? inr(x.debit) : ''}</Td><Td><Chip tone={x.match_status === 'approved' ? 'green' : x.match_status === 'rejected' ? 'gray' : 'amber'}>{x.match_status && x.match_status !== 'none' ? x.match_status : 'not matched'}</Chip></Td></Tr>)}
          </Table>
          <div><Link to="/cfs/bank" className="font-medium text-acc hover:underline">Open the Bank page</Link></div>
        </>)}
        {sec === 'taxes' && (() => {
          const months = [...new Set([...d.issued.map((i) => i.invoice_date.slice(0, 7)), ...d.bl.map((b) => b.bill_date.slice(0, 7))])].sort().reverse().slice(0, 12)
          const rows = months.map((m) => { const s = [...d.issued.filter((i) => i.invoice_date.startsWith(m)), ...d.nt.filter((n) => n.on.startsWith(m))]; const b = d.bl.filter((x) => x.bill_date.startsWith(m)); return [m, sum(s.map((i) => i.cgst)), sum(s.map((i) => i.sgst)), sum(s.map((i) => i.igst)), sum(b.map((x) => x.gst))] })
          return (<>
            <div className="flex justify-end gap-2"><ExportBar name="GST by month" headers={['Month', 'CGST', 'SGST', 'IGST', 'GST on bills', 'Net']} rows={rows.map((r) => [...r, (r[1] as number) + (r[2] as number) + (r[3] as number) - (r[4] as number)])} /></div>
            <Table head={['Month', 'CGST on sales', 'SGST on sales', 'IGST on sales', 'GST on bills (input)', 'Net payable']} empty="Nothing yet.">
              {rows.map((r) => <Tr key={r[0] as string}><Td bold>{r[0]}</Td><Td right>{inr(r[1] as number)}</Td><Td right>{inr(r[2] as number)}</Td><Td right>{inr(r[3] as number)}</Td><Td right>{inr(r[4] as number)}</Td><Td right bold>{inr((r[1] as number) + (r[2] as number) + (r[3] as number) - (r[4] as number))}</Td></Tr>)}
            </Table>
            <Note>Approved credit and debit notes are counted in the month of the note. TDS to deposit on this year’s bills: ₹ {inr(sum(d.bl.filter((b) => b.bill_date >= (Number(t.slice(5, 7)) >= 4 ? `${t.slice(0, 4)}-04-01` : `${Number(t.slice(0, 4)) - 1}-04-01`)).map((b) => b.tds_amount ?? 0)))}.</Note>
          </>)
        })()}
        {sec === 'profit' && admin && (<>
          <ErrorLine msg={other.error} />
          <div className="m-stagger grid gap-4 sm:grid-cols-3">
            <Tile label="Billed this financial year (taxable)" value={`₹ ${inr(d.salesFy)}`} />
            <Tile label="CFS and other costs" value={`₹ ${inr(d.costFy + d.othFy)}`} />
            <Tile label="Profit" value={`₹ ${inr(d.salesFy - d.costFy - d.othFy)}`} tone={d.salesFy - d.costFy - d.othFy < 0 ? 'red' : undefined} />
          </div>
          <Table head={['Job order', 'Customer', 'Billed', 'Cost', 'Profit']} empty="No billed job order this year.">
            {[...d.byJo.entries()].sort((a, b) => (b[1].billed - b[1].cost) - (a[1].billed - a[1].cost)).map(([id, e]) => <Tr key={id} red={e.billed - e.cost < 0}><Td bold><Link to={`/cfs/job-orders/${id}?tab=invoicing`} className="text-acc hover:underline">{joOf.get(id)?.jo_no ?? (jos.loading ? '…' : 'Open')}</Link></Td><Td>{joOf.get(id)?.customer_name}</Td><Td right>{inr(e.billed)}</Td><Td right>{inr(e.cost)}</Td><Td right bold>{inr(e.billed - e.cost)}</Td></Tr>)}
          </Table>
        </>)}
        {sec === 'reports' && (
          <Card title="Finance reports">
            <ul className="space-y-2 text-[13.5px]">
              {[['r13', 'R13 Customer outstanding with ageing'], ['r14', 'R14 Vendor payable with ageing'], ['r15', 'R15 Customer activity'], ['r16', 'R16 Sales register'], ['r12', 'R12 Unbilled cargo']].map(([k, l]) => <li key={k}><Link to={`/cfs/reports?r=${k}`} className="font-medium text-acc hover:underline">{l}</Link></li>)}
            </ul>
            {!can('cfs.invoices.view') && <p className="mt-3 text-[12.5px] text-mut">Money reports open for Accounts and Admin.</p>}
          </Card>
        )}
      </div>
    </>
  )
}
