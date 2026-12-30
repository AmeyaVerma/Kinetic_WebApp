import { featureOn } from '../../lib/features'
import { useEffect, useMemo, useState } from 'react'
import { FileText } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import type { Booking, DocType } from '../../lib/types'
import { useDataStore } from '../../store/useDataStore'
import { useCurrentUser } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import { blockReason, useKlBookingGate } from '../../lib/kycBlock'
import { Button } from '../ui/Button'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { BkCard, Chip } from '../rks-booking/ui'
import { DocumentRow } from '../booking/DocumentsTab'
import { MsdsSlot } from '../booking/MsdsSlot'
import type { KlBookingFacts } from './useKlBookingFacts'
import { ddmmyyyy } from './klBookingRules'
import { AddBl, asksFirst } from './bl/AddBl'

export interface KlDocItem {
  key: string
  label: string
  /** The document type an upload is filed under (none for the ones the system makes) */
  docType: DocType | null
  hint: string
  optional?: boolean
  /** Done without an upload: the system made it, with the line saying so */
  auto?: string | null
}

/**
 * The documents a Kinetic NVOCC booking needs, one list per direction (audit row 013). Import-only papers (CAN, DO,
 * off loading letter) never show on an export, and the other way round. The CRO, HBL and onboard date count as done
 * when the system has them; the rest are uploads. MSDS replaces the non-haz declaration on hazardous cargo.
 */
export function klDocItems(booking: Booking, facts: KlBookingFacts): KlDocItem[] {
  const haz = booking.hazmatStatus === 'Haz'
  const croAuto = facts.cro && facts.croState !== 'Void' ? `${facts.cro.croNo ?? 'CRO'}${facts.croState === 'Expired' ? ' (expired)' : ''}` : null
  const hblAuto = facts.bls.some((b) => b.role === 'House' && b.status !== 'Cancelled') ? 'Made' : null
  const sob = booking.shippedOnBoard ? `On board ${ddmmyyyy(booking.shippedOnBoard)}` : null
  // D17: declared on the containers, or ticked on the Lifecycle: done, as the missing papers list in the database says too
  const live = facts.boxes.filter((b) => !b.releasedAt), ticked = (k: string) => facts.made.ticked.includes(k)
  const noVgm = live.filter((b) => !((b.vgmKg ?? 0) > 0)).length
  // a tick without the weights is not the VGM: the containers without one are named, as the closing card and the Lifecycle do
  const vgm = live.length > 0 && !noVgm ? 'Declared' : null, vgmHint = ticked('lc_vgm') && noVgm ? `Ticked, but ${noVgm} container${noVgm === 1 ? ' has' : 's have'} no weight yet` : 'Declared before the cut-off'
  const deliveryOrder = facts.made.doNo ? `${facts.made.doNo} issued` : ticked('lc_do_released') ? 'Ticked on the Lifecycle' : null
  const cargo: KlDocItem[] = [
    { key: 'ci', label: 'Commercial invoice and packing list', docType: 'Commercial Invoice + Packing List', hint: 'From the shipper, for customs' },
    haz
      ? { key: 'msds', label: 'MSDS', docType: null, hint: 'Hazardous cargo: attach the safety data sheet', auto: facts.msdsPath ? 'Attached' : null }
      : { key: 'nonhaz', label: 'Non-haz declaration', docType: 'Non-Haz Declaration', hint: 'From the shipper, declaring the cargo safe' },
  ]
  if (booking.direction === 'Import') {
    return [
      { key: 'hbl', label: 'House BL', docType: null, hint: 'Made here, on its own screen', auto: hblAuto },
      { key: 'can', label: 'Cargo arrival notice', docType: 'CAN', hint: 'Sent to the consignee when the vessel arrives', auto: ticked('lc_can_sent') ? 'Ticked on the Lifecycle' : null },
      ...(featureOn('nv_freight_certificate') ? [{ key: 'freight_cert', label: 'Freight certificate', docType: null, hint: 'Made here, with the freight from the Sell', optional: true }] : []),
      { key: 'do', label: 'Delivery order', docType: 'DO', hint: 'Issued after the tax invoice is paid', auto: deliveryOrder },
      { key: 'offloading', label: 'Off loading letter', docType: 'Offloading Letter', hint: 'Only when the depot asks for one', optional: true },
      ...cargo,
    ]
  }
  return [
    { key: 'cro', label: 'CRO', docType: null, hint: 'Issued on Container info', auto: croAuto },
    { key: 'vgm', label: 'VGM', docType: 'VGM', hint: vgmHint, auto: vgm },
    { key: 'clp', label: 'Container load plan', docType: 'CLP', hint: 'At gate-in' },
    // a cross trade does not touch India, so there is no Indian shipping bill
    ...(booking.crossTrade ? [] : [{ key: 'sb', label: 'Shipping bill', docType: 'Shipping Bill' as DocType, hint: 'Filed with customs before sailing' }]),
    { key: 'hbl', label: 'House BL', docType: null, hint: 'Made here, on its own screen', auto: hblAuto },
    { key: 'sob', label: 'Onboard confirmation', docType: 'SOB', hint: 'When the vessel sails', auto: sob },
    ...cargo,
    { key: 'coo', label: 'Certificate of origin', docType: 'Certificate of Origin', hint: 'Only where the buyer needs one', optional: true },
  ]
}

/** How many of the needed documents are in, for the tab label (Documents n/m). */
export function useKlDocCount(booking: Booking, facts: KlBookingFacts, enabled: boolean): { done: number; total: number } {
  const { documents, fetchDocuments } = useDataStore()
  useEffect(() => { if (enabled) void fetchDocuments(booking.id) }, [enabled, booking.id, fetchDocuments])
  return useMemo(() => {
    const docs = documents.filter((d) => d.bookingId === booking.id)
    const items = klDocItems(booking, facts).filter((i) => !i.optional)
    const done = items.filter((i) => !!i.auto || (i.docType && docs.some((d) => d.docType === i.docType))).length
    return { done, total: items.length }
  }, [documents, booking, facts])
}

/** What is odd about a paper just filed here, read from its own text; null for a scan, or when nothing is odd. It is in either way. */
export async function lookAtPaper(file: File, docType: string, booking: Booking, facts: KlBookingFacts): Promise<string | null> {
  try {
    const [{ linesOfFile }, { nvPaperNote }] = await Promise.all([import('../../lib/lineInvoiceRead'), import('../../lib/paperLook')])
    const lines = /pdf$/i.test(file.type || file.name) ? await linesOfFile(file, file.name, false) : null
    return lines ? nvPaperNote(file.name, lines, docType, { ref: booking.bookingRef, boxes: facts.boxes.map((b) => b.containerNo) }) : null
  } catch { return null }
}

export function KlDocChecklist({ booking, facts }: { booking: Booking; facts: KlBookingFacts }) {
  const { documents, uploadDocumentFile, getDocumentUrl, fetchDocuments } = useDataStore()
  // D17: nothing read the booking's files here, so every paper that was uploaded stood as Pending
  useEffect(() => { if (booking.dbId) void fetchDocuments(booking.id) }, [booking.id, booking.dbId, fetchDocuments])
  const me = useCurrentUser()
  const docs = documents.filter((d) => d.bookingId === booking.id)
  const items = klDocItems(booking, facts)
  const needed = items.filter((i) => !i.optional)
  const done = needed.filter((i) => !!i.auto || (i.docType && docs.some((d) => d.docType === i.docType))).length
  return (
    <BkCard title="Documents" tag={<Chip kind={done === needed.length ? 'delivered' : 'outline'}>{done} of {needed.length}</Chip>}>
      {!booking.dbId && <p className="bk-note mb-3">This booking is not saved yet, so files cannot be attached.</p>}
      {/* on a phone the buttons of a row go under its name instead of squeezing it to a letter a line */}
      <div className="space-y-2 max-md:[&>div>.flex]:flex-wrap max-md:[&>div>.flex>.flex-1]:basis-[55%]">
        {items.map((it, i) => {
          if (it.key === 'msds') {
            return (
              <div key={it.key}>
                <MsdsSlot bookingDbId={booking.dbId} onChanged={facts.reload}
                  missingText="Not attached yet. Reminders go out until it is; the CRO is not held back." />
              </div>
            )
          }
          if (it.key === 'hbl') return <BlRow key={it.key} n={i + 1} booking={booking} facts={facts} hint={it.hint} />
          if (!it.docType) {
            return (
              <div key={it.key} className="flex items-center gap-3 rounded-btn border border-border bg-surface px-4 py-2.5">
                <span className="w-6 text-[11px] text-text-muted">{String(i + 1).padStart(2, '0')}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium text-text">{it.label}</p>
                  <p className="truncate text-[11px] text-text-muted">{it.hint}</p>
                </div>
                {it.auto ? <Chip kind="delivered">{it.auto}</Chip> : <Chip kind="outline">Not yet</Chip>}
              </div>
            )
          }
          return (
            <DocumentRow key={it.key} index={i} docType={it.docType} label={it.label} trigger={`${it.hint}${it.optional ? ' (only if needed)' : ''}`}
              files={docs.filter((d) => d.docType === it.docType)} status={it.auto || undefined} canUpload={!!booking.dbId}
              onUpload={async (file) => { const r = await uploadDocumentFile(booking.id, it.docType!, me?.name ?? 'Ops', file); return r.error ? r : { ...r, note: await lookAtPaper(file, it.docType!, booking, facts) } }}
              onView={getDocumentUrl} />
          )
        })}
      </div>
    </BkCard>
  )
}

/** The booking's BLs, each once: its number, where it stands, and one Open button to its own screen. The first made on top, a Master BL last. */
export function BlRow({ n = 0, slim, booking, facts, hint }: { n?: number; /** on a step of the Lifecycle */ slim?: boolean; booking: Booking; facts: KlBookingFacts; hint: string }) {
  const nav = useNavigate(), me = useCurrentUser(), access = useAccess(), admin = useIsAdminView()
  const canWrite = admin || access.can('kb.documents.use')
  const gate = useKlBookingGate(booking.dbId)
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [asking, setAsking] = useState(false)
  const bls = facts.bls.filter((b) => b.status !== 'Cancelled').sort((a, b) => a.role.localeCompare(b.role) || (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || (a.blNumber ?? '').localeCompare(b.blNumber ?? ''))
  const at = `/nvocc/${encodeURIComponent(booking.id)}/bl`, houses = bls.filter((b) => b.role === 'House').map((b) => ({ no: b.blNumber, status: b.status }))
  const add = async () => {
    if (asksFirst(booking, houses)) { setAsking(true); return }
    setBusy(true); setErr('')
    const { addKlBl } = await import('./bl/useKlBl')
    const r = await addKlBl(booking, 'House', me?.name ?? null, { seen: 0 })
    setBusy(false)
    if ('error' in r) setErr(r.error); else nav(`${at}/${r.id}`)
  }
  return (
    <div className={slim ? 'rounded-btn border border-line bg-surface-2/40 px-3 py-2' : 'rounded-btn border border-border bg-surface px-4 py-2.5'} data-testid="kl-hbl-list">
      <div className="flex flex-wrap items-center gap-3">
        {slim ? <FileText size={15} aria-hidden="true" className="shrink-0 text-text-muted" /> : <span className="w-6 text-[12px] text-text-muted">{String(n).padStart(2, '0')}</span>}
        <div className="min-w-0 flex-1"><p className="text-[13px] font-medium text-text">Bill of Lading</p><p className="text-[12px] text-text-muted">{hint}</p></div>
        {canWrite && booking.dbId && <Button size="sm" variant={bls.length ? 'secondary' : 'primary'} className="max-md:min-h-[40px]" disabled={busy || !!gate?.blocked} why={gate?.blocked ? `Blocked: ${blockReason(gate)}` : undefined} onClick={() => void add()}>{busy ? 'One moment…' : bls.length ? '+ BL' : 'Make the BL'}</Button>}
        {!bls.length && !canWrite && <Chip kind="outline">Not yet</Chip>}
      </div>
      {bls.length > 0 && <ul className="mt-2 divide-y divide-border border-t border-border md:ml-9">
        {bls.map((b) => (
          <li key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
            <span className="min-w-0 flex-1 break-all font-mono text-[13px] font-semibold text-text max-md:basis-full">{b.blNumber ?? 'Without a number'}{b.role === 'Master' && <span className="ml-2 font-sans font-normal text-text-muted">Master</span>}</span>
            <Chip kind={b.status === 'Draft' ? 'customs' : 'delivered'}>{b.status}</Chip>
            <Link to={`${at}/${b.id}`} aria-label={`Open BL ${b.blNumber ?? ''}`} className="inline-flex items-center rounded-btn border border-border bg-surface px-3 py-1.5 text-[13px] font-medium text-text hover:bg-surface-head max-md:min-h-[40px]">Open</Link>
          </li>
        ))}
      </ul>}
      {err && <p role="alert" className="mt-2 text-[13px] text-danger md:ml-9">{err}</p>}
      {asking && <AddBl booking={booking} role="House" houses={houses} onClose={() => setAsking(false)} onAdded={(id) => nav(`${at}/${id}`)} />}
    </div>
  )
}
