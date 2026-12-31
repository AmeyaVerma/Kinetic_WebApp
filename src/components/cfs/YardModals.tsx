import { stopAtBadDate } from '../../lib/badDate'
import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { toast } from '../ui/Toast'
import { askText } from '../ui/askText'
import { playMoment } from '../../lib/moments'
import { daysBetween, fmtDate, todayIso, useCfsTenant } from '../../lib/cfs/core'
import { fedrexNoticeDoc } from '../../lib/cfs/fedrexDoc'
import type { YardRow } from '../../lib/cfs/yard'
import { useStep } from './Bulk'
import { FxPdfButtons, useFedrexCompany } from './FxPdf'
import { Area, ErrorLine, Input, Lab, Note, Table, Td, Tr, useCan } from './ui'

/** CFS IN of one box: port out and CFS IN dates, the trailer it came on, its condition (Sandesh, 27 Dec 2026). The same form corrects the details later; the CFS IN date itself is not changed here. */
export function CfsInModal({ r, onClose, onDone }: { r: YardRow; onClose: () => void; onDone: () => void }) {
  const step = useStep(); const can = useCan(); const c = r.c; const isIn = !!c.cfs_in_date
  const [f, setF] = useState({ port: c.port_in_date ?? '', why: '', out: c.port_out_date ?? '', day: c.cfs_in_date ?? todayIso(), free: c.free_days == null ? '' : String(c.free_days), trailer: c.trailer_no ?? '', cond: c.condition_remark ?? '' })
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  const moved = isIn && (f.day !== c.cfs_in_date || f.port !== (c.port_in_date ?? ''))
  // the port-out day that was filled with the CFS IN day moves with it
  const setDay = (day: string) => setF((p) => ({ ...p, day, out: isIn && p.out === p.day ? day : p.out }))
  const back = async () => {
    const why = await askText(`Take CFS IN of ${c.container_no} back?`, { label: 'The box goes back to Port pendency. Type the reason.', okLabel: 'Take back' })
    if (!why) return
    setBusy(true); const e = await step(r, { cfs_in_date: null, date_reason: why }, null, ''); setBusy(false)
    if (e) { setErr(e); return }
    toast('CFS IN taken back'); onDone()
  }
  const save = async () => {
    if (stopAtBadDate()) return
    if (!f.day || (isIn && c.port_in_date && !f.port)) { setErr('Give the date.'); return }
    if (moved && !f.why.trim()) { setErr('Type the reason for correcting the date.'); return }
    const free = f.free.trim() === '' ? null : Number(f.free)
    if (free != null && (!Number.isInteger(free) || free < 0 || free > 365)) { setErr('Free days must be a whole number, or blank for the tariff.'); return }
    setBusy(true)
    const e = await step(r, { ...(isIn ? {} : { cfs_in_date: f.day }), ...(moved ? { cfs_in_date: f.day, port_in_date: f.port || null, date_reason: f.why.trim() } : {}), port_out_date: f.out || f.day, trailer_no: f.trailer.trim() || null, condition_remark: f.cond.trim() || null, ...(free !== c.free_days ? { free_days: free } : {}) }, 'cfs_in',
      [isIn ? 'CFS IN details' : `CFS IN ${fmtDate(f.day)}`, `port out ${fmtDate(f.out || f.day)}`, f.trailer.trim() && `trailer ${f.trailer.trim().toUpperCase()}`, free != null && free !== c.free_days && `${free} free days`, f.cond.trim() && `condition: ${f.cond.trim()}`].filter(Boolean).join(', '))
    setBusy(false)
    if (e) { setErr(e); return }
    if (isIn) toast('Saved'); else { toast(`CFS IN recorded. ${fmtDate(f.day)} is day 1 of the free days.`); playMoment('gatein', 'In the CFS', c.container_no) }
    onDone()
  }
  return (
    <Modal open onClose={onClose} title={`${isIn ? 'CFS IN details' : 'CFS IN'} · ${c.container_no}`} subtitle={`${r.jo.jo_no} · ${r.jo.customer_name ?? ''} · ${c.size ?? ''} · ${r.jo.partner_code}. Port in ${fmtDate(c.port_in_date) || 'not set'}.`}
      footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={() => save()}>{busy ? 'Saving…' : isIn ? 'Save' : 'CFS IN'}</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Lab label="CFS IN date (day 1 of the free days)"><Input type="date" max={todayIso()} value={f.day} onChange={(e) => setDay(e.target.value)} /></Lab>
        {isIn && c.port_in_date && <Lab label="Port in date"><Input type="date" max={f.day || todayIso()} disabled={!can('cfs.port.use')} value={f.port} onChange={(e) => setF({ ...f, port: e.target.value })} /></Lab>}
        <Lab label="Port out date (blank: same day)"><Input type="date" max={f.day || todayIso()} value={f.out} onChange={(e) => setF({ ...f, out: e.target.value })} /></Lab>
        <Lab label="Trailer number"><Input value={f.trailer} placeholder="MH 43 AB 1234" onChange={(e) => setF({ ...f, trailer: e.target.value })} /></Lab>
        <Lab label={r.jo.jo_type === 'Enbloc' ? 'Free days (none for En-Block)' : 'Free days'}><Input inputMode="numeric" placeholder="per tariff" disabled={r.jo.jo_type === 'Enbloc'} value={r.jo.jo_type === 'Enbloc' ? '0' : f.free} onChange={(e) => setF({ ...f, free: e.target.value })} /></Lab>
        <Lab label="Condition of the container" wide><Area rows={2} value={f.cond} placeholder="Sound, or the damage seen, seal difference" onChange={(e) => setF({ ...f, cond: e.target.value })} /></Lab>
        {moved && <Lab label="Reason for correcting the date" wide><Input value={f.why} onChange={(e) => setF({ ...f, why: e.target.value })} /></Lab>}
      </div>
      {moved && <div className="mt-3"><Note tone="amber">Both dates stay in the history. A proforma will ask to be drafted again. An issued invoice keeps the days it was billed with: put a difference on a credit or debit note.</Note></div>}
      {isIn && !c.cfs_out_date && <button type="button" disabled={busy} className="mt-3 block text-[12.5px] text-er hover:underline" onClick={() => void back()}>Wrong box? Take CFS IN back</button>}
      <p className="mt-3 text-[12.5px] text-mut">If a scan is declared after the box is in, it moves on this same trailer.</p>
    </Modal>
  )
}

/** Port in of one box: today's date is filled, it can be changed before saving (the same way as CFS IN). */
export function PortInNewModal({ r, onClose, onDone }: { r: YardRow; onClose: () => void; onDone: () => void }) {
  const step = useStep(); const [day, setDay] = useState(todayIso()); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  const save = async () => {
    if (stopAtBadDate()) return
    if (!day) { setErr('Give the date.'); return }
    setBusy(true); const e = await step(r, { port_in_date: day }, 'port_in', `port in ${fmtDate(day)}`); setBusy(false)
    if (e) { setErr(e); return }
    toast('Port in recorded'); onDone()
  }
  return (
    <Modal open onClose={onClose} title={`Port in · ${r.c.container_no}`} subtitle={`${r.jo.jo_no} · ${r.jo.customer_name ?? ''} · ${r.c.size ?? ''} · ${r.jo.partner_code}. ETA ${fmtDate(r.jo.eta) || 'not set'}.`}
      footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Port in'}</Button></div>}>
      <ErrorLine msg={err} />
      <Lab label="Port in date"><Input type="date" max={todayIso()} value={day} onChange={(e) => setDay(e.target.value)} /></Lab>
    </Modal>
  )
}

/** A port-in day typed wrong: corrected or taken back, with a reason. The database keeps both days in the history. */
export function PortInModal({ r, onClose, onDone }: { r: YardRow; onClose: () => void; onDone: () => void }) {
  const step = useStep(); const [day, setDay] = useState(r.c.port_in_date ?? ''); const [why, setWhy] = useState(''); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  const save = async (d: string | null) => {
    if (d !== null && stopAtBadDate()) return
    if (d === '' || d === r.c.port_in_date) { setErr('Give the right date.'); return }
    if (!why.trim()) { setErr('Type the reason.'); return }
    setBusy(true); const e = await step(r, { port_in_date: d, date_reason: why.trim() }, null, ''); setBusy(false)
    if (e) { setErr(e); return }
    toast(d ? 'Port in corrected' : 'Port in taken back'); onDone()
  }
  return (
    <Modal open onClose={onClose} title={`Correct port in · ${r.c.container_no}`} subtitle={`Saved as ${fmtDate(r.c.port_in_date)}. Taken back, the box returns to Pipeline.`}
      footer={<div className="flex flex-wrap gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="secondary" disabled={busy} onClick={() => void save(null)}>Take port in back</Button><Button disabled={busy} onClick={() => void save(day)}>Save</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4 sm:grid-cols-2"><Lab label="Port in date"><Input type="date" max={todayIso()} value={day} onChange={(e) => setDay(e.target.value)} /></Lab><Lab label="Reason"><Input value={why} onChange={(e) => setWhy(e.target.value)} /></Lab></div>
    </Modal>
  )
}

export interface Notice { id: string; container_id: string; stage: number; sent_on: string; sent_to: string }
export const STAGES_ = [90, 60, 30] as const
/** the day of stay a box is on, and the notice it is due for (the highest stage reached and not sent) */
export function noticeDue(cfsIn: string | null, today: string, sent: Notice[], id: string): number | null {
  if (!cfsIn) return null
  const day = (daysBetween(cfsIn, today) ?? 0) + 1; const stage = STAGES_.find((s) => day >= s)
  return stage && !sent.some((n) => n.container_id === id && n.stage >= stage) ? stage : null
}

/** 30, 60 and 90 day notice to the importer and the line, for every box of the job order that is due. The letters are made here; sending is by the office's own mail or post, then marked. */
export function NoticeModal({ stage, rows, onClose, onDone }: { stage: number; rows: YardRow[]; onClose: () => void; onDone: () => void }) {
  const tenant = useCfsTenant(); const me = useAuthStore((s) => s.profile?.name ?? null); const fx = useFedrexCompany(); const jo = rows[0].jo
  const [addr, setAddr] = useState(''); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  const importer = jo.consignee || jo.customer_name || ''
  const [f, setF] = useState({ on: todayIso(), to: [importer, jo.line].filter(Boolean).join(', '), note: '' })
  useEffect(() => { if (jo.customer_id) void supabase.from('cfs_customers').select('name, address').eq('id', jo.customer_id).maybeSingle().then(({ data }) => { const d = data as { name: string; address: string | null } | null; if (d && (!jo.consignee || jo.consignee.trim().toLowerCase() === d.name.trim().toLowerCase())) setAddr(d.address ?? '') }) }, [jo.customer_id, jo.consignee])
  const make = (to: 'importer' | 'line') => ({ paper: fedrexNoticeDoc({ stage, date: f.on, to: to === 'line' ? { label: 'To the shipping line', name: jo.line ?? '', lines: [] } : { label: 'To the importer', name: importer, lines: addr ? [addr] : [] }, by: me }, jo, rows.map((r) => ({ container_no: r.c.container_no, size: r.c.size, cfs_in_date: r.c.cfs_in_date, day: (daysBetween(r.c.cfs_in_date, f.on) ?? 0) + 1, packages: r.c.packages, weight: r.c.weight })), fx.co, fx.partner(jo.partner_code)) })
  const sent = async () => {
    if (stopAtBadDate()) return
    if (!f.on || f.on > todayIso()) { setErr('The day it was sent cannot be in the future.'); return }
    if (!f.to.trim()) { setErr('Say whom it was sent to.'); return }
    setBusy(true)
    const { error } = await supabase.from('cfs_notices').insert(rows.map((r) => ({ tenant_id: tenant, container_id: r.c.id, job_order_id: jo.id, stage, sent_on: f.on, sent_to: f.to.trim(), note: f.note.trim() || null, created_by_name: me })))
    setBusy(false)
    if (error) { setErr(error.message.includes('duplicate') ? 'This notice is already marked as sent.' : error.message); return }
    await supabase.from('cfs_jo_events').insert({ tenant_id: tenant, job_order_id: jo.id, kind: 'notice', detail: `${stage} day notice sent to ${f.to.trim()} on ${fmtDate(f.on)}: ${rows.map((r) => r.c.container_no).join(', ')}`, by_name: me })
    toast('Notice marked as sent'); onDone()
  }
  return (
    <Modal open wide onClose={onClose} title={`${stage} day notice · ${jo.jo_no}`} subtitle="One letter to the importer, one to the line. Send them from your mail or by post, then mark it here."
      footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Close</Button><Button disabled={busy} onClick={() => void sent()}>{busy ? 'Saving…' : 'Mark as sent'}</Button></div>}>
      <ErrorLine msg={err} />
      <Table head={['Container', 'Size', 'CFS IN', 'Day']}>{rows.map((r) => <Tr key={r.c.id}><Td bold mono>{r.c.container_no}</Td><Td>{r.c.size}</Td><Td>{fmtDate(r.c.cfs_in_date)}</Td><Td right>{(daysBetween(r.c.cfs_in_date, todayIso()) ?? 0) + 1}</Td></Tr>)}</Table>
      <div className="my-4 space-y-2">
        <div className="flex flex-wrap items-center gap-2"><span className="min-w-[180px] text-[13.5px]">Importer: <b>{importer || 'not on the job order'}</b></span>{importer && <FxPdfButtons make={() => make('importer')} name={`${jo.jo_no}-notice-${stage}-importer`} label="letter" />}</div>
        <div className="flex flex-wrap items-center gap-2"><span className="min-w-[180px] text-[13.5px]">Line: <b>{jo.line || 'not on the job order'}</b></span>{jo.line && <FxPdfButtons make={() => make('line')} name={`${jo.jo_no}-notice-${stage}-line`} label="letter" />}</div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2"><Lab label="Sent on"><Input type="date" max={todayIso()} value={f.on} onChange={(e) => setF({ ...f, on: e.target.value })} /></Lab><Lab label="Sent to"><Input value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Lab><Lab label="Note (post number, mail)" wide><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Lab></div>
      <div className="mt-4"><Note>Read the letter once before it goes out: the wording is ours until Fedrex gives its own.</Note></div>
    </Modal>
  )
}
