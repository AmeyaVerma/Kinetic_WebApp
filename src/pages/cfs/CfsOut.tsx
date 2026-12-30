import { stopAtBadDate } from '../../lib/badDate'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { PageHeader } from '../../components/ui/PageHeader'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { toast } from '../../components/ui/Toast'
import { askText } from '../../components/ui/askText'
import { useYard, type YardRow } from '../../lib/cfs/yard'
import { toNum } from '../../lib/cfs/checks'
import { addDays, daysBetween, fmtDate, todayIso, useCfsTenant, useConfig, useRows } from '../../lib/cfs/core'
import { nextNumber, seriesKey } from '../../lib/cfs/numbers'
import { fedrexDrtNoc, fedrexNocDoc, type FxNoc, type FxNocRow } from '../../lib/cfs/fedrexDoc'
import { Card, Chip, ErrorLine, ExportBar, Input, Lab, Note, Pills, Select, Table, Td, Tr, useCan } from '../../components/cfs/ui'
import { AddLookupModal, Pick, useLookupOpts } from '../../components/cfs/Pickers'
import { BulkBar, BulkNote, runMany, useStep, useTicks, type BulkResult } from '../../components/cfs/Bulk'
import { FxPdfButtons, useFedrexCompany } from '../../components/cfs/FxPdf'
import { Stat } from '../../components/ops/ui'
import { FxHeroFigures } from '../../components/cfs/FxCards'
import { playMoment } from '../../lib/moments'
import { DOCS, DocFields, useDocTick, type DocFlag } from '../../components/cfs/JoPapers'
import { useBackState } from '../../lib/backState'

interface Lot { id: string; job_order_id: string; lot_no: number; lot_date: string | null; packages: number | null; note: string | null }
interface Noc extends FxNoc { id: string; job_order_id: string; lot_id: string | null; cancel_reason: string | null }
interface NocRow extends FxNocRow { id: string; noc_id: string; container_id: string | null }
type View = 'in' | 'ready' | 'out' | 'jo'
const isLoose = (r: YardRow) => (r.c.delivery_type ?? r.jo.delivery_type) === 'destuff'

/**
 * CFS OUT: documents, lots, NOC, then the gate. What a box still needs is asked from the database (cfs_out_check), the same rule that later refuses the save,
 * so this list and the gate can never say two different things: customs, papers, a DO valid on the day out, a NOC naming the box, and the invoices paid.
 */
export function CfsOutPage() {
  const y = useYard(); const can = useCan(); const step = useStep(); const tenant = useCfsTenant(); const cfg = useConfig(); const fx = useFedrexCompany()
  const me = useAuthStore((s) => s.profile?.name ?? null); const admin = can('cfs.out.override.use'); const outUse = can('cfs.out.use'); const nocUse = can('cfs.noc.use'); const docUse = can('cfs.docs.use')
  const nocs = useRows<Noc>('cfs_noc', { order: 'created_at', asc: true, limit: 10000 }); const nocRows = useRows<NocRow>('cfs_noc_rows', { order: 'sr', asc: true, limit: 50000 }); const lots = useRows<Lot>('cfs_lots', { order: 'lot_no', asc: true, limit: 10000 })
  const [sel, setSel] = useBackState<string | null>('cfs-out.sel', null)
  const [err, setErr] = useState<string | null>(null); const [res, setRes] = useState<BulkResult | null>(null)
  const [veh, setVeh] = useState<Record<string, string>>({})
  const [day, setDay] = useState(todayIso())
  const [miss, setMiss] = useState<Record<string, string[]> | null>(null); const [ask, setAsk] = useState(0)
  const [nocFor, setNocFor] = useState<{ lot: Lot | null; rows: YardRow[]; loose: boolean } | null>(null)
  const [fix, setFix] = useState<YardRow | null>(null)
  const [find, setFind] = useState(''); const [side, setSide] = useBackState<'in' | 'out'>('cfs-out.side', 'in'); const [view, setView] = useBackState<View>('cfs-out.view', 'in')
  const jos = useMemo(() => y.list.filter((j) => !j.closed && y.rows.some((r) => r.jo.id === j.id && r.c.cfs_in_date && !r.c.cfs_out_date)), [y.list, y.rows])
  // gone in full: still here, newest first, so a wrong day can be corrected and a NOC printed again
  const goneJos = useMemo(() => {
    const last = new Map<string, string>(); const left = new Set<string>()
    for (const r of y.rows) { if (!r.c.cfs_out_date) left.add(r.jo.id); else if (r.c.cfs_out_date > (last.get(r.jo.id) ?? '')) last.set(r.jo.id, r.c.cfs_out_date) }
    return y.list.filter((j) => last.has(j.id) && !left.has(j.id)).sort((a, b) => last.get(b.id)!.localeCompare(last.get(a.id)!) || b.jo_no.localeCompare(a.jo_no)).map((j) => ({ ...j, last: last.get(j.id)! }))
  }, [y.list, y.rows])
  // a job order just gated out in full stays open here until another is picked, so its last NOC and dates can still be seen
  const jo = y.list.find((j) => j.id === sel && y.rows.some((r) => r.jo.id === j.id && r.c.cfs_in_date)) ?? null
  const cs = useMemo(() => (jo ? y.rows.filter((r) => r.jo.id === jo.id).sort((a, b) => a.c.container_no.localeCompare(b.c.container_no)) : []), [jo, y.rows])
  const inside = cs.filter((r) => r.c.cfs_in_date && !r.c.cfs_out_date)
  const myNocs = jo ? nocs.rows.filter((n) => n.job_order_id === jo.id) : []; const live = myNocs.filter((n) => !n.cancelled_at)
  const myLots = jo ? lots.rows.filter((l) => l.job_order_id === jo.id) : []
  const partial = jo?.delivery === 'partial'
  const onNoc = (r: YardRow) => live.find((n) => nocRows.rows.some((x) => x.noc_id === n.id && x.container_id === r.c.id)) ?? null
  const ticks = useTicks(inside.map((r) => r.c.id))

  // one question for every box in the CFS, so the list and the open job order always say the same
  useEffect(() => {
    if (!day) { setMiss(null); return }
    let on = true
    void supabase.rpc('cfs_out_check_all', { p_out: day }).then(({ data, error }) => {
      if (!on) return
      if (error) { setErr(error.message); setMiss({}); return }
      setMiss((data as Record<string, string[]> | null) ?? {})
    })
    return () => { on = false }
  }, [day, ask, y.rows])
  const refresh = useCallback(() => { y.reload(); nocs.reload(); nocRows.reload(); lots.reload(); setAsk((n) => n + 1) }, [y, nocs, nocRows, lots])
  const missOf = (r: YardRow) => miss?.[r.c.id] ?? null
  const union = [...new Set(inside.flatMap((r) => missOf(r) ?? []))]

  const tickDoc = useDocTick()
  const setFlag = async (k: DocFlag, v: boolean) => { if (!jo) return; const e = await tickDoc(jo, k, v); setErr(e); if (!e) y.reload() }

  /** packages of a lot, never more than the BL has left (the database checks it again); null = nothing to save */
  const askPk = async (l: Lot | null): Promise<number | null> => {
    const room = jo?.packages == null ? null : jo.packages - myLots.filter((x) => x.id !== l?.id).reduce((s, x) => s + (x.packages ?? 0), 0)
    if (room !== null && room <= 0) { setErr(`The lots already hold all ${jo!.packages} packages of the BL.`); return null }
    const pk = await askText(l ? `Correct lot ${l.lot_no}` : 'New lot', { label: `Packages in this lot${room === null ? '' : ` (${room} left on the BL)`}`, initial: l?.packages ? String(l.packages) : '' })
    if (pk === null) return null
    const n = toNum(pk); if (!n || !Number.isInteger(n) || n < 0) { setErr('Packages must be a whole number above zero.'); return null }
    if (room !== null && n > room) { setErr(`Only ${room} of the ${jo!.packages} packages on the BL are left for this lot.`); return null }
    return n
  }
  const fixLot = async (l: Lot) => {
    const n = await askPk(l); if (n === null || n === l.packages) return
    const { error } = await supabase.from('cfs_lots').update({ packages: n }).eq('id', l.id)
    if (error) { setErr(error.message); return }
    await supabase.from('cfs_jo_events').insert({ tenant_id: tenant, job_order_id: l.job_order_id, kind: 'dates', detail: `Lot ${l.lot_no}: ${l.packages ?? '?'} packages corrected to ${n}`, by_name: me })
    setErr(null); refresh()
  }
  const dropLot = async (l: Lot) => {
    if ((await askText(`Remove lot ${l.lot_no} (${l.packages ?? '?'} packages)? Its boxes go back to "No lot".`, { confirmOnly: true, okLabel: 'Remove lot' })) === null) return
    const { error } = await supabase.rpc('cfs_lot_remove', { p_lot: l.id })
    if (error) setErr(error.message); else { setErr(null); toast(`Lot ${l.lot_no} removed`); refresh() }
  }
  const addLot = async () => {
    if (!jo || !tenant) return
    const n = await askPk(null); if (n === null) return
    const { error } = await supabase.from('cfs_lots').insert({ tenant_id: tenant, job_order_id: jo.id, lot_no: Math.max(0, ...myLots.map((l) => l.lot_no)) + 1, lot_date: todayIso(), packages: n })
    if (error) setErr(error.message); else { setErr(null); refresh() }
  }
  const setLot = async (r: YardRow, id: string) => {
    const l = myLots.find((x) => x.id === id)
    const e = await step(r, { lot_id: id || null }, 'dates', l ? `put on lot ${l.lot_no}` : 'taken off its lot')
    if (e) setErr(e); else { setErr(null); refresh() }
  }
  const cancelNoc = async (n: Noc) => {
    const why = await askText(`Reason for cancelling NOC ${n.noc_no}`)
    if (!why) return
    const { error } = await supabase.from('cfs_noc').update({ cancelled_at: new Date().toISOString(), cancel_reason: why }).eq('id', n.id)
    if (error) setErr(error.message); else { toast('NOC cancelled'); refresh() }
  }
  const nocDoc = (n: Noc) => {
    const rows = nocRows.rows.filter((r) => r.noc_id === n.id); const l = myLots.find((x) => x.id === n.lot_id)
    if (jo!.partner_code === 'DRT') return { letter: fedrexDrtNoc(n, rows.map((r) => ({ ...r, cargo: cs.find((x) => x.c.container_no === r.container_no)?.c.cargo })), { jo_type: jo!.jo_type, destuff: rows.length > 0 && rows.every((r) => (cs.find((x) => x.c.container_no === r.container_no)?.c.delivery_type ?? jo!.delivery_type) === 'destuff'), lot_no: l?.lot_no, lot_packages: l?.packages }, fx.co) }
    return { paper: fedrexNocDoc(n, rows, { jo_no: jo!.jo_no, jo_type: jo!.jo_type, lot_no: l?.lot_no, lot_packages: l?.packages, loose: rows.length > 0 && rows.every((r) => !r.container_id) }, fx.co, fx.partner(jo!.partner_code)) }
  }
  const lotPk = (l: Lot) => { const b = cs.filter((r) => r.c.lot_id === l.id); return b.length ? b.every((r) => r.c.cfs_out_date) : cs.length > 0 && cs.filter(isLoose).every((r) => r.c.cfs_out_date) && live.some((n) => n.lot_id === l.id) }
  const gone = myLots.filter(lotPk).reduce((s, l) => s + (l.packages ?? 0), 0)

  const go = async (rows: YardRow[]) => {
    if (stopAtBadDate(document)) return
    setErr(null); setRes(null)
    if (!day) { setErr('Set the CFS OUT date.'); return }
    const held = rows.filter((r) => (missOf(r) ?? []).length)
    let why: string | null = null
    if (held.length && admin) {
      const what = [...new Set(held.flatMap((r) => missOf(r) ?? []))].join(', ')
      why = await askText(`Admin override for ${held.length === 1 ? held[0].c.container_no : `${held.length} boxes`}. Still missing: ${what}. Reason`) || null
      if (!why && held.length === rows.length) return
    }
    const list = why || !admin ? rows : rows.filter((r) => !held.includes(r))
    // one click is not enough to send a box out: the day and the vehicle are read back first (an override has asked for its reason already)
    if (!why) {
      const car = (r: YardRow) => (veh[r.c.id] ?? r.c.vehicle_no ?? '').trim()
      const what = list.length === 1 ? `${list[0].c.container_no}, ${car(list[0]) ? `vehicle ${car(list[0])}` : 'no vehicle number typed'}` : `${list.length} boxes${list.some((r) => !car(r)) ? `, ${list.filter((r) => !car(r)).length} without a vehicle number` : ''}`
      if ((await askText(`CFS OUT on ${fmtDate(day)}: ${what}?`, { confirmOnly: true, okLabel: 'CFS OUT' })) === null) return
    }
    const r1 = await runMany(list, 'gated out', (r) => {
      const m = missOf(r) ?? []
      if (m.length && !why) return Promise.resolve(`still missing ${m.join(', ')}`)
      return step(r, { cfs_out_date: day, vehicle_no: (veh[r.c.id] ?? r.c.vehicle_no ?? '').trim() || null, ...(m.length ? { out_override_reason: why } : {}) }, 'cfs_out', `CFS OUT ${fmtDate(day)}${m.length ? ' with Admin override' : ''}`, m.length ? why! : undefined)
    })
    if (list.length === 1 && r1.bad.length) setErr(`${r1.bad[0].no}: ${r1.bad[0].why}.`.replace(/\.\.$/, '.')); else setRes(r1)
    if (r1.done) { toast(r1.done === 1 ? 'CFS OUT recorded' : `${r1.done} boxes gated out`); playMoment('gateout', 'Out of the CFS', r1.done === 1 ? list.find((r) => !r1.bad.some((b) => b.no === r.c.container_no))!.c.container_no : `${r1.done} boxes`) }
    ticks.clear(); listTicks.clear(); refresh()
  }

  const unnamed = inside.filter((r) => !onNoc(r))
  const shownJos = (side === 'out' ? goneJos : jos).filter((j) => !find || `${j.jo_no} ${j.customer_name ?? ''} ${j.bl_no ?? ''} ${y.rows.filter((r) => r.jo.id === j.id).map((r) => r.c.container_no).join(' ')}`.toLowerCase().includes(find.toLowerCase())).slice(0, side === 'out' && !find ? 50 : undefined)
  // every box in the CFS, whatever its job order
  const hit = (r: YardRow) => !find || `${r.c.container_no} ${r.jo.jo_no} ${r.jo.customer_name ?? ''} ${r.jo.bl_no ?? ''} ${r.jo.line ?? ''}`.toLowerCase().includes(find.toLowerCase())
  const allIn = y.inCfs.filter((r) => !r.jo.closed).sort((a, b) => (a.c.cfs_in_date ?? '').localeCompare(b.c.cfs_in_date ?? '') || a.c.container_no.localeCompare(b.c.container_no))
  const readyRows = allIn.filter((r) => missOf(r)?.length === 0)
  const allOut = [...y.out].sort((a, b) => b.c.cfs_out_date!.localeCompare(a.c.cfs_out_date!) || a.c.container_no.localeCompare(b.c.container_no))
  const list = (view === 'ready' ? readyRows : view === 'out' ? allOut : allIn).filter(hit)
  const listTicks = useTicks(view === 'in' || view === 'ready' ? list.map((r) => r.c.id) : [])
  const papers = (r: YardRow) => { setSel(r.jo.id); setSide(r.c.cfs_out_date && !y.rows.some((x) => x.jo.id === r.jo.id && !x.c.cfs_out_date) ? 'out' : 'in'); setErr(null); setRes(null); setView('jo') }
  const link = (r: YardRow) => <button type="button" className="block whitespace-nowrap text-[12.5px] text-acc hover:underline" onClick={() => papers(r)}>Papers, NOC</button>
  const outDay = <span className="flex items-center gap-2 text-[13.5px]"><span className="whitespace-nowrap">CFS OUT date</span><Input type="date" aria-label="CFS OUT date" className="w-[150px]" max={todayIso()} min={addDays(todayIso(), -365)} value={day} onChange={(e) => setDay(e.target.value)} /></span>
  const outBtn = (r: YardRow, m: string[] | null) => <Button size="sm" variant={m?.length ? 'secondary' : 'primary'} disabled={m === null || (!!m.length && !admin)} title={m?.length ? `Still missing: ${m.join(', ')}` : undefined} onClick={() => void go([r])}>{m?.length && admin ? 'Override' : 'CFS OUT'}</Button>
  const vehBox = (r: YardRow) => <Input aria-label={`Vehicle of ${r.c.container_no}`} className="w-[140px]" placeholder="Vehicle no." value={veh[r.c.id] ?? r.c.vehicle_no ?? ''} onChange={(e) => setVeh({ ...veh, [r.c.id]: e.target.value.toUpperCase() })} />
  const readyN = inside.filter((r) => missOf(r)?.length === 0).length
  return (
    <>
      <PageHeader title="CFS OUT" subtitle="Papers, NOC for gate pass, payment, then gate out." actions={view === 'jo' ? undefined : <ExportBar name={view === 'out' ? 'cfs-gone-out' : 'cfs-out'} headers={['Container', 'Size', 'Job order', 'Customer', 'Line', 'CFS', 'Type', 'CFS IN', 'Vehicle', view === 'out' ? 'CFS OUT' : 'Still missing']} rows={list.map((r) => [r.c.container_no, r.c.size, r.jo.jo_no, r.jo.customer_name, r.jo.line, r.jo.partner_code, r.jo.jo_type, r.c.cfs_in_date, r.c.vehicle_no, view === 'out' ? r.c.cfs_out_date : (missOf(r) ?? []).join(', ') || 'Ready'])} />} />
      <FxHeroFigures>{[
        <Stat key="w" label="Waiting for delivery" value={y.loading ? undefined : allIn.length} note={`Boxes, on ${jos.length} job order${jos.length === 1 ? '' : 's'}`} onClick={() => setView('in')} />,
        <Stat key="m" label="Gated out this month" value={y.loading ? undefined : y.out.filter((r) => r.c.cfs_out_date?.slice(0, 7) === y.today.slice(0, 7)).length} note="Boxes" />,
        ...(can('cfs.unbilled.view') ? [<Stat key="n" label="Out, not invoiced" value={y.loading ? undefined : y.outNotInvoiced.length} tone={y.outNotInvoiced.length ? 'warn' : undefined} note="Gated out, no tax invoice" to="/cfs/reports" />] : []),
      ]}</FxHeroFigures>
      <ErrorLine msg={err ?? y.error ?? nocs.error} />
      <BulkNote r={res} onClose={() => setRes(null)} />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Pills value={view} onChange={(v) => { setView(v); setErr(null); setRes(null) }} items={[{ key: 'in', label: 'In the CFS', n: allIn.length }, { key: 'ready', label: 'Ready to go out', n: readyRows.length }, { key: 'out', label: 'Gone out', n: allOut.length }, { key: 'jo', label: 'Papers and NOC by job order' }]} />
        {view !== 'jo' && <div className="flex flex-wrap items-center gap-3">{view !== 'out' && outUse && outDay}<Input className="w-[230px]" placeholder="Box, job order, customer or BL" value={find} onChange={(e) => setFind(e.target.value)} /></div>}
      </div>
      {view !== 'jo' ? <>
        <BulkBar n={listTicks.n} onClear={listTicks.clear}><Button size="sm" onClick={() => void go(list.filter((r) => listTicks.has(r.c.id)))}>CFS OUT for {listTicks.n}</Button></BulkBar>
        <Table head={[...(outUse && view !== 'out' ? [listTicks.head] : []), 'Container', 'Job order', 'Customer', 'Line', 'CFS', 'Type', 'CFS IN', 'Vehicle', ...(view === 'out' ? ['CFS OUT', ''] : ['Still missing', ''])]} loading={y.loading} art="gate" empty={find ? 'No match.' : view === 'out' ? 'Nothing has gone out yet.' : view === 'ready' ? 'No box is ready. Look under In the CFS for what is missing.' : 'Nothing in the CFS.'}>
          {list.slice(0, view === 'out' && !find ? 200 : undefined).map((r) => { const m = missOf(r); const gone_ = view === 'out'; return (
            <Tr key={r.c.id}>{outUse && !gone_ && <Td>{listTicks.box(r.c.id, r.c.container_no)}</Td>}<Td bold mono>{r.c.container_no}</Td>
              <Td><Link className="hover:underline" to={`/cfs/job-orders/${r.jo.id}`}>{r.jo.jo_no}</Link>{r.jo.hold && <> <Chip tone="amber">On hold</Chip></>}</Td><Td className="max-w-[180px] whitespace-normal">{r.jo.customer_name}</Td><Td className="max-w-[150px] whitespace-normal">{r.jo.line}</Td><Td>{r.jo.partner_code}</Td><Td>{r.jo.jo_type}</Td><Td>{fmtDate(r.c.cfs_in_date)}</Td>
              <Td>{gone_ || !outUse ? r.c.vehicle_no : vehBox(r)}</Td>
              {gone_ ? <Td><Chip tone="green">Out {fmtDate(r.c.cfs_out_date)}</Chip></Td> : <Td className="min-w-[200px] max-w-[280px] whitespace-normal">{m === null ? <span className="text-mut">…</span> : m.length ? <span className="text-wa">{m.join(', ')}</span> : <Chip tone="green">Ready</Chip>}{link(r)}</Td>}
              <Td><span className="flex items-center gap-3">{!gone_ && outUse && outBtn(r, m)}{gone_ && link(r)}{gone_ && admin && !r.jo.closed && <button type="button" className="text-[12.5px] text-mut hover:underline" onClick={() => setFix(r)}>Correct</button>}</span></Td></Tr>) })}
        </Table>
        {view === 'out' && !find && allOut.length > 200 && <Note>The last 200 are shown. Search for an older one; Excel and PDF have them all.</Note>}
        {view !== 'out' && allIn.some((r) => missOf(r)?.length) && <div className="mt-4"><Note tone="amber">A box with something missing stays shut at the gate.{admin ? ' You hold the override: it needs a reason and stays in the history.' : ' Only an Admin can let it go, with a reason.'}</Note></div>}
      </> : <div className="grid gap-5 xl:grid-cols-[320px_1fr]">
        <Card title={side === 'out' ? 'Job orders gone out' : 'Job orders with cargo in CFS'} pad={false} className="self-start">
          <div className="px-4 pb-3 pt-3"><Pills value={side} onChange={setSide} items={[{ key: 'in', label: 'In the CFS', n: jos.length }, { key: 'out', label: 'Gone out', n: goneJos.length }]} /><Input placeholder="Job order, customer, BL or box" value={find} onChange={(e) => setFind(e.target.value)} /></div>
          <ul className="max-h-[640px] overflow-y-auto">{shownJos.map((j) => { const n = y.rows.filter((r) => r.jo.id === j.id && r.c.cfs_in_date && !r.c.cfs_out_date).length; return <li key={j.id}><button type="button" onClick={() => { setSel(j.id); setErr(null); setRes(null); setDay(todayIso()) }} className={`block w-full border-b border-line px-4 py-3 text-left text-[13.5px] hover:bg-hov ${sel === j.id ? 'bg-accs' : ''}`}><b>{j.jo_no}</b> <span className="text-mut">{j.partner_code} · {j.jo_type} · {side === 'out' ? `out ${fmtDate((j as unknown as { last: string }).last)}` : `${n} box${n === 1 ? '' : 'es'}`}</span>{j.hold && <> <Chip tone="red">On hold</Chip></>}<br /><span className="text-mut">{j.customer_name}</span></button></li> })}{!shownJos.length && <li className="p-4 text-sm text-mut">{find ? (side === 'out' ? 'No match.' : 'No match. Gone already? Look under Gone out.') : side === 'out' ? 'Nothing has gone out in full yet.' : 'Nothing waiting for delivery.'}</li>}</ul>
        </Card>
        {!jo ? <Card><p className="text-sm text-mut">Choose a job order on the left.</p></Card> : (
          <div className="min-w-0 space-y-5">
            <Card title={<>Delivery documents · <Link className="hover:underline" to={`/cfs/job-orders/${jo.id}`}>{jo.jo_no}</Link></>} right={!inside.length ? <Chip tone="gray">Every box is out</Chip> : miss === null ? <Chip>Checking…</Chip> : union.length ? <Chip tone="amber">{readyN} of {inside.length} ready</Chip> : <Chip tone="green">Ready for CFS OUT</Chip>}>
              <div className="grid gap-3 sm:grid-cols-2">
                {DOCS.map(([k, label]) => (
                  <div key={k} className="rounded-[10px] border border-line p-3"><label className="flex items-center gap-2 text-[13.5px] font-semibold"><input type="checkbox" className="accent-[var(--acc)]" disabled={!docUse} checked={jo[k]} onChange={(e) => void setFlag(k, e.target.checked)} />{label}</label>
                    <DocFields jo={jo} k={k} lock={!docUse} warn={inside.length > 0} onSaved={y.reload} onError={setErr} />
                  </div>
                ))}
              </div>
            </Card>

            <Card title="NOC for gate pass" right={partial ? 'Partial delivery: one NOC per lot' : 'Full delivery'}>
              {partial && <>
                <Note tone={jo.packages != null && gone >= jo.packages ? 'green' : 'amber'}>Delivered {gone} of {jo.packages ?? '?'} packages on the BL. Balance in CFS: {jo.packages != null ? Math.max(0, jo.packages - gone) : '?'}.</Note>
                {myLots.map((l) => { const n = live.find((x) => x.lot_id === l.id); const b = inside.filter((r) => r.c.lot_id === l.id); const loose = cs.filter(isLoose).filter((r) => r.c.cfs_in_date && !r.c.lot_id); return (
                  <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 text-[13.5px]"><span>Lot {l.lot_no} · {l.packages ?? '?'} packages · {fmtDate(l.lot_date)}{b.length ? ` · ${b.map((r) => r.c.container_no).join(', ')}` : loose.length ? ' · loose cargo' : ''}</span>
                    {n ? <Chip tone="green">NOC {n.noc_no}</Chip> : nocUse && <span className="flex items-center gap-3"><button type="button" className="text-[12.5px] text-mut hover:underline" onClick={() => void fixLot(l)}>Correct</button><button type="button" className="text-[12.5px] text-mut hover:underline" onClick={() => void dropLot(l)}>Remove</button><Button size="sm" variant="secondary" onClick={() => { setErr(null); if (b.length) setNocFor({ lot: l, rows: b, loose: false }); else if (loose.length) setNocFor({ lot: l, rows: loose, loose: true }); else setErr(`Put at least one box on lot ${l.lot_no} in the list below first.`) }}>Make NOC</Button></span>}</div>) })}
                {nocUse && <div className="py-3"><Button size="sm" variant="secondary" onClick={addLot}>+ Add lot</Button></div>}
              </>}
              {myNocs.length > 0 && <ul className="mb-3 space-y-2">{myNocs.map((n) => { const rows = nocRows.rows.filter((r) => r.noc_id === n.id); const l = myLots.find((x) => x.id === n.lot_id); return (
                <li key={n.id} className="flex flex-wrap items-center gap-3 text-[13.5px]"><Chip tone={n.cancelled_at ? 'gray' : 'green'}>NOC {n.noc_no}</Chip><span className={n.cancelled_at ? 'text-mut line-through' : 'text-mut'}>{fmtDate(n.noc_at)}{l ? ` · lot ${l.lot_no}` : ''} · {rows.length} box{rows.length === 1 ? '' : 'es'}{n.valid_to ? ` · valid till ${fmtDate(n.valid_to)}` : ''}</span>{n.valid_to && !n.cancelled_at && n.valid_to < todayIso() && cs.some((r) => !r.c.cfs_out_date && rows.some((x) => x.container_id === r.c.id)) ? <Chip tone="red">Expired</Chip> : null}
                  {n.cancelled_at ? <span className="text-[12.5px] text-mut">Cancelled: {n.cancel_reason}</span> : null}
                  <FxPdfButtons compact name={`NOC-${n.noc_no}`} label="PDF" make={() => nocDoc(n)} />
                  {!n.cancelled_at && nocUse && <button type="button" className="text-[12.5px] text-mut hover:underline" onClick={() => void cancelNoc(n)}>Cancel NOC</button>}</li>) })}</ul>}
              {!partial && (unnamed.length > 0 ? nocUse ? <Button onClick={() => { setErr(null); setNocFor({ lot: null, rows: unnamed, loose: false }) }}>{live.length ? `Make NOC for ${unnamed.length} more box${unnamed.length === 1 ? '' : 'es'}` : 'Make NOC'}</Button> : <p className="text-sm text-mut">No NOC yet.</p> : !myNocs.length && <p className="text-sm text-mut">No box is waiting for a NOC.</p>)}
            </Card>

            <Card title="Gate out" right={outUse && inside.length > 0 ? outDay : undefined} pad={false}>
              <div className="px-4 pt-3"><BulkBar n={ticks.n} onClear={ticks.clear}><Button size="sm" onClick={() => go(inside.filter((r) => ticks.has(r.c.id)))}>CFS OUT for {ticks.n}</Button></BulkBar></div>
              <Table head={[...(outUse ? [ticks.head] : []), 'Container', ...(partial ? ['Lot'] : []), 'Vehicle', 'CFS IN', 'Still missing', '']} empty="No containers.">
                {cs.map((r) => { const m = missOf(r); const st = r.c.cfs_out_date ? 'out' : r.c.cfs_in_date ? 'in' : 'no'; return (
                  <Tr key={r.c.id}>{outUse && <Td>{st === 'in' && ticks.box(r.c.id, r.c.container_no)}</Td>}<Td bold mono>{r.c.container_no}</Td>
                    {partial && <Td>{st === 'in' && nocUse && !onNoc(r) && myLots.length ? <Select aria-label={`Lot of ${r.c.container_no}`} className="w-[110px]" value={r.c.lot_id ?? ''} onChange={(e) => void setLot(r, e.target.value)}><option value="">No lot</option>{myLots.map((l) => <option key={l.id} value={l.id}>Lot {l.lot_no}</option>)}</Select> : myLots.find((l) => l.id === r.c.lot_id) ? `Lot ${myLots.find((l) => l.id === r.c.lot_id)!.lot_no}` : <span className="text-mut">No lot</span>}</Td>}
                    <Td>{st !== 'in' ? r.c.vehicle_no : outUse ? vehBox(r) : r.c.vehicle_no}</Td>
                    <Td>{fmtDate(r.c.cfs_in_date)}</Td>
                    <Td className="max-w-[320px] whitespace-normal">{st === 'out' ? '' : st === 'no' ? <span className="text-mut">Not in the CFS yet</span> : m === null ? <span className="text-mut">…</span> : m.length ? <span className="text-wa">{m.join(', ')}</span> : <Chip tone="green">Ready</Chip>}</Td>
                    <Td>{st === 'out' ? <span className="flex items-center gap-2"><Chip tone="green">Out {fmtDate(r.c.cfs_out_date)}</Chip>{admin && !jo.closed && <button type="button" className="text-[12.5px] text-mut hover:underline" onClick={() => setFix(r)}>Correct</button>}</span> : st === 'in' && outUse && outBtn(r, m)}</Td></Tr>
                ) })}
              </Table>
            </Card>
            {union.length > 0 && <Note tone="amber">Before the gate opens: {union.join(', ')}.{union.some((u) => /payment|invoice/.test(u)) ? ' Accounts records the payment on the job order’s Invoicing tab.' : ''}{admin ? ' You hold the override: it needs a reason and stays in the history.' : ' Only an Admin can let a box go without these, with a reason.'}</Note>}
          </div>
        )}
      </div>}
      {nocFor && jo && <NocModal jo={jo} spec={nocFor} missing={union.filter((u) => u !== 'NOC')} first={cfg.map[seriesKey('noc', jo.partner_code)]} used={nocs.rows.map((n) => n.noc_no)} me={me} tenant={tenant!} onClose={() => setNocFor(null)} onDone={() => { setNocFor(null); refresh() }} />}
      {fix && <FixOutModal r={fix} onClose={() => setFix(null)} onDone={() => { setFix(null); toast('CFS OUT corrected'); refresh() }} />}
    </>
  )
}

type Jo = YardRow['jo']
function NocModal({ jo, spec, missing, first, used, me, tenant, onClose, onDone }: { jo: Jo; spec: { lot: Lot | null; rows: YardRow[]; loose: boolean }; missing: string[]; first: string | undefined; used: (string | null)[]; me: string | null; tenant: string; onClose: () => void; onDone: () => void }) {
  const { lot, rows, loose } = spec
  const [no, setNo] = useState(() => nextNumber(first, used, todayIso())); const [remarks, setRemarks] = useState('Cargo received in full and sound condition')
  const [on, setOn] = useState<Record<string, boolean>>(() => Object.fromEntries(rows.map((r) => [r.c.id, true])))
  const [veh, setVeh] = useState<Record<string, string>>(() => Object.fromEntries(rows.map((r) => [r.c.id, r.c.vehicle_no ?? ''])))
  const [err, setErr] = useState<string | null>(null)
  const drt = jo.partner_code === 'DRT'
  // the letter to DRT names the last day of the NOC and gate pass: the DO's own last day, else tomorrow
  const [till, setTill] = useState(() => (jo.do_validity && jo.do_validity >= todayIso() ? jo.do_validity : addDays(todayIso(), 1)))
  const pick = rows.filter((r) => on[r.c.id])
  const pk = pick.reduce((s, r) => s + (r.c.packages ?? 0), 0); const wt = pick.reduce((s, r) => s + (r.c.weight ?? 0), 0)
  const whole = !lot && pick.length === rows.length
  const differs = whole && ((jo.packages != null && pk > 0 && pk !== jo.packages) || (jo.weight != null && wt > 0 && Math.abs(wt - jo.weight) > 1))
  const save = async () => {
    if (stopAtBadDate()) return
    setErr(null)
    if (!no.trim()) { setErr('Type the NOC number.'); return }
    if (used.some((u) => (u ?? '').trim().toLowerCase() === no.trim().toLowerCase())) { setErr(`NOC number ${no.trim()} is already used.`); return }
    if (!pick.length) { setErr('Tick at least one box.'); return }
    if (drt && !jo.boe_no?.trim()) { setErr('Type the Bill of Entry number under Delivery documents first: it prints on the NOC to DRT.'); return }
    if (drt && (!till || till < todayIso())) { setErr('The NOC must be valid till today or later.'); return }
    const { data, error } = await supabase.from('cfs_noc').insert({ tenant_id: tenant, job_order_id: jo.id, lot_id: lot?.id ?? null, noc_no: no.trim(), noc_at: new Date().toISOString(), igm_no: jo.igm_no, item_no: jo.item_no, vessel: [jo.vessel, jo.voyage].filter(Boolean).join(' ') || null, consignee: jo.consignee, do_no: jo.do_no, do_date: jo.do_date, do_validity: jo.do_validity, line: jo.line, cha: jo.cha, cargo_desc: jo.cargo_desc, ooc_no: jo.ooc_no, ooc_date: jo.ooc_date, bl_no: jo.bl_no, boe_no: jo.boe_no, boe_date: jo.boe_date, bl_weight: jo.weight, bl_packages: jo.packages, remarks: drt ? null : remarks.trim() || null, prepared_by: me, ...(drt ? { valid_to: till } : {}) }).select('id').single()
    if (error) { setErr(error.message.includes('duplicate') ? `NOC number ${no.trim()} is already used.` : error.message); return }
    // loose cargo: the boxes are written by number only, so the NOC counts for the lot and not for one box
    const { error: e2 } = await supabase.from('cfs_noc_rows').insert(pick.map((r, i) => ({ tenant_id: tenant, noc_id: data.id, container_id: loose ? null : r.c.id, sr: i + 1, container_no: r.c.container_no, size: r.c.size, ctype: r.c.ctype, vehicle_no: loose ? null : veh[r.c.id]?.trim() || null, packages: r.c.packages, gross_weight: r.c.weight, cfs_in_at: r.c.cfs_in_date })))
    if (e2) { await supabase.from('cfs_noc').update({ cancelled_at: new Date().toISOString(), cancel_reason: 'Its boxes could not be saved' }).eq('id', data.id); setErr(`${e2.message} The NOC was cancelled; try again with the next number.`); return }
    if (!loose) for (const r of pick) { const v = veh[r.c.id]?.trim() || null; if (v !== (r.c.vehicle_no ?? null)) await supabase.from('cfs_containers').update({ vehicle_no: v }).eq('id', r.c.id) }
    await supabase.from('cfs_jo_events').insert({ tenant_id: tenant, job_order_id: jo.id, kind: 'noc', detail: `NOC ${no.trim()}${lot ? ` for lot ${lot.lot_no}` : ''}: ${pick.map((r) => r.c.container_no).join(', ')}`, by_name: me })
    toast('NOC saved. Its PDF is ready to print.'); onDone()
  }
  return (
    <Modal open wide onClose={onClose} title={`NOC for gate pass${lot ? `: lot ${lot.lot_no}` : ''}`} subtitle={`${jo.jo_no} · ${jo.partner_code} CFS · ${jo.customer_name ?? ''}`} footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save NOC</Button></div>}>
      <ErrorLine msg={err} />
      {missing.length > 0 && <Note tone="amber">Still open on this job order: {missing.join(', ')}. The NOC can be made now, but the gate stays shut until these are done.</Note>}
      {differs && <Note tone="amber">The boxes add up to {pk} packages and {wt.toLocaleString('en-IN')} kg; the BL says {jo.packages ?? '?'} packages and {jo.weight?.toLocaleString('en-IN') ?? '?'} kg. Check before saving.</Note>}
      <div className="grid gap-4 sm:grid-cols-2"><Lab label="NOC number (next in the series)"><Input value={no} onChange={(e) => setNo(e.target.value)} placeholder="NOC/MSW26-27/0001" /></Lab>{drt ? <Lab label="NOC and gate pass valid till"><Input type="date" min={todayIso()} value={till} onChange={(e) => setTill(e.target.value)} /></Lab> : <Lab label="Remarks (print on the NOC)"><Input value={remarks} onChange={(e) => setRemarks(e.target.value)} /></Lab>}</div>
      {drt && jo.do_validity && till > jo.do_validity && <Note tone="amber">The Delivery Order is valid only to {fmtDate(jo.do_validity)}.</Note>}
      <div className="mt-4"><Table head={['', 'Container', 'Size', 'Packages', 'Weight (kg)', loose ? 'Cargo' : 'Vehicle no.']}>
        {rows.map((r) => <Tr key={r.c.id}><Td><input type="checkbox" aria-label={`Put ${r.c.container_no} on the NOC`} className="accent-[var(--acc)]" checked={!!on[r.c.id]} onChange={(e) => setOn({ ...on, [r.c.id]: e.target.checked })} /></Td><Td bold mono>{r.c.container_no}</Td><Td>{r.c.size}</Td><Td right>{r.c.packages}</Td><Td right>{r.c.weight?.toLocaleString('en-IN')}</Td>
          <Td>{loose ? 'Destuffed in the CFS' : <Input className="w-[150px]" placeholder="MH46AB1234" value={veh[r.c.id] ?? ''} onChange={(e) => setVeh({ ...veh, [r.c.id]: e.target.value.toUpperCase() })} />}</Td></Tr>)}
      </Table></div>
    </Modal>
  )
}

/** An Admin corrects a wrong day out, or takes it back. The database keeps the old day, the new one, the reason and the name. */
function FixOutModal({ r, onClose, onDone }: { r: YardRow; onClose: () => void; onDone: () => void }) {
  const [d, setD] = useState(r.c.cfs_out_date ?? ''); const [back, setBack] = useState(false); const [why, setWhy] = useState(''); const [err, setErr] = useState<string | null>(null)
  const save = async () => {
    if (stopAtBadDate()) return
    if (!why.trim()) { setErr('Type the reason.'); return }
    if (!back && !d) { setErr('Set the right date.'); return }
    // the database wants a new reason each time, so the day is kept with it
    const { error } = await supabase.from('cfs_containers').update({ cfs_out_date: back ? null : d, out_override_reason: why.trim() === (r.c.out_override_reason ?? '') ? `${why.trim()} (${fmtDate(todayIso())})` : why.trim() }).eq('id', r.c.id)
    if (error) setErr(error.message); else onDone()
  }
  return (
    <Modal open onClose={onClose} title={`Correct CFS OUT of ${r.c.container_no}`} subtitle={`Recorded: ${fmtDate(r.c.cfs_out_date)}. The change stays in the history with your name.`} footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4 sm:grid-cols-2"><Lab label="Right date"><Input type="date" disabled={back} value={d} onChange={(e) => setD(e.target.value)} /></Lab>
        <label className="flex items-center gap-2 self-end pb-2 text-[13.5px]"><input type="checkbox" className="accent-[var(--acc)]" checked={back} onChange={(e) => setBack(e.target.checked)} />The box is still in the CFS</label>
        <Lab label="Reason" wide><Input value={why} onChange={(e) => setWhy(e.target.value)} /></Lab></div>
    </Modal>
  )
}

// ------------------------------------------------------------------ empties back to the line
type EF = 'dock' | 'loaded' | 'back'
/** Empty return: the line's box goes back to its depot. Boxes destuffed in the CFS are Fedrex's own job; loaded ones come back from the factory and can be written down too. */
export function CfsEmptyPage() {
  const y = useYard(); const can = useCan(); const step = useStep(); const use = can('cfs.out.use')
  const depots = useLookupOpts('depot')
  const [f, setF] = useBackState<EF>('cfs-empty.f', 'dock')
  const [v, setV] = useState<Record<string, { date?: string; depot?: string; ref?: string }>>({}); const [all, setAll] = useState({ date: todayIso(), depot: '' })
  const [err, setErr] = useState<string | null>(null); const [res, setRes] = useState<BulkResult | null>(null); const [add, setAdd] = useState<{ text: string; id: string | null } | null>(null)
  const sets: Record<EF, YardRow[]> = useMemo(() => {
    const by = (a: YardRow, b: YardRow) => (a.jo.do_validity ?? '9').localeCompare(b.jo.do_validity ?? '9')
    return { dock: y.rows.filter((r) => isLoose(r) && r.c.cfs_in_date && !r.c.empty_date).sort(by), loaded: y.rows.filter((r) => !isLoose(r) && r.c.cfs_out_date && !r.c.empty_date).sort(by), back: y.rows.filter((r) => r.c.empty_date).sort((a, b) => (b.c.empty_date ?? '').localeCompare(a.c.empty_date ?? '')) }
  }, [y.rows])
  const rows = sets[f]; const t = useTicks(f === 'back' ? [] : rows.map((r) => r.c.id))
  const left = (r: YardRow) => (r.jo.do_validity ? daysBetween(y.today, r.jo.do_validity) : null)
  const late = sets.dock.filter((r) => (left(r) ?? 99) < 0).length; const soon = sets.dock.filter((r) => { const d = left(r) ?? 99; return d >= 0 && d <= 2 }).length
  const save = (r: YardRow, date: string, depot: string, ref: string) => !depot.trim() ? Promise.resolve('Pick the depot.') : step(r, { empty_date: date, empty_depot: depot.trim(), empty_ref: ref.trim() || null }, 'empty', `empty back at ${depot.trim()} on ${fmtDate(date)}${ref.trim() ? `, EIR ${ref.trim()}` : ''}`)
  const one = async (r: YardRow) => { if (stopAtBadDate(document)) return; const x = v[r.c.id] ?? {}; const e = await save(r, x.date || todayIso(), x.depot ?? '', x.ref ?? ''); if (e) setErr(`${r.c.container_no}: ${e}`); else { setErr(null); toast('Empty return recorded'); y.reload() } }
  const many = async () => { if (stopAtBadDate(document)) return; setErr(null); if (!all.depot) { setErr('Pick the depot for the ticked boxes.'); return } setRes(await runMany(rows.filter((r) => t.has(r.c.id)), 'back at the depot', (r) => save(r, all.date || todayIso(), all.depot, v[r.c.id]?.ref ?? ''))); y.reload() }
  const undo = async (r: YardRow) => { const why = await askText(`Reason for taking back the empty return of ${r.c.container_no}`); if (!why) return; const e = await step(r, { empty_date: null, empty_depot: null, empty_ref: null }, 'empty', `empty return of ${fmtDate(r.c.empty_date)} taken back`, why); if (e) setErr(e); else y.reload() }
  const up = (id: string, p: { date?: string; depot?: string; ref?: string }) => setV((s) => ({ ...s, [id]: { ...s[id], ...p } }))
  return (
    <>
      <PageHeader title="Empty return" subtitle="Empty boxes back to the shipping line’s depot, within the DO." actions={<ExportBar name="empty-return" headers={['Container', 'Job order', 'Line', 'Size', 'DO valid to', 'CFS IN', 'CFS OUT', 'Empty back', 'Depot', 'EIR no.']} rows={rows.map((r) => [r.c.container_no, r.jo.jo_no, r.jo.line, r.c.size, fmtDate(r.jo.do_validity), fmtDate(r.c.cfs_in_date), fmtDate(r.c.cfs_out_date), fmtDate(r.c.empty_date), r.c.empty_depot, r.c.empty_ref])} />} />
      <FxHeroFigures>{[
        <Stat key="d" label="Destuffed, empty to return" value={y.loading ? undefined : sets.dock.length} note="Our job, from the CFS" onClick={() => setF('dock')} />,
        <Stat key="s" label="DO ends in 2 days" value={y.loading ? undefined : soon} tone={soon ? 'warn' : undefined} note={late ? `${late} already past the DO` : 'None past the DO'} onClick={() => setF('dock')} />,
        <Stat key="b" label="Returned this month" value={y.loading ? undefined : sets.back.filter((r) => r.c.empty_date?.slice(0, 7) === y.today.slice(0, 7)).length} note="Boxes back at a depot" onClick={() => setF('back')} />,
      ]}</FxHeroFigures>
      <ErrorLine msg={err ?? y.error} />
      <BulkNote r={res} onClose={() => setRes(null)} />
      <Pills value={f} onChange={setF} items={[{ key: 'dock', label: 'Destuffed in the CFS', n: sets.dock.length }, { key: 'loaded', label: 'Went out loaded', n: sets.loaded.length }, { key: 'back', label: 'Returned', n: sets.back.length }]} />
      <BulkBar n={t.n} onClear={t.clear}><Input type="date" className="w-[150px]" value={all.date} onChange={(e) => setAll({ ...all, date: e.target.value })} /><Pick className="w-[240px]" noun="empty depot" placeholder="Depot…" value={all.depot} onChange={(d) => setAll({ ...all, depot: d })} opts={depots.opts} onAdd={(x) => setAdd({ text: x, id: null })} /><Button size="sm" onClick={many}>Empty return for {t.n}</Button></BulkBar>
      <Table head={[...(use && f !== 'back' ? [t.head] : []), 'Container', 'Job order', 'Line', 'Size', 'DO valid to', f === 'dock' ? 'CFS IN' : 'CFS OUT', 'Empty back on', 'Depot', 'EIR no.', '']} loading={y.loading} art="yard" empty={f === 'back' ? 'No empty return recorded yet.' : 'No empty box is waiting to go back.'}>
        {rows.map((r) => { const d = left(r); const x = v[r.c.id] ?? {}; return (
          <Tr key={r.c.id} red={f !== 'back' && d != null && d < 0}>{use && f !== 'back' && <Td>{t.box(r.c.id, r.c.container_no)}</Td>}<Td bold mono>{r.c.container_no}</Td><Td><Link className="hover:underline" to={`/cfs/job-orders/${r.jo.id}`}>{r.jo.jo_no}</Link></Td><Td>{r.jo.line}</Td><Td>{r.c.size}</Td>
            <Td>{fmtDate(r.jo.do_validity)}{f !== 'back' && d != null && d <= 2 && <> <Chip tone={d < 0 ? 'red' : 'amber'}>{d < 0 ? `${-d} days past` : d === 0 ? 'today' : `${d} left`}</Chip></>}</Td><Td>{fmtDate(f === 'dock' ? r.c.cfs_in_date : r.c.cfs_out_date)}</Td>
            {f === 'back' || !use ? <><Td>{fmtDate(r.c.empty_date)}</Td><Td>{r.c.empty_depot}</Td><Td mono>{r.c.empty_ref}</Td><Td>{f === 'back' && use && <button type="button" className="text-[12.5px] text-mut hover:underline" onClick={() => void undo(r)}>Take back</button>}</Td></>
              : <><Td><Input type="date" className="w-[150px]" value={x.date ?? ''} onChange={(e) => up(r.c.id, { date: e.target.value })} /></Td><Td><Pick className="w-[200px]" noun="empty depot" placeholder="Depot…" value={x.depot ?? ''} onChange={(n) => up(r.c.id, { depot: n })} opts={depots.opts} onAdd={(q) => setAdd({ text: q, id: r.c.id })} /></Td><Td><Input className="w-[130px]" placeholder="EIR no." value={x.ref ?? ''} onChange={(e) => up(r.c.id, { ref: e.target.value.toUpperCase() })} /></Td><Td><Button size="sm" onClick={() => one(r)}>Save</Button></Td></>}</Tr>) })}
      </Table>
      {f === 'loaded' && sets.loaded.length > 0 && <Note>These left the CFS loaded. The consignee or CHA returns the empty; write it here only if the line asks you for it.</Note>}
      {add && <AddLookupModal kind="depot" initial={add.text} onClose={() => setAdd(null)} onDone={(n) => { depots.reload(); if (add.id) up(add.id, { depot: n }); else setAll((s) => ({ ...s, depot: n })); setAdd(null) }} />}
    </>
  )
}
