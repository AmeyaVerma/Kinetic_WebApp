import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate, todayIso, useCfsTenant, type JobOrder } from '../../lib/cfs/core'
import { useAuthStore } from '../../store/useAuthStore'
import type { YardRow } from '../../lib/cfs/yard'
import { Button } from '../ui/Button'
import { BulkNote, runMany, useStep, type BulkResult } from './Bulk'
import { Card, Chip, ErrorLine, Input, Lab, Table, Td, Tr, useCan } from './ui'

/** The delivery papers and the customs status of a job order. One place for both: the CFS OUT and Customs status pages, and the job order's Documents tab. */

export type DocFlag = 'doc_bl' | 'doc_boe' | 'doc_duty' | 'doc_do' | 'doc_ooc'
type Field = 'boe_no' | 'boe_date' | 'do_no' | 'do_date' | 'do_validity' | 'ooc_no' | 'ooc_date'
export const DOCS: [DocFlag, string, Field | null, Field | null][] = [['doc_boe', 'Bill of Entry', 'boe_no', 'boe_date'], ['doc_bl', 'BL', null, null], ['doc_duty', 'Duty paid', null, null], ['doc_do', 'Delivery Order', 'do_no', 'do_date'], ['doc_ooc', 'Out of Charge', 'ooc_no', 'ooc_date']]

/** ticks and unticks a paper, with its line in the history */
export function useDocTick() {
  const tenant = useCfsTenant(); const me = useAuthStore((s) => s.profile?.name ?? null)
  return async (jo: JobOrder, k: DocFlag, v: boolean): Promise<string | null> => {
    const { error } = await supabase.from('cfs_job_orders').update({ [k]: v }).eq('id', jo.id)
    if (error) return error.message
    await supabase.from('cfs_jo_events').insert({ tenant_id: tenant, job_order_id: jo.id, kind: 'docs', detail: `${DOCS.find((d) => d[0] === k)![1]} ${v ? 'received' : 'unticked'}`, by_name: me })
    return null
  }
}

function DocField({ jo, k, date, ph, label, lock, onSaved, onError }: { jo: JobOrder; k: Field; date: boolean; ph?: string; label: string; lock: boolean; onSaved: () => void; onError: (m: string | null) => void }) {
  const was = jo[k] ?? ''; const [v, setV] = useState(was)
  useEffect(() => setV(was), [was, jo.id])
  const save = async (x: string) => {
    if ((x || '') === was) return
    const { error } = await supabase.from('cfs_job_orders').update({ [k]: x || null }).eq('id', jo.id)
    if (error) onError(error.message); else { onError(null); onSaved() }
  }
  return <Input aria-label={label} type={date ? 'date' : 'text'} placeholder={ph} disabled={lock} maxLength={date ? undefined : 40} max={date && k !== 'do_validity' ? todayIso() : undefined} value={v} onChange={(e) => setV(e.target.value)} onBlur={(e) => void save(date ? v : e.target.value)} />
}

/** number and date of a paper, and the last day of the Delivery Order. Each is saved when the box is left. */
export function DocFields({ jo, k, lock, warn, onSaved, onError }: { jo: JobOrder; k: DocFlag; lock: boolean; /** boxes are still inside */ warn: boolean; onSaved: () => void; onError: (m: string | null) => void }) {
  const [, name, nk, dk] = DOCS.find((d) => d[0] === k)!
  if (!nk || !dk) return null
  const same = { jo, lock, onSaved, onError }
  return (
    <>
      <div className="mt-2 grid grid-cols-2 gap-2"><DocField {...same} k={nk} date={false} ph="Number" label={`${name} number`} /><DocField {...same} k={dk} date label={`${name} date`} /></div>
      {k === 'doc_do' && <div className="mt-2"><Lab label="DO valid to"><DocField {...same} k="do_validity" date label="DO valid to" /></Lab>{jo.do_validity && warn && jo.do_validity < todayIso() && <p className="mt-1 text-[12px] font-medium text-er">The DO ended on {fmtDate(jo.do_validity)}. Get it extended before the gate.</p>}</div>}
    </>
  )
}

// ------------------------------------------------------------------ customs
export type Pat = Partial<{ rms: boolean; below25: boolean; above25: boolean; scan_type: 'NA' | 'D' | 'M'; scan_done: boolean; customs_status: string | null }>

export function useCustoms(setErr: (m: string | null) => void, reload: () => void) {
  const step = useStep()
  const patch = async (r: YardRow, p: Pat, what: string) => {
    const next = { ...r.c, ...p }
    if (next.rms && (next.below25 || next.above25)) { setErr('RMS cannot go with an examination tick.'); return }
    if (next.below25 && next.above25) { setErr('Below 25% and above 25% cannot both be ticked.'); return }
    setErr(null)
    const e = await step(r, p as Record<string, unknown>, 'customs', what)
    if (e) setErr(e); else reload()
  }
  return { patch, step }
}

const SEL = 'rounded-[8px] border border-line bg-card px-2 py-1 text-[13px] disabled:opacity-40'
type Fields = { r: YardRow; lock: boolean; patch: (r: YardRow, p: Pat, what: string) => Promise<void> }
const Rms = ({ r, lock, patch }: Fields) => <input type="checkbox" aria-label={`RMS ${r.c.container_no}`} className="accent-[var(--acc)]" disabled={lock} checked={r.c.rms} onChange={(e) => void patch(r, e.target.checked ? { rms: true, below25: false, above25: false } : { rms: false }, `RMS ${e.target.checked ? 'ticked' : 'cleared'}`)} />
const Exam = ({ r, lock, patch }: Fields) => <select aria-label={`Examine ${r.c.container_no}`} className={SEL} disabled={lock || r.c.rms} value={r.c.below25 ? 'below' : r.c.above25 ? 'above' : 'none'} onChange={(e) => void patch(r, { below25: e.target.value === 'below', above25: e.target.value === 'above' }, `examine ${e.target.value}`)}><option value="none">None</option><option value="below">Below 25%</option><option value="above">Above 25%</option></select>
const Scan = ({ r, lock, patch }: Fields) => <select aria-label={`Scan ${r.c.container_no}`} className={SEL} disabled={lock} value={r.c.scan_type} onChange={(e) => void patch(r, { scan_type: e.target.value as 'NA' | 'D' | 'M' }, `scan ${e.target.value}`)}><option value="NA">NA</option><option value="D">D scan</option><option value="M">M scan</option></select>
const Status = ({ r, lock, patch }: Fields) => <select aria-label={`Customs status ${r.c.container_no}`} className={SEL} disabled={lock} value={r.c.customs_status ?? ''} onChange={(e) => void patch(r, { customs_status: e.target.value || null }, `customs ${e.target.value || 'status cleared'}`)}><option value="">Not started</option><option>Pending</option><option>Examined</option><option>Cleared</option></select>

/** the four fields of one box, on the Customs status page */
export function CustomsFields(x: Fields) {
  const lab = 'flex items-center gap-2 text-[13.5px]'
  return <><label className={lab}><Rms {...x} />RMS</label><label className={lab}>Examine <Exam {...x} /></label><label className={lab}>Scan <Scan {...x} /></label><label className={lab}>Status <Status {...x} /></label></>
}

/** the same four fields for every box of one job order, on its Documents tab */
export function JoCustoms({ rows, locked, reload }: { rows: YardRow[]; locked: boolean; reload: () => void }) {
  const can = useCan(); const [err, setErr] = useState<string | null>(null); const [res, setRes] = useState<BulkResult | null>(null)
  const { patch, step } = useCustoms(setErr, reload); const use = can('cfs.customs.use') && !locked
  if (!can('cfs.customs.view') && !can('cfs.customs.use')) return null
  const inside = rows.filter((r) => r.c.cfs_in_date && !r.c.cfs_out_date); const todo = inside.filter((r) => r.c.customs_status !== 'Cleared')
  const all = async () => { setErr(null); setRes(await runMany(todo, 'cleared', (r) => step(r, { customs_status: 'Cleared' }, 'customs', 'customs Cleared'))); reload() }
  return (
    <Card title="Customs status" pad={false} right={use && todo.length > 1 ? <Button size="sm" variant="secondary" onClick={() => void all()}>Mark all {todo.length} cleared</Button> : inside.length > 0 && !todo.length ? <Chip tone="green">Cleared</Chip> : undefined}>
      {(err || res) && <div className="px-4 pt-3"><ErrorLine msg={err} /><BulkNote r={res} onClose={() => setRes(null)} /></div>}
      <Table head={['Container', 'RMS', 'Examine', 'Scan', 'Status', '']} empty="No containers yet.">
        {[...rows].sort((a, b) => Number(!!b.c.cfs_in_date && !b.c.cfs_out_date) - Number(!!a.c.cfs_in_date && !a.c.cfs_out_date) || a.c.container_no.localeCompare(b.c.container_no)).map((r) => { const at = !r.c.cfs_in_date ? 'Not in the CFS yet' : r.c.cfs_out_date ? `Out ${fmtDate(r.c.cfs_out_date)}` : ''; const x = { r, lock: !use || !!at, patch }; return (
          <Tr key={r.c.id}><Td bold mono>{r.c.container_no}</Td><Td><Rms {...x} /></Td><Td><Exam {...x} /></Td><Td><Scan {...x} /></Td><Td><Status {...x} /></Td><Td>{at && <span className="text-[12.5px] text-mut">{at}</span>}</Td></Tr>) })}
      </Table>
    </Card>
  )
}
