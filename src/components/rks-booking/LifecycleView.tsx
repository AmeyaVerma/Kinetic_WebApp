import { ChangesCard } from '../timeline/ChangesCard'
import { bounceStep } from '../../lib/touches'
import { Link } from 'react-router-dom'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { blankStandIns } from '../../lib/containerSlots'
import { CalendarDays, Check, Minus } from 'lucide-react'
import { focusNextStep, focusStepAgain } from '../../lib/nextStep'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { useContainerRights } from '../../lib/containerRights'
import { useCurrentUser } from '../../store/useAuthStore'
import { useCompanyKind, useFfKind, useRksLook } from '../../lib/company'
import { useDataStore } from '../../store/useDataStore'
import { bumpLifecycle, stepCountText, useLifecycleVersion } from '../../lib/lifecycleProgress'
import { closeAsTick, stepProgress } from '../../lib/stepProgress'
import { listFiles, type DocFile } from '../../lib/ffDocs'
import { missingForStep } from '../../lib/docChecklist'
import { ODEX_STEP_CODE } from '../../lib/odexFiling'
import { oddTickDate } from '../../lib/docFiling'
import { istDay } from '../../lib/dates'
import type { FfShipment } from '../../lib/types'
import { useUndo } from '../ui/UndoBar'
import { LifecycleStepFiles } from '../ff/LifecycleStepFiles'
import { InvoiceLine, InvoiceStepRow, OtherInvoice, useInvoiceSteps } from './InvoiceSteps'
import { OdexHblButton } from '../ff/OdexHbl'
import { MailsSent, SendJobOrderButton, useBookingMails } from '../ff/JobOrderDialog'
import { StepDateEditor, ContainerDateGrid, type StepDate, type Cont } from '../ff/LifecycleStepExtras'
import { LC_GROUPS, cleanStepName, ownSteps, phaseName, stepGroup, type LcGroup } from './lifecycleSpec'
import { BILLING_PHASE, CLOSE_PHASE, hasPhases, stepPhases } from '../../lib/stepProgress'
import type { BkStep } from './useBookingSteps'
import { DateInput } from '../ui/DateInput'
import { bookingLocked, bookingLockedFor } from '../../lib/bookingLock'
import { useClosedDateGrant } from '../../lib/closedDateGrant'
import { BkCard, Skel, bkDate, bkDateTime, inr, todayIst, useIsAdmin } from './ui'
import { RollMarkers, RollOverForm } from './RollOver'
import { useTranshipVessels } from './useTranshipVessels'
import { loadRollovers, type Rollover } from '../../lib/rollovers'
import { askText } from '../ui/askText'
import { motionOn, replay } from '../../lib/motionKit'
import { useChangeClass } from '../ui/motionKit'
import { markClosedHere, playDoReleased } from '../../lib/scenes'
import { AgentCollectedFreight } from '../kinetic/AgentCollectedFreight'

/** 1018: RKS steps that keep no files (Ameya 14 Dec: every step except Close shipment and Draft pushed to Zoho Books has uploads). */
const NO_FILE_STEPS = new Set(['imp_zoho_draft', 'exp_zoho_draft'])
/** RKS change 11 (19 Dec, SQL 1590): the BL release steps keep the surrender copy, OBL scan or release as the step's own files
 *  (uploaded from Bookings > BL pending or here), and take the BL type (OBL, Telex, Seaway). */
const BL_STEPS = new Set(['exp_bl_released', 'imp_obl_received'])
const BL_FILES_LABEL = (code: string) => (code === 'exp_bl_released' ? 'Surrender copy or release' : 'OBL scan or release')

/** Final decisions 14 Dec: only steps tied to a document keep an upload line, by that document's name (MBL, HBL and their drafts, freight certificate,
 * arrival notice, DO). The generic "Files: none yet / Upload files" line is gone from every step. */
const STEP_DOC_SLOTS = new Set(['MBL', 'HBL', 'MBL_DRAFT', 'HBL_DRAFT', 'FREIGHT_CERT', 'CAN', 'DO'])
const docSlots = (s: BkStep): string[] => (s.invoicing ? [] : (s.doc_slots ?? []).filter((x) => STEP_DOC_SLOTS.has(x)))

/** M5 (Siddharth 162): rates, Zoho push and agent SOA steps are ticked and unticked by an Admin only (the database refuses staff: 0835). */
const FREIGHT_CUST = new Set(['imp_cust_freight_inv', 'exp_freight_invoice']), LOCAL_CUST = new Set(['imp_cust_local_inv', 'exp_local_invoice'])
const MONEY_STEPS = new Set(['imp_rates_set', 'exp_rates_set', 'imp_zoho_draft', 'exp_zoho_draft', 'imp_agent_soa', 'exp_agent_soa'])

/** RKS change 7 (19 Dec, SQL 1570): Roll over sits on the sailing step (POL loading; after sailing, at a transhipment port) with its markers. */
const ROLL_STEPS = new Set(['imp_on_board', 'exp_sailed'])

interface Tick {
  id: string; step_id: string; step_name: string; direction: string; done_on: string; note: string | null
  ticked_by_name: string | null; ticked_at: string; skipped: boolean; skip_reason: string | null
  unticked_at: string | null; unticked_by_name: string | null; untick_reason: string | null
  source?: string | null; source_file?: string | null
}
interface Pay { invoices: number; total: number; received: number; balance: number; state: string }
interface FreeDays { free_days: number | null; started: boolean; used?: number; left?: number; over?: boolean; warn?: boolean; end?: string | null; from?: 'POD' | 'FPOD'; ends_on?: string }

/**
 * 12 Lifecycle (T3). This booking's own list (import 27 / export 25, no stuffing or SI on an import), in three groups, each step with
 * its date (date icon) and its round tick (no Done button since 14 Dec). "Mark next step done" ticks the first open step. Closing the shipment is Admin's; staff
 * see "Admin approves". Every tick goes through the same database functions as before (tick_ff_step, save_ff_step, untick_ff_step).
 * Ameya's ship line is used as it is.
 */
export function LifecycleView({ shipment: f, openPhase = null, onPhaseOpened, openStep = null, onStepOpened }: { shipment: FfShipment; /** RKS: a phase pressed at the top of the page, to open and bring into sight */ openPhase?: number | null; onPhaseOpened?: () => void; /** the code of a step to open and bring into sight */ openStep?: string | null; onStepOpened?: () => void }) {
  const access = useAccess()
  const admin = useIsAdmin()
  const canTick = access.can('rb.lifecycle.use')
  const rksOnlyCo = useFfKind() === 'rks'
  const kineticCo = useCompanyKind() === 'kinetic'
  const canUntick = access.can('rb.lifecycle.untick.use')
  // container dates: who may set them is in lib/containerRights (the step itself still ticks by itself once every container has its date)
  const me = useCurrentUser(), rights = useContainerRights()
  // 19 Dec: a closed booking takes container dates only from an Admin (guard_closed_booking), so the grid is read-only for anyone else
  const dateGrant = useClosedDateGrant() // SQL 1991
  const shut = bookingLockedFor(f, String(me?.role) === 'admin') // closed for this person: only the late papers of Accounts still go in (SQL 4027)
  const canDates = rights.dates && !f.lcClosed && (dateGrant || !bookingLockedFor(f, String(me?.role) === 'admin'))
  // 1018 (Ameya 14 Dec): an RKS booking closes once its containers are empty returned and its invoices are paid; no documents or other steps needed.
  // KR2: the same at Kinetic (RKS rules company), with files on each step (SQL 1264).
  const rks = useFfKind() === 'rks'
  // 17 Dec: the several-documents list on Invoicing and close steps is RKS's own (Kinetic keeps its steps as they were)
  const refreshFfShipment = useDataStore((s) => s.refreshFfShipment)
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
  const [closeNeeds, setCloseNeeds] = useState<string[]>([])
  const [chas, setChas] = useState<string[]>([])
  const [ready, setReady] = useState(false)
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null)
  // Siddharth, 23 Dec: why a tick was refused stands on the step itself too; at the top of the page it was off screen and the press looked dead
  const [refused, setRefused] = useState<{ id: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  // final decisions 14 Dec: a section whose steps are all ticked folds to one line; tapping it opens it.
  // SQL 2215 (8 phases): a phase not reached yet folds too; what the person opens or folds is kept here
  const [folds, setFolds] = useState<Map<string, boolean>>(new Map())
  // 62: Mark next step done asks once before it ticks
  const [confirmNext, setConfirmNext] = useState(false)
  /** asked once before the tick: the step's own mandatory paper is not here, or the ship is ticked as sailed before its ETD */
  const [ask, setAsk] = useState<{ id: string; on: string; missing: string[]; early: string | null; note: string } | null>(null)
  const [askBoth, setAskBoth] = useState<{ received: Tick; release: Tick } | null>(null)
  // RKS motion 38: the step just ticked here draws its tick and gets a green tint that fades
  const [justDone, setJustDone] = useState<string | null>(null)
  const [form, setForm] = useState<{ id: string; date: string; note: string } | null>(null)
  const [editDate, setEditDate] = useState<string | null>(null)
  const [grid, setGrid] = useState<string | null>(null)
  const [loose, setLoose] = useState<string | null>(null) // a container step pressed while containers still have no date
  const [mailTick, setMailTick] = useState(0)
  const mails = useBookingMails(type === 'Import' ? f.dbId : undefined, mailTick, f.reusedAt)
  const [rolls, setRolls] = useState<Rollover[]>([])
  const [rollOpen, setRollOpen] = useState(false)
  const legs = useTranshipVessels(f.dbId)
  // the same edit right as the booking's vessel fields (the database checks it again)
  // Kinetic's freight jobs get the RKS roll-over too (Siddharth, 21 Dec: match RKS; the table and function already serve its freight jobs)
  const rksCo = true
  const rksOnly = useRksLook() // 20 Dec page plan: container dates change in Container info only (RKS, and Kinetic from 21 Dec)
  const canRoll = rksCo && (admin || access.can('rb.shipment.use')) && !f.lcClosed && f.workflowStatus !== 'Cancelled'

  const load = useCallback(async () => {
    if (!f.dbId || !type) { setReady(true); return }
    const [st, tk, fd, sd, ct, py, md, cb] = await Promise.all([
      supabase.rpc('ff_steps_for', { p_ff: f.dbId }),
      supabase.from('ff_lifecycle_ticks').select('id, step_id, step_name, direction, done_on, note, ticked_by_name, ticked_at, skipped, skip_reason, unticked_at, unticked_by_name, untick_reason, source, source_file').eq('ff_shipment_id', f.dbId).order('ticked_at'),
      supabase.rpc('ff_free_days', { p_ff: f.dbId }),
      supabase.from('ff_step_dates').select('step_code, step_date, note, choice, party, utr, version, source').eq('ff_shipment_id', f.dbId),
      supabase.from('ff_containers').select('*').eq('ff_shipment_id', f.dbId).order('created_at').order('id'),
      // payment totals are amounts: asked for only when this person may see invoices (the function refuses anyone else)
      access.can('acc.invoices.view') || admin ? supabase.rpc('ff_payment_summary', { p_ff: f.dbId }) : Promise.resolve({ data: null }),
      rks ? Promise.resolve({ data: [] }) : supabase.rpc('ff_missing_mandatory', { p_ff: f.dbId }),
      rks ? supabase.rpc('booking_close_blockers', { p_ff: f.dbId }) : Promise.resolve({ data: [] }),
    ])
    setSteps((st.data as BkStep[] | null) ?? [])
    setTicks((tk.data as Tick[] | null) ?? [])
    setFree((fd.data as FreeDays | null) ?? null)
    setDates(new Map(((sd.data as StepDate[] | null) ?? []).map((d) => [d.step_code, d])))
    setConts(blankStandIns((ct.data as Cont[] | null) ?? []))
    setPay((py.data as Pay | null) ?? null)
    setMissingDocs((md.data as string[] | null) ?? [])
    setCloseNeeds((cb.data as string[] | null) ?? [])
    setFiles(await listFiles(f.dbId))
    setRolls(await loadRollovers(f.dbId))
    if (type === 'Import') {
      const { data: ch } = await supabase.from('chas').select('name').order('name')
      setChas(((ch as { name: string }[] | null) ?? []).map((r) => r.name))
    }
    setReady(true)
  }, [f.dbId, type, access, admin, rks])
  useEffect(() => { void load() }, [load, version])
  const inv = useInvoiceSteps(f.dbId, rks && !!type)
  useEffect(() => {
    if (!openPhase || !ready) return
    const key = `p${openPhase}`
    setFolds((m) => new Map(m).set(key, true))
    onPhaseOpened?.()
    // after the tab's own scroll has started, or the page would stop at the tabs
    window.setTimeout(() => document.getElementById(`lc-phase-${openPhase}`)?.scrollIntoView({ behavior: motionOn() ? 'smooth' : 'auto', block: 'start' }), 80)
  }, [openPhase, ready, onPhaseOpened])

  const live = useMemo(() => {
    const m = new Map(ticks.filter((t) => !t.unticked_at && t.direction === type).map((t) => [t.step_id, t]))
    closeAsTick(ownSteps(steps, type), m, f.closedAt, (s, on) => ({ id: '', step_id: s.id, step_name: s.name, direction: type ?? '', done_on: on, note: null, ticked_by_name: f.closedBy ?? null, ticked_at: f.closedAt ?? '', skipped: false, skip_reason: null, unticked_at: null, unticked_by_name: null, untick_reason: null }))
    return m
  }, [ticks, type, steps, f.closedAt, f.closedBy])
  // own list: this direction only, no stuffing or SI on an import; a switched-off step this booking already ticked stays visible
  const rows = useMemo(() => ownSteps(steps, type).filter((s) => s.active !== false || live.has(s.id)), [steps, type, live])
  useEffect(() => {
    const s = openStep && ready ? rows.find((x) => x.code === openStep) : undefined
    if (!s) return
    setFolds((m) => new Map(m).set(`p${stepPhases(rows).get(s.id) ?? 1}`, true))
    onStepOpened?.()
    window.setTimeout(() => document.getElementById(`lc-step-${s.id}`)?.scrollIntoView({ behavior: motionOn() ? 'smooth' : 'auto', block: 'center' }), 120)
  }, [openStep, ready, rows, onStepOpened])
  const counted = rows.filter((s) => s.active !== false)
  // 59: the same helper as the header, the Bookings list and the Tracker
  const count = stepProgress(counted, live)
  const next = count.next
  const otherOpen = (s: BkStep) => counted.filter((x) => x.id !== s.id && !x.is_closing && !x.optional && !live.has(x.id)).length
  const optionalShown = new Set<string>()

  if (!type) return <BkCard><p className="bk-muted text-[13px]">Choose Import or Export on Shipment details to start this booking's lifecycle.</p></BkCard>
  if (!ready) return <BkCard><div className="space-y-3" aria-busy="true"><Skel h={84} /><Skel h={44} /><Skel h={44} /><Skel h={44} /></div></BkCard>

  const after = async () => { await load(); void inv.reload(); bumpLifecycle(f.dbId ?? ''); await refreshFfShipment(f.dbId) }
  /** The date on the step is only the day its file came in: it waits for a tick, it is not late. */
  const fileOnly = (s: BkStep) => { const d = s.code ? dates.get(s.code) : undefined; return d?.source === 'Upload' && !!d.step_date && plannedOf(s) === d.step_date }
  const plannedOf = (s: BkStep): string | null => {
    // a container step with no container date yet shows the planned date from the booking (POD ETA for Discharged at POD, SQL 1122)
    if (s.container_field) { const ds = conts.map((c) => c[s.container_field!]).filter(Boolean).sort() as string[]; return ds[0] ?? (s.code ? dates.get(s.code)?.step_date ?? null : null) }
    return (s.code ? dates.get(s.code)?.step_date : null) ?? null
  }
  const tick = async (s: BkStep, on: string, note: string | null) => {
    setBusy(true); setMsg(null); setRefused(null)
    const refuse = (text: string) => { setMsg({ text, bad: true }); setRefused({ id: s.id, text }); focusStepAgain(`lc-step-${s.id}`) }
    // 2160 (Ameya 20 Dec, "DO payment check"): on RKS the DO goes to the CHA only once the booking is paid. Staff are stopped with the
    // invoice numbers still open; an Admin can release anyway with a reason (kept in the tick's note). The database checks it again.
    if (s.code === 'imp_do_release_cha') {
      const { data: block, error: bErr } = await supabase.rpc('rks_do_release_block', { p_ff: f.dbId })
      const why = !bErr && typeof block === 'string' ? block : ''
      // F6: a credit note lifts the block only after an Admin's yes. It is the same yes as on the note and on Invoice approvals (SQL 3311), asked here first
      if (admin && /credit note/i.test(why)) {
        const { data: held } = await supabase.rpc('rks_credit_notes_for_do')
        const mine = ((held as { id: string; ff_id: string | null }[] | null) ?? []).filter((n) => n.ff_id === f.dbId)
        setBusy(false)
        if (mine.length) {
          const yes = await askText(`${why} Does the credit note count for the DO?`, { confirmOnly: true, okLabel: 'Yes, the DO may go' })
          if (yes === null) { setMsg({ text: 'DO not released. The credit note still waits for an Admin.', bad: true }); return true }
          for (const n of mine) {
            const { error: yErr } = await supabase.rpc('rks_credit_note_say_yes', { p_note: n.id, p_on: true })
            if (yErr) { refuse(yErr.message); return true }
          }
          return tick(s, on, note)
        }
        setBusy(true)
      }
      if (why && !admin) { setBusy(false); refuse(`DO not released. ${why} Only an Admin can release it now, with a reason.`); return true }
      if (why && admin && !(note ?? '').trim()) {
        setBusy(false)
        const reason = await askText(`${why} Release the DO anyway?`, { label: 'Reason for releasing it now, 10 letters or more (kept in the history)', okLabel: 'Release DO' })
        if (!reason || !reason.trim()) { setMsg({ text: 'DO not released.', bad: true }); return true }
        note = reason.trim()
        setBusy(true)
      }
    }
    const { error } = await supabase.rpc('tick_ff_step', { p_ff: f.dbId, p_step: s.id, p_date: on, p_note: note })
    setBusy(false)
    if (error) { refuse(error.message); return false }
    setMsg({ text: `${cleanStepName(s.name)}: done.` })
    if (s.code === 'imp_do_release_cha') playDoReleased()
    if (s.is_closing) markClosedHere(f.dbId)
    setForm(null)
    if (motionOn()) setJustDone(s.id)
    await after()
    focusNextStep(`lc-step-${s.id}`)
    if (motionOn()) replay(document.getElementById(`lc-step-${s.id}`), 'm-done-flash', 1300)
    bounceStep(`lc-step-${s.id}`, 0)
    if (!s.is_closing) {
      useUndo.getState().offer(`${cleanStepName(s.name)} done.`, async () => {
        const r = await supabase.rpc('undo_ff_tick', { p_ff: f.dbId, p_step: s.id })
        // bug 35: the green "done" note goes once the tick is undone
        if (!r.error) { setMsg({ text: `${cleanStepName(s.name)}: undone.` }); await after() }
        return r.error ? r.error.message : null
      })
    }
    return true
  }
  const beforeTick = (s: BkStep, on: string): { missing: string[]; early: string | null } => {
    const etd = f.polEtd ? istDay(f.polEtd) : null
    return { missing: missingForStep(s.code ?? undefined, f, files).filter((m) => !m.blocks).map((m) => m.label), early: ROLL_STEPS.has(s.code ?? '') && etd && on < etd ? etd : null }
  }
  /** Done: ticks with the planned date when that day has come, otherwise today. Closing, or a date the database refuses, opens the small form (date + note). */
  const undated = (s: BkStep): number => (s.container_field && rksOnly ? conts.filter((c) => !c[s.container_field!] || String(c[s.container_field!]) > today).length : 0)
  const done = async (s: BkStep, sure = false) => {
    const p = plannedOf(s)
    const on = p && p <= today ? p : today
    if (s.is_closing) { setForm({ id: s.id, date: on, note: '' }); setMsg(null); return }
    // package 069: a container step ticks by itself once every container has its date. Ticked by hand before that, the booking reads further than its containers are, so it is said first.
    if (!sure && undated(s)) { setMsg(null); setAsk(null); setLoose(s.id); document.getElementById(`lc-step-${s.id}`)?.scrollIntoView({ block: 'center' }); return }
    setLoose(null)
    // a tick may come before its paper (SQL 1120), so this asks and never stops; what the database refuses by itself is not asked here
    const { missing, early } = beforeTick(s, on)
    if (missing.length || early) { setMsg(null); setAsk({ id: s.id, on, missing, early, note: '' }); setFold(phased ? `p${phaseOf.get(s.id) ?? 1}` : sections.find((x) => x.list.some((y) => y.id === s.id))?.key ?? '', true); window.setTimeout(() => document.getElementById(`lc-step-${s.id}`)?.scrollIntoView({ block: 'center' }), 60); return }
    const ok = await tick(s, on, null)
    if (!ok) setForm({ id: s.id, date: on, note: '' })
  }
  const pickDate = (s: BkStep) => {
    setMsg(null)
    if (s.container_field) setGrid(grid === s.id ? null : s.id)
    else if (s.code) setEditDate(editDate === s.code ? null : s.code)
  }
  const sureTick = async (s: BkStep) => {
    const a = ask
    if (!a) return
    setAsk(null)
    if (!await tick(s, a.on, a.note.trim() || null)) setForm({ id: s.id, date: a.on, note: a.note })
  }
  const doUntick = async (t: Tick, sure = false) => {
    // a DO that went to the CHA was received first: taking the receipt off asks what is to become of the release
    const rel = rows.find((r) => r.code === 'imp_do_release_cha'), out = rel && live.get(rel.id)
    if (!sure && out && out.id && !out.skipped && rows.find((r) => r.id === t.step_id)?.code === 'imp_do_received') { setMsg(null); setAskBoth({ received: t, release: out }); return }
    setAskBoth(null)
    // 12 Dec (Siddharth 17 + 18): pressing the green tick unticks at once, no reason box (the History tab still records who and when)
    setBusy(true); setMsg(null)
    const { error } = await supabase.rpc('untick_ff_step', { p_tick: t.id, p_reason: 'Unticked from the lifecycle' })
    setBusy(false)
    if (error) { setMsg({ text: error.message, bad: true }); return }
    useUndo.getState().clear() // F88: the Undo of the tick just taken off has nothing left to undo
    setMsg({ text: `${cleanStepName(t.step_name)}: unticked.` })
    await after()
    return true
  }
  /** The later step first, so the DO never stands as released without being received. */
  const untickBoth = async (a: { received: Tick; release: Tick }) => { if (await doUntick(a.release, true)) await doUntick(a.received, true) }

  // SQL 2215 (Ameya 20 Dec): RKS's steps in 8 phases in time order, each with its own count and next step; Kinetic keeps its three groups
  const phased = hasPhases(rows)
  const phaseOf = stepPhases(rows)
  interface Section { key: string; title: string; n: number; list: BkStep[]; billing: boolean }
  const sections: Section[] = []
  if (phased) {
    for (const s of rows) {
      const n = phaseOf.get(s.id) ?? 1
      let sec = sections.find((x) => x.n === n)
      if (!sec) { sec = { key: `p${n}`, title: phaseName(type, n), n, list: [], billing: n === BILLING_PHASE || n >= CLOSE_PHASE }; sections.push(sec) }
      sec.list.push(s)
    }
    sections.sort((a, b) => a.n - b.n)
  } else {
    const byGroup = new Map<LcGroup, BkStep[]>(LC_GROUPS.map((g) => [g, []]))
    rows.forEach((s, i) => byGroup.get(stepGroup(s, i, rows.length))!.push(s))
    LC_GROUPS.forEach((g, i) => { const list = byGroup.get(g)!; if (list.length) sections.push({ key: g, title: g, n: i + 1, list, billing: g === 'Invoicing and close' }) })
  }
  // the furthest phase reached outside Billing and Close (the same rule that picks the next step)
  const reachedPhase = Math.max(0, ...rows.filter((s) => live.has(s.id) && !live.get(s.id)!.skipped && (phaseOf.get(s.id) ?? 1) < BILLING_PHASE).map((s) => phaseOf.get(s.id) ?? 1))
  const required = (list: BkStep[]) => list.filter((s) => s.active !== false && !s.optional)
  const isOpen = (sec: Section) => {
    if (folds.has(sec.key)) return folds.get(sec.key)!
    const req = required(sec.list)
    const finished = phased && req.length > 0 ? req.every((s) => live.has(s.id)) : sec.list.every((s) => live.has(s.id))
    if (finished) return false
    if (!phased) return true
    // open: a phase with a tick, the phase of the next step, and a phase already passed with a step left open
    return sec.list.some((s) => live.has(s.id)) || sec.list.some((s) => s.id === next?.id) || sec.n <= reachedPhase
  }
  const setFold = (key: string, open: boolean) => setFolds((m) => new Map(m).set(key, open))
  const nextIsClose = next?.is_closing ?? false
  // F143: a booking that has sailed with no ETA is watched by no card, so the ETA is asked for here until it is typed
  const noEta = !f.podEta && !f.closedAt && rows.some((s) => ROLL_STEPS.has(s.code ?? '') && live.has(s.id) && !live.get(s.id)!.skipped)

  return (
    <div className="space-y-4">
      <BkCard
        title={`${type} lifecycle`}
        tag={<span className="bk-caption bk-mono">{stepCountText(count.done, count.total, count.optional)}</span>}
        action={canTick && next && !f.closedAt && f.workflowStatus !== 'Cancelled' && ((nextIsClose || MONEY_STEPS.has(next.code ?? '')) && !admin
          ? <span className="bk-caption">Next is {cleanStepName(next.name)}: Admin only</span>
          : <button type="button" className="bk-btn bk-btn-primary bk-btn-sm" disabled={busy || confirmNext} aria-expanded={confirmNext} onClick={() => { setMsg(null); const b = beforeTick(next, (plannedOf(next) ?? '9') <= today ? plannedOf(next)! : today); if (b.missing.length || b.early) void done(next); else setConfirmNext(true) }} title={`Ticks "${cleanStepName(next.name)}" with ${(plannedOf(next) ?? '9') <= today ? 'its planned date' : "today's date"}`}>
              <Check size={14} aria-hidden="true" /> Mark next step done
            </button>)}
      >
        {free?.started && (
          <p className={`mt-2 text-[12px] ${free.over ? 'bk-danger font-semibold' : free.warn ? 'bk-warning font-semibold' : 'bk-muted'}`}>
            {free.free_days == null ? `Last day to return the empties ${bkDate(free.ends_on)}${free.end ? ' (containers returned)' : free.over ? `, ${Math.abs(free.left ?? 0)} ${Math.abs(free.left ?? 0) === 1 ? 'day' : 'days'} over` : `, ${free.left} ${free.left === 1 ? 'day' : 'days'} left`}` : <>Free days{free.from ? ` from ${free.from} arrival` : ''}: {free.used} of {free.free_days} used{free.end ? ' (containers returned)' : free.over ? `, ${Math.abs(free.left ?? 0)} over, detention is running` : `, ${free.left} left`}{free.ends_on && !free.end ? `, end on ${bkDate(free.ends_on)}` : ''}</>}
          </p>
        )}
        {/* final decisions 14 Dec: the help line "Each step has a date and a tick..." is gone */}
        {confirmNext && next && canTick && (
          <div className="bk-note mt-3 flex flex-wrap items-center gap-2" role="alertdialog" aria-label="Confirm next step">
            <span className="flex-1 text-[12px]">Mark "{cleanStepName(next.name)}" done with {(plannedOf(next) ?? '9') <= today ? `its planned date, ${bkDate(plannedOf(next))}` : `today's date, ${bkDate(today)}`}?</span>
            <button type="button" className="bk-btn bk-btn-primary bk-btn-sm" disabled={busy} onClick={() => { setConfirmNext(false); void done(next) }}>Yes, mark done</button>
            <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" onClick={() => setConfirmNext(false)}>Cancel</button>
          </div>
        )}
        {noEta && <p className="bk-note bk-note-warn mt-3" data-testid="ask-eta">This booking has sailed but has no ETA at POD, so nothing can warn you before it arrives. <Link to={{ search: '?tab=shipment' }} className="bk-link font-semibold">Enter the ETA</Link></p>}
        {msg && <p className={`bk-note mt-3 ${msg.bad ? 'bk-note-danger' : 'bk-note-ok'}`} role="status">{msg.text}</p>}
      </BkCard>
      {f.dbId && <ChangesCard ff={f.dbId} mayType={canTick} again={version} />}

      {sections.map((sec) => {
        const g = sec.key
        const list = sec.list
        const req = required(list)
        // a phase counts its required steps (optional ones stay listed); Kinetic's groups count every step, as before
        const base = phased && req.length ? req : list
        const gDone = base.filter((s) => live.has(s.id)).length
        const finished = gDone === base.length
        // one next step per phase: its first open required step
        const phaseNext = finished ? null : (req.find((s) => !live.has(s.id)) ?? null)
        const lateN = list.filter((s) => !live.has(s.id) && s.active !== false && !s.optional && !bookingLocked(f) && !fileOnly(s) && (plannedOf(s) ?? '9') < today).length
        const head = (
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            {phased && <span className="bk-caption bk-mono">{sec.n}</span>}
            <span>{sec.title}</span>
          </span>
        )
        const facts = (
          <span className="bk-caption">
            <PopCount value={gDone} /> of {base.length}
            {lateN > 0 && <span className="bk-danger font-semibold">, {lateN} late</span>}
            {phased && phaseNext && <span>, next: {cleanStepName(phaseNext.name)}</span>}
          </span>
        )
        if (!isOpen(sec)) {
          return (
            <button key={g} id={`lc-phase-${sec.n}`} type="button" className="bk-card flex w-full scroll-mt-16 items-center gap-3 px-4 py-3 text-left" aria-expanded={false}
              onClick={() => setFold(g, true)}>
              {finished ? <span className="bk-step-done"><Check size={12} aria-hidden="true" /></span> : <span className="bk-step-open" />}
              <span className="bk-section min-w-0 flex-1 text-[13px]">{head}</span>
              {facts}
            </button>
          )
        }
        return (
          <div key={g} id={`lc-phase-${sec.n}`} className="scroll-mt-16"><BkCard title={head} tag={facts} bodyClass="p-0"
            action={finished || phased ? <button type="button" className="bk-link text-[12px] font-semibold" onClick={() => setFold(g, false)}>Fold</button> : undefined}>
            <ol className="bk-divide">
              {list.flatMap((s) => {
                const t = live.get(s.id)
                const isNext = next?.id === s.id
                const name = cleanStepName(s.name)
                // Siddharth 11 Dec: "DO order raised on Odex" belongs to Documentation, so only Documentation (the documents tick) and Admin tick it
                const money = MONEY_STEPS.has(s.code ?? '')
                const mayTick = canTick && (s.code !== 'imp_odex' || admin || access.can('rb.documents.use')) && (!money || admin)
                const planned = plannedOf(s)
                const closeBlocked = s.is_closing && (rks ? closeNeeds.length > 0 : otherOpen(s) > 0)
                const closeTitle = rks ? `Close needs: ${closeNeeds.join('; ')}` : `Close needs every other step done (${otherOpen(s)} open)`
                // final decisions 14 Dec: no Done button; the round tick in front of the step ticks it
                const canPress = !t && mayTick && !(s.is_closing && !admin)
                // closed: nobody is asked to tick a paper that came late (061), its day just shows
                const fileIn = !t && fileOnly(s) && !bookingLocked(f), late = !t && !!planned && !fileIn && planned < today && !bookingLocked(f)
                const showOptional = s.optional && !optionalShown.has('x')
                if (s.optional) optionalShown.add('x')
                const custKind = FREIGHT_CUST.has(s.code ?? '') ? 'freight' : LOCAL_CUST.has(s.code ?? '') ? 'local' : null
                const mine = custKind && inv.data ? inv.data.rows.filter((r) => r.side === 'sales' && r.kind === custKind) : []
                return [(
                  <li key={s.id} id={`lc-step-${s.id}`} className={`px-4 py-3 ${isNext ? 'bk-row-next' : ''}`}>
                    <div className="flex flex-wrap items-center gap-3">
                      {t ? (canUntick && t.id && (!money || admin)
                        ? <button type="button" className={`bk-step-done ${t.skipped ? 'bk-step-skip' : ''}`} disabled={busy} title={t.skipped ? 'Marked N/A. Press to untick this step' : 'Press to untick this step'} aria-label={`Untick ${name}`} onClick={() => void doUntick(t)}>{t.skipped ? <Minus size={13} strokeWidth={3} aria-hidden="true" /> : <Check size={13} strokeWidth={3} className={justDone === s.id ? 'm-tick' : undefined} aria-hidden="true" />}</button>
                        : <span className={`bk-step-done ${t.skipped ? 'bk-step-skip' : ''}`} title={t.skipped ? 'Marked N/A' : undefined}>{t.skipped ? <Minus size={13} strokeWidth={3} aria-hidden="true" /> : <Check size={13} strokeWidth={3} className={justDone === s.id ? 'm-tick' : undefined} aria-hidden="true" />}</span>)
                        : canPress
                          ? <button type="button" className={`bk-step-open ${isNext ? 'bk-step-next' : ''}`} disabled={busy || closeBlocked}
                              title={closeBlocked ? closeTitle : `Tick ${name} as done`} aria-label={`Tick ${name} as done`} onClick={() => void done(s)}><Check size={13} strokeWidth={3} className="bk-step-ghost" aria-hidden="true" /></button>
                          : <span className={`bk-step-open ${isNext ? 'bk-step-next' : ''}`} />}
                      <div className="min-w-0 flex-1">
                        <p className={`text-[13px] ${t ? 'font-medium' : 'bk-text-2'}`}>
                          {name}
                          {showOptional && <span className="bk-caption ml-2">optional</span>}
                          {s.active === false && <span className="bk-caption ml-2">switched off</span>}
                          {isNext && <span className="bk-chip bk-chip-arrived ml-2">Next</span>}
                          {ROLL_STEPS.has(s.code ?? '') && rolls.length > 0 && <span className="bk-chip bk-chip-hold ml-2">Rolled over{rolls.length > 1 ? ` ${rolls.length}x` : ''}</span>}
                        </p>
                        <StepLines s={s} t={t} f={f} files={files} conts={conts} dates={dates} pay={pay} planned={planned} missingDocs={missingDocs} asking={ask?.id === s.id} closeNeeds={rks ? closeNeeds : null} admin={admin}
                          doReceived={rksOnlyCo ? ticks.find((x) => !x.unticked_at && !x.skipped && x.step_id === rows.find((r) => r.code === 'imp_do_received')?.id)?.done_on ?? null : undefined} />
                        {refused?.id === s.id && !t && <p role="alert" className="bk-danger mt-1 text-[12px] font-medium" data-testid="step-refused">{refused.text}</p>}
                        {loose === s.id && !t && undated(s) > 0 && (
                          <div className="bk-note bk-note-warn mt-2 text-[12.5px]" role="alert" data-testid="step-undated">
                            <p>{undated(s) === conts.length ? `None of the ${conts.length} containers has this date yet` : `${undated(s)} of ${conts.length} containers do not have this date yet`}, so nothing is ticked. Enter it in Container info and this step ticks by itself.</p>
                            <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
                              <Link to={{ search: '?tab=container' }} className="bk-link font-semibold">Enter the dates</Link>
                              <button type="button" className="bk-link" disabled={busy} onClick={() => void done(s, true)}>Tick it without them</button>
                              <button type="button" className="bk-link" onClick={() => setLoose(null)}>Leave it open</button>
                            </p>
                          </div>
                        )}
                        {ask?.id === s.id && !t && (
                          <div className="bk-note bk-note-warn mt-2 flex flex-wrap items-center gap-2 text-[12px]" role="group" aria-label={`Before ${name} is ticked`} data-testid="step-ask">
                            <span className="min-w-[200px] flex-1">
                              {ask.missing.length > 0 && <>{ask.missing.join(' and ')} {ask.missing.length === 1 ? 'is' : 'are'} not uploaded. Upload {ask.missing.length === 1 ? 'it' : 'them'} now, or tick the step anyway? </>}
                              {ask.early && <>The ETD is {bkDate(ask.early)}, so on {bkDate(ask.on)} the ship had not sailed by the booking. Write why it is right, or correct the ETD first.</>}
                            </span>
                            {ask.early && <input className="bk-input !h-9 w-full sm:w-64" aria-label="Why it is right" placeholder="Why it is right" value={ask.note} onChange={(e) => setAsk({ ...ask, note: e.target.value })} />}
                            {ask.missing.length > 0 && <Link to={{ search: '?tab=documents' }} className="bk-btn bk-btn-primary bk-btn-sm">Upload</Link>}
                            <button type="button" className="bk-btn bk-btn-sm" disabled={busy || (!!ask.early && ask.note.trim().length < 3)} onClick={() => void sureTick(s)}>Tick anyway</button>
                            <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" onClick={() => setAsk(null)}>Cancel</button>
                          </div>
                        )}
                        {t && askBoth?.received.id === t.id && (
                          <div className="bk-note bk-note-warn mt-2 flex flex-wrap items-center gap-2 text-[12px]" role="group" aria-label="DO release is ticked too" data-testid="untick-both">
                            <span className="min-w-[200px] flex-1">The DO is also ticked as released to the CHA on {bkDate(askBoth.release.done_on)}. Without the DO received that cannot be right. Untick both?</span>
                            <button type="button" className="bk-btn bk-btn-primary bk-btn-sm" disabled={busy} onClick={() => void untickBoth(askBoth)}>Untick both</button>
                            <button type="button" className="bk-btn bk-btn-sm" disabled={busy} onClick={() => void doUntick(t, true)}>Only DO received</button>
                            <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" onClick={() => setAskBoth(null)}>Keep both</button>
                          </div>
                        )}
                        {kineticCo && s.code === 'imp_do_release_cha' && !t && f.dbId && f.hblFreightTerms === 'Prepaid' && <AgentCollectedFreight ffId={f.dbId} bookingRef={f.ref} />}
                        {ROLL_STEPS.has(s.code ?? '') && <RollMarkers rows={rolls} />}
                        {ROLL_STEPS.has(s.code ?? '') && canRoll && f.dbId && !rollOpen && (
                          <button type="button" className="bk-link mt-1 text-[12px] font-semibold" disabled={busy} data-testid="rollover-open"
                            title={t && !t.skipped ? 'Record a roll-over at a transhipment port' : 'Record a roll-over at POL or at a transhipment port'}
                            onClick={() => { setMsg(null); setRollOpen(true) }}>Roll over</button>
                        )}
                        {s.code === 'imp_job_order' && canTick && f.dbId && !t && (
                          <div className="mt-1"><SendJobOrderButton shipment={f} onSent={() => { setMailTick((n) => n + 1); void after() }} /><MailsSent mails={mails} /></div>
                        )}
                        {s.code === ODEX_STEP_CODE && <div className="mt-1"><OdexHblButton shipment={f} /></div>}
                        {rks && f.dbId && s.code && sec.billing ? (  // KR8: RKS and Kinetic (SQL 1281); SQL 2215: Billing and Close phases
                          // 17 Dec (Ameya): every Invoicing and close step takes several documents, each with view, download and remove.
                          // A step with its own document slot (line and customer invoices, payment proof) keeps it, so the files also show on
                          // Documents; Draft pushed to Zoho Books, Close shipment and any other step keep them as the step's own files (SQL 1279).
                          // SQL 2960: an invoice made in Invoicing is here already, so it is not uploaded again; a local one is a step of its own below
                          custKind === 'freight' && mine.length > 0 ? <>{mine.map((r) => <InvoiceLine key={r.id} r={r} />)}{!t && !mine[0].ready && <p className="bk-muted mt-0.5 text-[11px]">Can be marked sent once it is approved.</p>}</>
                          : custKind === 'local' && inv.data && !files.some((x) => x.slot === 'CUST_LOCAL_INV' && x.status !== 'Superseded')
                            ? <p className="bk-muted mt-0.5 text-[11px]">{mine.length ? 'Done once every local invoice below is marked sent.' : 'Each local invoice made in Invoicing shows below as its own step. Add one made elsewhere with Others.'}</p>
                          : (s.doc_slots ?? []).length > 0
                            ? <LifecycleStepFiles ffId={f.dbId} bookingType={type} slots={s.doc_slots!} files={files} shut={shut} canUpload={canTick && !(custKind === 'local' && !!inv.data)} canRemove onChanged={() => void after()}
                                {...(BL_STEPS.has(s.code) ? { stepCode: s.code, stepLabel: BL_FILES_LABEL(s.code) } : {})} />
                            : <LifecycleStepFiles ffId={f.dbId} bookingType={type} slots={[]} stepCode={s.code} stepLabel="Documents" files={files} shut={shut} canUpload={canTick} canRemove onChanged={() => void after()} />
                        ) : rks && f.dbId && s.code && !s.is_closing && !NO_FILE_STEPS.has(s.code) ? (
                          (docSlots(s).length > 0 || BL_STEPS.has(s.code)) && <LifecycleStepFiles ffId={f.dbId} bookingType={type} slots={docSlots(s)} files={files} shut={shut} canUpload={canTick} onChanged={() => void after()}
                            {...(BL_STEPS.has(s.code) ? { stepCode: s.code, stepLabel: BL_FILES_LABEL(s.code) } : {})} />
                        ) : !rks && !s.invoicing && s.doc_slots && s.doc_slots.length > 0 && f.dbId && (
                          <LifecycleStepFiles ffId={f.dbId} bookingType={type} slots={s.doc_slots} files={files} shut={shut} canUpload={canTick} onChanged={() => void after()} />
                        )}
                      </div>
                      <span className="bk-mono text-right text-[12px] sm:w-[96px]">{t ? (t.skipped ? 'N/A' : bkDate(t.done_on, true)) : fileIn ? <span className="font-sans text-amber-800 dark:text-amber-200">File in {bkDate(planned, true)}, tick to confirm</span> : planned ? <span className={late ? 'bk-danger font-semibold' : 'bk-muted'}>{bkDate(planned, true)}{late ? ' late' : ''}</span> : null}</span>
                      <div className="flex justify-end gap-1.5 sm:w-[96px]">
                        {!t && (s.is_closing || money) && !admin && <span className="bk-caption self-center">Admin only</span>}
                        {((canPress && (s.container_field || (s.code && !s.is_closing))) || (!t && s.container_field && canDates)) && (
                          <button type="button" className={`bk-btn bk-btn-ghost bk-btn-sm ${planned ? '' : 'bk-muted'}`} title={planned ? `Change the date of ${name}` : `Set a date for ${name}`}
                            aria-label={planned ? `Change the date of ${name}` : `Set a date for ${name}`} onClick={() => pickDate(s)}><CalendarDays size={14} aria-hidden="true" /></button>
                        )}
                      </div>
                    </div>

                    {/* final decisions 14 Dec: no yellow late bar; a late step's date shows red with "late" */}
                    {rollOpen && ROLL_STEPS.has(s.code ?? '') && f.dbId && (
                      <RollOverForm shipment={f} sailed={!!t && !t.skipped} legs={legs.rows ?? []} onCancel={() => setRollOpen(false)}
                        onSaved={(text) => { setRollOpen(false); setMsg({ text }); void legs.reload(); void after() }} />
                    )}
                    {editDate === s.code && s.code && f.dbId && (
                      <StepDateEditor ffId={f.dbId} code={s.code} current={dates.get(s.code)} choices={BL_STEPS.has(s.code) ? ['Original', 'Telex', 'SWB'] : undefined} parties={s.code === 'imp_cha' ? chas : undefined}
                        onCancel={() => setEditDate(null)} onSaved={() => { setEditDate(null); setMsg({ text: 'Date saved. Press the tick when the step is done.' }); void after() }} />
                    )}
                    {grid === s.id && s.container_field && f.dbId && (
                      <div>
                        {/* 20 Dec (page plan, Ameya "Build it"): on RKS container dates are changed in one place, Container info; here they show read-only */}
                        <ContainerDateGrid ffId={f.dbId} field={s.container_field} containers={conts} canEdit={rksOnly ? false : canDates} onSaved={() => { setMsg({ text: 'Container dates saved.' }); void after() }} />
                        {rksOnly && canDates && <Link to={{ search: '?tab=container' }} className="bk-link mt-2 inline-block text-[12.5px] font-semibold" data-testid="lifecycle-dates-link">Change dates in Container info</Link>}
                      </div>
                    )}
                    {form?.id === s.id && (
                      <div className="bk-note mt-3 space-y-2">
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <label className="bk-label">Date done<DateInput aria-label="Date done" className="mt-1" value={form.date} onChange={(v) => setForm({ ...form, date: v })} /></label>
                          <label className="bk-label sm:col-span-2">
                            {s.is_closing && missingDocs.length ? `Reason to close with ${missingDocs.join(', ')} missing (Admin)` : s.is_closing ? 'Note (needed when an invoice, the DO or a credit note is still open)' : 'Note (needed when the date is earlier than the step before)'}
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
                  </li>
                ), ...(custKind === 'local' ? mine.map((r) => <InvoiceStepRow key={r.id} r={r} may={inv.data!.may} onChanged={(text) => { setMsg({ text }); void after() }} />) : []),
                ...(custKind === 'local' && inv.data && f.dbId ? [
                  ...inv.data.rows.filter((r) => r.kind === 'other').map((r) => <InvoiceStepRow key={r.id} r={r} may={inv.data!.may} onChanged={(text) => { setMsg({ text }); void after() }} />),
                  <OtherInvoice key="others" scope={{ ffId: f.dbId }} data={inv.data} onChanged={(text) => { setMsg({ text }); void after() }} />] : [])]
              })}
            </ol>
          </BkCard></div>
        )
      })}

      <EarlierTicks ticks={ticks.filter((t) => (t.unticked_at && t.untick_reason !== 'Undone within 10 seconds') || (!t.unticked_at && t.direction !== type))} />
    </div>
  )
}

function StepLines({ s, t, f, files, conts, dates, pay, planned, missingDocs, asking, closeNeeds, admin, doReceived }: {
  s: BkStep; t?: Tick; f: FfShipment; files: DocFile[]; conts: Cont[]; dates: Map<string, StepDate>; pay: Pay | null; planned: string | null; missingDocs: string[]; /** the question below names the missing paper already */ asking?: boolean; closeNeeds: string[] | null; admin: boolean
  /** RKS only (F104): the DO received date, or null; undefined = this company does not check the done dates */
  doReceived?: string | null
}) {
  const lines: { text: string; tone?: 'danger' | 'warning' }[] = []
  if (t?.skipped) lines.push({ text: `Not applicable: ${t.skip_reason ?? ''}` })
  if (!t) {
    if (!asking) for (const m of missingForStep(s.code ?? undefined, f, files)) lines.push({ text: `${m.label} is missing${m.blocks ? ' and blocks this step' : ''}. Add it on Documents.`, tone: m.blocks ? 'danger' : 'warning' })
    if (bookingLocked(f)) { /* closed: a paper that came late (SQL 4027) puts its day here, nobody is asked to tick it */ }
    else if (planned && planned < todayIst()) { /* the date shows red with "late" */ }
    else if (planned && s.code && dates.get(s.code)?.source === 'Upload' && dates.get(s.code)?.step_date === planned) { /* the date says the file is in, tick to confirm */ }
    else if (planned && planned === todayIst()) lines.push({ text: 'Planned for today, not ticked yet.', tone: 'warning' })
    else if (planned) lines.push({ text: `Planned for ${bkDate(planned)}. The bell reminds you every day until then, and after it until it is done.` })
    if (s.is_closing && closeNeeds) { if (closeNeeds.length) lines.push({ text: `Close needs: ${closeNeeds.join('; ')}.`, tone: 'danger' }) }
    else if (s.is_closing && missingDocs.length) lines.push({ text: `Documents missing: ${missingDocs.join(', ')}.${admin ? ' You can close with a reason.' : ''}`, tone: 'danger' })
  }
  // a paper may come after the tick, so what is not here yet stays said after it too
  if (t && !t.skipped) for (const m of missingForStep(s.code ?? undefined, f, files)) lines.push({ text: `Ticked, but ${m.label} is not uploaded yet. Add it on Documents.`, tone: 'warning' })
  // F104: a done date that cannot be right beside the booking's own dates; only the person who knows the true date can put it right
  if (t && !t.skipped && doReceived !== undefined) {
    const odd = oddTickDate(s.code, t.done_on, { etd: f.polEtd ? istDay(f.polEtd) : null, doReceived, discharged: conts.map((c) => c.discharged_on), arrival: f.podEta ? istDay(f.podEta) : null })
    if (odd) lines.push({ text: `${odd} If the done date is wrong, take the tick off and tick it again with the true date.`, tone: 'warning' })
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

/** RKS motion 38: a phase's "x of y done" count pops when a step in it is ticked or unticked (useChangeClass: nothing on first show, outside RKS or under reduce motion). */
function PopCount({ value }: { value: number }) {
  const pop = useChangeClass(value)
  return <span className={`inline-block ${pop}`}>{value}</span>
}
