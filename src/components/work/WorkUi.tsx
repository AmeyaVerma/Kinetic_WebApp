import { useCallback, useEffect, useState } from 'react'
import { HeroTitle } from '../ui/HeroTitle'
import { useAccess } from '../../lib/access'
import { Link } from 'react-router-dom'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Badge } from '../ui/Badge'
import { Loading } from '../ui/Loading'
import { Select, TextInput } from '../ui/Field'
import { DateInput } from '../ui/DateInput'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'
import { useCurrentUser } from '../../store/useAuthStore'

/** Assign work (Launch kit D): work items on a booking, its document slots and lifecycle steps. Shown on the booking, in My work (Home card and /work). */
export interface WorkRow {
  id: string; ff_shipment_id: string; booking_ref: string; ref_kind: string; ref_key: string | null; assignee: string; assignee_name: string | null
  what: string; due_at: string | null; note: string | null; status: 'Open' | 'Done' | 'Cancelled'; created_by_name: string | null; created_at: string; done_at: string | null
}
export const WHAT_CHOICES = ['Issue CAN', 'Upload MBL', 'Raise invoice', 'Update lifecycle', 'Other']
export const isOverdue = (w: WorkRow) => w.status === 'Open' && !!w.due_at && new Date(w.due_at).getTime() < Date.now()

export async function loadWork(ff: string | null, mine: boolean): Promise<WorkRow[]> {
  const { data } = await supabase.rpc('work_list', { p_ff: ff, p_mine: mine })
  return (data as WorkRow[]) ?? []
}

function WorkRowView({ w, onChanged, canManage }: { w: WorkRow; onChanged: () => void; canManage: boolean }) {
  const stepName = w.ref_kind === 'lifecycle_step' && w.ref_key ? w.ref_key : null
  const user = useCurrentUser()
  const isAdmin = String(user?.role) === 'admin'
  const mine = w.assignee === user?.id
  const set = async (status: string) => {
    const { error } = await supabase.rpc('work_set_status', { p_id: w.id, p_status: status })
    if (error) window.alert(error.message)
    // bug 32: the bell reloads, so "need you" drops once the work is Done or Cancelled (0944 marks its notices read)
    else window.dispatchEvent(new Event('rks-notes-refresh'))
    onChanged()
  }
  const over = isOverdue(w)
  return (
    <li className={`flex flex-wrap items-center gap-3 px-4 py-3 ${over ? 'bg-accent-coral/10' : ''}`}>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold text-heading">{w.what}{w.ref_key ? <span className="ml-2 text-xs font-normal text-muted">{w.ref_kind === 'doc_slot' ? 'Document' : 'Step'}: {w.ref_key}</span> : null}</p>
        <p className="text-xs text-body"><Link className="font-mono text-link hover:underline" to={`/freight/${w.ff_shipment_id}`}>{w.booking_ref}</Link> · for {w.assignee_name ?? '—'}{w.created_by_name ? ` · from ${w.created_by_name}` : ''}{w.note ? ` · ${w.note}` : ''}</p>
      </div>
      <span className={`text-xs ${over ? 'font-semibold text-er' : 'text-muted'}`}>{w.due_at ? `${over ? `Overdue${stepName ? ` (${stepName})` : ''} · ` : 'Due '}${fmtDateTime(w.due_at)}` : 'No due time'}</span>
      <Badge tone={w.status === 'Done' ? 'success' : w.status === 'Cancelled' ? 'neutral' : over ? 'critical' : 'warn'} label={w.status} />
      {w.status === 'Open' && (mine || isAdmin) && <Button size="sm" onClick={() => set('Done')}>Mark done</Button>}
      {w.status === 'Open' && canManage && <button className="text-xs text-muted hover:text-accent-coral" onClick={() => void set('Cancelled')}>Cancel</button>}
    </li>
  )
}

/** Bug 17: a cancelled item is hidden from the list; a small link shows them again (nothing is deleted). */
function CancelledToggle({ count, shown, onToggle }: { count: number; shown: boolean; onToggle: () => void }) {
  if (!count) return null
  return (
    <li className="px-4 py-2 text-right">
      <button type="button" className="text-xs text-muted hover:text-link hover:underline" onClick={onToggle}>{shown ? 'Hide cancelled' : `Show ${count} cancelled`}</button>
    </li>
  )
}

/** On a booking: its work items, and the form to assign (Admin and Documentation). */
/**
 * 60 + 61 (RKS booking page): pass the booking's lifecycle steps and the open work follows lifecycle order (step items by the step's
 * place in the list, then the rest by due time, done and cancelled last), and "Which step" is picked from the list so the name matches.
 */
export function orderWork(rows: WorkRow[], steps?: { name: string; seq: number }[]): WorkRow[] {
  if (!steps?.length) return rows
  const seq = new Map(steps.map((s) => [s.name.toLowerCase(), s.seq]))
  const rank = (w: WorkRow) => (w.status === 'Open' ? 0 : 1)
  const at = (w: WorkRow) => (w.ref_kind === 'lifecycle_step' && w.ref_key ? seq.get(w.ref_key.toLowerCase()) ?? 9999 : 9999)
  return [...rows].sort((a, b) => rank(a) - rank(b) || at(a) - at(b) || String(a.due_at ?? '9999').localeCompare(String(b.due_at ?? '9999')))
}

export function WorkPanel({ shipmentId, steps, bookingType }: { shipmentId: string; steps?: { name: string; seq: number }[]; bookingType?: string | null }) {
  // Bug 33: a CAN (cargo arrival notice) is an import document, so an export booking does not offer it
  const choices = bookingType === 'Export' ? WHAT_CHOICES.filter((w) => w !== 'Issue CAN') : WHAT_CHOICES
  const user = useCurrentUser()
  const role = String(user?.role)
  const access = useAccess()
  const canAssign = access.can('kb.documents.use') || access.can('rb.documents.use') || access.can('kf.documents.use')
  const [rows, setRows] = useState<WorkRow[] | null>(null)
  const [people, setPeople] = useState<{ user_id: string; name: string }[]>([])
  const [open, setOpen] = useState(false)
  const [f, setF] = useState({ assignee: '', what: choices[0], other: '', due: '', time: '', note: '', kind: 'booking', key: '' })
  const [msg, setMsg] = useState('')
  const [showCancelled, setShowCancelled] = useState(false)
  const load = useCallback(async () => { setRows(await loadWork(shipmentId, false)) }, [shipmentId])
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (canAssign) void supabase.rpc('work_members').then(({ data }) => setPeople((data as { user_id: string; name: string }[]) ?? [])) }, [canAssign])
  const assign = async () => {
    setMsg('')
    const what = f.what === 'Other' ? f.other : f.what
    const { error } = await supabase.rpc('work_assign', { p: { ff_shipment_id: shipmentId, assignee: f.assignee, what, due_at: f.due ? new Date(`${f.due}T${f.time || '18:00'}`).toISOString() : null, note: f.note, ref_kind: f.kind, ref_key: f.key } })
    if (error) { setMsg(error.message); return }
    setOpen(false); setF({ ...f, other: '', note: '', due: '', time: '' }); await load()
  }
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <p className="text-sm font-semibold text-heading">Work on this booking {rows ? `(${rows.filter((r) => r.status === 'Open').length} open)` : ''}</p>
        {canAssign && <Button size="sm" variant="secondary" onClick={() => setOpen((v) => !v)}>{open ? 'Close' : 'Assign to…'}</Button>}
      </div>
      {open && canAssign && (
        <div className="grid grid-cols-1 gap-3 border-b border-line bg-surface-2/40 p-4 sm:grid-cols-4">
          <label className="text-xs text-muted">Person<Select className="mt-1" value={f.assignee} onChange={(e) => setF({ ...f, assignee: e.target.value })}><option value="">Choose…</option>{people.map((p) => <option key={p.user_id} value={p.user_id}>{p.name}</option>)}</Select></label>
          <label className="text-xs text-muted">What<Select className="mt-1" value={f.what} onChange={(e) => setF({ ...f, what: e.target.value })}>{choices.map((w) => <option key={w}>{w}</option>)}</Select></label>
          <div className="text-xs text-muted">Due
            <div className="mt-1 flex gap-2">
              <DateInput className="min-w-0 flex-1" aria-label="Due date" value={f.due} onChange={(v) => setF({ ...f, due: v })} />
              <input type="time" aria-label="Due time" title="Time (6 PM if left empty)" className="w-24 rounded-input border border-line bg-surface px-2 py-2 text-sm" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} />
            </div>
          </div>
          <label className="text-xs text-muted">About<Select className="mt-1" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="booking">The booking</option><option value="doc_slot">A document slot</option><option value="lifecycle_step">A lifecycle step</option></Select></label>
          {f.what === 'Other' && <label className="text-xs text-muted sm:col-span-2">Describe the work<TextInput className="mt-1" value={f.other} onChange={(e) => setF({ ...f, other: e.target.value })} /></label>}
          {f.kind === 'lifecycle_step' && steps?.length ? <label className="text-xs text-muted">Which step<Select className="mt-1" value={f.key} onChange={(e) => setF({ ...f, key: e.target.value })}><option value="">Choose…</option>{steps.map((s) => <option key={s.name}>{s.name}</option>)}</Select></label>
            : f.kind !== 'booking' && <label className="text-xs text-muted">{f.kind === 'doc_slot' ? 'Which slot' : 'Which step'}<TextInput className="mt-1" placeholder={f.kind === 'doc_slot' ? 'e.g. MBL' : 'e.g. Sailed (on board)'} value={f.key} onChange={(e) => setF({ ...f, key: e.target.value })} /></label>}
          <label className="text-xs text-muted sm:col-span-2">Note<TextInput className="mt-1" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
          <div className="flex items-end"><Button size="sm" disabled={!f.assignee || (f.what === 'Other' && !f.other.trim())} onClick={() => void assign()}>Assign</Button></div>
          {msg && <p className="text-xs text-accent-coral sm:col-span-4">{msg}</p>}
        </div>
      )}
      {!rows ? <div className="p-4"><Loading rows={2} /></div> : (
        <ul className="divide-y divide-line">
          {orderWork(rows, steps).filter((w) => showCancelled || w.status !== 'Cancelled').map((w) => <WorkRowView key={w.id} w={w} onChanged={() => void load()} canManage={canAssign || role === 'admin'} />)}
          <CancelledToggle count={rows.filter((w) => w.status === 'Cancelled').length} shown={showCancelled} onToggle={() => setShowCancelled((v) => !v)} />
          {rows.filter((w) => w.status !== 'Cancelled').length === 0 && !showCancelled && <li className="px-4 py-6 text-center text-sm text-muted">No work assigned on this booking yet.{canAssign ? ' Use Assign to…' : ''}</li>}
        </ul>
      )}
    </Card>
  )
}

/** The My work list (/work): Overdue at the top, then Open by due time, then Done. */
export function MyWorkPage() {
  const [rows, setRows] = useState<WorkRow[] | null>(null)
  const [showCancelled, setShowCancelled] = useState(false)
  const load = useCallback(async () => { setRows(await loadWork(null, true)) }, [])
  useEffect(() => { void load() }, [load])
  const shown = (rows ?? []).filter((w) => showCancelled || w.status !== 'Cancelled')
  return (
    <div className="space-y-5">
      <HeroTitle><div><h1 className="text-2xl font-bold">My work</h1><p className="mt-1 text-sm text-muted">Work assigned to you. Overdue items are at the top.</p></div></HeroTitle>
      <Card className="overflow-hidden">
        {!rows ? <div className="p-5"><Loading rows={4} what="your work" /></div> : (
          <ul className="divide-y divide-line">
            {shown.map((w) => <WorkRowView key={w.id} w={w} onChanged={() => void load()} canManage={false} />)}
            <CancelledToggle count={rows.filter((w) => w.status === 'Cancelled').length} shown={showCancelled} onToggle={() => setShowCancelled((v) => !v)} />
            {shown.length === 0 && !rows.some((w) => w.status === 'Cancelled') && <li className="px-5 py-10 text-center text-sm text-muted">Nothing assigned to you. Work that is assigned to you appears here and as a pop-up.</li>}
          </ul>
        )}
      </Card>
    </div>
  )
}

/** The My work card on Home. */
export function MyWorkCard() {
  const [rows, setRows] = useState<WorkRow[] | null>(null)
  useEffect(() => { void loadWork(null, true).then(setRows) }, [])
  const open = (rows ?? []).filter((w) => w.status === 'Open')
  const over = open.filter(isOverdue)
  return (
    <Link to="/work"><Card className="h-full p-4 transition hover:border-primary">
      <p className="text-xs uppercase tracking-wide text-muted">My work</p>
      <p className={`mt-2 text-2xl font-bold ${over.length ? 'text-accent-coral' : 'text-heading'}`}>{rows === null ? '…' : open.length}</p>
      <p className="mt-0.5 text-xs text-muted">{rows === null ? ' ' : over.length ? `${over.length} overdue` : open.length ? 'open' : 'Nothing assigned to you'}</p>
    </Card></Link>
  )
}
