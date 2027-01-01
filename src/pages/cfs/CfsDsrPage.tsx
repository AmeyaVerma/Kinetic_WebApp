import { compareEta } from '../../lib/etaOrder'
import { useMemo, useState } from 'react'
import { printList } from '../../lib/cfs/printList'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { PageHeader } from '../../components/ui/PageHeader'
import { Button } from '../../components/ui/Button'
import { toast } from '../../components/ui/Toast'
import { useYard, type YardRow } from '../../lib/cfs/yard'
import { useRows, stageOf, fmtDate, daysBetween, exportExcel } from '../../lib/cfs/core'
import { missingColumn } from './jo/data'
import { Pick } from '../../components/cfs/Pickers'
import { Chip, ErrorLine, Input, Note, Pills, Table, Td, Tr, useCan } from '../../components/cfs/ui'
import { tillTone, useStorageTill } from '../../lib/cfs/storageTill'
import { useBackState } from '../../lib/backState'

type Stage = 'all' | 'pipeline' | 'port' | 'incfs' | 'out'
import { useCredits } from '../../lib/cfs/useCredits'
import { invoiceDue, SMALL } from '../../lib/cfs/money'
interface Inv { id: string; job_order_id: string; status: string; total: number; paid_amount: number }

/** DSR (daily status report), the RKS DSR for a CFS: every box on a live job order, one row each. Closed and cancelled jobs drop off.
 *  Customer remark goes on the customer sheet; the internal note never leaves the office. Billing shows a status only, no amounts. */
export function CfsDsrPage() {
  const y = useYard(); const can = useCan()
  const inv = useRows<Inv>('cfs_invoices', { select: 'id, job_order_id, status, total, paid_amount', limit: 20000 })
  const { credits } = useCredits(); const till = useStorageTill(null, y.rows)
  const [stage, setStage] = useBackState<Stage>('cfs-dsr.stage', 'all')
  const [cust, setCust] = useBackState('cfs-dsr.cust', '')
  const [ln, setLn] = useBackState('cfs-dsr.line', '')
  const [q, setQ] = useBackState('cfs-dsr.q', '')
  const [edit, setEdit] = useState<Record<string, { dsr_remark?: string; dsr_internal?: string }>>({})
  const [err, setErr] = useState<string | null>(null)
  const [noCols, setNoCols] = useState(false)

  const bill = useMemo(() => {
    const m = new Map<string, string>()
    for (const i of inv.rows.filter((x) => x.status === 'issued')) {
      const prev = m.get(i.job_order_id)
      const paid = invoiceDue(i, credits) < SMALL
      m.set(i.job_order_id, prev === 'Part paid' || (prev && prev !== (paid ? 'Paid' : 'Invoiced')) ? 'Part paid' : paid ? 'Paid' : 'Invoiced')
    }
    return m
  }, [inv.rows, credits])

  const live = y.rows.filter((r) => !r.jo.closed && !(r.jo as typeof r.jo & { cancelled_at?: string | null }).cancelled_at)
  const where = (r: YardRow): Exclude<Stage, 'all'> => (r.c.cfs_out_date ? 'out' : r.c.cfs_in_date ? 'incfs' : r.c.port_in_date ? 'port' : 'pipeline')
  const customers = [...new Set(live.map((r) => r.jo.customer_name).filter(Boolean) as string[])].sort()
  const lineNames = [...new Set(live.map((r) => r.jo.line).filter(Boolean) as string[])].sort()
  const rows = live
    .filter((r) => (stage === 'all' || where(r) === stage) && (!cust || r.jo.customer_name === cust) && (!ln || r.jo.line === ln))
    .filter((r) => !q || `${r.c.container_no} ${r.jo.jo_no} ${r.jo.bl_no ?? ''} ${r.jo.vessel ?? ''}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => compareEta(a.jo.eta, b.jo.eta, y.today) || a.c.container_no.localeCompare(b.c.container_no))

  const status = (r: YardRow) => {
    const s = stageOf(r.jo, [r.c])
    const custom = r.c.customs_status ? ` · ${r.c.customs_status}` : r.c.rms ? ' · RMS' : ''
    return `${s === 'Draft' ? 'Received' : s}${r.c.cfs_in_date && !r.c.cfs_out_date ? custom : ''}`
  }
  const inDays = (r: YardRow) => (r.c.cfs_in_date ? (daysBetween(r.c.cfs_in_date, r.c.cfs_out_date ?? y.today) ?? 0) + 1 : null)
  const remark = (r: YardRow, k: 'dsr_remark' | 'dsr_internal') => edit[r.c.id]?.[k] ?? ((r.c as unknown as Record<string, string | null>)[k] ?? '')

  const saveRemark = async (r: YardRow, k: 'dsr_remark' | 'dsr_internal') => {
    const v = edit[r.c.id]?.[k]
    if (v === undefined) return
    const { error } = await supabase.from('cfs_containers').update({ [k]: v.trim() || null }).eq('id', r.c.id)
    if (error) { if (missingColumn(error)) setNoCols(true); else setErr(error.message); return }
    toast('Remark saved'); y.reload()
  }

  const head = ['Job order', 'Customer', 'BL', 'Container', 'Size', 'Line', 'Vessel / voyage', 'ETA', 'Port in', 'Port out', 'CFS IN', 'CFS OUT', 'Status', 'Days in CFS', 'Free days', 'Storage paid till', 'Billing', 'Remark']
  const line = (r: YardRow) => {
    const fd = y.fd(r)
    return [r.jo.jo_no, r.jo.customer_name, r.jo.bl_no ?? r.jo.edi_ref, r.c.container_no, r.c.size, r.jo.line, [r.jo.vessel, r.jo.voyage].filter(Boolean).join(' / '), fmtDate(r.jo.eta), fmtDate(r.c.port_in_date), fmtDate(r.c.port_out_date), fmtDate(r.c.cfs_in_date), fmtDate(r.c.cfs_out_date), status(r), inDays(r), fd ? (fd.left >= 0 ? `${fd.left} left` : `${-fd.left} over`) : '', fmtDate(till.map.get(r.c.id)?.paid_till ?? null), bill.get(r.jo.id) ?? 'Not billed', remark(r, 'dsr_remark')]
  }
  const customerSheet = () => {
    if (!cust) { toast('Pick a customer first; the customer sheet holds only that customer’s boxes'); return }
    void exportExcel(`DSR ${cust} ${y.today}`, head, rows.map(line))
  }
  // the line sees its own boxes, without whom they are billed to or whether they are paid
  const lineSheet = () => {
    if (!ln) { toast('Pick a shipping line first; the line sheet holds only that line’s boxes'); return }
    const keep = head.map((h, i) => (['Customer', 'Free days', 'Storage paid till', 'Billing', 'Remark'].includes(h) ? -1 : i)).filter((i) => i >= 0)
    void exportExcel(`DSR ${ln} ${y.today}`, keep.map((i) => head[i]), rows.map((r) => { const l = line(r); return keep.map((i) => l[i]) }))
  }
  // the paper leaves the internal note out, like the two sheets: a printed DSR gets passed on
  const print = () => printList('Daily status report', head, rows.map(line), `${[cust, ln].filter(Boolean).join(' · ') || 'every customer'} · ${rows.length} box${rows.length === 1 ? '' : 'es'} · ${fmtDate(y.today)}`, () => false)
  const office = () => void exportExcel(`DSR ${y.today}`, [...head, 'Internal note'], rows.map((r) => [...line(r), remark(r, 'dsr_internal')]))

  const n = (s: Stage) => live.filter((r) => s === 'all' || where(r) === s).filter((r) => (!cust || r.jo.customer_name === cust) && (!ln || r.jo.line === ln)).length
  return (
    <>
      <PageHeader title="DSR" subtitle="Every box on a live job order."
        actions={<><Button variant="secondary" size="sm" onClick={office}>Excel (office)</Button><Button variant="secondary" size="sm" onClick={customerSheet}>Customer sheet</Button><Button variant="secondary" size="sm" onClick={lineSheet}>Line sheet</Button><Button variant="secondary" size="sm" onClick={print}>PDF</Button></>} />
      <ErrorLine msg={err ?? y.error} />
      {noCols && <Note tone="amber">DSR remarks need the Fedrex database update (SQL 2240). The rest of the DSR works now.</Note>}
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Pick className="w-full max-w-[300px]" noun="customer" none="Every customer" value={cust} onChange={setCust} opts={customers.map((c) => ({ id: c, name: c }))} />
        <Pick className="w-full max-w-[260px]" noun="line" none="Every line" value={ln} onChange={setLn} opts={lineNames.map((c) => ({ id: c, name: c }))} />
        <Input className="max-w-[260px]" placeholder="Container, job order, BL or vessel" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="text-[12.5px] text-mut">The customer and line sheets leave out the internal note and every amount; the line sheet also leaves out the customer.</span>
      </div>
      <Pills value={stage} onChange={setStage} items={[{ key: 'all', label: 'All', n: n('all') }, { key: 'pipeline', label: 'Expected', n: n('pipeline') }, { key: 'port', label: 'At port', n: n('port') }, { key: 'incfs', label: 'In CFS', n: n('incfs') }, { key: 'out', label: 'Out, job open', n: n('out') }]} />
      <Table head={[...head, 'Internal note']} loading={y.loading} empty="No live boxes for this filter.">
        {rows.map((r) => {
          const fd = y.fd(r); const b = bill.get(r.jo.id) ?? 'Not billed'
          return (
            <Tr key={r.c.id} red={!!fd && fd.left < 0 && !r.c.cfs_out_date}>
              <Td bold><Link to={`/cfs/job-orders/${r.jo.id}`} className="text-acc hover:underline">{r.jo.jo_no}</Link></Td><Td>{r.jo.customer_name}</Td><Td>{r.jo.bl_no ?? r.jo.edi_ref}</Td>
              <Td mono>{r.c.container_no}</Td><Td>{r.c.size}</Td><Td>{r.jo.line}</Td><Td>{[r.jo.vessel, r.jo.voyage].filter(Boolean).join(' / ')}</Td><Td>{fmtDate(r.jo.eta)}</Td><Td>{fmtDate(r.c.port_in_date)}</Td><Td>{fmtDate(r.c.port_out_date)}</Td><Td>{fmtDate(r.c.cfs_in_date)}</Td><Td>{fmtDate(r.c.cfs_out_date)}</Td>
              <Td>{status(r)}</Td><Td right>{inDays(r)}</Td>
              <Td>{fd && !r.c.cfs_out_date ? (fd.left >= 0 ? <Chip tone={fd.left <= y.alertDays ? 'amber' : 'green'}>{fd.left} left</Chip> : <Chip tone="red">{-fd.left} over</Chip>) : ''}</Td>
              <Td>{(() => { const t = till.map.get(r.c.id)?.paid_till; return !t ? '' : r.c.cfs_out_date ? fmtDate(t) : <Chip tone={tillTone(t, y.today)}>{fmtDate(t)}</Chip> })()}</Td>
              <Td><Chip tone={b === 'Paid' ? 'green' : b === 'Not billed' ? (r.c.cfs_out_date ? 'red' : 'gray') : 'amber'}>{b}</Chip></Td>
              {(['dsr_remark', 'dsr_internal'] as const).map((k) => (
                <Td key={k} className="min-w-[200px]">{can('cfs.jo.use') ? <Input value={remark(r, k)} placeholder={k === 'dsr_remark' ? 'For the customer' : 'Office only'} onChange={(e) => setEdit({ ...edit, [r.c.id]: { ...edit[r.c.id], [k]: e.target.value } })} onBlur={() => void saveRemark(r, k)} /> : remark(r, k)}</Td>
              ))}
            </Tr>
          )
        })}
      </Table>
    </>
  )
}
