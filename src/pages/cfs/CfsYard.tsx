import { stopAtBadDate } from '../../lib/badDate'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { PageHeader } from '../../components/ui/PageHeader'
import { Button } from '../../components/ui/Button'
import { toast } from '../../components/ui/Toast'
import { useYard, type YardRow } from '../../lib/cfs/yard'
import { useRows, daysBetween, fmtDate, inr, todayIso } from '../../lib/cfs/core'
import { containerServices, groupServices, type ChargeDef, type Slab, type SvcBox, type TAddonD, type TLineD } from '../../lib/cfs/charges'
import { Card, Chip, ErrorLine, ExportBar, Input, Note, Pills, Table, Td, Tr, useCan } from '../../components/cfs/ui'
import { BulkBar, BulkNote, runMany, useStep, useTicks, type BulkResult } from '../../components/cfs/Bulk'
import { Stat } from '../../components/ops/ui'
import { FxHeroFigures } from '../../components/cfs/FxCards'
import { CfsInModal, NoticeModal, PortInModal, noticeDue, type Notice } from '../../components/cfs/YardModals'
import { jobTariff, storageFor, type TTariff } from '../../lib/cfs/tariff'
import { FreeDaysBar } from '../../components/ui/Moments'
import { useBackState } from '../../lib/backState'

const cols = ['Container', 'Job order', 'Customer', 'Line', 'CFS', 'Type']
const base = (r: YardRow) => [
  <Td key="c" bold mono>{r.c.container_no}</Td>,
  <Td key="j"><Link className="hover:underline" to={`/cfs/job-orders/${r.jo.id}`}>{r.jo.jo_no}</Link>{r.jo.hold && <> <Chip tone="amber">On hold</Chip></>}</Td>,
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
  const use = can('cfs.port.use')
  const t = useTicks(rows.map((r) => r.c.id)); const [bulk, setBulk] = useState(todayIso()); const [res, setRes] = useState<BulkResult | null>(null)
  const save = (r: YardRow, d: string) => step(r, { port_in_date: d }, 'port_in', `port in ${fmtDate(d)}`)
  const mark = async (r: YardRow) => {
    // two steps: the first click fills today's date, the second saves it
    if (!dates[r.c.id]) { setDates({ ...dates, [r.c.id]: todayIso() }); return }
    if (stopAtBadDate(document)) return
    const e = await save(r, dates[r.c.id])
    if (e) setErr(e); else { setErr(null); toast('Port in recorded'); y.reload() }
  }
  const markAll = async () => { if (stopAtBadDate(document)) return; setErr(null); setRes(await runMany(rows.filter((r) => t.has(r.c.id)), 'at the port', (r) => save(r, bulk || todayIso()))); y.reload() }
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
      <BulkNote r={res} onClose={() => setRes(null)} />
      <BulkBar n={t.n} onClear={t.clear}><span>Port-in date</span><Input type="date" className="w-[150px]" value={bulk} onChange={(e) => setBulk(e.target.value)} /><Button size="sm" onClick={markAll}>Port in for {t.n}</Button></BulkBar>
      <Table head={[...(use ? [t.head] : []), ...cols, 'ETA', 'In', '']} loading={y.loading} art="gate" empty="Nothing in the pipeline.">
        {rows.map((r) => { const d = days(r); return (
          <Tr key={r.c.id}>{use && <Td>{t.box(r.c.id, r.c.container_no)}</Td>}{base(r)}<Td>{fmtDate(r.jo.eta)}</Td><Td>{d == null ? '' : d < 0 ? <Chip tone="red">{-d} days late</Chip> : <Chip tone={d <= y.ahead ? 'amber' : 'gray'}>{d} days</Chip>}</Td>
            <Td>{use && <div className="flex gap-2"><Input type="date" className="w-[150px]" value={dates[r.c.id] ?? ''} onChange={(e) => setDates({ ...dates, [r.c.id]: e.target.value })} /><Button size="sm" variant={dates[r.c.id] ? 'primary' : 'secondary'} onClick={() => { void mark(r) }}>{dates[r.c.id] ? 'Save' : 'Port in'}</Button></div>}</Td></Tr>) })}
      </Table>
    </>
  )
}

// ------------------------------------------------------------------ port pendency
export function CfsPortPage() {
  const y = useYard(); const can = useCan(); const step = useStep()
  const [err, setErr] = useState<string | null>(null)
  const [open, setOpen] = useState<YardRow | null>(null); const [fix, setFix] = useState<YardRow | null>(null)
  const age = (r: YardRow) => daysBetween(r.c.port_in_date, y.today) ?? 0
  const use = can('cfs.incfs.use')
  const t = useTicks(y.port.map((r) => r.c.id)); const [bulk, setBulk] = useState(todayIso()); const [bulkFree, setBulkFree] = useState(''); const [res, setRes] = useState<BulkResult | null>(null)
  const save = async (r: YardRow, d: string, freeText: string) => {
    const free = freeText.trim() === '' ? null : Number(freeText)
    if (free != null && (!Number.isInteger(free) || free < 0 || free > 365)) return 'Free days must be a whole number, or blank for the tariff.'
    return step(r, { cfs_in_date: d, ...(free != null ? { free_days: free } : {}) }, 'cfs_in', `CFS IN ${fmtDate(d)}${free != null ? `, ${free} free days` : ''}`)
  }
  const allIn = async () => { if (stopAtBadDate(document)) return; setErr(null); setRes(await runMany(y.port.filter((r) => t.has(r.c.id)), 'in the CFS', (r) => save(r, bulk || todayIso(), bulkFree))); y.reload() }
  return (
    <>
      <PageHeader title="Port pendency" subtitle={`Boxes at the port, not yet in the CFS. Red after ${y.redDays} days.`} actions={<ExportBar name="port-pendency" headers={[...cols, 'Port in', 'Days at port']} rows={y.port.map((r) => [r.c.container_no, r.jo.jo_no, r.jo.customer_name, r.jo.line, r.jo.partner_code, r.jo.jo_type, r.c.port_in_date, age(r)])} />} />
      <FxHeroFigures>{[
        <Stat key="a" label="At the port" value={y.loading ? undefined : y.port.length} note="Not yet in the CFS" />,
        <Stat key="r" label={`Over ${y.redDays} days`} value={y.loading ? undefined : y.port.filter((r) => (daysBetween(r.c.port_in_date, y.today) ?? 0) > y.redDays).length} tone={y.port.some((r) => (daysBetween(r.c.port_in_date, y.today) ?? 0) > y.redDays) ? 'danger' : undefined} note="Port pendency running" />,
        <Stat key="p" label="Coming next" value={y.loading ? undefined : y.arriving.length} note={`Due in ${y.ahead} days`} to="/cfs/pipeline" />,
      ]}</FxHeroFigures>
      <ErrorLine msg={err ?? y.error} />
      <BulkNote r={res} onClose={() => setRes(null)} />
      <BulkBar n={t.n} onClear={t.clear}><span>CFS IN date</span><Input type="date" className="w-[150px]" value={bulk} onChange={(e) => setBulk(e.target.value)} /><span>Free days</span><Input className="w-[100px]" inputMode="numeric" placeholder="per tariff" value={bulkFree} onChange={(e) => setBulkFree(e.target.value)} /><Button size="sm" onClick={allIn}>CFS IN for {t.n}</Button></BulkBar>
      <Table head={[...(use ? [t.head] : []), ...cols, 'Port in', 'At port', '']} loading={y.loading} art="yard" empty="No container is waiting at the port.">
        {y.port.map((r) => (
          <Tr key={r.c.id} red={age(r) > y.redDays}>{use && <Td>{t.box(r.c.id, r.c.container_no)}</Td>}{base(r)}<Td>{fmtDate(r.c.port_in_date)}</Td><Td><Chip tone={age(r) > y.redDays ? 'red' : 'gray'}>{age(r)} days</Chip></Td>
            <Td><div className="flex items-center gap-3">{use && <Button size="sm" onClick={() => setOpen(r)}>CFS IN</Button>}{can('cfs.port.use') && <button type="button" className="whitespace-nowrap text-[12px] text-mut hover:underline" onClick={() => setFix(r)}>Correct port in</button>}</div></Td></Tr>
        ))}
      </Table>
      {open && <CfsInModal r={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); y.reload() }} />}
      {fix && <PortInModal r={fix} onClose={() => setFix(null)} onDone={() => { setFix(null); y.reload() }} />}
    </>
  )
}

// ------------------------------------------------------------------ in CFS
export function CfsInCfsPage() {
  const y = useYard(); const nav = useNavigate(); const can = useCan()
  const sent = useRows<Notice>('cfs_notices', { limit: 20000 })
  const [open, setOpen] = useState<YardRow | null>(null); const [notice, setNotice] = useState<{ stage: number; rows: YardRow[] } | null>(null)
  const due = (r: YardRow) => (sent.loading ? null : noticeDue(r.c.cfs_in_date, y.today, sent.rows, r.c.id))
  const lastSent = (r: YardRow) => sent.rows.filter((n) => n.container_id === r.c.id).sort((a, b) => b.stage - a.stage)[0]
  const [f, setF] = useBackState<'all' | 'ending' | 'long' | 'over' | 'notice'>('cfs-incfs.f', 'all')
  const rows = y.inCfs.filter((r) => f === 'all' || (f === 'ending' && y.freeEnding.includes(r)) || (f === 'long' && y.longOut.includes(r)) || (f === 'over' && (y.fd(r)?.left ?? 0) < 0) || (f === 'notice' && !!due(r)))
  const dayNo = (r: YardRow) => (daysBetween(r.c.cfs_in_date, y.today) ?? 0) + 1
  return (
    <>
      <PageHeader title="In CFS" subtitle="The CFS IN date is day 1 of the free days." actions={<ExportBar name="in-cfs" headers={[...cols, 'Port out', 'CFS IN', 'Day', 'Free days left', 'Trailer', 'Condition', 'Notice due']} rows={rows.map((r) => [r.c.container_no, r.jo.jo_no, r.jo.customer_name, r.jo.line, r.jo.partner_code, r.jo.jo_type, r.c.port_out_date, r.c.cfs_in_date, dayNo(r), y.fd(r)?.left ?? '', r.c.trailer_no, r.c.condition_remark, due(r) ?? ''])} />} />
      <ErrorLine msg={y.error} />
      <FxHeroFigures>{[
        <Stat key="a" label="In CFS now" value={y.loading ? undefined : y.inCfs.length} note={`${y.teu} TEU`} onClick={() => setF('all')} />,
        <Stat key="e" label="Free days ending" value={y.loading ? undefined : y.freeEnding.length} tone={y.freeEnding.length ? 'warn' : undefined} note={`Within ${y.alertDays} days`} onClick={() => setF('ending')} />,
        <Stat key="o" label="Past free days" value={y.loading ? undefined : y.inCfs.filter((r) => (y.fd(r)?.left ?? 0) < 0).length} tone={y.inCfs.some((r) => (y.fd(r)?.left ?? 0) < 0) ? 'danger' : undefined} note="Ground rent running" onClick={() => setF('over')} />,
        <Stat key="l" label="Long outstanding" value={y.loading ? undefined : y.longOut.length} tone={y.longOut.length ? 'danger' : undefined} note={`Over ${y.longDays} days`} onClick={() => setF('long')} />,
      ]}</FxHeroFigures>
      <Pills value={f} onChange={setF} items={[{ key: 'all', label: 'All', n: y.inCfs.length }, { key: 'ending', label: 'Free days ending', n: y.freeEnding.length }, { key: 'over', label: 'Free days over', n: y.inCfs.filter((r) => (y.fd(r)?.left ?? 0) < 0).length }, { key: 'long', label: 'Long outstanding', n: y.longOut.length }, { key: 'notice', label: 'Notice due', n: y.inCfs.filter((r) => !!due(r)).length }]} />
      <Table head={[...cols, 'CFS IN', 'Trailer', 'Day', 'Free days', 'Customs', '']} loading={y.loading} art="yard" empty="Nothing in the CFS.">
        {rows.map((r) => { const d = y.fd(r); return (
          <Tr key={r.c.id} onClick={() => nav(`/cfs/job-orders/${r.jo.id}`)}>{base(r)}<Td>{fmtDate(r.c.cfs_in_date)}</Td><Td>{r.c.trailer_no ?? <span className="text-mut">not set</span>}{r.c.condition_remark && <span className="block max-w-[200px] text-[12px] text-mut">{r.c.condition_remark}</span>}</Td><Td right>{dayNo(r)}</Td>
            <Td>{d ? (d.left >= 0 ? <Chip tone={d.left <= y.alertDays ? 'amber' : 'green'}>{d.left} left</Chip> : <Chip tone="red">{-d.left} over</Chip>) : <span className="text-mut">not set</span>}{d && !!r.c.free_days && <FreeDaysBar left={d.left} total={r.c.free_days} warn={y.alertDays} />}</Td><Td>{r.c.customs_status ?? <span className="text-mut">none</span>}</Td>
            <Td><span className="flex flex-col items-start gap-1.5" onClick={(e) => e.stopPropagation()}>{can('cfs.incfs.use') && <Button size="sm" variant="secondary" onClick={() => setOpen(r)}>Details</Button>}{due(r) ? can('cfs.docs.use') ? <Button size="sm" onClick={() => { const st = due(r)!; setNotice({ stage: st, rows: y.inCfs.filter((x) => x.jo.id === r.jo.id && due(x) === st) }) }}><span title={`${due(r)} day notice to the importer and the line`}>Notice {due(r)}</span></Button> : <Chip tone="amber">{due(r)} day notice due</Chip> : lastSent(r) ? <span className="whitespace-nowrap text-[12px] text-mut">{lastSent(r)!.stage} day notice sent {fmtDate(lastSent(r)!.sent_on)}</span> : null}</span></Td></Tr>) })}
      </Table>
      {open && <CfsInModal r={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); y.reload() }} />}
      {notice && <NoticeModal {...notice} onClose={() => setNotice(null)} onDone={() => { setNotice(null); sent.reload() }} />}
    </>
  )
}

// ------------------------------------------------------------------ customs
type Pat = Partial<{ rms: boolean; below25: boolean; above25: boolean; scan_type: 'NA' | 'D' | 'M'; scan_done: boolean; customs_status: string | null }>

export function CfsCustomsPage() {
  const y = useYard(); const can = useCan(); const step = useStep()
  const lines = useRows<TLineD>('cfs_tariff_lines', { limit: 5000 })
  const addons = useRows<TAddonD>('cfs_tariff_addons', { limit: 5000 })
  const tariffs = useRows<TTariff>('cfs_tariffs', { select: 'id, customer_id, customer_name, partner_code, version, start_date, status, storage_rate, free_days, source, storage_from, standard_for', limit: 3000 })
  const slabs = useRows<Slab>('cfs_tariff_slabs', { limit: 5000 }); const defs = useRows<ChargeDef>('cfs_charges')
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
  const lockAll = !can('cfs.customs.use')
  const t = useTicks(rows.map((r) => r.c.id)); const [res, setRes] = useState<BulkResult | null>(null)
  const setMany = async (p: Pat, what: string, done: string) => { setErr(null); setRes(await runMany(rows.filter((r) => t.has(r.c.id)), done, (r) => step(r, p as Record<string, unknown>, 'customs', what))); t.clear(); y.reload() }
  // the same tariff and rules as the invoice: the customer on the job order
  const services = (r: YardRow) => { const tf = jobTariff(tariffs.rows, r.jo, r.jo.partner_code, y.today); const st = storageFor(tf, r.jo.jo_type, r.jo.partner_code, y.today, { tariffs: tariffs.rows, slabs: slabs.rows, addons: addons.rows, lines: lines.rows }, { size: r.c.size, delivery: r.c.delivery_type ?? r.jo.delivery_type }); const s = containerServices(r.c as unknown as SvcBox, { ...r.jo, tariff_id: tf?.id ?? null }, { lines: lines.rows, addons: addons.rows, defs: defs.rows, storageRate: st.tariff?.storage_rate ?? null, slabs: slabs.rows, storageFrom: st.tariff?.storage_from, freeDays: st.free, storageTid: st.tariff?.id, storageName: st.tariff?.customer_name, today: y.today }); return { rows: groupServices(s.rows), notes: s.notes } }
  const exam = (c: YardRow['c']) => (c.below25 ? 'below' : c.above25 ? 'above' : 'none')

  return (
    <>
      <PageHeader title="Customs status" subtitle="RMS, exam and scan per box. These draft the invoice lines." actions={<ExportBar name="customs-status" headers={[...cols, 'RMS', 'Examine', 'Scan', 'Status']} rows={rows.map((r) => [r.c.container_no, r.jo.jo_no, r.jo.customer_name, r.jo.line, r.jo.partner_code, r.jo.jo_type, r.c.rms ? 'Y' : '', r.c.below25 ? 'below 25%' : r.c.above25 ? 'above 25%' : '', r.c.scan_type, r.c.customs_status ?? ''])} />} />
      <FxHeroFigures>{[
        <Stat key="t" label="Not cleared" value={y.loading ? undefined : y.inCfs.filter((r) => r.c.customs_status !== 'Cleared').length} tone={y.customsPending.length ? 'warn' : undefined} note="Inside the CFS" onClick={() => setF('todo')} />,
        <Stat key="x" label="Examined or scanned" value={y.loading ? undefined : y.inCfs.filter((r) => r.c.below25 || r.c.above25 || r.c.scan_type !== 'NA').length} note="Charges go to the draft invoice" onClick={() => setF('all')} />,
        <Stat key="c" label="Cleared, not out" value={y.loading ? undefined : y.cleared.length} note="Ready for delivery" to="/cfs/out" />,
      ]}</FxHeroFigures>
      <ErrorLine msg={err ?? y.error} />
      <Note>RMS blocks Examine. Examine is None, below 25% or above 25%. Scan is NA (none), D scan or M scan. Each container is set on its own.</Note>
      <Pills value={f} onChange={setF} items={[{ key: 'todo', label: 'Not cleared', n: y.inCfs.filter((r) => r.c.customs_status !== 'Cleared').length }, { key: 'all', label: 'All in CFS', n: y.inCfs.length }]} />
      <BulkNote r={res} onClose={() => setRes(null)} />
      {!lockAll && rows.length > 0 && <div className="mb-3 flex items-center gap-2 text-[13px] text-mut">{t.head} Tick all {rows.length}</div>}
      <BulkBar n={t.n} onClear={t.clear}><Button size="sm" onClick={() => setMany({ customs_status: 'Cleared' }, 'customs Cleared', 'cleared')}>Mark cleared</Button><Button size="sm" variant="secondary" onClick={() => setMany({ rms: true, below25: false, above25: false }, 'RMS ticked', 'on RMS')}>RMS</Button><Button size="sm" variant="secondary" onClick={() => setMany({ customs_status: 'Pending' }, 'customs Pending', 'pending')}>Mark pending</Button></BulkBar>
      <div className="space-y-4">
        {rows.map((r) => {
          const sv = services(r); const total = sv.rows.reduce((s, x) => s + (x.rate ?? 0) * x.qty, 0); const noPrice = sv.rows.some((x) => x.rate == null)
          const lock = !can('cfs.customs.use')
          const sel = 'rounded-[8px] border border-line bg-card px-2 py-1 text-[13px] disabled:opacity-40'
          return (
            <Card key={r.c.id} title={<span className="flex items-center gap-2 font-mono">{!lockAll && t.box(r.c.id, r.c.container_no)}{r.c.container_no}</span>} right={<span className="text-[12.5px] text-mut">{r.jo.hold && <><Chip tone="amber">On hold</Chip> </>}{r.jo.jo_no} · {r.jo.customer_name} · {r.c.size} · {r.jo.partner_code}</span>}>
              <div className="grid gap-5 lg:grid-cols-[1fr_1fr]">
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <label className="flex items-center gap-2 text-[13.5px]"><input type="checkbox" className="accent-[var(--acc)]" disabled={lock} checked={r.c.rms} onChange={(e) => patch(r, e.target.checked ? { rms: true, below25: false, above25: false } : { rms: false }, `RMS ${e.target.checked ? 'ticked' : 'cleared'}`)} />RMS</label>
                  <label className="flex items-center gap-2 text-[13.5px]">Examine
                    <select className={sel} disabled={lock || r.c.rms} value={exam(r.c)} onChange={(e) => patch(r, { below25: e.target.value === 'below', above25: e.target.value === 'above' }, `examine ${e.target.value}`)}><option value="none">None</option><option value="below">Below 25%</option><option value="above">Above 25%</option></select></label>
                  <label className="flex items-center gap-2 text-[13.5px]">Scan
                    <select className={sel} disabled={lock} value={r.c.scan_type} onChange={(e) => patch(r, { scan_type: e.target.value as 'NA' | 'D' | 'M' }, `scan ${e.target.value}`)}><option value="NA">NA</option><option value="D">D scan</option><option value="M">M scan</option></select></label>
                  <label className="flex items-center gap-2 text-[13.5px]">Status
                    <select className={sel} disabled={lock} value={r.c.customs_status ?? ''} onChange={(e) => patch(r, { customs_status: e.target.value || null }, `customs ${e.target.value || 'status cleared'}`)}><option value="">Not started</option><option>Pending</option><option>Examined</option><option>Cleared</option></select></label>
                  {r.c.scan_type !== 'NA' && !r.c.scan_done && <p className={`text-[12.5px] sm:col-span-2 ${r.c.trailer_no ? 'text-mut' : 'text-wa'}`}>{r.c.trailer_no ? `Scan: move it on the same trailer, ${r.c.trailer_no}.` : 'Scan: it must move on the trailer it came on, and that number is not recorded. Add it in In CFS, Details.'}</p>}
                </div>
                {money ? (
                  <div className="text-[13px]"><b className="mb-1 block text-[12px] uppercase tracking-[0.06em] text-mut">Draft invoice lines</b>
                    {sv.rows.map((x, i) => <div key={i} className="flex justify-between border-b border-line py-1"><span>{x.description}{x.qty > 1 ? ` x ${x.qty}` : ''}</span><span className={x.rate == null ? 'text-wa' : ''}>{x.rate == null ? 'no price' : inr(x.rate * x.qty)}</span></div>)}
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
