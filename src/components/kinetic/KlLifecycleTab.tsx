import { useFull } from '../ui/useTouches'
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode, useRef } from 'react'
import { CheckCircle2, FileText } from 'lucide-react'
import type { Booking } from '../../lib/types'
import { supabase } from '../../lib/supabaseClient'
import { useDataStore } from '../../store/useDataStore'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { fmtDate } from '../../lib/dates'
import { loadSent, newestSent } from '../../lib/klPortalDocs'
import { useKlBookingGate } from '../../lib/kycBlock'
import { KycBlockedLine } from '../kyc/KycBlock'
import { Button } from '../ui/Button'
import { Bk, BkCard, Chip, bkDate, todayIst } from '../rks-booking/ui'
import { DocumentRow } from '../booking/DocumentsTab'
import { DocumentCentre } from '../booking/DocumentCentre'
import { MsdsSlot } from '../booking/MsdsSlot'
import { BlRow, klDocItems, lookAtPaper, type KlDocItem } from './KlDocChecklist'
import { CertChargeLine } from '../invoicing/CertChargeLine'
import { KlReleaseGate } from './KlReleaseGate'
import { KlLifecycleView, useKlLc } from './KlLifecycle'
import { NvFreightCert } from './NvFreightCert'
import { useFeature } from '../../lib/features'
import { klBoxNos, klStepStates, saveTick, useStepsFor } from './klLifecycleSteps'
import { useLcVersion } from './klLcVersion'
import { documentOrder, placePapers, type MakeType, type StepPaper } from './klStepPapers'
import { useKlGlance } from './useKlGlance'
import { useKlBookingFacts } from './useKlBookingFacts'

const DocumentMakerTab = lazy(() => import('../booking/DocumentMakerTab').then((m) => ({ default: m.DocumentMakerTab })))
type Made = { doc_type: string; version: number; generated_at: string }

/**
 * The Documents tab and the Lifecycle tab of a Kinetic NVOCC booking (two tabs again since 30 Dec, Siddharth). Documents: every paper of the booking to make, upload and
 * open, the House BL first, each with its step of the Lifecycle and the button that ticks it; then what still holds the House BL and the DO, and all files. Lifecycle: the stages, and under a
 * step how its paper stands, with a way to it. One component, so the two can never say something different.
 */
export function KlLifecycleTab({ view, booking, allocated, toStep, go }: { view: 'documents' | 'lifecycle'; booking: Booking; allocated: string[]; /** the step or paper the link is about (?step=) */ toStep?: string | null; /** to the other tab, at this step */ go: (tab: 'documents' | 'lifecycle', step?: string) => void }) {
  const isDocs = view === 'documents'
  const facts = useKlBookingFacts(booking, true)
  const { documents, uploadDocumentFile, getDocumentUrl, fetchDocuments } = useDataStore()
  const me = useCurrentUser(), viewAs = useAuthStore((s) => s.viewAsRole), role = String(viewAs ?? me?.role ?? '')
  const canWrite = ['admin', 'ops', 'staff'].includes(role) // as in the document maker
  const kyc = useKlBookingGate(booking.dbId)
  const bump = useLcVersion((s) => s.bump)
  const steps = useStepsFor(booking)
  const [open, setOpen] = useState<MakeType | null>(null), [made, setMade] = useState<Made[]>([]), [again, setAgain] = useState(0), [files, setFiles] = useState(false), [err, setErr] = useState('')
  useEffect(() => { if (booking.dbId) void fetchDocuments(booking.id) }, [booking.id, booking.dbId, fetchDocuments])
  useEffect(() => {
    if (!booking.dbId) return
    let live = true
    void supabase.from('document_versions').select('doc_type, version, generated_at').eq('booking_id', booking.dbId).order('version', { ascending: false }).then(({ data }) => { if (live) setMade((data as Made[] | null) ?? []) })
    return () => { live = false }
  }, [booking.dbId, again])

  // an arrival notice given to the customer in the portal counts as sent too
  const [canSent, setCanSent] = useState(false)
  useEffect(() => {
    if (!booking.dbId || booking.direction !== 'Import') return
    let live = true
    void loadSent(booking.dbId).then((rows) => { if (live && rows) setCanSent(!!newestSent(rows, 'CAN')) }, () => undefined)
    return () => { live = false }
  }, [booking.dbId, booking.direction, again])

  const certOn = useFeature('nv_freight_certificate') // the list is drawn again once the switches are read
  const items = useMemo(() => klDocItems(booking, facts), [booking, facts, certOn]) // eslint-disable-line react-hooks/exhaustive-deps
  const placed = useMemo(() => placePapers(booking.direction, steps.map((s) => s.key), items.map((i) => i.key)), [booking.direction, steps, items])
  const docs = documents.filter((d) => d.bookingId === booking.id)
  // where each step stands, as the Lifecycle itself works it out
  const lc = useKlLc(booking.dbId), auto = useKlGlance(booking.dbId, isDocs)?.auto, [ticking, setTicking] = useState<string | null>(null)
  const states = useMemo(() => klStepStates(steps, lc.ticks, lc.marks, klBoxNos(booking, allocated), auto), [steps, lc.ticks, lc.marks, booking, allocated, auto])
  const itemOf = (p: StepPaper) => items.find((i) => i.key === p.item)
  const isIn = (i: KlDocItem) => !!i.auto || (!!i.docType && docs.some((d) => d.docType === i.docType))
  const needed = items.filter((i) => !i.optional)

  /** the paper is there: its step is done where that proves it, with today's date; a date already on it stays */
  const proves = useCallback(async (p: StepPaper, how: 'made' | 'uploaded') => {
    setAgain((n) => n + 1)
    if (booking.dbId && p.step && (p.ticks === how || p.ticks === 'both') && !booking.cancelled) {
      const { data } = await supabase.from('booking_milestones').select('completed_at').eq('booking_id', booking.dbId).eq('key', p.step).maybeSingle()
      if (!(data as { completed_at: string | null } | null)?.completed_at) { const e = await saveTick(booking.dbId, p.step, todayIst(), me?.name ?? null); setErr(e ? `The paper is saved, but its step was not ticked: ${e}` : '') }
    }
    if (booking.dbId) bump(booking.dbId)
    facts.reload()
  }, [booking.dbId, booking.cancelled, me?.name, bump, facts])

  const tickNow = async (step: string) => {
    if (!booking.dbId) return
    setTicking(step); setErr('')
    const e = await saveTick(booking.dbId, step, todayIst(), me?.name ?? null)
    setTicking(null); setErr(e ?? '')
    if (!e) { bump(booking.dbId); facts.reload() }
  }
  const there = (p: StepPaper) => { const i = itemOf(p); return !!(p.make && made.some((m) => m.doc_type === p.make)) || (i?.key === 'freight_cert' && made.some((m) => m.doc_type === 'freight_cert')) || (!!i && isIn(i)) }
  /** On Documents, under a paper: its steps on the Lifecycle, and the button that ticks the step once the paper is there. */
  const stepLine = (p: StepPaper): ReactNode => {
    const at = [p.step, ...(p.also ?? [])].map((k) => states.find((s) => s.step.key === k)).filter((s) => !!s)
    if (!at.length || !lc.ready) return null
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 pt-1.5 text-[12px] text-text-muted" data-testid={`step-of-${p.item ?? p.make}`}>
        <span>Lifecycle:</span>
        {at.map((s) => (
          <button key={s.step.key} type="button" title="Open this step on the Lifecycle" onClick={() => go('lifecycle', s.step.key)} className="inline-flex min-h-6 items-center gap-1 text-left hover:underline max-md:min-h-10">
            {s.done ? <CheckCircle2 size={13} aria-hidden="true" className="shrink-0 text-primary" /> : <span aria-hidden="true" className="inline-block h-[11px] w-[11px] shrink-0 rounded-full border border-current" />}
            <span>{s.step.name}{s.done ? `, done${s.date ? ` ${bkDate(s.date)}` : ''}` : ', not done yet'}</span>
          </button>
        ))}
        {p.item === 'freight_cert' && <CertChargeLine bookingId={booking.dbId} again={made} />}
        {p.tick && there(p) && !at[0].done && canWrite && !booking.cancelled && <Button size="sm" variant="secondary" className="max-md:min-h-[40px]" disabled={ticking !== null} onClick={() => void tickNow(p.step)}>{ticking === p.step ? 'Saving…' : p.tick}</Button>}
      </div>
    )
  }
  /** On the Lifecycle, under a step: how its paper stands, and the way to it. */
  const standing = (p: StepPaper): ReactNode => {
    const it = itemOf(p), v = made.find((m) => m.doc_type === (p.make ?? it?.key)), up = it?.docType ? docs.filter((d) => d.docType === it.docType).length : 0
    const bls = it?.key === 'hbl' ? facts.bls.filter((b) => b.role === 'House' && b.status !== 'Cancelled') : []
    const how = [bls.map((b) => `${b.blNumber ?? 'Without a number'} (${b.status})`).join(', '), v && `made, version ${v.version}, ${fmtDate(v.generated_at)}`, up > 0 && `${up} file${up === 1 ? '' : 's'} uploaded`, !bls.length && !v && !up && it?.auto && it.auto].filter(Boolean).join('; ')
    return (
      <div key={p.item ?? p.make} data-testid={`paper-${p.item ?? p.make}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-btn border border-line bg-surface-2/40 px-3 py-1.5 text-[12px]">
        <FileText size={14} aria-hidden="true" className="shrink-0 text-text-muted" />
        <p className="min-w-0 flex-1 text-text-muted"><span className="font-medium text-text">{p.label || it?.label}</span>: {how || 'not in yet'}</p>
        <button type="button" className="min-h-6 font-semibold text-link underline-offset-2 hover:underline max-md:min-h-10" onClick={() => go('documents', p.step)}>Open in Documents</button>
      </div>
    )
  }

  const paper = (p: StepPaper): ReactNode => {
    const it = itemOf(p), v = p.make && made.find((m) => m.doc_type === p.make)
    const mk = p.make && <Button size="sm" variant={v ? 'ghost' : 'secondary'} className="max-md:min-h-[40px]" aria-expanded={open === p.make} onClick={() => setOpen(open === p.make ? null : p.make!)}>{open === p.make ? 'Close' : v ? 'Open' : canWrite ? 'Make' : 'Open'}</Button>
    const madeLine = v ? `Made, version ${v.version}, ${fmtDate(v.generated_at)}` : null
    let row: ReactNode
    if (it?.key === 'hbl') row = <BlRow slim booking={booking} facts={facts} hint={it.hint} />
    else if (it?.key === 'freight_cert') row = <NvFreightCert slim booking={booking} canMake={canWrite && !kyc?.blocked} why={kyc?.blocked ? 'Blocked: this customer’s KYC is not complete' : undefined} onMade={() => void proves(p, 'made')} />
    else if (it?.key === 'msds') row = <MsdsSlot bookingDbId={booking.dbId} onChanged={facts.reload} missingText="Not attached yet. Reminders go out until it is; the CRO is not held back." />
    else if (it?.docType) row = (
      <DocumentRow index={0} slim made={!!v} docType={it.docType} label={p.label || it.label} trigger={madeLine ?? `${it.hint}${it.optional ? ' (only if needed)' : ''}`} actions={mk}
        files={docs.filter((d) => d.docType === it.docType)} status={it.auto || undefined} canUpload={!!booking.dbId}
        onUpload={async (file) => { const r = await uploadDocumentFile(booking.id, it.docType!, me?.name ?? 'Ops', file); if (r.error) return r; void proves(p, 'uploaded'); return { ...r, note: await lookAtPaper(file, it.docType!, booking, facts) } }} onView={getDocumentUrl} />
    )
    else row = (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-btn border border-line bg-surface-2/40 px-3 py-2">
        <FileText size={15} aria-hidden="true" className="shrink-0 text-text-muted" />
        <div className="min-w-0 flex-1 max-md:basis-[55%]"><p className="text-[13px] font-medium text-text">{p.label || it?.label}</p><p className="text-[12px] text-text-muted">{[it?.auto, madeLine].filter(Boolean).join(', ') || it?.hint || 'Not made yet'}</p></div>
        {mk}
      </div>
    )
    return (
      <div key={p.item ?? p.make} data-testid={`paper-${p.item ?? p.make}`} data-step={p.step || undefined} className={toStep && [p.step, ...(p.also ?? [])].includes(toStep) ? 'rounded-btn ring-2 ring-primary/40 ring-offset-4 ring-offset-surface' : undefined}>
        {row}
        {stepLine(p)}
        {p.make && open === p.make && (
          <Suspense fallback={<p className="p-3 text-[13px] text-text-muted">Opening the document…</p>}>
            <div className="mt-2"><DocumentMakerTab booking={booking} only={p.make} onClose={() => setOpen(null)} onMade={() => void proves(p, 'made')} /></div>
          </Suspense>
        )}
      </div>
    )
  }

  // a link to one paper (?step=): brought into sight once the list stands
  const ready = isDocs && facts.loaded && lc.ready
  useEffect(() => {
    if (!ready || !toStep) return
    const t = window.setTimeout(() => document.querySelector('[data-testid="kl-documents"] .ring-2')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 300)
    return () => window.clearTimeout(t)
  }, [ready, toStep])

  const card = useRef<HTMLDivElement>(null)
  useFull(card, ready ? { done: needed.filter(isIn).length, of: needed.length } : null, 'Every paper is in', booking.dbId)
  if (!booking.dbId) return isDocs ? <Bk><BkCard><p className="bk-muted text-[13px]">Save the booking first.</p></BkCard></Bk> : <KlLifecycleView booking={booking} allocated={allocated} />
  const inNow = needed.filter(isIn).length, count = `${inNow} of ${needed.length} papers in`
  if (!isDocs) return (
    <div className="space-y-4">
      <KlLifecycleView booking={booking} allocated={allocated} papersIn={count} toPapers={!!toStep} toStep={toStep}
        papersOf={(key) => placed.at.has(key) ? placed.at.get(key)!.map(standing) : null} hasPaperOpen={(key) => (placed.at.get(key) ?? []).some((p) => { const i = itemOf(p); return !!i && !i.optional && !isIn(i) })}
        noPaperYet={(key) => key === 'lc_can_sent' && !canSent && !made.some((m) => m.doc_type === 'can') && !docs.some((d) => d.docType === 'CAN')}
        onMakePaper={() => go('documents', 'lc_can_sent')} />
    </div>
  )
  const { made: here, uploads } = documentOrder(booking.direction, placed)
  return (
    <div className="space-y-4" data-testid="kl-documents">
      {kyc?.blocked && <KycBlockedLine partyId={kyc.partyId} partyName={kyc.partyName} status={kyc.status} missing={kyc.missing} what="New BLs, issuing a BL and generated documents on this booking are" />}
      {err && <p role="alert" className="text-[13px] font-medium text-danger">{err}</p>}
      <Bk>
        <div className="space-y-4">
          <div ref={card} className="rounded-card"><BkCard title="Documents made here" tag={<Chip kind={inNow === needed.length ? 'delivered' : 'outline'}>{count}</Chip>}><div className="space-y-3">{here.map(paper)}</div></BkCard></div>
          <BkCard title="From the customer and others"><div className="space-y-3">{uploads.map(paper)}</div></BkCard>
          <KlReleaseGate bookingId={booking.dbId} bookingRef={booking.id} folds />
          <section className="bk-card rounded-card border border-line bg-surface" data-testid="all-files">
            <button type="button" className="flex w-full items-center gap-3 px-4 py-3 text-left" aria-expanded={files} onClick={() => setFiles((x) => !x)}>
              <span className="bk-section flex-1 text-[13px]">All files</span><span className="bk-link text-[13px] font-semibold">{files ? 'Fold' : 'Show'}</span>
            </button>
            {files && <div className="border-t border-line p-4"><DocumentCentre key={again} bookingDbId={booking.dbId} /></div>}
          </section>
        </div>
      </Bk>
    </div>
  )
}
