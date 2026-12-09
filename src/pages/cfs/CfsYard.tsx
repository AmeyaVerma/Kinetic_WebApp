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
import { draftCharges } from '../../lib/cfs/charges'
import { Card, Chip, ErrorLine, ExportBar, Input, Lab, Note, Pills, Table, Td, Tile, Tr, useCan } from '../../components/cfs/ui'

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
  const [f, setF] = useState<'all' | 'soon' | 'late'>('all')
  const days = (r: YardRow) => (r.jo.eta ? daysBetween(y.today, r.jo.eta) : null)
  const rows = y.pipeline.filter((r) => f === 'all' || (f === 'soon' ? (days(r) ?? 99) >= 0 && (days(r) ?? 99) <= y.ahead : (days(r) ?? 0) < 0))
  const mark = async (r: YardRow) => {
    const d = dates[r.c.id] || todayIso()
    const e = await step(r, { port_in_date: d }, 'port_in', `port in ${d}`)
    if (e) setErr(e); else { toast('Port in recorded'); y.reload() }
  }
  return (
    <>
      <PageHeader title="Pipeline" subtitle="Containers expected, by ETA. Enter the port-in date when the container reaches the port." actions={<ExportBar name="pipeline" headers={[...cols, 'ETA']} rows={rows.map((r) => [r.c.container_no, r.jo.jo_no, r.jo.customer_name, r.jo.line, r.jo.partner_code, r.jo.jo_type, r.jo.eta])} />} />
      <ErrorLine msg={err ?? y.error} />
      <Pills value={f} onChange={setF} items={[{ key: 'all', label: 'All', n: y.pipeline.length }, { key: 'soon', label: `Next ${y.ahead} days`, n: y.arriving.length }, { key: 'late', label: 'ETA passed', n: y.pipeline.filter((r) => (days(r) ?? 0) < 0).length }]} />
      <Table head={[...cols, 'ETA', 'In', '']} loading={y.loading} empty="Nothing in the pipeline.">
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
    if (e) setErr(e); else { toast('CFS IN recorded: free days start today (day 1)'); y.reload() }
  }
  return (
    <>
      <PageHeader title="Port pendency" subtitle={`Containers at the port, not yet in the CFS. Red after ${y.redDays} days. The CFS IN date is day 1 of the free days.`} actions={<ExportBar name="port-pendency" headers={[...cols, 'Port in', 'Days at port']} rows={y.port.map((r) => [r.c.container_no, r.jo.jo_no, r.jo.customer_name, r.jo.line, r.jo.partner_code, r.jo.jo_type, r.c.port_in_date, age(r)])} />} />
      <ErrorLine msg={err ?? y.error} />
      <Table head={[...cols, 'Port in', 'At port', 'CFS IN date', 'Free days', '']} loading={y.loading} empty="No container is waiting at the port.">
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
  const [f, setF] = useState<'all' | 'ending' | 'long' | 'over'>('all')
  const rows = y.inCfs.filter((r) => f === 'all' || (f === 'ending' && y.freeEnding.includes(r)) || (f === 'long' && y.longOut.includes(r)) || (f === 'over' && (y.fd(r)?.left ?? 0) < 0))
  const dayNo = (r: YardRow) => (daysBetween(r.c.cfs_in_date, y.today) ?? 0) + 1
  return (
    <>
      <PageHeader title="In CFS" subtitle="Cargo inside the CFS. Free days count from the CFS IN date as day 1." actions={<ExportBar name="in-cfs" headers={[...cols, 'CFS IN', 'Day', 'Free days left']} rows={rows.map((r) => [r.c.container_no, r.jo.jo_no, r.jo.customer_name, r.jo.line, r.jo.partner_code, r.jo.jo_type, r.c.cfs_in_date, dayNo(r), y.fd(r)?.left ?? ''])} />} />
      <ErrorLine msg={y.error} />
      <div className="mb-4 grid gap-3 sm:grid-cols-3"><Tile label="In CFS now" value={y.inCfs.length} sub={`${y.teu} TEU`} /><Tile label="Free days ending" value={y.freeEnding.length} tone="amber" sub={`within ${y.alertDays} days`} /><Tile label="Long outstanding" value={y.longOut.length} tone="red" sub={`over ${y.longDays} days`} /></div>
      <Pills value={f} onChange={setF} items={[{ key: 'all', label: 'All', n: y.inCfs.length }, { key: 'ending', label: 'Free days ending', n: y.freeEnding.length }, { key: 'over', label: 'Free days over', n: y.inCfs.filter((r) => (y.fd(r)?.left ?? 0) < 0).length }, { key: 'long', label: 'Long outstanding', n: y.longOut.length }]} />
      <Table head={[...cols, 'CFS IN', 'Day', 'Free days', 'Customs']} loading={y.loading} empty="Nothing in the CFS.">
        {rows.map((r) => { const d = y.fd(r); return (
          <Tr key={r.c.id} onClick={() => nav(`/cfs/job-orders/${r.jo.id}`)}>{base(r)}<Td>{fmtDate(r.c.cfs_in_date)}</Td><Td right>{dayNo(r)}</Td>
            <Td>{d ? (d.left >= 0 ? <Chip tone={d.left <= y.alertDays ? 'amber' : 'green'}>{d.left} left</Chip> : <Chip tone="red">{-d.left} over</Chip>) : <span className="text-mut">not set</span>}</Td><Td>{r.c.customs_status ?? <span className="text-mut">none</span>}</Td></Tr>) })}
      </Table>
    </>
  )
}

// ------------------------------------------------------------------ customs
interface Line { id: string; tariff_id: string; cargo_type: string; delivery: string; jo_type: string; size: string; item_name: string; rate: number | null; free_days: number | null }
interface Addon { id: string; tariff_id: string; code: string; label: string; size: string | null; rate: number | null; multiplier: number | null }
type Pat = Partial<{ rms: boolean; below25: boolean; above25: boolean; destuff_load: 'destuff' | 'load' | null; scanning: boolean; scan_done: boolean; customs_status: string | null }>

export function CfsCustomsPage() {
  const y = useYard(); const can = useCan(); const step = useStep()
  const lines = useRows<Line>('cfs_tariff_lines', { limit: 5000 })
  const addons = useRows<Addon>('cfs_tariff_addons', { limit: 5000 })
  const [err, setErr] = useState<string | null>(null)
  const [f, setF] = useState<'todo' | 'all'>('todo')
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
  const charges = (r: YardRow) => draftCharges(r.c, r.jo, lines.rows, addons.rows)

  return (
    <>
      <PageHeader title="Customs status" subtitle="Tick what customs did to each container. These ticks draft the invoice lines." actions={<ExportBar name="customs-status" headers={[...cols, 'RMS', 'Below 25%', 'Above 25%', 'Destuff/Load', 'Scanning', 'Status']} rows={rows.map((r) => [r.c.container_no, r.jo.jo_no, r.jo.customer_name, r.jo.line, r.jo.partner_code, r.jo.jo_type, r.c.rms ? 'Y' : '', r.c.below25 ? 'Y' : '', r.c.above25 ? 'Y' : '', r.c.destuff_load ?? '', r.c.scanning ? 'Y' : '', r.c.customs_status ?? ''])} />} />
      <ErrorLine msg={err ?? y.error} />
      <Note>RMS cannot go with an examination tick. Below 25% and above 25% are one or the other. Destuff or Load, and Scanning, can go with any.</Note>
      <Pills value={f} onChange={setF} items={[{ key: 'todo', label: 'Not cleared', n: y.inCfs.filter((r) => r.c.customs_status !== 'Cleared').length }, { key: 'all', label: 'All in CFS', n: y.inCfs.length }]} />
      <JobCounts y={y} can={can('cfs.customs.use')} onErr={setErr} />
      <div className="space-y-4">
        {rows.map((r) => {
          const ch = charges(r); const total = ch.rows.reduce((s, x) => s + (x.amount ?? 0), 0); const noPrice = ch.rows.some((x) => x.amount == null)
          const lock = !can('cfs.customs.use')
          const Tick = ({ k, label, off }: { k: 'rms' | 'below25' | 'above25' | 'scanning'; label: string; off?: boolean }) => (
            <label className={`flex items-center gap-2 text-[13.5px] ${off ? 'opacity-40' : ''}`}><input type="checkbox" className="accent-[var(--acc)]" disabled={lock || off} checked={r.c[k]} onChange={(e) => patch(r, { [k]: e.target.checked }, `${label} ${e.target.checked ? 'ticked' : 'cleared'}`)} />{label}</label>
          )
          return (
            <Card key={r.c.id} title={<span className="font-mono">{r.c.container_no}</span>} right={<span className="text-[12.5px] text-mut">{r.jo.jo_no} · {r.jo.customer_name} · {r.c.size} · {r.jo.partner_code}</span>}>
              <div className="grid gap-5 lg:grid-cols-[1fr_1fr]">
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <Tick k="rms" label="RMS" off={r.c.below25 || r.c.above25} /><Tick k="scanning" label="Scanning" />
                  <Tick k="below25" label="Examination below 25%" off={r.c.rms || r.c.above25} /><Tick k="above25" label="Examination above 25%" off={r.c.rms || r.c.below25} />
                  <label className="flex items-center gap-2 text-[13.5px]">Destuff or Load
                    <select className="rounded-[8px] border border-line bg-card px-2 py-1 text-[13px]" disabled={lock} value={r.c.destuff_load ?? ''} onChange={(e) => patch(r, { destuff_load: (e.target.value || null) as 'destuff' | 'load' | null }, `destuff/load ${e.target.value || 'cleared'}`)}><option value="">None</option><option value="destuff">Destuff</option><option value="load">Load</option></select></label>
                  <label className="flex items-center gap-2 text-[13.5px]">Status
                    <select className="rounded-[8px] border border-line bg-card px-2 py-1 text-[13px]" disabled={lock} value={r.c.customs_status ?? ''} onChange={(e) => patch(r, { customs_status: e.target.value || null }, `customs ${e.target.value || 'status cleared'}`)}><option value="">Not started</option><option>Pending</option><option>Examined</option><option>Cleared</option></select></label>
                </div>
                {money ? (
                  <div className="text-[13px]"><b className="mb-1 block text-[12px] uppercase tracking-[0.06em] text-mut">Draft invoice lines</b>
                    {ch.rows.map((x, i) => <div key={i} className="flex justify-between border-b border-line py-1"><span>{x.label}</span><span className={x.amount == null ? 'text-wa' : ''}>{x.amount == null ? 'no price' : inr(x.amount)}</span></div>)}
                    <div className="flex justify-between pt-1.5 font-semibold"><span>Total before GST</span><span>{inr(total)}</span></div>
                    {(noPrice || ch.note) && <p className="mt-1 text-[12px] text-wa">{ch.note || 'A line has no price in the tariff and counts as zero until it is set.'}</p>}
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
    if (e) setErr(e); else { toast('CFS OUT recorded'); y.reload() }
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
      <PageHeader title="CFS OUT" subtitle="Delivery documents, NOC for gate pass, then gate out. CFS OUT is blocked until the steps before it are done." />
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

const CU: [keyof Pick<import('../../lib/cfs/core').JobOrder, 'cu_rms_n' | 'cu_below25_n' | 'cu_above25_n' | 'cu_destuff_n' | 'cu_load_n' | 'cu_scan_n'>, string][] = [['cu_rms_n', 'RMS'], ['cu_below25_n', 'Exam below 25%'], ['cu_above25_n', 'Exam above 25%'], ['cu_destuff_n', 'Destuff'], ['cu_load_n', 'Load'], ['cu_scan_n', 'Scanning']]
/** Customs ticks on the job order, counted per container (for example examined 2 of 4). The invoice line is this count times the per-container tariff rate. */
function JobCounts({ y, can, onErr }: { y: ReturnType<typeof useYard>; can: boolean; onErr: (m: string | null) => void }) {
  const jos = y.list.filter((j) => y.inCfs.some((r) => r.jo.id === j.id))
  const invs = useRows<{ job_order_id: string | null; status: string }>('cfs_invoices', { select: 'job_order_id, status', limit: 5000 })
  const tenant = useCfsTenant(); const me = useAuthStore((s) => s.profile?.name ?? null)
  const save = async (j: (typeof jos)[number], k: string, v: number) => {
    const n = y.rows.filter((r) => r.jo.id === j.id).length
    const next = { ...j, [k]: v } as typeof j
    if (next.cu_rms_n + next.cu_below25_n + next.cu_above25_n > n) { onErr(`${j.jo_no}: RMS and the two examination counts together cannot exceed ${n} containers.`); return }
    onErr(null)
    if (invs.rows.some((i) => i.job_order_id === j.id && i.status === 'issued')) {
      const { error: e1 } = await supabase.from('cfs_approvals').insert({ tenant_id: tenant, kind: 'customs_change', title: `Change customs counts of ${j.jo_no} after the invoice was issued`, entity_id: j.id, payload: { [k]: v }, reason: 'Customs count changed after invoice issued', requested_by_name: me })
      onErr(e1 ? e1.message : 'An invoice is already issued for this job order. The change was sent to Admin for approval.'); return
    }
    const { error } = await supabase.from('cfs_job_orders').update({ [k]: v }).eq('id', j.id)
    if (error) onErr(error.message); else y.reload()
  }
  if (!jos.length) return null
  return (
    <Card className="mb-4" title="Customs counts per job order" right="how many containers got each">
      <div className="space-y-3">{jos.map((j) => { const n = y.rows.filter((r) => r.jo.id === j.id).length; return (
        <div key={j.id} className="flex flex-wrap items-center gap-3 text-[13px]"><b className="w-[110px]">{j.jo_no}</b><span className="w-[160px] truncate text-mut">{j.customer_name}</span><span className="text-mut">of {n}</span>
          {CU.map(([k, label]) => <label key={k} className="flex items-center gap-1">{label}<input type="number" min={0} max={n} disabled={!can} className="w-[56px] rounded-[8px] border border-line bg-card px-2 py-1" defaultValue={j[k]} onBlur={(e) => Number(e.target.value) !== j[k] && save(j, k, Number(e.target.value) || 0)} /></label>)}</div>) })}</div>
    </Card>
  )
}
