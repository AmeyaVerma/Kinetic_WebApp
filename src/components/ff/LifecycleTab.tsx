import { useFfKind } from '../../lib/company'
import { blankStandIns } from '../../lib/containerSlots'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAccess } from '../../lib/access'
import { useContainerRights } from '../../lib/containerRights'
import { Check, Circle, FileText } from 'lucide-react'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { LifecycleVesselLine } from './LifecycleVesselLine'
import { deriveVesselStatus } from '../../lib/lifecycleVessel'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import type { FfShipment } from '../../lib/types'
import { Loading } from '../ui/Loading'
import { listFiles, signedUrl, type DocFile } from '../../lib/ffDocs'
import { openInTab } from '../../lib/openFile'
import { missingForStep } from '../../lib/docChecklist'
import { useUndo } from '../ui/UndoBar'
import { bumpLifecycle, countSteps } from '../../lib/lifecycleProgress'
import { LifecycleStepFiles } from './LifecycleStepFiles'
import { bookingLockedFor } from '../../lib/bookingLock'
import { MailsSent, SendJobOrderButton, useBookingMails } from './JobOrderDialog'
import { StepDateEditor, ContainerDateGrid, type StepDate, type Cont } from './LifecycleStepExtras'

interface Step { id: string; direction: string; seq: number; name: string; active: boolean; is_closing: boolean
  code?: string; optional?: boolean; container_field?: string | null; invoicing?: boolean; doc_slots?: string[] | null }
interface Pay { invoices: number; total: number; received: number; balance: number; state: string }
interface FreeDays { free_days: number; started: boolean; start?: string; end?: string | null; used?: number; left?: number; over?: boolean; warn?: boolean }
interface Tick {
  id: string; step_id: string; step_name: string; direction: string; done_on: string; note: string | null
  ticked_by_name: string | null; ticked_at: string; skipped: boolean; skip_reason: string | null
  unticked_at: string | null; unticked_by_name: string | null; untick_reason: string | null
  /** A1: 'document' when an uploaded document ticked this step, with the file's name */
  source?: string | null; source_file?: string | null
}

const istDate = (v: string | number | Date) => new Date(v).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

/** Percent done: ticked active steps over active steps. Used by the header, the list and this tab, so they always agree. */
export const lifecyclePct = (done: number | undefined, total: number | undefined) => (total ? Math.round(((done ?? 0) / total) * 100) : 0)

/**
 * The RKS lifecycle: a dated checklist for an Export or an Import booking. It is the ONLY thing that moves the lifecycle.
 * Ticking asks for the date (today by default, any past, present or future date), steps may be ticked out of
 * order with a warning, Closed only when every other step is done, unticking needs a reason (Documentation and Admin only),
 * and Finance sees it read-only. The database enforces all of it; this screen only explains it.
 */
export function LifecycleTab({ shipment }: { shipment: FfShipment }) {
  const user = useCurrentUser()
  const role = String(user?.role ?? '')
  const access = useAccess()
  const canTick = access.can('rb.lifecycle.use')
  // 1212: container dates need no tick, only a staff login
  const canDates = useContainerRights().dates && !shipment.lcClosed
  const canUntick = access.can('rb.lifecycle.untick.use')
  const refreshFfShipment = useDataStore((s) => s.refreshFfShipment)
  const [steps, setSteps] = useState<Step[]>([])
  const [ticks, setTicks] = useState<Tick[]>([])
  const [loading, setLoading] = useState(true)
  const [ticking, setTicking] = useState<string | null>(null)
  const [date, setDate] = useState('')
  const [note, setNote] = useState('')
  const [unticking, setUnticking] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [free, setFree] = useState<FreeDays | null>(null)
  const ffKind = useFfKind() // RKS: no Not applicable, one date and Done per step
  const [skipping, setSkipping] = useState<string | null>(null)
  const [skipWhy, setSkipWhy] = useState('')
  const type = shipment.bookingType ?? null
  const today = istDate(Date.now())

  const [files, setFiles] = useState<DocFile[]>([])
  const [dates, setDates] = useState<Map<string, StepDate>>(new Map())
  const [conts, setConts] = useState<Cont[]>([])
  const [pay, setPay] = useState<Pay | null>(null)
  const [missingDocs, setMissingDocs] = useState<string[]>([])
  const [editDate, setEditDate] = useState<string | null>(null)
  const [openGrid, setOpenGrid] = useState<string | null>(null)
  const [chas, setChas] = useState<string[]>([])
  const [mailTick, setMailTick] = useState(0)
  const mails = useBookingMails(type === 'Import' ? shipment.dbId : undefined, mailTick, shipment.reusedAt)
  const load = useCallback(async () => {
    if (!shipment.dbId || !type) { setLoading(false); return }
    const [{ data: st }, { data: tk }, { data: fd }, { data: sd }, { data: ct }, { data: py }, { data: md }] = await Promise.all([
      supabase.rpc('ff_steps_for', { p_ff: shipment.dbId }),
      supabase.from('ff_lifecycle_ticks').select('id, step_id, step_name, direction, done_on, note, ticked_by_name, ticked_at, skipped, skip_reason, unticked_at, unticked_by_name, untick_reason, source, source_file').eq('ff_shipment_id', shipment.dbId).order('ticked_at'),
      supabase.rpc('ff_free_days', { p_ff: shipment.dbId }),
      supabase.from('ff_step_dates').select('step_code, step_date, note, choice, party, utr, version').eq('ff_shipment_id', shipment.dbId),
      supabase.from('ff_containers').select('*').eq('ff_shipment_id', shipment.dbId).order('created_at').order('id'),
      supabase.rpc('ff_payment_summary', { p_ff: shipment.dbId }),
      supabase.rpc('ff_missing_mandatory', { p_ff: shipment.dbId }),
    ])
    setDates(new Map(((sd as StepDate[]) ?? []).map((d) => [d.step_code, d])))
    setConts(blankStandIns((ct as Cont[]) ?? []))
    setPay((py as Pay | null) ?? null)
    setMissingDocs((md as string[]) ?? [])
    setFiles(await listFiles(shipment.dbId))
    if (type === 'Import') { const { data: ch } = await supabase.from('chas').select('name').order('name'); setChas(((ch as { name: string }[] | null) ?? []).map((r) => r.name)) }
    setFree((fd as FreeDays | null) ?? null)
    setSteps((st as Step[]) ?? [])
    setTicks((tk as Tick[]) ?? [])
    setLoading(false)
  }, [shipment.dbId, type])
  useEffect(() => { void load() }, [load])

  const active = useMemo(() => new Map(ticks.filter((t) => !t.unticked_at && t.direction === type).map((t) => [t.step_id, t])), [ticks, type])
  // an active list, plus any switched-off step this booking already ticked (the tick is kept)
  const rows = useMemo(() => steps.filter((s) => s.active || active.has(s.id)), [steps, active])
  const countable = steps.filter((s) => s.active && (!s.optional || active.has(s.id)))
  const done = countable.filter((s) => active.has(s.id) && !active.get(s.id)?.skipped).length
  // F3: the count shown is required steps only, Not applicable ones left out, the same helper the header uses
  const stepCount = countSteps(steps.filter((s) => s.active), active)
  const history = ticks.filter((t) => t.unticked_at || t.direction !== type)
  const current = countable.find((s) => !active.has(s.id) && !s.optional)
  const lastTick = countable
    .filter((s) => active.has(s.id) && !active.get(s.id)?.skipped)
    .map((s) => active.get(s.id)!)
    .sort((a, b) => a.done_on.localeCompare(b.done_on))
    .pop()
  const { status: vesselStatus, overdueDays } = deriveVesselStatus({
    workflowStatus: shipment.workflowStatus,
    onHold: shipment.onHold,
    lcClosed: shipment.lcClosed || (countable.length > 0 && done >= countable.length),
    lcLastDate: lastTick?.done_on ?? shipment.lcLastDate,
    createdAt: shipment.createdAt,
  })

  if (!type) {
    return <p className="text-sm text-muted">Choose Import or Export for this booking (Shipment details, Edit) to start its lifecycle.</p>
  }
  if (loading) return <Loading />

  const earlierOpen = (s: Step) => countable.filter((x) => x.seq < s.seq && !active.has(x.id)).map((x) => x.name)
  const otherOpen = (s: Step) => countable.filter((x) => x.id !== s.id && !x.is_closing && !active.has(x.id)).length
  const docGate = (s: Step) => s.is_closing && missingDocs.length > 0

  const run = async (fn: () => PromiseLike<{ error: { message: string } | null }>, ok: string) => {
    setBusy(true)
    setMsg('')
    const { error } = await fn()
    setBusy(false)
    if (error) { setMsg(error.message); return false }
    setMsg(ok)
    await load()
    bumpLifecycle(shipment.dbId ?? "")
    await refreshFfShipment(shipment.dbId)
    return true
  }
  const tick = async (s: Step, on?: string) => {
    const good = await run(() => supabase.rpc('tick_ff_step', { p_ff: shipment.dbId, p_step: s.id, p_date: on ?? date, p_note: note || null }), `${s.name} ticked.`)
    if (good) {
      setTicking(null); setNote('')
      // I8: 10-second undo of a tick. Never offered for the closing step (it locks the booking); the database refuses the undo on a locked record or after 10 seconds.
      if (!s.is_closing) {
        useUndo.getState().offer(`${s.name} ticked.`, async () => {
          const r = await supabase.rpc('undo_ff_tick', { p_ff: shipment.dbId, p_step: s.id })
          if (!r.error) { await load(); bumpLifecycle(shipment.dbId ?? ""); await refreshFfShipment(shipment.dbId) }
          return r.error ? r.error.message : null
        })
      }
    }
    return good
  }
  /** The date a step is planned for: its own date (Date button) or, for a per-container step, the earliest container date. Never moves the progress. */
  const plannedOf = (s: Step): string | null => {
    if (s.container_field) { const ds = conts.map((c) => c[s.container_field!]).filter(Boolean).sort() as string[]; return ds[0] ?? null }
    return (s.code ? dates.get(s.code)?.step_date : null) ?? null
  }
  const openDate = (s: Step) => {
    setMsg('')
    if (s.container_field) setOpenGrid(openGrid === s.id ? null : s.id)
    else if (s.code) setEditDate(s.code)
  }
  /** Done: ticks the step with its planned date, or today when none was chosen. A step that needs a note (earlier than the previous step, closing) opens the form. */
  const markDone = async (s: Step) => {
    const planned = plannedOf(s)
    const on = planned ?? today
    if (s.is_closing || docGate(s)) { setTicking(s.id); setDate(on); setNote(''); setMsg(''); return }
    const ok = await tick(s, on)
    if (!ok) { setTicking(s.id); setDate(on) }
  }
  const skip = async (s: Step) => {
    const good = await run(() => supabase.rpc('skip_ff_step', { p_ff: shipment.dbId, p_step: s.id, p_reason: skipWhy }), `${s.name} marked not applicable.`)
    if (good) { setSkipping(null); setSkipWhy('') }
  }
  const untick = async (t: Tick) => {
    const good = await run(() => supabase.rpc('untick_ff_step', { p_tick: t.id, p_reason: reason }), `${t.step_name} unticked.`)
    if (good) { setUnticking(null); setReason('') }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-semibold text-heading">{type} lifecycle</p>
          <span className="font-mono text-xs text-muted">{shipment.mode}</span>
        </div>
        <LifecycleVesselLine
          stepsDone={stepCount.done}
          totalSteps={stepCount.total}
          optionalSteps={stepCount.optional}
          mode={shipment.mode === 'Air' ? 'air' : 'sea'}
          status={vesselStatus}
          originLabel={shipment.portOfLoading || shipment.origin}
          destinationLabel={shipment.destination}
          currentStepName={lastTick?.step_name ?? shipment.lcLastStep}
          nextStepName={current?.name ?? null}
          lastDate={lastTick?.done_on ?? shipment.lcLastDate}
          holdReason={shipment.holdReason}
          cancelledReason={shipment.cancelledReason}
          overdueDays={overdueDays}
          onOverdueClick={
            current && canTick
              ? () => {
                  setTicking(current.id)
                  setDate('')
                  setNote('')
                  setMsg('')
                  document.getElementById(`lc-step-${current.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                }
              : undefined
          }
        />
        {free?.started && free.free_days != null && (
          <p className={`mt-1 text-xs ${free.over ? 'font-semibold text-accent-coral' : free.warn ? 'font-semibold text-wa' : 'text-muted'}`}>
            Free days: {free.used} of {free.free_days} used{free.end ? ' (containers returned)' : free.over ? ` · ${Math.abs(free.left ?? 0)} day(s) over, detention is running` : ` · ${free.left} left`}
          </p>
        )}
        <p className="mt-1 text-[11px] text-muted">
          Progress and stage move only when a step is Done. {canTick ? 'Date saves when a step happened or will happen and does not move the progress; Done ticks the step (with that date, or today).' : 'You can read the lifecycle; Operations, Documentation and Admin tick the steps.'}
        </p>
      </div>
      {msg && <p className="rounded-btn bg-surface-2 px-3 py-2 text-xs text-body">{msg}</p>}

      <ol className="divide-y divide-line rounded-card border border-line">
        {rows.map((s) => {
          const t = active.get(s.id)
          const isCurrent = current?.id === s.id
          const missing = earlierOpen(s)
          const closedBlocked = s.is_closing && otherOpen(s) > 0
          return (
            <li id={`lc-step-${s.id}`} key={s.id} className={`px-4 py-3 ${isCurrent ? 'bg-primary/5' : ''}`}>
              <div className="flex flex-wrap items-center gap-3">
                <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${t ? 'bg-primary text-white' : 'border border-line text-muted'}`}>
                  {t ? <Check size={13} /> : <Circle size={9} />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className={`text-[13px] ${t ? 'font-medium text-heading' : 'text-body'}`}>
                    {s.name}
                    {t?.source === 'document' && (
                      <button type="button" title={`Ticked by document upload: ${t.source_file ?? ''}. Click to open the file.`} aria-label="Open the document that ticked this step" className="ml-1.5 inline-flex align-middle text-primary hover:opacity-80"
                        onClick={() => { const f = files.find((x) => x.file_name === t.source_file); if (f) void openInTab(() => signedUrl(f.storage_path)) }}><FileText size={13} /></button>
                    )}
                    {s.optional && <span className="ml-2 text-[10px] uppercase text-muted">optional</span>}
                    {!s.active && <span className="ml-2 text-[10px] uppercase text-muted">switched off</span>}
                    {isCurrent && <span className="ml-2 rounded-badge bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">Next</span>}
                  </p>
                  {!t && missingForStep(s.code, shipment, files).map((m) => (
                    <p key={m.slot} className={`text-[11px] ${m.blocks ? 'text-accent-coral' : 'text-wa'}`}>{m.blocks ? 'Blocked until attached' : 'Warning'}: {m.label} is missing. Add it on the Documents tab.</p>
                  ))}
                  {!s.invoicing && s.doc_slots && s.doc_slots.length > 0 && shipment.dbId && (
                    <LifecycleStepFiles ffId={shipment.dbId} bookingType={shipment.bookingType ?? null} slots={s.doc_slots} files={files} shut={bookingLockedFor(shipment, role === 'admin')} canUpload={canTick}
                      onChanged={() => { void load(); bumpLifecycle(shipment.dbId ?? ''); void refreshFfShipment(shipment.dbId) }} />
                  )}
                  {!t && plannedOf(s) && (
                    <p className="text-[11px] text-muted">Planned {fmtDate(plannedOf(s)!)}{s.code && dates.get(s.code)?.note ? ` · ${dates.get(s.code)!.note}` : ''}. This does not move the progress; press Done when it has happened.</p>
                  )}
                  {!t && canTick && plannedOf(s) && plannedOf(s)! <= today && (
                    <div className="mt-1 flex flex-wrap items-center gap-2 rounded-btn border border-wa/40 bg-wa/10 px-2.5 py-1.5">
                      <span className="text-[12px] font-medium text-heading">Is “{s.name}” done?</span>
                      <Button size="sm" disabled={busy || closedBlocked} onClick={() => void markDone(s)}>Done</Button>
                      <Button size="sm" variant="ghost" onClick={() => openDate(s)}>Change date</Button>
                    </div>
                  )}
                  {t && !t.skipped && s.code && dates.get(s.code)?.choice && <p className="text-[11px] text-muted">{dates.get(s.code)!.choice}</p>}
                  {s.container_field && <p className="text-[11px] text-muted">{conts.filter((c) => c[s.container_field!]).length} of {conts.length} containers dated</p>}
                  {s.code === 'imp_job_order' && canTick && shipment.dbId && (
                    <div className="mt-1">
                      <SendJobOrderButton shipment={shipment} onSent={() => { setMailTick((n) => n + 1); void load(); bumpLifecycle(shipment.dbId ?? ''); void refreshFfShipment(shipment.dbId) }} />
                      <MailsSent mails={mails} />
                    </div>
                  )}
                  {s.code === 'imp_cha' && dates.get('imp_cha')?.party && <p className="text-[11px] text-muted">CHA {dates.get('imp_cha')!.party} (same as Shipment details)</p>}
                  {s.code === 'exp_sailed' && (() => {
                    const ds = [...new Set(conts.map((c) => c.sailed_on).filter(Boolean))].sort() as string[]
                    return ds.length > 0 ? <p className="text-[11px] text-muted">ATD {fmtDate(ds[0])}{ds.length > 1 ? ` · split: ${ds.map((d) => fmtDate(d)).join(', ')}` : ''}</p> : null
                  })()}
                  {s.code === 'exp_etd_vessel' && <p className="text-[11px] text-muted">Vessel {(shipment as unknown as { vesselName?: string }).vesselName || '—'}{(shipment as unknown as { voyageNo?: string }).voyageNo ? ` · voyage ${(shipment as unknown as { voyageNo?: string }).voyageNo}` : ''} · the date is the booking's POL ETD (change either place)</p>}
                  {s.code === 'exp_freight_invoice' && <p className="text-[11px] text-muted">Goes to the {shipment.hblFreightTerms === 'Collect' ? 'overseas agent (collect)' : 'customer (prepaid)'}</p>}
                  {s.code?.endsWith('payment') && pay && pay.invoices > 0 && (
                    <p className={`text-[11px] ${pay.state === 'part paid' ? 'font-semibold text-wa' : 'text-muted'}`}>
                      Total {pay.total.toLocaleString('en-IN')} · received {pay.received.toLocaleString('en-IN')} · balance {pay.balance.toLocaleString('en-IN')}{pay.state === 'part paid' ? ' · part paid' : ''}
                    </p>
                  )}
                  {!t && docGate(s) && <p className="text-[11px] text-accent-coral">Documents missing: {missingDocs.join(', ')}. Upload them on the Documents tab{role === 'admin' ? ', or close with a reason.' : '.'}</p>}
                  {t?.skipped && <p className="text-[11px] text-muted">Not applicable: {t.skip_reason} · by {t.ticked_by_name ?? '—'} on {fmtDateTime(t.ticked_at)}</p>}
                  {t && !t.skipped && (
                    <p className="text-[11px] text-muted">
                      {fmtDate(t.done_on)} · ticked by {t.ticked_by_name ?? '—'} on {fmtDateTime(t.ticked_at)}{t.note ? ` · ${t.note}` : ''}
                    </p>
                  )}
                </div>
                {t && canUntick && unticking !== t.id && <Button size="sm" variant="ghost" onClick={() => { setUnticking(t.id); setReason(''); setMsg('') }}>Untick</Button>}
                {((canTick && (s.container_field || (s.code && !s.is_closing && editDate !== s.code))) || (s.container_field && canDates)) && <Button size="sm" variant="ghost" onClick={() => openDate(s)}>Date</Button>}
                {ffKind !== 'rks' && !t && canTick && !s.is_closing && skipping !== s.id && ticking !== s.id && <Button size="sm" variant="ghost" onClick={() => { setSkipping(s.id); setSkipWhy(''); setMsg('') }}>Not applicable</Button>}
                {!t && canTick && ticking !== s.id && (
                  <Button size="sm" variant={isCurrent ? 'primary' : 'secondary'} disabled={closedBlocked || busy} className="disabled:opacity-50" title={closedBlocked ? `Closed needs every other step done (${otherOpen(s)} open)` : 'Ticks the step with its date (today if no date was chosen) and moves the progress'}
                    onClick={() => void markDone(s)}>Done</Button>
                )}
              </div>

              {editDate === s.code && s.code && shipment.dbId && (
                <StepDateEditor ffId={shipment.dbId} code={s.code} current={dates.get(s.code)} choices={s.code === 'exp_bl_released' || s.code === 'imp_obl_received' ? ['Original', 'Telex', 'SWB'] : undefined} parties={s.code === 'imp_cha' ? chas : undefined}
                  onCancel={() => setEditDate(null)} onSaved={() => { setEditDate(null); setMsg('Date saved.'); void load(); bumpLifecycle(shipment.dbId ?? ''); void refreshFfShipment(shipment.dbId) }} />
              )}
              {openGrid === s.id && s.container_field && shipment.dbId && (
                <ContainerDateGrid ffId={shipment.dbId} field={s.container_field} containers={conts} canEdit={canDates}
                  onSaved={() => { setMsg('Container dates saved.'); void load(); bumpLifecycle(shipment.dbId ?? ''); void refreshFfShipment(shipment.dbId) }} />
              )}
              {ticking === s.id && (
                <div className="mt-3 space-y-2 rounded-btn border border-line bg-surface-2/50 p-3">
                  {missing.length > 0 && !s.is_closing && (
                    <p className="text-[11px] text-accent-orange">Earlier steps are not done: {missing.join(', ')}. You can still tick this one.</p>
                  )}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <label className="text-[11px] text-muted">Date it was done (pick from the calendar)
                      <TextInput type="date" className="mt-1" value={date} onChange={(e) => setDate(e.target.value)} />
                    </label>
                    <label className="text-[11px] text-muted sm:col-span-2">{docGate(s) ? (role === 'admin' ? `Reason for closing with missing documents (${missingDocs.join(', ')})` : `Cannot close: missing ${missingDocs.join(', ')}`) : 'Note (needed if the date is earlier than the previous step)'}
                      <TextInput className="mt-1" value={note} onChange={(e) => setNote(e.target.value)} />
                    </label>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" disabled={busy || !date || (docGate(s) && (role !== 'admin' || !note.trim()))} onClick={() => void tick(s)}>{busy ? 'Saving…' : 'Done'}</Button>
                    <Button size="sm" variant="ghost" onClick={() => setTicking(null)}>Cancel</Button>
                  </div>
                </div>
              )}
              {skipping === s.id && (
                <div className="mt-3 space-y-2 rounded-btn border border-line bg-surface-2/50 p-3">
                  <label className="block text-[11px] text-muted">Why is this step not applicable? (required)
                    <TextInput className="mt-1" value={skipWhy} onChange={(e) => setSkipWhy(e.target.value)} />
                  </label>
                  <div className="flex gap-2">
                    <Button size="sm" disabled={busy || !skipWhy.trim()} onClick={() => void skip(s)}>{busy ? 'Saving…' : 'Mark not applicable'}</Button>
                    <Button size="sm" variant="ghost" onClick={() => setSkipping(null)}>Cancel</Button>
                  </div>
                </div>
              )}
              {t && unticking === t.id && (
                <div className="mt-3 space-y-2 rounded-btn border border-accent-coral/40 bg-surface-2/50 p-3">
                  <label className="block text-[11px] text-muted">Reason for unticking (required)
                    <TextInput className="mt-1" value={reason} onChange={(e) => setReason(e.target.value)} />
                  </label>
                  <div className="flex gap-2">
                    <Button size="sm" disabled={busy || !reason.trim()} className="disabled:opacity-50" onClick={() => void untick(t)}>{busy ? 'Saving…' : 'Untick step'}</Button>
                    <Button size="sm" variant="ghost" onClick={() => setUnticking(null)}>Cancel</Button>
                  </div>
                </div>
              )}
            </li>
          )
        })}
      </ol>

      {history.length > 0 && (
        <details className="rounded-card border border-line px-4 py-3">
          <summary className="cursor-pointer text-xs font-semibold text-heading">History ({history.length})</summary>
          <ul className="mt-2 space-y-1.5 text-[11px] text-muted">
            {history.map((t) => (
              <li key={t.id}>
                <span className="text-body">{t.step_name}</span> ({t.direction}) · {fmtDate(t.done_on)} · ticked by {t.ticked_by_name ?? '—'}
                {t.unticked_at ? ` · unticked ${fmtDateTime(t.unticked_at)} by ${t.unticked_by_name ?? '—'}: ${t.untick_reason ?? ''}` : ` · kept from the ${t.direction} list, no longer counted`}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
