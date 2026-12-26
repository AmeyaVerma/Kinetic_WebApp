import { useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { PageHeader } from '../../components/ui/PageHeader'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { toast } from '../../components/ui/Toast'
import { UploadButton } from '../../components/ui/UploadButton'
import { FxPaidSidebar, type PaidFor } from '../../components/cfs/FxPaidSidebar'
import { Chip, ErrorLine, ExportBar, Input, Note, Pills, Table, Td, Tr, useCan } from '../../components/cfs/ui'
import { useConfig, useRows, fmtDate, fmtDT, inr } from '../../lib/cfs/core'
import { billCounts, billDue, SMALL, toReceive } from '../../lib/cfs/money'
import { useCredits } from '../../lib/cfs/useCredits'
import { readBankTable, type BankFile } from '../../lib/cfs/bankFile'
import { matchLine, type OpenItem } from '../../lib/cfs/bankMatch'
import { useBackState } from '../../lib/backState'

interface Txn { id: string; txn_date: string; narration: string | null; ref: string | null; debit: number; credit: number; balance: number | null; match_status: string; matched_by_name: string | null; fed_at: string }
interface Inv { id: string; invoice_no: string; proforma_no: string | null; status: string; subtotal: number; total: number; paid_amount: number; customer_name: string; job_order_id: string | null; deleted_at: string | null }
interface Bill { id: string; bill_no: string; vendor_name: string; subtotal: number; total: number; paid_amount: number; net_payable: number | null; tds_amount: number | null; status: string | null; job_order_id: string | null }

/** Bank statement: load the bank's Excel or CSV, each line proposes the invoice or bill it is for, and Record opens the Paid panel with that line. Moves no money. */
export function CfsBankPage() {
  const can = useCan(); const use = can('cfs.bank.use'); const me = useAuthStore((s) => s.profile?.name ?? null); const cfg = useConfig()
  const tx = useRows<Txn>('cfs_bank_txns', { order: 'txn_date', limit: 10000 }); const pv = useRows<{ key: string; value: string | null }>('cfs_private')
  const inv = useRows<Inv>('cfs_invoices', { select: 'id, invoice_no, proforma_no, status, subtotal, total, paid_amount, customer_name, job_order_id, deleted_at', limit: 20000 })
  const bills = useRows<Bill>('cfs_bills', { select: 'id, bill_no, vendor_name, subtotal, total, paid_amount, net_payable, tds_amount, status, job_order_id', limit: 20000 }); const { credits } = useCredits()
  const rc = useRows<{ bank_txn_id: string; amount: number }>('cfs_receipts', { select: 'bank_txn_id, amount', build: (q) => q.not('bank_txn_id', 'is', null).is('voided_at', null), limit: 20000 }); const bp = useRows<{ bank_txn_id: string; amount: number }>('cfs_bill_payments', { select: 'bank_txn_id, amount', build: (q) => q.not('bank_txn_id', 'is', null).is('voided_at', null), limit: 20000 })
  const [st, setSt] = useBackState<'open' | 'done' | 'off' | 'all'>('cfs-bank.st', 'open'); const [q, setQ] = useBackState('cfs-bank.q', ''); const [page, setPage] = useState(0)
  const [file, setFile] = useState<{ name: string; read: BankFile } | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  const [pay, setPay] = useState<{ what: PaidFor; line: string } | null>(null)
  const acNo = pv.rows.find((x) => x.key === 'bank_account')?.value ?? ''; const last = tx.rows.reduce((m, t) => (t.fed_at > m ? t.fed_at : m), '')

  const items = useMemo((): OpenItem[] => [
    ...inv.rows.filter((i) => !i.deleted_at && i.status !== 'cancelled').map((i): OpenItem => ({ id: i.id, side: 'in', no: i.invoice_no, no2: i.proforma_no, party: i.customer_name, due: toReceive(i, credits), subtotal: Number(i.subtotal) })),
    ...bills.rows.filter((b) => b.status === 'approved' && billCounts(b)).map((b): OpenItem => ({ id: b.id, side: 'out', no: b.bill_no, party: b.vendor_name, due: billDue(b), subtotal: Number(b.subtotal) }))].filter((i) => i.due >= SMALL), [inv.rows, bills.rows, credits])
  const used = useMemo(() => { const m = new Map<string, number>(); [...rc.rows, ...bp.rows].forEach((r) => m.set(r.bank_txn_id, (m.get(r.bank_txn_id) ?? 0) + Number(r.amount))); return m }, [rc.rows, bp.rows])
  const free = (t: Txn) => Math.max(0, Number(t.credit || t.debit) - (used.get(t.id) ?? 0))
  const state = (t: Txn) => (free(t) < 1 ? 'done' : t.match_status === 'rejected' ? 'off' : 'open')
  const shown = tx.rows.filter((t) => (st === 'all' || state(t) === st) && (!q || `${t.narration ?? ''} ${t.ref ?? ''} ${t.credit || t.debit} ${fmtDate(t.txn_date)}`.toLowerCase().includes(q.toLowerCase())))
  const per = 100; const rows = shown.slice(page * per, page * per + per)
  const reload = () => { tx.reload(); inv.reload(); bills.reload(); rc.reload(); bp.reload() }

  const pick = async (f: File) => {
    setErr(null)
    try { setFile({ name: f.name, read: readBankTable(await (await import('../../lib/cfs/readTable')).readTable(f)) }) } catch (e) { setErr(e instanceof Error ? e.message : 'The file could not be read.') }
  }
  const load = async () => {
    if (!file) return
    setBusy(true); let added = 0, known = 0
    for (let i = 0; i < file.read.rows.length; i += 1000) {
      const { data, error } = await supabase.rpc('cfs_bank_import', { p_rows: file.read.rows.slice(i, i + 1000) })
      if (error) { setBusy(false); setErr(`${added ? `${added} lines were loaded, then it stopped: ` : ''}${error.message}`); setFile(null); reload(); return }
      const d = data as { added: number; known: number }; added += d.added; known += d.known
    }
    setBusy(false); setFile(null); toast(`${added} new line(s) loaded${known ? `, ${known} were here already` : ''}`); setPage(0); reload()
  }
  const mark = async (t: Txn, s: 'rejected' | 'none') => { const { error } = await supabase.from('cfs_bank_txns').update({ match_status: s, matched_by_name: s === 'none' ? null : me }).eq('id', t.id); if (error) setErr(error.message); else tx.reload() }
  const record = (t: Txn, it: OpenItem) => {
    if (it.side === 'in') { const i = inv.rows.find((x) => x.id === it.id)!; setPay({ what: { side: 'in', inv: i, credit: credits.get(i.id) ?? 0 }, line: t.id }) }
    else setPay({ what: { side: 'out', bill: bills.rows.find((x) => x.id === it.id)! }, line: t.id })
  }
  const n = (s: string) => tx.rows.filter((t) => state(t) === s).length
  return (
    <>
      <PageHeader title="Bank" subtitle={`${cfg.map.bank_name || 'Bank'} · account ${acNo ? `•••• ${acNo.slice(-4)}` : 'not set'}. View only: nothing here moves money.`}
        actions={<div className="flex gap-2"><ExportBar name="fedrex-bank" headers={['Date', 'Narration', 'Ref', 'Paid out', 'Paid in', 'Balance', 'Status']} rows={shown.map((t) => [fmtDate(t.txn_date), t.narration, t.ref, t.debit || '', t.credit || '', t.balance, { done: 'Recorded', off: 'Not for an invoice', open: 'To record' }[state(t)]])} />{use && <UploadButton accept=".xlsx,.xls,.csv" onFile={(f) => void pick(f)}>Upload statement</UploadButton>}</div>} />
      <ErrorLine msg={err ?? tx.error} />
      {!tx.loading && <Note tone={last ? 'gray' : 'amber'}>{last ? `Last statement loaded ${fmtDT(last)}. Loading the same days again adds nothing twice.` : 'No statement loaded yet. Download it from net banking as Excel or CSV and upload it here.'}</Note>}
      <div className="pill-row mb-4 flex flex-wrap items-center gap-3"><Pills value={st} onChange={(v) => { setSt(v); setPage(0) }} items={[{ key: 'open', label: 'To record', n: n('open') }, { key: 'done', label: 'Recorded', n: n('done') }, { key: 'off', label: 'Not for an invoice', n: n('off') }, { key: 'all', label: 'All', n: tx.rows.length }]} /><Input className="max-w-[260px]" placeholder="Name, UTR, amount or date" value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} /></div>
      <Table head={['Date', 'Narration', 'Ref', 'Paid out', 'Paid in', 'Looks like', '']} loading={tx.loading} empty={tx.rows.length ? 'Nothing here.' : 'No bank lines yet.'}>
        {rows.map((t) => { const s = state(t); const m = s === 'open' ? matchLine({ ...t, credit: Number(t.credit), debit: Number(t.debit), free: free(t) }, items) : null; const may = m && can(m.item.side === 'in' ? 'cfs.invoices.use' : 'cfs.bills.use'); return (
          <Tr key={t.id}><Td>{fmtDate(t.txn_date)}</Td><Td className="max-w-[340px] whitespace-normal [overflow-wrap:anywhere]">{t.narration}</Td><Td>{t.ref}</Td><Td right>{t.debit ? inr(t.debit) : ''}</Td><Td right>{t.credit ? inr(t.credit) : ''}</Td>
            <Td>{s === 'done' ? <Chip tone="green">Recorded</Chip> : s === 'off' ? <Chip tone="gray">Not for an invoice</Chip> : m ? <span><b className="block text-ink">{m.item.no} · {m.item.party}</b><span className="text-[12px] text-mut">₹ {inr(m.item.due)} due, same {m.why}</span></span> : <span className="text-mut">No match</span>}</Td>
            <Td><span className="flex gap-1">{may && <Button size="sm" onClick={() => record(t, m.item)}>Record</Button>}{use && s === 'open' && <Button size="sm" variant="secondary" onClick={() => void mark(t, 'rejected')}>Not for an invoice</Button>}{use && s === 'off' && <Button size="sm" variant="secondary" onClick={() => void mark(t, 'none')}>Put back</Button>}</span></Td></Tr>) })}
      </Table>
      {shown.length > per && <div className="mt-3 flex items-center justify-end gap-2 text-[13px]"><Button variant="secondary" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-mut">Page {page + 1} of {Math.ceil(shown.length / per)}</span><Button variant="secondary" size="sm" disabled={(page + 1) * per >= shown.length} onClick={() => setPage(page + 1)}>Next</Button></div>}
      {file && <Modal open wide onClose={() => setFile(null)} title="Load this statement" subtitle={file.name} footer={<div className="flex gap-2"><Button variant="secondary" onClick={() => setFile(null)}>Cancel</Button>{file.read.rows.length > 0 && <Button disabled={busy} onClick={() => void load()}>{busy ? 'Loading…' : `Load ${file.read.rows.length} line${file.read.rows.length === 1 ? '' : 's'}`}</Button>}</div>}>
        {file.read.problem ? <Note tone="red">{file.read.problem}</Note> : <><p className="mb-3 text-[13.5px]">Paid in ₹ {inr(file.read.rows.reduce((s, r) => s + r.credit, 0))}, paid out ₹ {inr(file.read.rows.reduce((s, r) => s + r.debit, 0))}. Check these against the statement.{file.read.skipped ? ` ${file.read.skipped} row(s) without a date or amount are left out.` : ''}</p>
          <Table head={['Date', 'Narration', 'Ref', 'Paid out', 'Paid in', 'Balance']}>{file.read.rows.slice(0, 20).map((r) => <Tr key={r.key}><Td>{fmtDate(r.date)}</Td><Td className="max-w-[300px] whitespace-normal [overflow-wrap:anywhere]">{r.narration}</Td><Td>{r.ref}</Td><Td right>{r.debit ? inr(r.debit) : ''}</Td><Td right>{r.credit ? inr(r.credit) : ''}</Td><Td right>{r.balance != null ? inr(r.balance) : ''}</Td></Tr>)}</Table>
          {file.read.rows.length > 20 && <p className="mt-2 text-[12.5px] text-mut">First 20 lines shown.</p>}</>}
      </Modal>}
      {pay && <FxPaidSidebar what={pay.what} bankLine={pay.line} onClose={() => setPay(null)} onChanged={reload} />}
    </>
  )
}
