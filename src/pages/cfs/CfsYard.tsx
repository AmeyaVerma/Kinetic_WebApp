import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { PageHeader } from '../../components/ui/PageHeader'
import { Button } from '../../components/ui/Button'
import { toast } from '../../components/ui/Toast'
import { askText } from '../../components/ui/askText'
import { useYard, type YardRow } from '../../lib/cfs/yard'
import { useCfsTenant, useRows, daysBetween, fmtDate, inr, todayIso } from '../../lib/cfs/core'
import { containerServices, type SvcBox, type TAddonD, type TLineD } from '../../lib/cfs/charges'
import { Card, Chip, ErrorLine, ExportBar, Input, Lab, Note, Pills, Table, Td, Tr, useCan } from '../../components/cfs/ui'
import { Stat } from '../../components/ops/ui'
import { FxHeroFigures } from '../../components/cfs/FxCards'
import { playMoment } from '../../lib/moments'
import { FreeDaysBar } from '../../components/ui/Moments'
import { useBackState } from '../../lib/backState'

/** Writes one container change and one history line, so who/when/what is always kept. */
function useStep() {
  const tenant = useCfsTenant()
  const me = useAuthStore((s) => s.profile?.name ?? null)
  return async (r: YardRow, patch: Record<string, unknown>, kind: string, detail: string, reason?: string) => {
    const { error } = await supabase.from('cfs_containers').update(patch).eq('id', r.c.id)
    if (error) return error.message
    await supabase.from('cfs_jo_events').insert({ tenant_id: tenant, job_order_id: r.jo.id, container_id: r.c.id, kind, detail: `${r.c.container_no}: ${detail}`, reason: reason ?? null, by_name: me })
    return null
  }
}

const cols = ['Container', 'Job order', 'Customer', 'Line', 'CFS', 'Type']
const base = (r: YardRow) => [
  <Td key="c" bold mono>{r.c.container_no}</Td>,
  <Td key="j"><Link className="hover:underline" to={`/cfs/job-orders/${r.jo.id}`}>{r.jo.jo_no}</Link></Td>,
  <Td key="u">{r.jo.customer_name}</Td>, <Td key="l">{r.jo.line}</Td>, <Td key="p">{r.jo.partner_code}</Td>, <Td key="t">{r.jo.jo_type}</Td>,
]

// ------------------------------------------------------------------ pipeline
export function CfsPipelinePage() {
  const y = useYard(); const can = useCan(); const step = useStep()
  const [err, setErr] = useState<string | null>(null)
  const [dates, setDates] = useState<Record<string, string>>({})
  const [f, setF] = useBackState<'all' | 'soon' | 'late'>('cfs-pipeline.f', 'all')
  const days = (r: YardRow) => (r.jo.eta ? daysBetween(y.today, r.jo.eta) : null)
  const rows = y.pipeline.filter((r) => f === 'all' || (f === 'soon' ? (days(r) ?? 99) >= 0 && (days(r) ?? 99) <= y.ahead : (days(r) ?? 0) < 0))
  const mark = async (r: YardRow) => {
    const d = dates[r.c.id] || todayIso()
    const e = await step(r, { port_in_date: d }, 'port_in', `port in ${d}`)
    if (e) setErr(e); else { toast('Port in recorded'); y.reload() }
  }
  return (
    <>
      <PageHeader title="Pipeline" subtitle="Boxes expected, by ETA." actions={<ExportBar name="pipeline" headers={[...cols, 'ETA']} rows={rows.map((r) => [r.c.container_no, r.jo.jo_no, r.jo.customer_name, r.jo.line, r.jo.partner_code, r.jo.jo_type, r.jo.eta])} />} />
      <FxHeroFigures>{[
        <Stat key="a" label="In the pipeline" value={y.loading ? undefined : y.pipeline.length} note={`${new Set(y.pipeline.map((r) => r.jo.id)).size} job orders`} onClick={() => setF('all')} />,
        <Stat key="s" label={`Due in ${y.ahead} days`} value={y.loading ? undefined : y.arriving.length} note="Boxes by ETA" onClick={() => setF('soon')} />,
        <Stat key="l" label="ETA passed" value={y.loading ? undefined : y.pipeline.filter((r) => (days(r) ?? 0) < 0).length} tone={y.pipeline.some((r) => (days(r) ?? 0) < 0) ? 'danger' : undefined} note="No port-in date yet" onClick={() => setF('late')} />,
      ]}</FxHeroFigures>
      <ErrorLine msg={err ?? y.error} />
      <Pills value={f} onChange={setF} items={[{ key: 'all', label: 'All', n: y.pipeline.length }, { key: 'soon', label: `Next ${y.ahead} days`, n: y.arriving.length }, { key: 'late', label: 'ETA passed', n: y.pipeline.filter((r) => (days(r) ?? 0) < 0).length }]} />
      <Table head={[...cols, 'ETA', 'In', '']} loading={y.loading} art="gate" empty="Nothing in the pipeline.">
        {rows.map((r) => { const d = days(r); return (
          <Tr key={r.c.id}>{base(r)}<Td>{fmtDate(r.jo.eta)}</Td><Td>{d == null ? '' : d < 0 ? <Chip tone="red">{-d} days late</Chip> : <Chip tone={d <= y.ahead ? 'amber' : 'gray'}>{d} days</Chip>}</Td>
            <Td>{can('cfs.port.use') && <div className="flex gap-2"><Input type="date" className="w-[150px]" value={dates[r.c.id] ?? ''} onChange={(e) => setDates({ ...dates, [r.c.id]: e.target.value })} /><Button size="sm" onClick={() => mark(r)}>Port in</Button></div>}</Td></Tr>) })}
      </Table>
    </>
  )
}

// ------------------------------------------------------------------ port pendency
export function CfsPortPage() {
  const y = useYard(); const can = useCan(); const step = useStep()
  const [err, setErr] = useState<string | null>(null)
  const [dates, setDates] = useState<Record<string, string>>({})
  const [fd, setFd] = useState<Record<string, string>>({})
  const age = (r: YardRow) => daysBetween(r.c.port_in_date, y.today) ?? 0
  const cfsIn = async (r: YardRow) => {
    const d = dates[r.c.id] || todayIso()
    const free = fd[r.c.id] !== undefined && fd[r.c.id] !== '' ? Number(fd[r.c.id]) : null
    const e = await step(r, { cfs_in_date: d, ...(free != null ? { free_days: free } : {}) }, 'cfs_in', `CFS IN ${d}${free != null ? `, ${free} free days` : ''}`)
    if (e) setErr(e); else { toast('CFS IN recorded: free days start today (day 1)'); playMoment('gatein', 'In the CFS', r.c.container_no); y.reload() }
  }
  return (
    <>
      <PageHeader title="Port pendency" subtitle={`Boxes at the port, not yet in the CFS. Red after ${y.redDays} days.`} actions={<ExportBar name="port-pendency" headers={[...cols, 'Port in', 'Days at port']} rows={y.port.map((r) => [r.c.container_no, r.jo.jo_no, r.jo.customer_name, r.jo.line, r.jo.partner_code, r.jo.jo_type, r.c.port_in_date, age(r)])} />} />
      <FxHeroFigures>{[
        <Stat key="a" label="At the port" value={y.loading ? undefined : y.port.length} note="Not yet in the CFS" />,
        <Stat key="r" label={`Over ${y.redDays} days`} value={y.loading ? undefined : y.port.filter((r) => (daysBetween(r.c.port_in_date, y.today) ?? 0) > y.redDays).length} tone={y.port.some((r) => (daysBetween(r.c.port_in_date, y.today) ?? 0) > y.redDays) ? 'danger' : undefined} note="Port pendency running" />,
        <Stat key="p" label="Coming next" value={y.loading ? undefined : y.arriving.length} note={`Due in ${y.ahead} days`} to="/cfs/pipeline" />,
      ]}</FxHeroFigures>
      <ErrorLine msg={err ?? y.error} />
      <Table head={[...cols, 'Port in', 'At port', 'CFS IN date', 'Free days', '']} loading={y.loading} art="yard" empty="No container is waiting at the port.">
        {y.port.map((r) => (
          <Tr key={r.c.id} red={age(r) > y.redDays}>{base(r)}<Td>{fmtDate(r.c.port_in_date)}</Td><Td><Chip tone={age(r) > y.redDays ? 'red' : 'gray'}>{age(r)} days</Chip></Td>
            {can('cfs.incfs.use') ? <><Td><Input type="date" className="w-[150px]" value={dates[r.c.id] ?? ''} onChange={(e) => setDates({ ...dates, [r.c.id]: e.target.value })} /></Td><Td><Input className="w-[80px]" inputMode="numeric" placeholder="per tariff" value={fd[r.c.id] ?? ''} onChange={(e) => setFd({ ...fd, [r.c.id]: e.target.value })} /></Td><Td><Button size="sm" onClick={() => cfsIn(r)}>CFS IN</Button></Td></> : <><Td /><Td /><Td /></>}</Tr>
        ))}
      </Table>
    </>
  )
}

// ------------------------------------------------------------------ in CFS
export function CfsInCfsPage() {
  const y = useYard(); const nav = useNavigate()
  const [f, setF] = useBackState<'all' | 'ending' | 'long' | 'over'>('cfs-incfs.f', 'all')
  const rows = y.inCfs.filter((r) => f === 'all' || (f === 'ending' && y.freeEnding.includes(r)) || (f === 'long' && y.longOut.includes(r)) || (f === 'over' && (y.fd(r)?.left ?? 0) < 0))
  const dayNo = (r: YardRow) => (daysBetween(r.c.cfs_in_date, y.today) ?? 0) + 1
  return (
    <>
      <PageHeader title="In CFS" subtitle="The CFS IN date is day 1 of the free days." actions={<ExportBar name="in-cfs" headers={[...cols, 'CFS IN', 'Day', 'Free days left']} rows={rows.map((r) => [r.c.container_no, r.jo.jo_no, r.jo.customer_name, r.jo.line, r.jo.partner_code, r.jo.jo_type, r.c.cfs_in_date, dayNo(r), y.fd(r)?.left ?? ''])} />} />
      <ErrorLine msg={y.error} />
      <FxHeroFigures>{[
        <Stat key="a" label="In CFS now" value={y.loading ? undefined : y.inCfs.length} note={`${y.teu} TEU`} onClick={() => setF('all')} />,
        <Stat key="e" label="Free days ending" value={y.loading ? undefined : y.freeEnding.length} tone={y.freeEnding.length ? 'warn' : undefined} note={`Within ${y.alertDays} days`} onClick={() => setF('ending')} />,
        <Stat key="o" label="Past free days" value={y.loading ? undefined : y.inCfs.filter((r) => (y.fd(r)?.left ?? 0) < 0).length} tone={y.inCfs.some((r) => (y.fd(r)?.left ?? 0) < 0) ? 'danger' : undefined} note="Ground rent running" onClick={() => setF('over')} />,
        <Stat key="l" label="Long outstanding" value={y.loading ? undefined : y.longOut.length} tone={y.longOut.length ? 'danger' : undefined} note={`Over ${y.longDays} days`} onClick={() => setF('long')} />,
      ]}</FxHeroFigures>
      <Pills value={f} onChange={setF} items={[{ key: 'all', label: 'All', n: y.inCfs.length }, { key: 'ending', label: 'Free days ending', n: y.freeEnding.length }, { key: 'over', label: 'Free days over', n: y.inCfs.filter((r) => (y.fd(r)?.left ?? 0) < 0).length }, { key: 'long', label: 'Long outstanding', n: y.longOut.length }]} />
      <Table head={[...cols, 'CFS IN', 'Day', 'Free days', 'Customs']} loading={y.loading} art="yard" empty="Nothing in the CFS.">
        {rows.map((r) => { const d = y.fd(r); return (
          <Tr key={r.c.id} onClick={() => nav(`/cfs/job-orders/${r.jo.id}`)}>{base(r)}<Td>{fmtDate(r.c.cfs_in_date)}</Td><Td right>{dayNo(r)}</Td>
            <Td>{d ? (d.left >= 0 ? <Chip tone={d.left <= y.alertDays ? 'amber' : 'green'}>{d.left} left</Chip> : <Chip tone="red">{-d.left} over</Chip>) : <span className="text-mut">not set</span>}{d && !!r.c.free_days && <FreeDaysBar left={d.left} total={r.c.free_days} warn={y.alertDays} />}</Td><Td>{r.c.customs_status ?? <span className="text-mut">none</span>}</Td></Tr>) })}
      </Table>
    </>
  )
}

// ------------------------------------------------------------------ customs
type Pat = Partial<{ rms: boolean; below25: boolean; above25: boolean; scan_type: 'NA' | 'D' | 'M'; scan_done: boolean; customs_status: string | null }>

export function CfsCustomsPage() {
  const y = useYard(); const can = useCan(); const step = useStep()
  const lines = useRows<TLineD>('cfs_tariff_lines', { limit: 5000 })
  const addons = useRows<TAddonD>('cfs_tariff_addons', { limit: 5000 })
  const tariffs = useRows<{ id: string; storage_rate: number | null }>('cfs_tariffs', { select: 'id, storage_rate', limit: 2000 })
  const [err, setErr] = useState<string | null>(null)
  const [f, setF] = useBackState<'todo' | 'all'>('cfs-customs.f', 'todo')
  const money = can('cfs.tariffs.view') || can('cfs.invoices.view')
  const rows = y.inCfs.filter((r) => f === 'all' || r.c.customs_status !== 'Cleared')

  const patch = async (r: YardRow, p: Pat, what: string) => {
    const next = { ...r.c, ...p }
    if (next.rms && (next.below25 || next.above25)) { setErr('RMS cannot go with an examination tick.'); return }
    if (next.below25 && next.above25) { setErr('Below 25% and above 25% cannot both be ticked.'); return }
    setErr(null)
    const e = await step(r, p as Record<string, unknown>, 'customs', what)
    if (e) setErr(e); else y.reload()
  }
  const services = (r: YardRow) => containerServices(r.c as unknown as SvcBox, r.jo, { lines: lines.rows, addons: addons.rows, defs: [], storageRate: tariffs.rows.find((t) => t.id === r.jo.tariff_id)?.storage_rate ?? null, today: y.today })
  const exam = (c: YardRow['c']) => (c.below25 ? 'below' : c.above25 ? 'above' : 'none')

  return (
    <>
      <PageHeader title="Customs status" subtitle="RMS, exam and scan per box. These draft the invoice lines." actions={<ExportBar name="customs-status" headers={[...cols, 'RMS', 'Examine', 'Scan', 'Status']} rows={rows.map((r) => [r.c.container_no, r.jo.jo_no, r.jo.customer_name, r.jo.line, r.jo.partner_code, r.jo.jo_type, r.c.rms ? 'Y' : '', r.c.below25 ? 'below 25%' : r.c.above25 ? 'above 25%' : '', r.c.scan_type, r.c.customs_status ?? ''])} />} />
      <FxHeroFigures>{[
        <Stat key="t" label="Not cleared" value={y.loading ? undefined : y.inCfs.filter((r) => r.c.customs_status !== 'Cleared').length} tone={y.customsPending.length ? 'warn' : undefined} note="Inside the CFS" onClick={() => setF('todo')} />,
        <Stat key="x" label="Examined or scanned" value={y.loading ? undefined : y.inCfs.filter((r) => r.c.below25 || r.c.above25 || r.c.scan_done).length} note="Charges go to the draft invoice" onClick={() => setF('all')} />,
        <Stat key="c" label="Cleared, not out" value={y.loading ? undefined : y.cleared.length} note="Ready for delivery" to="/cfs/out" />,
      ]}</FxHeroFigures>
      <ErrorLine msg={err ?? y.error} />
      <Note>RMS blocks Examine. Examine is None, below 25% or above 25%. Scan is NA (none), D scan or M scan. Each container is set on its own.</Note>
      <Pills value={f} onChange={setF} items={[{ key: 'todo', label: 'Not cleared', n: y.inCfs.filter((r) => r.c.customs_status !== 'Cleared').length }, { key: 'all', label: 'All in CFS', n: y.inCfs.length }]} />
      <div className="space-y-4">
        {rows.map((r) => {
          const sv = services(r); const total = sv.rows.reduce((s, x) => s + (x.rate ?? 0) * x.qty, 0); const noPrice = sv.rows.some((x) => x.rate == null)
          const lock = !can('cfs.customs.use')
          const sel = 'rounded-[8px] border border-line bg-card px-2 py-1 text-[13px] disabled:opacity-40'
          return (
            <Card key={r.c.id} title={<span className="font-mono">{r.c.container_no}</span>} right={<span className="text-[12.5px] text-mut">{r.jo.jo_no} · {r.jo.customer_name} · {r.c.size} · {r.jo.partner_code}</span>}>
              <div className="grid gap-5 lg:grid-cols-[1fr_1fr]">
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <label className="flex items-center gap-2 text-[13.5px]"><input type="checkbox" className="accent-[var(--acc)]" disabled={lock} checked={r.c.rms} onChange={(e) => patch(r, e.target.checked ? { rms: true, below25: false, above25: false } : { rms: false }, `RMS ${e.target.checked ? 'ticked' : 'cleared'}`)} />RMS</label>
                  <label className="flex items-center gap-2 text-[13.5px]">Examine
                    <select className={sel} disabled={lock || r.c.rms} value={exam(r.c)} onChange={(e) => patch(r, { below25: e.target.value === 'below', above25: e.target.value === 'above' }, `examine ${e.target.value}`)}><option value="none">None</option><option value="below">Below 25%</option><option value="above">Above 25%</option></select></label>
                  <label className="flex items-center gap-2 text-[13.5px]">Scan
                    <select className={sel} disabled={lock} value={r.c.scan_type} onChange={(e) => patch(r, { scan_type: e.target.value as 'NA' | 'D' | 'M' }, `scan ${e.target.value}`)}><option value="NA">NA</option><option value="D">D scan</option><option value="M">M scan</option></select></label>
                  <label className="flex items-center gap-2 text-[13.5px]">Status
                    <select className={sel} disabled={lock} value={r.c.customs_status ?? ''} onChange={(e) => patch(r, { customs_status: e.target.value || null }, `customs ${e.target.value || 'status cleared'}`)}><option value="">Not started</option><option>Pending</option><option>Examined</option><option>Cleared</option></select></label>
                </div>
                {money ? (
                  <div className="text-[13px]"><b className="mb-1 block text-[12px] uppercase tracking-[0.06em] text-mut">Draft invoice lines</b>
                    {sv.rows.map((x, i) => <div key={i} className="flex justify-between border-b border-line py-1"><span>{x.label}{x.qty > 1 ? ` x ${x.qty}` : ''}</span><span className={x.rate == null ? 'text-wa' : ''}>{x.rate == null ? 'no price' : inr(x.rate * x.qty)}</span></div>)}
                    <div className="flex justify-between pt-1.5 font-semibold"><span>Total before GST</span><span>{inr(total)}</span></div>
                    {(noPrice || sv.notes.length > 0) && <p className="mt-1 text-[12px] text-wa">{sv.notes.join(' ') || 'A line has no price in the tariff and counts as zero until it is set.'}</p>}
                  </div>
                ) : <p className="text-[13px] text-mut">Prices are shown to Admin and Accounts only.</p>}
              </div>
            </Card>
          )
        })}
        {!rows.length && <p className="text-sm text-mut">Nothing to show.</p>}
      </div>
    </>
  )
}

// ------------------------------------------------------------------ CFS OUT (documents, NOC, gate out)
interface Lot { id: string; job_order_id: string; lot_no: number; lot_date: string | null; packages: number | null; note: string | null }
interface Noc { id: string; job_order_id: string; lot_id: string | null; noc_no: string | null; noc_at: string | null }

export function CfsOutPage() {
  const y = useYard(); const can = useCan(); const step = useStep(); const tenant = useCfsTenant()
  const me = useAuthStore((s) => s.profile?.name ?? null); const admin = can('cfs.out.override.use')
  const nocs = useRows<Noc>('cfs_noc', { limit: 5000 }); const lots = useRows<Lot>('cfs_lots', { order: 'lot_no', asc: true, limit: 5000 })
  const [sel, setSel] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [veh, setVeh] = useState<Record<string, string>>({})
  const [doc, setDoc] = useState({ boe_no: '', boe_date: '', do_no: '', do_date: '', do_validity: '', ooc_no: '', ooc_date: '' })
  const jos = useMemo(() => y.list.filter((j) => y.rows.some((r) => r.jo.id === j.id && r.c.cfs_in_date && !r.c.cfs_out_date)), [y.list, y.rows])
  const jo = jos.find((j) => j.id === sel) ?? null
  useEffect(() => { if (jo) setDoc({ boe_no: jo.boe_no ?? '', boe_date: jo.boe_date ?? '', do_no: jo.do_no ?? '', do_date: jo.do_date ?? '', do_validity: jo.do_validity ?? '', ooc_no: jo.ooc_no ?? '', ooc_date: jo.ooc_date ?? '' }) }, [jo?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const cs = jo ? y.rows.filter((r) => r.jo.id === jo.id) : []
  const myNocs = jo ? nocs.rows.filter((n) => n.job_order_id === jo.id) : []
  const myLots = jo ? lots.rows.filter((l) => l.job_order_id === jo.id) : []
  const partial = jo?.delivery === 'partial'

  const setFlag = async (k: 'doc_boe' | 'doc_bl' | 'doc_duty' | 'doc_do' | 'doc_ooc', v: boolean) => {
    if (!jo) return
    const { error } = await supabase.from('cfs_job_orders').update({ [k]: v }).eq('id', jo.id)
    if (error) { setErr(error.message); return }
    await supabase.from('cfs_jo_events').insert({ tenant_id: tenant, job_order_id: jo.id, kind: 'docs', detail: `${k.replace('doc_', '').toUpperCase()} ${v ? 'received' : 'unticked'}`, by_name: me })
    y.reload()
  }
  const missing: string[] = []
  if (jo) {
    if (cs.some((r) => r.c.customs_status !== 'Cleared' && !r.c.cfs_out_date)) missing.push('Customs cleared on every container')
    ;(['doc_boe', 'doc_bl', 'doc_duty', 'doc_do', 'doc_ooc'] as const).forEach((k) => { if (!jo[k]) missing.push({ doc_boe: 'Bill of Entry', doc_bl: 'BL', doc_duty: 'Duty paid', doc_do: 'Delivery Order', doc_ooc: 'Out of Charge' }[k]) })
    if (!myNocs.length) missing.push('NOC for gate pass')
  }

  const makeNoc = async (lot: Lot | null) => {
    if (!jo || !tenant) return
    const inRows = cs.filter((r) => !r.c.cfs_out_date && (!lot || r.c.lot_id === lot.id))
    if (!inRows.length) { setErr(lot ? 'Assign containers to this lot first.' : 'No container is left in the CFS.'); return }
    const no = await askText(`NOC number${lot ? ` for lot ${lot.lot_no}` : ''}`)
    if (!no) return
    const { data, error } = await supabase.from('cfs_noc').insert({ tenant_id: tenant, job_order_id: jo.id, lot_id: lot?.id ?? null, noc_no: no, noc_at: new Date().toISOString(), igm_no: jo.igm_no, item_no: jo.item_no, vessel: jo.vessel, consignee: jo.consignee, do_no: jo.do_no, do_date: jo.do_date, do_validity: jo.do_validity, line: jo.line, cha: jo.cha, cargo_desc: jo.cargo_desc, ooc_no: jo.ooc_no, ooc_date: jo.ooc_date, bl_no: jo.bl_no, boe_no: jo.boe_no, boe_date: jo.boe_date, bl_weight: jo.weight, bl_packages: jo.packages, prepared_by: me }).select('id').single()
    if (error) { setErr(error.message); return }
    const pk = inRows.reduce((s, r) => s + (r.c.packages ?? 0), 0); const wt = inRows.reduce((s, r) => s + (r.c.weight ?? 0), 0)
    if (!lot && ((jo.packages != null && pk !== jo.packages) || (jo.weight != null && Math.abs(wt - jo.weight) > 1))) setErr(`Warning: NOC totals (${pk} packages, ${wt} kg) differ from the BL (${jo.packages ?? '?'} packages, ${jo.weight ?? '?'} kg). The NOC was saved; check it.`)
    const { error: e2 } = await supabase.from('cfs_noc_rows').insert(inRows.map((r, i) => ({ tenant_id: tenant, noc_id: data.id, container_id: r.c.id, sr: i + 1, container_no: r.c.container_no, size: r.c.size, ctype: r.c.ctype, vehicle_no: r.c.vehicle_no, packages: r.c.packages, gross_weight: r.c.weight, cfs_in_at: r.c.cfs_in_date })))
    if (e2) { setErr(e2.message); return }
    await supabase.from('cfs_jo_events').insert({ tenant_id: tenant, job_order_id: jo.id, kind: 'noc', detail: `NOC ${no}${lot ? ` for lot ${lot.lot_no}` : ' (full delivery)'}`, by_name: me })
    toast('NOC saved'); nocs.reload(); y.reload()
  }
  const addLot = async () => {
    if (!jo || !tenant) return
    const pk = await askText('Packages in this lot')
    if (pk === null || pk === undefined) return
    const { error } = await supabase.from('cfs_lots').insert({ tenant_id: tenant, job_order_id: jo.id, lot_no: myLots.length + 1, lot_date: todayIso(), packages: pk ? Number(pk) : null })
    if (error) setErr(error.message); else lots.reload()
  }
  const lotPk = myLots.filter((l) => { const b = cs.filter((r) => r.c.lot_id === l.id); return b.length > 0 && b.every((r) => r.c.cfs_out_date) }).reduce((s, l) => s + (l.packages ?? 0), 0)

  const out = async (r: YardRow, override: string | null) => {
    const d = todayIso()
    const e = await step(r, { cfs_out_date: d, vehicle_no: veh[r.c.id] || r.c.vehicle_no || null, ...(override ? { out_override_reason: override } : {}) }, override ? 'override' : 'cfs_out', `CFS OUT ${d}${override ? ' with Admin override' : ''}`, override ?? undefined)
    if (e) setErr(e); else { toast('CFS OUT recorded'); playMoment('gateout', 'Out of the CFS', r.c.container_no); y.reload() }
  }
  const doOut = async (r: YardRow) => {
    setErr(null)
    if (missing.length) {
      if (!admin) { setErr(`CFS OUT is blocked. Still missing: ${missing.join(', ')}.`); return }
      const why = await askText(`Admin override. Still missing: ${missing.join(', ')}. Reason`)
      if (!why) return
      await out(r, why); return
    }
    await out(r, null)
  }

  return (
    <>
      <PageHeader title="CFS OUT" subtitle="Documents, gate pass NOC, then gate out." />
      <FxHeroFigures>{[
        <Stat key="w" label="Waiting for delivery" value={y.loading ? undefined : jos.length} note="Job orders with cargo in CFS" />,
        <Stat key="m" label="Gated out this month" value={y.loading ? undefined : y.out.filter((r) => r.c.cfs_out_date?.slice(0, 7) === y.today.slice(0, 7)).length} note="Boxes" />,
        ...(can('cfs.unbilled.view') ? [<Stat key="n" label="Out, not invoiced" value={y.loading ? undefined : y.outNotInvoiced.length} tone={y.outNotInvoiced.length ? 'warn' : undefined} note="Gated out, no tax invoice" to="/cfs/reports" />] : []),
      ]}</FxHeroFigures>
      <ErrorLine msg={err ?? y.error} />
      <div className="grid gap-5 xl:grid-cols-[320px_1fr]">
        <Card title="Job orders with cargo in CFS" pad={false}>
          <ul>{jos.map((j) => <li key={j.id}><button type="button" onClick={() => { setSel(j.id); setErr(null) }} className={`block w-full border-b border-line px-4 py-3 text-left text-[13.5px] hover:bg-hov ${sel === j.id ? 'bg-accs' : ''}`}><b>{j.jo_no}</b> <span className="text-mut">{j.partner_code} · {j.jo_type}</span><br /><span className="text-mut">{j.customer_name}</span></button></li>)}{!jos.length && <li className="p-4 text-sm text-mut">Nothing waiting for delivery.</li>}</ul>
        </Card>
        {!jo ? <Card><p className="text-sm text-mut">Choose a job order on the left.</p></Card> : (
          <div className="space-y-5">
            <Card title={`Delivery documents · ${jo.jo_no}`} right={missing.length ? <Chip tone="amber">{missing.length} step(s) missing</Chip> : <Chip tone="green">Ready for CFS OUT</Chip>}>
              <div className="grid gap-3 sm:grid-cols-2">
                {([['doc_boe', 'Bill of Entry', 'boe_no', 'boe_date'], ['doc_bl', 'BL', null, null], ['doc_duty', 'Duty paid', null, null], ['doc_do', 'Delivery Order', 'do_no', 'do_date'], ['doc_ooc', 'Out of Charge', 'ooc_no', 'ooc_date']] as const).map(([k, label, nk, dk]) => (
                  <div key={k} className="rounded-[10px] border border-line p-3"><label className="flex items-center gap-2 text-[13.5px] font-semibold"><input type="checkbox" className="accent-[var(--acc)]" disabled={!can('cfs.docs.use')} checked={jo[k]} onChange={(e) => setFlag(k, e.target.checked)} />{label}</label>
                    {nk && dk && <div className="mt-2 grid grid-cols-2 gap-2"><Input placeholder="Number" disabled={!can('cfs.docs.use')} value={doc[nk]} onChange={(e) => setDoc({ ...doc, [nk]: e.target.value })} onBlur={() => doc[nk] !== (jo[nk] ?? '') && supabase.from('cfs_job_orders').update({ [nk]: doc[nk] || null }).eq('id', jo.id).then(() => y.reload())} /><Input type="date" disabled={!can('cfs.docs.use')} value={doc[dk]} onChange={(e) => setDoc({ ...doc, [dk]: e.target.value })} onBlur={() => doc[dk] !== (jo[dk] ?? '') && supabase.from('cfs_job_orders').update({ [dk]: doc[dk] || null }).eq('id', jo.id).then(() => y.reload())} /></div>}
                    {k === 'doc_do' && <Lab label="DO validity"><Input type="date" disabled={!can('cfs.docs.use')} value={doc.do_validity} onChange={(e) => setDoc({ ...doc, do_validity: e.target.value })} onBlur={() => supabase.from('cfs_job_orders').update({ do_validity: doc.do_validity || null }).eq('id', jo.id).then(() => y.reload())} /></Lab>}
                  </div>
                ))}
              </div>
            </Card>

            <Card title="NOC for gate pass" right={partial ? 'Partial delivery: one NOC per lot' : 'Full delivery: one NOC for the job order'}>
              {partial ? (
                <>
                  <Note tone={lotPk === (jo.packages ?? lotPk) ? 'green' : 'amber'}>Delivered {lotPk} of {jo.packages ?? '?'} packages on the BL. Balance in CFS: {jo.packages != null ? jo.packages - lotPk : '?'}.</Note>
                  {myLots.map((l) => { const n = myNocs.find((x) => x.lot_id === l.id); return (
                    <div key={l.id} className="flex items-center justify-between border-b border-line py-2 text-[13.5px]"><span>Lot {l.lot_no} · {l.packages ?? '?'} packages · {fmtDate(l.lot_date)}</span>
                      {n ? <Chip tone="green">NOC {n.noc_no}</Chip> : can('cfs.noc.use') && <Button size="sm" variant="secondary" onClick={() => makeNoc(l)}>Make NOC</Button>}</div>) })}
                  {can('cfs.noc.use') && <div className="pt-3"><Button size="sm" variant="secondary" onClick={addLot}>+ Add lot</Button></div>}
                  <p className="mt-2 text-[12px] text-mut">Set a container&apos;s lot on its job order screen. Containers without a lot go on the next NOC.</p>
                </>
              ) : myNocs[0] ? <Chip tone="green">NOC {myNocs[0].noc_no}</Chip> : can('cfs.noc.use') ? <Button onClick={() => makeNoc(null)}>Make NOC for the job order</Button> : <p className="text-sm text-mut">No NOC yet.</p>}
            </Card>

            <Card title="Gate out per container" pad={false}>
              <Table head={['Container', 'Vehicle', 'CFS IN', 'Customs', '']} empty="No containers.">
                {cs.map((r) => (
                  <Tr key={r.c.id}><Td bold mono>{r.c.container_no}</Td>
                    <Td>{r.c.cfs_out_date ? r.c.vehicle_no : <Input className="w-[140px]" placeholder="Vehicle no" value={veh[r.c.id] ?? r.c.vehicle_no ?? ''} onChange={(e) => setVeh({ ...veh, [r.c.id]: e.target.value.toUpperCase() })} />}</Td>
                    <Td>{fmtDate(r.c.cfs_in_date)}</Td><Td>{r.c.customs_status ?? 'none'}</Td>
                    <Td>{r.c.cfs_out_date ? <Chip tone="green">Out {fmtDate(r.c.cfs_out_date)}</Chip> : can('cfs.out.use') && <Button size="sm" onClick={() => doOut(r)}>CFS OUT</Button>}</Td></Tr>
                ))}
              </Table>
            </Card>
            {missing.length > 0 && <Note tone="amber">Still missing before CFS OUT: {missing.join(', ')}.{admin ? ' With the override tick you may override with a reason; it is logged.' : ''}</Note>}
          </div>
        )}
      </div>
    </>
  )
}
