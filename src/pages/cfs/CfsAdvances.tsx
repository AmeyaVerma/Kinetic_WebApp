import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { toast } from '../../components/ui/Toast'
import { Chip, ErrorLine, ExportBar, Input, Note, Pills, Table, Td, Tr, useCan } from '../../components/cfs/ui'
import { AdvanceForm } from '../../components/cfs/AdvanceForms'
import { FxPdfButtons, useFedrexCompany } from '../../components/cfs/FxPdf'
import { openCfsFile } from '../../components/cfs/FxPaidSidebar'
import { fedrexAdvanceDoc } from '../../lib/cfs/fedrexDoc'
import { advanceSums, KIND, type Advance, type AdvLeft } from '../../lib/cfs/advances'
import { fmtDate, inr, useRows } from '../../lib/cfs/core'
import { SMALL } from '../../lib/cfs/money'
import { useBackState } from '../../lib/backState'

interface Use { id: string; invoice_id: string; advance_id: string; received_on: string; amount: number; tds_amount: number; voided_at: string | null }
interface InvRef { id: string; invoice_no: string; proforma_no?: string | null; status: string }
interface Cust { id: string; name: string; gstin: string | null; address: string | null }

/** Advances and deposits of customers (tab of Sales invoices): what came in, what invoices took, what was given back and what is left. */
export function AdvancesTab({ invs, adding, onAdded }: { invs: InvRef[]; /** "+ New" on the page opens the form */ adding: boolean; onAdded: () => void }) {
  const can = useCan(); const use = can('cfs.invoices.use'); const fx = useFedrexCompany()
  const adv = useRows<Advance>('cfs_advances', { order: 'created_at', limit: 5000 })
  const uses = useRows<Use>('cfs_receipts', { select: 'id, invoice_id, advance_id, received_on, amount, tds_amount, voided_at', build: (x) => x.not('advance_id', 'is', null), order: 'received_on', limit: 10000 })
  const customers = useRows<Cust>('cfs_customers', { select: 'id, name, gstin, address', limit: 5000 })
  const jobs = useRows<{ id: string; jo_no: string | null }>('cfs_job_orders', { select: 'id, jo_no', limit: 10000 }); const joOf = (a: Advance) => (a.job_order_id ? jobs.rows.find((j) => j.id === a.job_order_id)?.jo_no ?? '' : '')
  const [left, setLeft] = useState<AdvLeft[] | null>(null); const [err, setErr] = useState<string | null>(null)
  const [q, setQ] = useBackState('cfs-advances.q', ''); const [st, setSt] = useBackState<'open' | 'used' | 'void' | 'all'>('cfs-advances.st', 'open')
  const [open, setOpen] = useState<string | null>(null); const [back, setBack] = useState(false); const [voiding, setVoiding] = useState<string | null>(null); const [why, setWhy] = useState('')
  const readLeft = useCallback(async () => { const { data, error } = await supabase.rpc('cfs_advances_left'); if (error) setErr(error.message); else setLeft(data as AdvLeft[]) }, [])
  useEffect(() => { void readLeft() }, [readLeft])
  const reload = () => { adv.reload(); uses.reload(); void readLeft() }

  const sums = useMemo(() => advanceSums(adv.rows, left ?? []), [adv.rows, left])
  const state = (x: (typeof sums)[number]) => (x.a.voided_at ? 'void' : x.left < SMALL ? 'used' : 'open')
  const shown = sums.filter((x) => (st === 'all' || state(x) === st) && (!q || `${x.a.adv_no} ${x.a.customer_name} ${x.a.reference} ${joOf(x.a)} ${x.a.amount}`.toLowerCase().includes(q.toLowerCase())))
  const held = sums.reduce((s, x) => s + x.left, 0); const n = (s: string) => sums.filter((x) => state(x) === s).length
  const cur = sums.find((x) => x.a.id === open)
  const invNo = (id: string) => { const i = invs.find((x) => x.id === id); return i ? (i.status === 'draft' ? i.proforma_no || i.invoice_no : i.invoice_no) : 'Invoice' }
  const paper = (a: Advance) => { const c = customers.rows.find((x) => x.id === a.customer_id); return { paper: fedrexAdvanceDoc(a, a.of_id ? adv.rows.find((x) => x.id === a.of_id)?.adv_no ?? null : null, c ?? null, fx.co) } }
  const voidIt = async (id: string) => {
    if (!why.trim()) { setErr('Type the reason for voiding.'); return }
    const { error } = await supabase.from('cfs_advances').update({ voided_at: new Date().toISOString(), void_reason: why.trim() }).eq('id', id)
    if (error) { setErr(error.message); return }
    setErr(null); setVoiding(null); setWhy(''); toast('Voided'); reload()
  }
  const voidBit = (id: string) => voiding === id
    ? <span className="flex items-center gap-1"><Input aria-label="Reason for voiding" placeholder="Reason" value={why} onChange={(e) => setWhy(e.target.value)} /><Button size="sm" onClick={() => void voidIt(id)}>Void</Button></span>
    : <button type="button" className="text-[12.5px] text-mut hover:underline" onClick={() => { setVoiding(id); setWhy(''); setErr(null) }}>Void</button>
  const tone = { open: 'green', used: 'gray', void: 'red' } as const; const word = { open: 'In hand', used: 'Used up', void: 'Voided' } as const
  return (
    <>
      <ErrorLine msg={open ? null : err ?? adv.error} />
      <div className="pill-row mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3"><Pills value={st} onChange={setSt} items={[{ key: 'open', label: 'In hand', n: n('open') }, { key: 'used', label: 'Used up', n: n('used') }, { key: 'void', label: 'Voided', n: n('void') }, { key: 'all', label: 'All', n: sums.length }]} /><Input className="max-w-[240px]" placeholder="Customer, number, UTR" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <span className="flex items-center gap-3 text-[13px]"><span>In hand: <b className="font-mono">₹ {inr(held)}</b></span><ExportBar name="fedrex-advances" headers={['Number', 'Date', 'Customer', 'Kind', 'Mode', 'UTR / reference', 'Amount', 'Used on invoices', 'Given back', 'Left', 'Status']} rows={shown.map((x) => [x.a.adv_no, fmtDate(x.a.received_on), x.a.customer_name, KIND[x.a.kind], x.a.mode, x.a.reference, Number(x.a.amount), x.used, x.back, x.left, word[state(x)]])} /></span></div>
      <Table head={['Number', 'Date', 'Customer', 'Kind', 'UTR / reference', 'Amount', 'Used', 'Given back', 'Left', 'Status']} loading={adv.loading || (!left && !err)} empty={sums.length ? 'Nothing here.' : 'No advance or deposit yet. Record one with + New, or from a line on the Bank page.'}>
        {shown.map((x) => <Tr key={x.a.id} onClick={() => { setErr(null); setOpen(x.a.id) }}><Td bold>{x.a.adv_no}</Td><Td>{fmtDate(x.a.received_on)}</Td><Td>{x.a.customer_name}</Td><Td>{KIND[x.a.kind]}{joOf(x.a) && <span className="block text-[12px] text-mut">{joOf(x.a)}</span>}</Td><Td mono>{x.a.reference}</Td><Td right>{inr(Number(x.a.amount))}</Td><Td right>{x.used ? inr(x.used) : ''}</Td><Td right>{x.back ? inr(x.back) : ''}</Td><Td right bold>{inr(x.left)}</Td><Td><Chip tone={tone[state(x)]}>{word[state(x)]}</Chip></Td></Tr>)}
      </Table>
      {cur && !back && <Modal open wide onClose={() => { setOpen(null); setVoiding(null); setErr(null) }} title={`${KIND[cur.a.kind]} ${cur.a.adv_no}`} subtitle={`${joOf(cur.a) ? `${joOf(cur.a)} · ` : ''}${cur.a.customer_name} · ₹ ${inr(Number(cur.a.amount))} on ${fmtDate(cur.a.received_on)}, ${cur.a.mode} ${cur.a.reference}`}
        footer={<div className="flex flex-wrap items-center gap-2">{!cur.a.voided_at && <FxPdfButtons make={() => paper(cur.a)} name={cur.a.adv_no} label="receipt" />}{use && cur.left >= SMALL && <Button onClick={() => setBack(true)}>Give back</Button>}</div>}>
        <ErrorLine msg={err} />
        {cur.a.voided_at && <Note tone="red">Voided: {cur.a.void_reason}</Note>}
        <p className="mb-4 text-[13.5px]">Left: <b className="font-mono">₹ {inr(cur.left)}</b>{cur.a.bank_txn_id ? ' · bank line matched' : ''}{cur.a.advice_path ? <> · <button type="button" className="text-acc hover:underline" onClick={() => void openCfsFile(cur.a.advice_path!)}>Payment advice</button></> : ''}{cur.a.created_by_name ? ` · recorded by ${cur.a.created_by_name}` : ''}{cur.a.note ? ` · ${cur.a.note}` : ''}{can('cfs.masters.view') && <> · <Link to={`/cfs/masters?tab=customers&open=${cur.a.customer_id}&page=money`} className="text-acc hover:underline">Customer’s ledger</Link></>}</p>
        <Table head={['Date', 'What', 'Amount', '']} empty="Not used yet.">
          {uses.rows.filter((u) => u.advance_id === cur.a.id).map((u) => { const off = u.voided_at || invs.find((i) => i.id === u.invoice_id)?.status === 'cancelled'; return <Tr key={u.id}><Td>{fmtDate(u.received_on)}</Td><Td><Link to={`/cfs/invoices/${u.invoice_id}`} className="text-acc hover:underline">{invNo(u.invoice_id)}</Link></Td><Td right><span className={off ? 'text-mut line-through' : ''}>{inr(Number(u.amount))}</span></Td><Td>{u.voided_at ? 'Voided' : off ? 'Invoice cancelled, money is back here' : ''}</Td></Tr> })}
          {adv.rows.filter((r) => r.of_id === cur.a.id).map((r) => <Tr key={r.id}><Td>{fmtDate(r.received_on)}</Td><Td>Given back, {r.adv_no}, {r.mode} {r.reference}</Td><Td right><span className={r.voided_at ? 'text-mut line-through' : ''}>{inr(Number(r.amount))}</span></Td><Td>{r.voided_at ? `Voided: ${r.void_reason}` : <span className="flex items-center gap-3"><FxPdfButtons compact make={() => paper(r)} name={r.adv_no} />{use && voidBit(r.id)}</span>}</Td></Tr>)}
        </Table>
        {use && !cur.a.voided_at && cur.left >= Number(cur.a.amount) - 0.005 && <div className="mt-3 flex items-center gap-2 text-[12.5px] text-mut">Recorded by mistake? {voidBit(cur.a.id)}</div>}
      </Modal>}
      {cur && back && <AdvanceForm of={cur.a} left={cur.left} onClose={() => setBack(false)} onDone={() => { setBack(false); reload() }} />}
      {adding && <AdvanceForm onClose={onAdded} onDone={() => { onAdded(); reload() }} />}
    </>
  )
}
