import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, FileText, Info } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { useDataStore } from '../../store/useDataStore'
import { bumpLifecycle, countSteps, useLifecycleVersion } from '../../lib/lifecycleProgress'
import { deriveVesselStatus } from '../../lib/lifecycleVessel'
import { listFiles, signedUrl, type DocFile } from '../../lib/ffDocs'
import { openInTab } from '../../lib/openFile'
import { missingForStep } from '../../lib/docChecklist'
import type { FfShipment } from '../../lib/types'
import { useUndo } from '../ui/UndoBar'
import { LifecycleVesselLine } from '../ff/LifecycleVesselLine'
import { LifecycleStepFiles } from '../ff/LifecycleStepFiles'
import { MailsSent, SendJobOrderButton, useBookingMails } from '../ff/JobOrderDialog'
import { StepDateEditor, ContainerDateGrid, type StepDate, type Cont } from '../ff/LifecycleStepExtras'
import { LC_GROUPS, cleanStepName, ownSteps, stepGroup, stepRole, type LcGroup } from './lifecycleSpec'
import type { BkStep } from './useBookingSteps'
import { DateInput } from '../ui/DateInput'
import { BkCard, RoleTag, Skel, bkDate, bkDateTime, inr, todayIst, useIsAdmin } from './ui'

interface Tick {
  id: string; step_id: string; step_name: string; direction: string; done_on: string; note: string | null
  ticked_by_name: string | null; ticked_at: string; skipped: boolean; skip_reason: string | null
  unticked_at: string | null; unticked_by_name: string | null; untick_reason: string | null
  source?: string | null; source_file?: string | null
}
interface Pay { invoices: number; total: number; received: number; balance: number; state: string }
interface FreeDays { free_days: number; started: boolean; used?: number; left?: number; over?: boolean; warn?: boolean; end?: string | null }

/**
 * 12 Lifecycle (T3). This booking's own list (import 27 / export 25, no stuffing or SI on an import), in three groups, each step with
 * its role tag, its date and Done or Pick date. "Mark next step done" ticks the first open step. Closing the shipment is Admin's; staff
 * see "Admin approves". Every tick goes through the same database functions as before (tick_ff_step, save_ff_step, untick_ff_step).
 * Ameya's ship line is used as it is.
 */
export function LifecycleView({ shipment: f }: { shipment: FfShipment }) {
  const access = useAccess()
  const admin = useIsAdmin()
  const canTick = access.can('rb.lifecycle.use')
  const canUntick = access.can('rb.lifecycle.untick.use')
  const fetchFfShipments = useDataStore((s) => s.fetchFfShipments)
  const version = useLifecycleVersion(f.dbId)
  const type = f.bookingType ?? null
  const today = todayIst()

  const [steps, setSteps] = useState<BkStep[]>([])
  const [ticks, setTicks] = useState<Tick[]>([])
  const [dates, setDates] = useState<Map<string, StepDate>>(new Map())
  const [conts, setConts] = useState<Cont[]>([])
  const [files, setFiles] = useState<DocFile[]>([])
  const [pay, setPay] = useState<Pay | null>(null)
  const [free, setFree] = useState<FreeDays | null>(null)
  const [missingDocs, setMissingDocs] = useState<string[]>([])
  const [chas, setChas] = useState<string[]>([])
  const [ready, setReady] = useState(false)
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [help, setHelp] = useState(false)
  const [form, setForm] = useState<{ id: string; date: string; note: string } | null>(null)
  const [editDate, setEditDate] = useState<string | null>(null)
  const [grid, setGrid] = useState<string | null>(null)
  const [untick, setUntick] = useState<{ id: string; reason: string } | null>(null)
  const [mailTick, setMailTick] = useState(0)
  const mails = useBookingMails(type === 'Import' ? f.dbId : undefined, mailTick)

  const load = useCallback(async () => {
    if (!f.dbId || !type) { setReady(true); return }
    const [st, tk, fd, sd, ct, py, md] = await Promise.all([
      supabase.rpc('ff_steps_for', { p_ff: f.dbId }),
      supabase.from('ff_lifecycle_ticks').select('id, step_id, step_name, direction, done_on, note, ticked_by_name, ticked_at, skipped, skip_reason, unticked_at, unticked_by_name, untick_reason, source, source_file').eq('ff_shipment_id', f.dbId).order('ticked_at'),
      supabase.rpc('ff_free_days', { p_ff: f.dbId }),
      supabase.from('ff_step_dates').select('step_code, step_date, note, choice, party, utr, version').eq('ff_shipment_id', f.dbId),
      supabase.from('ff_containers').select('*').eq('ff_shipment_id', f.dbId).order('created_at'),
      // payment totals are amounts: asked for only when this person may see invoices (the function refuses anyone else)
      access.can('acc.invoices.view') || admin ? supabase.rpc('ff_payment_summary', { p_ff: f.dbId }) : Promise.resolve({ data: null }),
      supabase.rpc('ff_missing_mandatory', { p_ff: f.dbId }),
    ])
    setSteps((st.data as BkStep[] | null) ?? [])
    setTicks((tk.data as Tick[] | null) ?? [])
    setFree((fd.data as FreeDays | null) ?? null)
    setDates(new Map(((sd.data as StepDate[] | null) ?? []).map((d) => [d.step_code, d])))
    setConts((ct.data as Cont[] | null) ?? [])
    setPay((py.data as Pay | null) ?? null)
    setMissingDocs((md.data as string[] | null) ?? [])
    setFiles(await listFiles(f.dbId))
    if (type === 'Import') {
      const { data: ch } = await supabase.from('chas').select('name').order('name')
      setChas(((ch as { name: string }[] | null) ?? []).map((r) => r.name))
    }
    setReady(true)
  }, [f.dbId, type, access, admin])
  useEffect(() => { void load() }, [load, version])

  const live = useMemo(() => new Map(ticks.filter((t) => !t.unticked_at && t.direction === type).map((t) => [t.step_id, t])), [ticks, type])
  // own list: this direction only, no stuffing or SI on an import; a switched-off step this booking already ticked stays visible
  const rows = useMemo(() => ownSteps(steps, type).filter((s) => s.active !== false || live.has(s.id)), [steps, type, live])
  const counted = rows.filter((s) => s.active !== false)
  const count = countSteps(counted, live)
  const next = counted.find((s) => !s.optional && !live.has(s.id)) ?? null
  const lastTick = counted.filter((s) => live.has(s.id) && !live.get(s.id)!.skipped).map((s) => live.get(s.id)!).sort((a, b) => a.done_on.localeCompare(b.done_on)).pop()
  const lastRecordedAt = counted.filter((s) => live.has(s.id) && !live.get(s.id)!.skipped).map((s) => live.get(s.id)!.ticked_at).sort().pop() ?? null
  const otherOpen = (s: BkStep) => counted.filter((x) => x.id !== s.id && !x.is_closing && !x.optional && !live.has(x.id)).length
  const optionalShown = new Set<string>()

  if (!type) return <BkCard><p className="bk-muted text-[13px]">Choose Import or Export on Shipment details to start this booking's lifecycle.</p></BkCard>
  if (!ready) return <BkCard><div className="space-y-3" aria-busy="true"><Skel h={84} /><Skel h={44} /><Skel h={44} /><Skel h={44} /></div></BkCard>

  const { status, overdueDays } = deriveVesselStatus({
    workflowStatus: f.workflowStatus, onHold: f.onHold,
    lcClosed: f.lcClosed || (count.total > 0 && count.done >= count.total),
    // B21: overdue counts from when the last step was RECORDED, not from the date typed on it (a step entered today for an older date is not 29 days late)
    lcLastDate: lastRecordedAt ?? lastTick?.done_on ?? f.lcLastDate, createdAt: f.createdAt,
  })

  const after = async () => { await load(); bumpLifecycle(f.dbId ?? ''); await fetchFfShipments() }
  const plannedOf = (s: BkStep): string | null => {
    if (s.container_field) { const ds = conts.map((c) => c[s.container_field!]).filter(Boolean).sort() as string[]; return ds[0] ?? null }
    return (s.code ? dates.get(s.code)?.step_date : null) ?? null
  }
  const tick = async (s: BkStep, on: string, note: string | null) => {
    setBusy(true); setMsg(null)
    const { error } = await supabase.rpc('tick_ff_step', { p_ff: f.dbId, p_step: s.id, p_date: on, p_note: note })
    setBusy(false)
    if (error) { setMsg({ text: error.message, bad: true }); return false }
    setMsg({ text: `${cleanStepName(s.name)}: done.` })
    setForm(null)
    await after()
    if (!s.is_closing) {
      useUndo.getState().offer(`${cleanStepName(s.name)} done.`, async () => {
        const r = await supabase.rpc('undo_ff_tick', { p_ff: f.dbId, p_step: s.id })
        if (!r.error) await after()
        return r.error ? r.error.message : null
      })
    }
    return true
  }
  /** Done: ticks with the planned date when that day has come, otherwise today. Closing, or a date the database refuses, opens the small form (date + note). */
  const done = async (s: BkStep) => {
    const p = plannedOf(s)
    const on = p && p <= today ? p : today
    if (s.is_closing) { setForm({ id: s.id, date: on, note: '' }); setMsg(null); return }
    const ok = await tick(s, on, null)
    if (!ok) setForm({ id: s.id, date: on, note: '' })
  }
  const pickDate = (s: BkStep) => {
    setMsg(null)
    if (s.container_field) setGrid(grid === s.id ? null : s.id)
    else if (s.code) setEditDate(editDate === s.code ? null : s.code)
  }
  const doUntick = async (t: Tick) => {
    if (!untick?.reason.trim()) return
    setBusy(true); setMsg(null)
    const { error } = await supabase.rpc('untick_ff_step', { p_tick: t.id, p_reason: untick.reason.trim() })
    setBusy(false)
    if (error) { setMsg({ text: error.message, bad: true }); return }
    setUntick(null)
    setMsg({ text: `${cleanStepName(t.step_name)}: unticked.` })
    await after()
  }

  const byGroup = new Map<LcGroup, BkStep[]>(LC_GROUPS.map((g) => [g, []]))
  rows.forEach((s, i) => byGroup.get(stepGroup(s, i, rows.length))!.push(s))
  const nextIsClose = next?.is_closing ?? false

  return (
    <div className="space-y-4">
      <BkCard
        title={`${type} lifecycle`}
        tag={<span className="bk-caption bk-mono">Step {count.done} of {count.total}{count.optional ? ` (+${count.optional} optional)` : ''}</span>}
        action={canTick && next && f.workflowStatus !== 'Cancelled' && (nextIsClose && !admin
          ? <span className="bk-caption">Next is Close shipment: Admin approves</span>
          : <button type="button" className="bk-btn bk-btn-primary bk-btn-sm" disabled={busy} onClick={() => void done(next)} title={`Ticks "${cleanStepName(next.name)}" with ${(plannedOf(next) ?? '9') <= today ? 'its planned date' : "today's date"}`}>
              <Check size={14} aria-hidden="true" /> Mark next step done
            </button>)}
      >
        <LifecycleVesselLine
          stepsDone={count.done} totalSteps={count.total} optionalSteps={count.optional}
          mode={f.mode === 'Air' ? 'air' : 'sea'} status={status}
          originLabel={f.portOfLoading || f.origin} destinationLabel={f.destination}
          currentStepName={lastTick?.step_name ?? f.lcLastStep} nextStepName={next ? cleanStepName(next.name) : null}
          lastDate={lastTick?.done_on ?? f.lcLastDate} holdReason={f.holdReason} cancelledReason={f.cancelledReason} overdueDays={overdueDays}
        />
        {free?.started && (
          <p className={`mt-2 text-[12px] ${free.over ? 'bk-danger font-semibold' : free.warn ? 'bk-warning font-semibold' : 'bk-muted'}`}>
            Free days: {free.used} of {free.free_days} used{free.end ? ' (containers returned)' : free.over ? `, ${Math.abs(free.left ?? 0)} over, detention is running` : `, ${free.left} left`}
          </p>
        )}
        <p className="bk-caption mt-2 flex items-start gap-1.5">
          <button type="button" className="bk-muted" aria-expanded={help} aria-label="More about the lifecycle" onClick={() => setHelp((h) => !h)}><Info size={13} aria-hidden="true" /></button>
          <span>Each step has a date and a tick. Date plans it, on any day including the future; Done ticks it and moves the ship.{help && ' Once a date is set, the bell reminds you every day up to it, then asks every day whether the step got completed until it is done. Done ticks with the planned date once that day has come, otherwise today. A date earlier than the step before needs a note. Close shipment needs every other step and the mandatory documents, and an Admin.'}</span>
        </p>
        {msg && <p className={`bk-note mt-3 ${msg.bad ? 'bk-note-danger' : 'bk-note-ok'}`} role="status">{msg.text}</p>}
      </BkCard>

      {LC_GROUPS.map((g) => {
        const list = byGroup.get(g)!
        if (!list.length) return null
        const gDone = list.filter((s) => live.has(s.id)).length
        return (
          <BkCard key={g} title={g} tag={<span className="bk-caption">{gDone} of {list.length}</span>} bodyClass="p-0">
            <ol className="bk-divide">
              {list.map((s) => {
                const t = live.get(s.id)
                const isNext = next?.id === s.id
                const name = cleanStepName(s.name)
                const role = stepRole(s)
                // Siddharth 11 Dec: "DO order raised on Odex" belongs to Documentation, so only Documentation (the documents tick) and Admin tick it
                const mayTick = canTick && (s.code !== 'imp_odex' || admin || access.can('rb.documents.use'))
                const planned = plannedOf(s)
                const closeBlocked = s.is_closing && otherOpen(s) > 0
                const showOptional = s.optional && !optionalShown.has('x')
                if (s.optional) optionalShown.add('x')
                return (
                  <li key={s.id} id={`lc-step-${s.id}`} className={`px-4 py-3 ${isNext ? 'bk-row-next' : ''}`}>
                    <div className="flex flex-wrap items-center gap-3">
                      {t ? <span className="bk-step-done"><Check size={12} aria-hidden="true" /></span> : <span className={`bk-step-open ${isNext ? 'bk-step-next' : ''}`} />}
                      <div className="min-w-0 flex-1">
                        <p className={`text-[13px] ${t ? 'font-medium' : 'bk-text-2'}`}>
                          {name}
                          {showOptional && <span className="bk-caption ml-2">optional</span>}
                          {s.active === false && <span className="bk-caption ml-2">switched off</span>}
                          {isNext && <span className="bk-chip bk-chip-arrived ml-2">Next</span>}
                          {t?.source === 'document' && (
                            <button type="button" className="bk-link ml-1.5 inline-flex align-middle" title={`Ticked by the upload of ${t.source_file ?? 'a document'}`} aria-label="Open the document that ticked this step"
                              onClick={() => { const file = files.find((x) => x.file_name === t.source_file); if (file) void openInTab(() => signedUrl(file.storage_path)) }}><FileText size={13} aria-hidden="true" /></button>
                          )}
                        </p>
                        <StepLines s={s} t={t} f={f} files={files} conts={conts} dates={dates} pay={pay} planned={planned} missingDocs={missingDocs} admin={admin} />
                        {s.code === 'imp_job_order' && canTick && f.dbId && !t && (
                          <div className="mt-1"><SendJobOrderButton shipment={f} onSent={() => { setMailTick((n) => n + 1); void after() }} /><MailsSent mails={mails} /></div>
                        )}
                        {!s.invoicing && s.doc_slots && s.doc_slots.length > 0 && f.dbId && (
                          <LifecycleStepFiles ffId={f.dbId} bookingType={type} slots={s.doc_slots} files={files} canUpload={canTick} onChanged={() => void after()} />
                        )}
                      </div>
                      <RoleTag role={role} />
                      <span className="bk-mono w-[78px] text-right text-[12px]">{t ? (t.skipped ? 'N/A' : bkDate(t.done_on, true)) : planned ? <span className="bk-muted">{bkDate(planned, true)}</span> : <span className="bk-muted">-</span>}</span>
                      <div className="flex w-[180px] justify-end gap-1.5">
                        {t && canUntick && untick?.id !== t.id && <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" onClick={() => { setUntick({ id: t.id, reason: '' }); setMsg(null) }}>Untick</button>}
                        {!t && s.is_closing && !admin && <span className="bk-caption self-center">Admin approves</span>}
                        {!t && mayTick && !(s.is_closing && !admin) && (
                          <>
                            {(s.container_field || (s.code && !s.is_closing)) && <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" onClick={() => pickDate(s)}>{planned ? 'Change date' : 'Date'}</button>}
                            <button type="button" className={`bk-btn bk-btn-sm ${isNext ? 'bk-btn-primary' : ''}`} disabled={busy || closeBlocked}
                              title={closeBlocked ? `Close needs every other step done (${otherOpen(s)} open)` : undefined} onClick={() => void done(s)}>Done</button>
                          </>
                        )}
                      </div>
                    </div>

                    {!t && mayTick && planned && planned <= today && !(s.is_closing && !admin) && form?.id !== s.id && editDate !== s.code && grid !== s.id && (
                      <div className="bk-note bk-note-warn mt-2 flex flex-wrap items-center gap-2" role="status">
                        <span className="flex-1 text-[12px]">Did the {name.toLowerCase()} get completed? It was planned for {bkDate(planned)}.</span>
                        <button type="button" className="bk-btn bk-btn-primary bk-btn-sm" disabled={busy || closeBlocked} onClick={() => void done(s)}>Done</button>
                        <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" onClick={() => pickDate(s)}>Change date</button>
                      </div>
                    )}
                    {editDate === s.code && s.code && f.dbId && (
                      <StepDateEditor ffId={f.dbId} code={s.code} current={dates.get(s.code)} choices={s.code === 'exp_bl_released' ? ['Original', 'Telex', 'SWB'] : undefined} parties={s.code === 'imp_cha' ? chas : undefined}
                        onCancel={() => setEditDate(null)} onSaved={() => { setEditDate(null); setMsg({ text: 'Date saved. The step is still open until Done.' }); void after() }} />
                    )}
                    {grid === s.id && s.container_field && f.dbId && (
                      <ContainerDateGrid ffId={f.dbId} field={s.container_field} containers={conts} canEdit={canTick} onSaved={() => { setMsg({ text: 'Container dates saved.' }); void after() }} />
                    )}
                    {form?.id === s.id && (
                      <div className="bk-note mt-3 space-y-2">
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <label className="bk-label">Date done<DateInput aria-label="Date done" className="mt-1" value={form.date} onChange={(v) => setForm({ ...form, date: v })} /></label>
                          <label className="bk-label sm:col-span-2">
                            {s.is_closing && missingDocs.length ? `Reason to close with ${missingDocs.join(', ')} missing (Admin)` : 'Note (needed when the date is earlier than the step before)'}
                            <input className="bk-input mt-1" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
                          </label>
                        </div>
                        <div className="flex gap-2">
                          <button type="button" className="bk-btn bk-btn-primary bk-btn-sm" disabled={busy || !form.date || (s.is_closing && missingDocs.length > 0 && !form.note.trim())}
                            onClick={() => void tick(s, form.date, form.note.trim() || null)}>{busy ? 'Saving' : s.is_closing ? 'Close shipment' : 'Done'}</button>
                          <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" onClick={() => setForm(null)}>Cancel</button>
                        </div>
                      </div>
                    )}
                    {t && untick?.id === t.id && (
                      <div className="bk-note mt-3 space-y-2">
                        <label className="bk-label block">Reason for unticking<input className="bk-input mt-1" value={untick.reason} onChange={(e) => setUntick({ ...untick, reason: e.target.value })} /></label>
                        <div className="flex gap-2">
                          <button type="button" className="bk-btn bk-btn-sm" disabled={busy || !untick.reason.trim()} onClick={() => void doUntick(t)}>Untick step</button>
                          <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" onClick={() => setUntick(null)}>Cancel</button>
                        </div>
                      </div>
                    )}
                  </li>
                )
              })}
            </ol>
          </BkCard>
        )
      })}

      <EarlierTicks ticks={ticks.filter((t) => t.unticked_at || t.direction !== type)} />
    </div>
  )
}

function StepLines({ s, t, f, files, conts, dates, pay, planned, missingDocs, admin }: {
  s: BkStep; t?: Tick; f: FfShipment; files: DocFile[]; conts: Cont[]; dates: Map<string, StepDate>; pay: Pay | null; planned: string | null; missingDocs: string[]; admin: boolean
}) {
  const lines: { text: string; tone?: 'danger' | 'warning' }[] = []
  if (t?.skipped) lines.push({ text: `Not applicable: ${t.skip_reason ?? ''}` })
  else if (t) lines.push({ text: `Done ${bkDate(t.done_on)} by ${t.ticked_by_name ?? 'someone'} · ${bkDateTime(t.ticked_at, true)}${t.note ? ` · ${t.note}` : ''}` })
  if (!t) {
    for (const m of missingForStep(s.code ?? undefined, f, files)) lines.push({ text: `${m.label} is missing${m.blocks ? ' and blocks this step' : ''}. Add it on Documents.`, tone: m.blocks ? 'danger' : 'warning' })
    if (planned && planned <= todayIst()) lines.push({ text: `Planned for ${bkDate(planned)}, not ticked yet.`, tone: 'warning' })
    else if (planned) lines.push({ text: `Planned for ${bkDate(planned)}. The bell reminds you every day until then, and after it until it is done.` })
    else if (!s.is_closing) lines.push({ text: 'No date set.' })
    if (s.is_closing && missingDocs.length) lines.push({ text: `Documents missing: ${missingDocs.join(', ')}.${admin ? ' You can close with a reason.' : ''}`, tone: 'danger' })
  }
  if (s.container_field && conts.length) lines.push({ text: `${conts.filter((c) => c[s.container_field!]).length} of ${conts.length} containers dated` })
  if (s.code === 'imp_cha' && dates.get('imp_cha')?.party) lines.push({ text: `CHA: ${dates.get('imp_cha')!.party}` })
  if (t && s.code && dates.get(s.code)?.choice) lines.push({ text: dates.get(s.code)!.choice! })
  if (s.code?.endsWith('payment') && pay && pay.invoices > 0) lines.push({ text: `Invoiced ${inr(pay.total)} · received ${inr(pay.received)} · balance ${inr(pay.balance)}${pay.state === 'part paid' ? ' · part paid' : ''}`, tone: pay.state === 'part paid' ? 'warning' : undefined })
  if (!lines.length) return null
  return <>{lines.map((l, i) => <p key={i} className={`text-[11px] ${l.tone === 'danger' ? 'bk-danger' : l.tone === 'warning' ? 'bk-warning' : 'bk-muted'}`}>{l.text}</p>)}</>
}

function EarlierTicks({ ticks }: { ticks: Tick[] }) {
  if (!ticks.length) return null
  return (
    <details className="bk-card px-4 py-3">
      <summary className="bk-section cursor-pointer text-[13px]">Unticked and earlier steps ({ticks.length})</summary>
      <ul className="mt-2 space-y-1">
        {ticks.map((t) => (
          <li key={t.id} className="bk-caption">
            <span className="bk-text-2">{cleanStepName(t.step_name)}</span> · {bkDate(t.done_on)} · by {t.ticked_by_name ?? 'someone'}
            {t.unticked_at ? ` · unticked ${bkDateTime(t.unticked_at, true)} by ${t.unticked_by_name ?? 'someone'}: ${t.untick_reason ?? ''}` : ` · from the ${t.direction} list, not counted`}
          </li>
        ))}
      </ul>
    </details>
  )
}
