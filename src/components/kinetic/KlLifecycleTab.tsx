import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { FileText } from 'lucide-react'
import type { Booking } from '../../lib/types'
import { supabase } from '../../lib/supabaseClient'
import { useDataStore } from '../../store/useDataStore'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { fmtDate } from '../../lib/dates'
import { loadSent, newestSent } from '../../lib/klPortalDocs'
import { useKlBookingGate } from '../../lib/kycBlock'
import { KycBlockedLine } from '../kyc/KycBlock'
import { Button } from '../ui/Button'
import { Bk, todayIst } from '../rks-booking/ui'
import { DocumentRow } from '../booking/DocumentsTab'
import { DocumentCentre } from '../booking/DocumentCentre'
import { MsdsSlot } from '../booking/MsdsSlot'
import { BlRow, klDocItems, lookAtPaper, type KlDocItem } from './KlDocChecklist'
import { KlReleaseGate } from './KlReleaseGate'
import { KlLifecycleView } from './KlLifecycle'
import { NvFreightCert } from './NvFreightCert'
import { useFeature } from '../../lib/features'
import { saveTick, useStepsFor } from './klLifecycleSteps'
import { useLcVersion } from './klLcVersion'
import { placePapers, type MakeType, type StepPaper } from './klStepPapers'
import { useKlBookingFacts } from './useKlBookingFacts'

const DocumentMakerTab = lazy(() => import('../booking/DocumentMakerTab').then((m) => ({ default: m.DocumentMakerTab })))
type Made = { doc_type: string; version: number; generated_at: string }

/**
 * The Lifecycle tab of a Kinetic NVOCC booking since 28 Dec (Siddharth): the old Documents and Lifecycle tabs in one. On top what still holds the House BL and the DO; then
 * the stages, with every paper on its own step, made, uploaded and opened there; under them all files of the booking. Freight bookings and RKS keep their own tabs.
 */
export function KlLifecycleTab({ booking, allocated, toPapers, toStep }: { booking: Booking; allocated: string[]; /** opened by a link to the old Documents tab */ toPapers?: boolean; /** the step whose paper the link is about (?step=) */ toStep?: string | null }) {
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

  const paper = (p: StepPaper): ReactNode => {
    const it = itemOf(p), v = p.make && made.find((m) => m.doc_type === p.make)
    const mk = p.make && <Button size="sm" variant={v ? 'ghost' : 'secondary'} className="max-md:min-h-[40px]" aria-expanded={open === p.make} onClick={() => setOpen(open === p.make ? null : p.make!)}>{open === p.make ? 'Close' : v ? 'Open' : canWrite ? 'Make' : 'Open'}</Button>
    const madeLine = v ? `Made, version ${v.version}, ${fmtDate(v.generated_at)}` : null
    let row: ReactNode
    if (it?.key === 'hbl') row = <BlRow slim booking={booking} facts={facts} hint={it.hint} />
    else if (it?.key === 'freight_cert') row = <NvFreightCert slim booking={booking} canMake={canWrite && !kyc?.blocked} why={kyc?.blocked ? 'Blocked: this customer’s KYC is not complete' : undefined} onMade={() => setAgain((n) => n + 1)} />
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
      <div key={p.item ?? p.make} data-testid={`paper-${p.item ?? p.make}`}>
        {row}
        {p.make && open === p.make && (
          <Suspense fallback={<p className="p-3 text-[13px] text-text-muted">Opening the document…</p>}>
            <div className="mt-2"><DocumentMakerTab booking={booking} only={p.make} onClose={() => setOpen(null)} onMade={() => void proves(p, 'made')} /></div>
          </Suspense>
        )}
      </div>
    )
  }

  if (!booking.dbId) return <KlLifecycleView booking={booking} allocated={allocated} />
  const inNow = needed.filter(isIn).length
  return (
    <div className="space-y-4">
      <KlReleaseGate bookingId={booking.dbId} bookingRef={booking.id} folds />
      {kyc?.blocked && <KycBlockedLine partyId={kyc.partyId} partyName={kyc.partyName} status={kyc.status} missing={kyc.missing} what="New BLs, issuing a BL and generated documents on this booking are" />}
      {err && <p role="alert" className="text-[13px] font-medium text-danger">{err}</p>}
      <KlLifecycleView booking={booking} allocated={allocated} papersIn={`${inNow} of ${needed.length} papers in`} toPapers={toPapers} toStep={toStep}
        papersOf={(key) => placed.at.has(key) ? placed.at.get(key)!.map(paper) : null} hasPaperOpen={(key) => (placed.at.get(key) ?? []).some((p) => { const i = itemOf(p); return !!i && !i.optional && !isIn(i) })}
        noPaperYet={(key) => key === 'lc_can_sent' && !canSent && !made.some((m) => m.doc_type === 'can') && !docs.some((d) => d.docType === 'CAN')}
        onMakePaper={() => { setOpen('can'); window.setTimeout(() => document.querySelector('[data-testid="paper-can"]')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 80) }}
        loose={<div className="space-y-2">{placed.loose.map(paper)}</div>}
        looseOpen={placed.loose.some((p) => { const i = itemOf(p); return !!i && !i.optional && !isIn(i) })} />
      <Bk>
        <section className="bk-card rounded-card border border-line bg-surface" data-testid="all-files">
          <button type="button" className="flex w-full items-center gap-3 px-4 py-3 text-left" aria-expanded={files} onClick={() => setFiles((x) => !x)}>
            <span className="bk-section flex-1 text-[13px]">All files</span><span className="bk-link text-[13px] font-semibold">{files ? 'Fold' : 'Show'}</span>
          </button>
          {files && <div className="border-t border-line p-4"><DocumentCentre key={again} bookingDbId={booking.dbId} /></div>}
        </section>
      </Bk>
    </div>
  )
}
