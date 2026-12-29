import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useCloseAsked, useLcVersion } from './klLcVersion'
import { CalendarDays, Check } from 'lucide-react'
import type { Booking } from '../../lib/types'
import { useCurrentUser } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { LifecycleVesselLine } from '../ff/LifecycleVesselLine'
import { deriveVesselStatus } from '../../lib/lifecycleVessel'
import { stepCountText } from '../../lib/lifecycleProgress'
import { InvoiceLine, InvoiceStepRow, OtherInvoice, useInvoiceSteps } from '../rks-booking/InvoiceSteps'
import { focusNextStep, focusStepAgain } from '../../lib/nextStep'
import { supabase } from '../../lib/supabaseClient'
import { DateInput } from '../ui/DateInput'
import { BkCard, Bk, bkDate, todayIst, useIsAdmin } from '../rks-booking/ui'
import {
  KL_LC_GROUPS, KL_STAGES, boxDate, conflicts, klBoxNos, klProgress, nextOpen, klStepStates, saveBoxDates, savePlan, saveTick, useKlLifecycle, useStepsFor,
  type KlLcStep, type KlLifecycleState,
} from './klLifecycleSteps'
import { bookingTypeLabel } from '../../lib/bookingType'
import { KlRollOverButton, RollLine, useRollovers } from './KlRollover'
import { useBoxesChanged } from './klBoxesChanged'
import { useKlStages } from './KlStageLine'
import { markClosedHere, playEmpties } from '../../lib/scenes'
import { useKlGlance } from './useKlGlance'
import { useFeature } from '../../lib/features'
import { useContainerRights } from '../../lib/containerRights'

const INV_KIND: Record<string, 'freight' | 'local' | undefined> = { lc_freight_invoice: 'freight', lc_local_invoice: 'local' }
/** The steps only Accounts may tick on an NVOCC booking (SQL 3321). */
const MONEY: Record<string, true | undefined> = { lc_freight_invoice: true, lc_local_invoice: true, lc_payment_received: true }


export function useKlLc(dbId: string | undefined): KlLifecycleState & { bump: () => void } {
  const version = useLcVersion((s) => (dbId ? s.v[dbId] ?? 0 : 0))
  const bumpFn = useLcVersion((s) => s.bump)
  const boxes = useBoxesChanged((s) => s.v) // a date saved on MNR or Container info
  const lc = useKlLifecycle(dbId, version + boxes)
  return { ...lc, bump: () => { if (dbId) bumpFn(dbId) } }
}

/** After a box date is saved straight to the table, the store's copy (old Container activities list, Overview) is reloaded too. */
function useAfterSave(dbId: string | undefined) {
  const fetchMarks = useDataStore((s) => s.fetchContainerActivityMarks)
  const fetchActs = useDataStore((s) => s.fetchContainerActivities)
  const bump = useLcVersion((s) => s.bump)
  const boxes = useBoxesChanged((s) => s.bump)
  return () => { if (dbId) bump(dbId); boxes(dbId); void fetchMarks(); void fetchActs() }
}

/**
 * Header ship for a Kinetic NVOCC booking (Siddharth 18 Dec): the RKS lifecycle ship with port cranes, placed by the booking's own
 * Lifecycle (Operational, Document and Container steps). It replaces the dot strip.
 */
export function KlHeaderShip({ booking, allocated, onHold }: { booking: Booking; allocated: string[]; onHold: boolean }) {
  const lc = useKlLc(booking.dbId)
  const stages = useKlStages(booking.dbId), byStage = useFeature('nv_booking_top')
  const steps = useStepsFor(booking)
  const boxNos = useMemo(() => klBoxNos(booking, allocated), [booking, allocated])
  if (!lc.ready) return <div className="h-[84px]" aria-hidden="true" />
  const p = klProgress(klStepStates(steps, lc.ticks, lc.marks, boxNos), byStage ? stages?.stage_no : -1)
  const { status, overdueDays } = deriveVesselStatus({
    workflowStatus: booking.cancelled ? 'Cancelled' : booking.workflowStatus, onHold,
    lcClosed: p.closed, lcLastDate: p.lastDate, createdAt: booking.createdAt,
  })
  return (
    <Bk className="mt-4">
      <LifecycleVesselLine
        stepsDone={p.done} totalSteps={p.total} mode="sea" status={status}
        originLabel={booking.pol} destinationLabel={booking.finalPlaceOfDischarge || booking.pod}
        currentStepName={p.lastStep} nextStepName={p.nextName} lastDate={p.lastDate}
        cancelledReason={booking.cancelReason ?? null} overdueDays={overdueDays} nameLateStep
      />
    </Bk>
  )
}

/**
 * Box dates (Container info and Lifecycle): one row per box, one column per box step. A date can be set on one box (its cell)
 * or on the whole lot or chosen boxes at once (the bar on top). Saves to the same rows MNR tracking reads, so all three agree.
 * A box that already has another date for that step is only changed after one "overwrite?" question.
 */
export function KlBoxDatesGrid({ booking, allocated, onlyStep, canEdit: asked = true }: { booking: Booking; allocated: string[]; onlyStep?: string; canEdit?: boolean }) {
  const lc = useKlLc(booking.dbId)
  const after = useAfterSave(booking.dbId)
  const canEdit = useContainerRights().dates && asked // Chitra, Dhananjay and the admins, as on MNR
  const me = useCurrentUser()
  const all = useStepsFor(booking).filter((s) => s.group === 'Container')
  const cards = useFeature('booking_small') // C13: one card per container on a phone
  const steps = onlyStep ? all.filter((s) => s.key === onlyStep) : all
  const boxNos = useMemo(() => klBoxNos(booking, allocated), [booking, allocated])
  const today = todayIst()
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [step, setStep] = useState(onlyStep ?? steps[0]?.key ?? '')
  const [day, setDay] = useState(today)
  const [ask, setAsk] = useState<string[] | null>(null)
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null)
  const [busy, setBusy] = useState(false)

  if (!booking.dbId) return <p className="bk-muted text-[13px]">Save the booking first.</p>
  if (!boxNos.length) return <p className="bk-muted text-[13px]">No boxes on this booking yet. Allocate boxes or type the container numbers first, then their dates can be set here.</p>

  const targets = picked.size ? boxNos.filter((n) => picked.has(n)) : boxNos
  const stepName = (k: string) => all.find((s) => s.key === k)?.name ?? k
  const run = async (nos: string[], key: string, d: string | null) => {
    if (d && d > today) { setMsg({ text: 'A date in the future cannot be saved.', bad: true }); return }
    setBusy(true); setMsg(null)
    const err = await saveBoxDates(booking.dbId!, key, nos, d, me?.name ?? null)
    setBusy(false)
    if (err) { setMsg({ text: err, bad: true }); return }
    setMsg({ text: d ? `${stepName(key)}: ${bkDate(d)} saved on ${nos.length} box${nos.length === 1 ? '' : 'es'}.` : `${stepName(key)}: date removed.` })
    if (key === 'empty_return') playEmpties(boxNos.map((n) => ({ id: n, back: boxDate(lc.marks, key, n) })), nos.map((n) => ({ id: n, d, old: boxDate(lc.marks, key, n) })), today)
    after()
  }
  const bulk = () => {
    const c = conflicts(lc.marks, step, targets, day)
    if (c.length && !ask) { setAsk(c); return }
    setAsk(null)
    void run(targets, step, day)
  }

  return (
    <div className="space-y-3">
      {canEdit && (
        <div className="flex flex-wrap items-end gap-2 rounded-btn border border-line bg-surface-2/60 p-3">
          <span className="text-[12px] font-semibold">Set a date on {picked.size ? `${picked.size} chosen box${picked.size === 1 ? '' : 'es'}` : `all ${boxNos.length} boxes`}</span>
          {!onlyStep && (
            <label className="bk-label">Step
              <select className="bk-input mt-1" value={step} onChange={(e) => { setStep(e.target.value); setAsk(null) }}>
                {steps.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
              </select>
            </label>
          )}
          <label className="bk-label">Date<DateInput aria-label="Date" className="mt-1" value={day} max={today} onChange={(v) => { setDay(v); setAsk(null) }} /></label>
          <button type="button" className="bk-btn bk-btn-primary bk-btn-sm" disabled={busy || !day || !step} onClick={bulk}>Save date</button>
        </div>
      )}
      {ask && (
        <div className="bk-note bk-note-warn flex flex-wrap items-center gap-2" role="alertdialog">
          <span className="flex-1 text-[12px]">{ask.length} box{ask.length === 1 ? '' : 'es'} already {ask.length === 1 ? 'has' : 'have'} a different date for {stepName(step)} ({ask.join(', ')}). Overwrite with {bkDate(day)}?</span>
          <button type="button" className="bk-btn bk-btn-primary bk-btn-sm" disabled={busy} onClick={bulk}>Yes, overwrite</button>
          <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" onClick={() => setAsk(null)}>Cancel</button>
        </div>
      )}
      {msg && <p className={`bk-note ${msg.bad ? 'bk-note-danger' : 'bk-note-ok'}`} role="status">{msg.text}</p>}
      <div className="overflow-x-auto">
        <table className={`w-full text-[12px] ${cards ? 'kl-cards' : ''}`}>
          <thead>
            <tr className="text-left bk-muted">
              {canEdit && <th className="px-2 py-1.5"><input type="checkbox" aria-label="Choose all boxes" checked={picked.size === boxNos.length} onChange={(e) => setPicked(e.target.checked ? new Set(boxNos) : new Set())} /></th>}
              <th className="px-2 py-1.5 font-semibold">Container</th>
              {steps.map((s) => <th key={s.key} className="whitespace-nowrap px-2 py-1.5 font-semibold" title={s.name}>{s.short ?? s.name}</th>)}
            </tr>
          </thead>
          <tbody className="bk-divide">
            {boxNos.map((no) => (
              <tr key={no}>
                {canEdit && <td className="kl-pick px-2 py-1.5"><input type="checkbox" aria-label={`Choose ${no}`} checked={picked.has(no)} onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(no); else n.delete(no); return n })} /></td>}
                <td className="kl-head bk-mono whitespace-nowrap px-2 py-1.5 font-semibold">{no}</td>
                {steps.map((s) => {
                  const d = boxDate(lc.marks, s.key, no)
                  return (
                    <td key={s.key} data-label={s.short ?? s.name} className="px-1 py-1">
                      {canEdit
                        ? <DateInput aria-label={`${s.name} for ${no}`} value={d ?? ''} max={today} disabled={busy} inputClassName="min-w-[104px]"
                            onChange={(v) => { if ((v || null) !== d && (v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v))) void run([no], s.key, v || null) }} />
                        : <span className="bk-mono">{d ? bkDate(d, true) : '—'}</span>}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/**
 * Lifecycle tab of a Kinetic NVOCC booking (Siddharth 18 Dec, Q10 lists): the RKS layout. Three groups, each step with its round tick
 * and its date. Pressing an open tick marks it done (on its planned date when that day has come, otherwise today); pressing a green tick
 * unticks it, no reason asked. Rates, agent SOA and Close are Admin only. Container steps are per box: their calendar opens the box dates
 * for that step, and the step ticks itself once every box has its date.
 * Part 4 (18 Dec): like RKS, every step can carry a planned date (future allowed, SQL 1430). An open step whose planned date has passed
 * shows its date in red with "late"; the bell reminds every day before the planned date and every day from it until the step is done.
 */
export function KlLifecycleView({ booking, allocated, papersIn, papersOf, hasPaperOpen, noPaperYet, onMakePaper, loose, looseOpen, toPapers, toStep }: {
  booking: Booking; allocated: string[]
  /** 28 Dec: the papers of a step stand under it (KlLifecycleTab); the ones without a step under Papers and money */
  papersIn?: string; papersOf?: (step: string) => ReactNode; hasPaperOpen?: (step: string) => boolean; loose?: ReactNode; looseOpen?: boolean
  /** the step says a paper went out, but none was made, uploaded or sent here: asked once before the tick */ noPaperYet?: (step: string) => boolean; onMakePaper?: (step: string) => void
  /** a link to the old Documents tab: the first paper still to come is scrolled into sight */ toPapers?: boolean; /** a link to one step (?step=): that one instead */ toStep?: string | null
}) {
  const lc = useKlLc(booking.dbId)
  const after = useAfterSave(booking.dbId)
  const admin = useIsAdmin()
  const me = useCurrentUser()
  const steps = useStepsFor(booking)
  const boxNos = useMemo(() => klBoxNos(booking, allocated), [booking, allocated])
  // S12: with the new top the steps stand under the eight stages, papers and money after them; without it in the three groups from before
  const byStage = useFeature('nv_booking_top')
  const glanceAuto = useKlGlance(booking.dbId, byStage)?.auto
  // Siddharth, 28 Dec: the IGM number on the booking is the filing, so the step is done with it
  const igmNo = booking.direction === 'Import' ? booking.igmNo?.trim() : '', igmDate = booking.igmDate || null
  const auto = useMemo(() => (igmNo ? { ...glanceAuto, lc_igm_filed: igmDate } : glanceAuto), [glanceAuto, igmNo, igmDate])
  const states = useMemo(() => klStepStates(steps, lc.ticks, lc.marks, boxNos, auto), [steps, lc.ticks, lc.marks, boxNos, auto])
  const where = useKlStages(booking.dbId, states.filter((s) => s.done).length)
  const stageNo = byStage ? where?.stage_no ?? 0 : -1 // -1: the old rule, the first open step
  const p = klProgress(states, stageNo)
  const today = todayIst()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null)
  const [dateFor, setDateFor] = useState<{ key: string; day: string; plan: string } | null>(null)
  const [grid, setGrid] = useState<string | null>(null)
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set())
  const [confirmNext, setConfirmNext] = useState(false)
  const [closing, setClosing] = useState(false)
  // change 7: roll-overs show at the loading and transhipment steps, with the Roll over button there
  const rolls = useRollovers(booking.dbId)
  // Siddharth, 23 Dec (SQL 2970): the billing steps as on freight bookings: each sales invoice stands here by itself, + Others adds the rest
  const inv = useInvoiceSteps(booking.dbId, true, true)
  /** ticked by hand while its record is not here: asked for a short reason first */
  const [ask, setAsk] = useState<{ key: string; day: string; why: string; note: string } | null>(null)
  const [refused, setRefused] = useState<{ key: string; text: string } | null>(null)
  const [askPaper, setAskPaper] = useState<{ key: string; day: string } | null>(null)
  const closeAsked = useCloseAsked((s) => s.id === booking.dbId && !!booking.dbId)
  useEffect(() => {
    if (!closeAsked || !lc.ready) return
    useCloseAsked.getState().ask(null); setClosing(true)
    // Papers and money stands open while the closing card does
    setOpenGroups((o) => new Set(o).add('Papers and money'))
    setTimeout(() => document.getElementById('kl-step-lc_close')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60)
  }, [closeAsked, lc.ready])
  // the papers' step to land on: an open one of the stage the booking is in or later, else the first with a paper
  const landed = useRef<string | null>(null), ready = lc.ready && (!byStage || !!where)
  useEffect(() => {
    if (!toPapers || !papersOf || !ready || landed.current === (toStep ?? '')) return
    const t = window.setTimeout(() => {
      landed.current = toStep ?? ''
      const w = states.filter((s) => papersOf(s.step.key)), open = w.filter((s) => !s.done || hasPaperOpen?.(s.step.key))
      const s = states.find((x) => x.step.key === toStep) ?? open.find((x) => x.step.stage >= Math.max(0, stageNo)) ?? open[0] ?? w[0]
      if (!s) return
      setOpenGroups((o) => new Set(o).add(byStage ? [...KL_STAGES, 'Papers and money'][s.step.stage] : s.step.group))
      window.setTimeout(() => document.getElementById(`kl-step-${s.step.key}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 80)
    }, 500)
    return () => window.clearTimeout(t)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toPapers, toStep, ready, states])
  const invChanged = (text: string) => { setMsg({ text }); void inv.reload(); after() }

  if (!booking.dbId) return <BkCard><p className="bk-muted text-[13px]">Save the booking first.</p></BkCard>
  if (!lc.ready) return <BkCard><p className="bk-muted text-[13px]">Loading the lifecycle…</p></BkCard>

  const plansOn = !lc.plansMissing
  const planOf = (s: KlLcStep): string | null => (plansOn ? lc.plans.get(s.key) ?? null : null)
  /** RKS rule: Done ticks with the planned date once that day has come, otherwise with today. */
  const doneDay = (s: KlLcStep) => { const pl = planOf(s); return pl && pl <= today ? pl : today }
  /** What the step says is not on this booking (28 Dec): a hand tick then needs a short reason. The invoices themselves are checked by the database (SQL 4037). */
  const notHere = (key: string): string | null => key === 'lc_igm_filed' && !igmNo ? 'No IGM number is on this booking. Enter it on Shipment and this step ticks itself. Filed without the number at hand? Write why.'
    : key === 'lc_payment_received' && inv.data && !inv.data.rows.some((r) => r.side === 'sales') ? 'No sales invoice is on this booking, so no payment can have come in here. Paid another way? Write how.' : null
  const tick = async (s: KlLcStep, day: string | null, note?: string, sentElsewhere = false) => {
    if (day && day > today) { setMsg({ text: 'A date in the future cannot be saved as done. Set it as the planned date instead.', bad: true }); return }
    if (day && s.closing) { setClosing(true); return } // the closing card says what is still open and asks for a note when needed
    const why = day && note === undefined ? notHere(s.key) : null
    if (why && day) { setMsg(null); setAskPaper(null); setAsk({ key: s.key, day, why, note: '' }); setOpenGroups((o) => new Set(o).add(byStage ? [...KL_STAGES, 'Papers and money'][s.stage] : s.group)); window.setTimeout(() => document.getElementById(`kl-step-${s.key}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 80); return }
    if (day && !sentElsewhere && noPaperYet?.(s.key)) {
      setMsg(null); setAsk(null); setAskPaper({ key: s.key, day })
      const sec = states.find((x) => x.step.key === s.key)?.step.stage
      if (byStage && sec !== undefined) setOpenGroups((o) => new Set(o).add([...KL_STAGES, 'Papers and money'][sec]))
      window.setTimeout(() => document.getElementById(`kl-step-${s.key}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 80)
      return
    }
    setAskPaper(null); setAsk(null); setBusy(true); setMsg(null); setRefused(null)
    const bill = INV_KIND[s.key]
    const err = bill && inv.data ? (await supabase.rpc('kl_invoice_step_tick', { p_booking: booking.dbId, p_kind: bill, p_on: day })).error?.message ?? null : await saveTick(booking.dbId!, s.key, day, me?.name ?? null, note)
    setBusy(false)
    if (err) { setMsg({ text: err, bad: true }); setRefused({ key: s.key, text: err }); focusStepAgain(`kl-step-${s.key}`); return }
    if (bill) void inv.reload()
    setMsg({ text: day ? `${s.name}: done.` : `${s.name}: unticked.` })
    setDateFor(null)
    after()
    if (day) focusNextStep(`kl-step-${s.key}`)
  }
  const plan = async (s: KlLcStep, day: string | null) => {
    setBusy(true); setMsg(null)
    const err = await savePlan(booking.dbId!, s, day, me?.name ?? null)
    setBusy(false)
    if (err) { setMsg({ text: err, bad: true }); return }
    setMsg({ text: day ? `${s.name}: planned for ${bkDate(day)}. The bell reminds you until it is done.` : `${s.name}: planned date removed.` })
    if (dateFor?.key === s.key) setDateFor({ ...dateFor, plan: day ?? '' })
    after()
  }
  // what only an Admin can tick is not the next step of anybody else
  const next = nextOpen(states.filter((s) => s.step.group !== 'Container' && (admin || !s.step.admin)), stageNo)
  const sections = byStage
    ? [...KL_STAGES, 'Papers and money'].map((title, i) => ({ key: title, title, list: states.filter((s) => s.step.stage === i), stage: i }))
    : KL_LC_GROUPS.map((g) => ({ key: g as string, title: g === 'Container' ? 'Container (per box)' : g as string, list: states.filter((s) => s.step.group === g), stage: -1 }))
  const mayTick = (s: KlLcStep) => !s.admin || admin
  const nextDay = next ? doneDay(next.step) : today

  return (
    <Bk>
      <div className="space-y-4">
        <BkCard
          title={`${bookingTypeLabel(booking)} lifecycle`}
          tag={<span className="bk-caption bk-mono">{stepCountText(p.done, p.total, 0)}</span>}
          action={next && !booking.cancelled && !p.closed && (mayTick(next.step)
            ? <button type="button" className="bk-btn bk-btn-primary bk-btn-sm" disabled={busy || confirmNext} onClick={() => { setMsg(null); if (notHere(next.step.key)) void tick(next.step, nextDay); else setConfirmNext(true) }}
                title={`Ticks "${next.step.name}" with ${nextDay === today ? "today's date" : 'its planned date'}`}>
                <Check size={14} aria-hidden="true" /> Mark next step done
              </button>
            : <span className="bk-caption">Next is {next.step.name}: Admin only</span>)}
        >
          {papersIn && <p className="bk-muted text-[12px]">{papersIn}</p>}
          {lc.error && <p className="bk-note bk-note-danger mt-2">{lc.error}</p>}
          {confirmNext && next && (
            <div className="bk-note mt-3 flex flex-wrap items-center gap-2" role="alertdialog" aria-label="Confirm next step">
              <span className="flex-1 text-[12px]">Mark "{next.step.name}" done with {nextDay === today ? `today's date, ${bkDate(today)}` : `its planned date, ${bkDate(nextDay)}`}?</span>
              <button type="button" className="bk-btn bk-btn-primary bk-btn-sm" disabled={busy} onClick={() => { setConfirmNext(false); void tick(next.step, nextDay) }}>Yes, mark done</button>
              <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" onClick={() => setConfirmNext(false)}>Cancel</button>
            </div>
          )}
          {!boxNos.length && <p className="bk-muted mt-2 text-[12px]">Container steps open once boxes are on the booking (Container info).</p>}
          {msg && <p className={`bk-note mt-3 ${msg.bad ? 'bk-note-danger' : 'bk-note-ok'}`} role="status">{msg.text}</p>}
        </BkCard>

        {sections.map(({ key: g, title, list, stage }) => {
          if (!list.length) return null
          const gDone = list.filter((s) => s.done).length, last = byStage ? stage === KL_STAGES.length : g === KL_LC_GROUPS[KL_LC_GROUPS.length - 1], whole = gDone === list.length && !(last && looseOpen)
          // a stage further on folds too: open are the stage the booking is in, the next one, and one with the next step
          const later = stage >= 0 && stage <= 7 && (stage > stageNo + 1 || stage < stageNo) && !list.some((s) => s.step.key === next?.step.key)
          if ((whole || later) && !openGroups.has(g)) {
            return (
              <button key={g} type="button" aria-expanded={false} className="bk-card flex w-full items-center gap-3 rounded-card border border-line bg-surface px-4 py-3 text-left"
                onClick={() => setOpenGroups((o) => new Set(o).add(g))}>
                <span className={whole ? 'bk-step-done' : 'bk-step-open'}>{whole && <Check size={12} aria-hidden="true" />}</span>
                <span className="bk-section flex-1 text-[13px]">{title}</span>
                <span className="bk-caption">{gDone} of {list.length}</span>
              </button>
            )
          }
          return (
            <BkCard key={g} title={title} tag={<span className="bk-caption">{gDone} of {list.length}</span>} bodyClass="p-0"
              action={byStage && (whole || later) ? <button type="button" className="bk-link text-[13px] font-semibold" onClick={() => setOpenGroups((o) => { const n = new Set(o); n.delete(g); return n })}>Fold</button> : undefined}>
              <ol className="bk-divide">
                {list.flatMap(({ step: s, done, date, boxesDone, auto: byItself }) => {
                  const bill = INV_KIND[s.key]
                  const mine = bill && inv.data ? inv.data.rows.filter((r) => r.side === 'sales' && r.kind === bill) : []
                  const isNext = next?.step.key === s.key
                  const box = s.group === 'Container'
                  const accounts = !!MONEY[s.key] && (inv.none || (!!inv.data && !inv.data.may)) // the database lets only Accounts tick these (SQL 3321)
                  const allowed = mayTick(s) && !accounts && !booking.cancelled && !byItself // done on its own page: nothing to untick here
                  const planned = done ? null : planOf(s)
                  const late = !!planned && planned < today
                  // a planned date can be set on any open step this person may work on (box steps: anyone who sets box dates)
                  const mayPlan = plansOn && !done && !booking.cancelled && mayTick(s)
                  const openPanel = () => {
                    setMsg(null)
                    if (box) setGrid(grid === s.key ? null : s.key)
                    else setDateFor(dateFor?.key === s.key ? null : { key: s.key, day: doneDay(s), plan: planOf(s) ?? '' })
                  }
                  return [(
                    <li key={s.key} id={`kl-step-${s.key}`} className={`px-4 py-3 ${isNext ? 'bk-row-next' : ''}`}>
                      <div className="flex flex-wrap items-center gap-3">
                        {box
                          ? (done ? <span className="bk-step-done" title="Every box has its date"><Check size={12} aria-hidden="true" /></span> : <span className="bk-step-open" />)
                          : done
                            ? (allowed
                              ? <button type="button" className="bk-step-done" disabled={busy} title="Press to untick this step" aria-label={`Untick ${s.name}`} onClick={() => void tick(s, null)}><Check size={12} aria-hidden="true" /></button>
                              : <span className="bk-step-done"><Check size={12} aria-hidden="true" /></span>)
                            : allowed
                              ? <button type="button" className={`bk-step-open ${isNext ? 'bk-step-next' : ''}`} disabled={busy}
                                  title={`Tick ${s.name} as done`} aria-label={`Tick ${s.name} as done`}
                                  onClick={() => void tick(s, doneDay(s))} />
                              : <span className={`bk-step-open ${isNext ? 'bk-step-next' : ''}`} />}
                        <div className="min-w-0 flex-1">
                          <p className={`text-[13px] ${done ? 'font-medium' : 'bk-text-2'}`}>
                            {s.name}
                            {isNext && <span className="bk-chip bk-chip-arrived ml-2">Next</span>}
                          </p>
                          {bill === 'freight' && mine.map((r) => <InvoiceLine key={r.id} r={r} />)}
                          {bill === 'freight' && mine.length > 0 && !done && !mine[0].ready && <p className="bk-muted text-[11px]">Can be marked sent once it is approved.</p>}
                          {bill === 'local' && inv.data && !done && !s.why && <p className="bk-muted text-[11px]">{mine.length ? 'Done once every local invoice below is marked sent.' : 'Each local invoice made in Invoicing shows below as its own step.'}</p>}
                          {s.key === 'lc_vgm' && done && !byItself && auto && !('lc_vgm' in auto) && <p className="bk-warning text-[12px]">Ticked, but a container has no VGM weight yet. Enter it on Container info.</p>}
                          {refused?.key === s.key && !done && <p role="alert" className="bk-danger text-[12px] font-medium">{refused.text}</p>}
                          {ask?.key === s.key && !done && (
                            <div className="bk-note bk-note-warn mt-2 flex flex-wrap items-center gap-2 text-[12px]" role="group" aria-label={`Before ${s.name} is ticked`} data-testid="kl-step-ask">
                              <span className="min-w-[200px] flex-1">{ask.why}</span>
                              <input className="bk-input !h-9 w-full sm:w-64" aria-label="Reason" placeholder="Reason, to tick it by hand" value={ask.note} onChange={(e) => setAsk({ ...ask, note: e.target.value })} />
                              <button type="button" className="bk-btn bk-btn-primary bk-btn-sm" disabled={busy || ask.note.trim().length < 3} onClick={() => void tick(s, ask.day, ask.note.trim())}>Tick anyway</button>
                              <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" onClick={() => setAsk(null)}>Cancel</button>
                            </div>
                          )}
                          {accounts && !done && <p className="bk-muted text-[11px]">Accounts ticks this.</p>}
                          {box && boxNos.length > 0 && !done && <p className="bk-caption">{boxesDone} of {boxNos.length} boxes</p>}
                          {s.optional && !done && <p className="bk-caption">{s.why ?? 'Also on Bookings, BL pending. Not needed to close the booking.'}</p>}
                          {planned && planned === today && <p className="bk-warning text-[11px]">Planned for today, not ticked yet.</p>}
                          {planned && planned > today && <p className="bk-muted text-[11px]">Planned for {bkDate(planned)}. The bell reminds you every day until then, and after it until it is done.</p>}
                        </div>
                        <span className="bk-mono w-[96px] text-right max-sm:w-auto text-[12px]">
                          {date ? bkDate(date, true) : planned ? <span className={late ? 'bk-danger font-semibold' : 'bk-muted'} title={late ? `Planned for ${bkDate(planned)}, not done yet` : `Planned for ${bkDate(planned)}`}>{bkDate(planned, true)}{late ? ' late' : ''}</span> : null}
                        </span>
                        <div className="flex w-[96px] justify-end max-sm:w-auto gap-1.5">
                          {s.admin && !admin && !done && <span className="bk-caption self-center">Admin only</span>}
                          {((box && (boxNos.length > 0 || mayPlan)) || (!box && allowed && !done)) && (
                            <button type="button" className={`bk-btn bk-btn-ghost bk-btn-sm ${planned ? '' : 'bk-muted'}`}
                              title={box ? `Box dates and planned date for ${s.name}` : `Planned date or done date for ${s.name}`}
                              aria-label={box ? `Box dates for ${s.name}` : `Pick the date for ${s.name}`}
                              onClick={openPanel}>
                              <CalendarDays size={14} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                      {askPaper?.key === s.key && !done && (
                        <div className="bk-note bk-note-warn mt-2 flex flex-wrap items-center gap-2" role="group" aria-label="Arrival notice" data-testid="ask-paper">
                          <span className="flex-1 text-[12px]">No arrival notice is on this booking. Make it now, or was it sent another way?</span>
                          <button type="button" className="bk-btn bk-btn-primary bk-btn-sm" onClick={() => { setAskPaper(null); onMakePaper?.(s.key) }}>Make it now</button>
                          <button type="button" className="bk-btn bk-btn-sm" disabled={busy} onClick={() => void tick(s, askPaper.day, undefined, true)}>It was sent another way</button>
                          <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" onClick={() => setAskPaper(null)}>Cancel</button>
                        </div>
                      )}
                      {papersOf?.(s.key) && <div className="mt-2 space-y-2 md:pl-8">{papersOf(s.key)}</div>}
                      {s.closing && closing && !done && <CloseBooking bookingId={booking.dbId!} by={me?.name ?? null} onDone={(t) => { setClosing(false); setMsg({ text: t }); markClosedHere(booking.dbId); after() }} onCancel={() => setClosing(false)} />}
                      {(s.key === 'vessel_load' || s.key === 'tranship') && rolls && !rolls.missing && (() => {
                        const at: 'POL' | 'Transhipment' = s.key === 'vessel_load' ? 'POL' : 'Transhipment'
                        const mine = rolls.rows.filter((r) => r.atKind === at)
                        return (
                          <div className="mt-2 flex flex-wrap items-start gap-2 pl-8">
                            {mine.length > 0 && <div className="min-w-0 flex-1 space-y-0.5">{mine.map((r) => <RollLine key={r.id} r={r} />)}</div>}
                            {/* no roll-over once the next leg is under way: POL after Sailed, transhipment after Discharged at POD */}
                            {!states.some((x) => x.done && x.step.key === (at === 'POL' ? 'vessel_sailed' : 'discharge')) && <KlRollOverButton booking={booking} at={at} />}
                          </div>
                        )
                      })()}
                      {dateFor?.key === s.key && (
                        <div className="bk-note mt-3 space-y-2">
                          {mayPlan && (
                            <div className="flex flex-wrap items-end gap-2">
                              <label className="bk-label">Planned date<DateInput aria-label="Planned date" className="mt-1" value={dateFor.plan} onChange={(v) => setDateFor({ ...dateFor, plan: v })} /></label>
                              <button type="button" className="bk-btn bk-btn-sm" disabled={busy || !dateFor.plan || dateFor.plan === (planOf(s) ?? '')} onClick={() => void plan(s, dateFor.plan)}>Save planned date</button>
                              {planOf(s) && <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" disabled={busy} onClick={() => void plan(s, null)}>Remove planned date</button>}
                            </div>
                          )}
                          <div className="flex flex-wrap items-end gap-2">
                            <label className="bk-label">Date done<DateInput aria-label="Date done" className="mt-1" value={dateFor.day} max={today} onChange={(v) => setDateFor({ ...dateFor, day: v })} /></label>
                            <button type="button" className="bk-btn bk-btn-primary bk-btn-sm" disabled={busy || !dateFor.day} onClick={() => void tick(s, dateFor.day)}>Mark done</button>
                            <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" onClick={() => setDateFor(null)}>Cancel</button>
                          </div>
                        </div>
                      )}
                      {grid === s.key && (
                        <div className="mt-3 space-y-3">
                          {mayPlan && <PlanRow key={`${s.key}:${planOf(s) ?? ''}`} current={planOf(s)} busy={busy} onSave={(d) => void plan(s, d)} />}
                          {boxNos.length > 0 && <KlBoxDatesGrid booking={booking} allocated={allocated} onlyStep={s.key} />}
                        </div>
                      )}
                    </li>
                  ), ...(bill === 'local' && inv.data ? [...mine, ...inv.data.rows.filter((r) => r.kind === 'other')].map((r) => <InvoiceStepRow key={r.id} r={r} may={inv.data!.may} onChanged={invChanged} />) : []),
                  ...(bill === 'local' && inv.data ? [<OtherInvoice key="others" scope={{ bookingId: booking.dbId!, bookingRef: booking.bookingRef }} data={inv.data} onChanged={invChanged} />] : [])]
                })}
                {last && loose && <li className="px-4 py-3" data-testid="loose-papers"><p className="mb-2 text-[13px] font-medium">Other papers</p>{loose}</li>}
              </ol>
            </BkCard>
          )
        })}
      </div>
    </Bk>
  )
}

/** A box step's planned date (the box dates themselves stay done dates only, so the step still ticks itself from them). */
function PlanRow({ current, busy, onSave }: { current: string | null; busy: boolean; onSave: (day: string | null) => void }) {
  const [day, setDay] = useState(current ?? '')
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-btn border border-line bg-surface-2/60 p-3">
      <label className="bk-label">Planned date<DateInput aria-label="Planned date" className="mt-1" value={day} onChange={setDay} /></label>
      <button type="button" className="bk-btn bk-btn-sm" disabled={busy || !day || day === (current ?? '')} onClick={() => onSave(day)}>Save planned date</button>
      {current && <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" disabled={busy} onClick={() => onSave(null)}>Remove planned date</button>}
      <span className="bk-caption">The step ticks itself once every box has its date.</span>
    </div>
  )
}

/** Closing a booking: what still stops it (nobody can pass those), what is only open (a note passes it), then Close. Rules in the database, SQL 3564. */
function CloseBooking({ bookingId, by, onDone, onCancel }: { bookingId: string; by: string | null; onDone: (text: string) => void; onCancel: () => void }) {
  const [st, setSt] = useState<{ blockers: string[]; waits: string[] } | null>(null)
  const [note, setNote] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => { let live = true; void supabase.rpc('kl_close_state', { p_booking: bookingId }).then(({ data, error }) => { if (!live) return; if (error) setErr(error.message); else setSt(data as { blockers: string[]; waits: string[] }) }); return () => { live = false } }, [bookingId])
  const close = async () => {
    if (st?.waits.length && note.trim().length < 3) { setErr('Write a note first: something is still open.'); return }
    setBusy(true); setErr('')
    const e = await saveTick(bookingId, 'lc_close', todayIst(), by, note)
    setBusy(false)
    if (e) setErr(e); else onDone('Booking closed. Its containers are free for the next booking.')
  }
  return (
    <form className="bk-note mt-3 space-y-2" aria-label="Close this booking" data-testid="kl-close" onSubmit={(e) => { e.preventDefault(); void close() }} onKeyDown={(e) => { if (e.key === 'Escape') onCancel() }}>
      {!st && !err && <p className="text-[13px]">Checking what is still open…</p>}
      {st && (st.blockers.length > 0
        ? <><p className="text-[13px] font-semibold">This booking cannot close yet</p><ul className="list-disc space-y-0.5 pl-4 text-[13px]">{st.blockers.map((x) => <li key={x}>{x}</li>)}</ul>
          {/* an invoice nobody made is no blocker, so it is named here and not only once nothing stops the close */}
          {st.waits.length > 0 && <div data-testid="close-also-open"><p className="text-[13px] font-semibold">Also still open, needs a note to close without</p><ul className="list-disc space-y-0.5 pl-4 text-[13px]">{st.waits.map((x) => <li key={x}>{x}</li>)}</ul></div>}</>
        : st.waits.length > 0 ? <><p className="text-[13px] font-semibold">Still open</p><ul className="list-disc space-y-0.5 pl-4 text-[13px]">{st.waits.map((x) => <li key={x}>{x}</li>)}</ul>
          <label className="bk-label block">Note, to close it anyway<input autoFocus className="bk-input mt-1 !h-10" value={note} onChange={(e) => setNote(e.target.value)} /></label></>
          : <p className="text-[13px]">Every container is back, everything is paid and settled.</p>)}
      {err && <p role="alert" className="text-[13px] font-medium bk-danger">{err}</p>}
      <div className="flex flex-wrap gap-2">{st && !st.blockers.length && <button type="submit" className="bk-btn bk-btn-primary bk-btn-sm" disabled={busy}>{busy ? 'Closing…' : 'Close the booking'}</button>}
        <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" onClick={onCancel}>{st?.blockers.length ? 'Close this note' : 'Cancel'}</button></div>
    </form>
  )
}
