import { useEffect, useMemo } from 'react'
import type { Booking, DocType } from '../../lib/types'
import { useDataStore } from '../../store/useDataStore'
import { useCurrentUser } from '../../store/useAuthStore'
import { BkCard, Chip } from '../rks-booking/ui'
import { DocumentRow } from '../booking/DocumentsTab'
import { MsdsSlot } from '../booking/MsdsSlot'
import type { KlBookingFacts } from './useKlBookingFacts'
import { ddmmyyyy } from './klBookingRules'

export interface KlDocItem {
  key: string
  label: string
  /** The document type an upload is filed under (none for the ones the system makes) */
  docType: DocType | null
  hint: string
  optional?: boolean
  /** Done without an upload: the system made it, with the line saying so */
  auto?: string | null
  /** several of the same document, each on its own line */ all?: string[]
}

/**
 * The documents a Kinetic NVOCC booking needs, one list per direction (audit row 013). Import-only papers (CAN, DO,
 * off loading letter) never show on an export, and the other way round. The CRO, HBL and onboard date count as done
 * when the system has them; the rest are uploads. MSDS replaces the non-haz declaration on hazardous cargo.
 */
export function klDocItems(booking: Booking, facts: KlBookingFacts): KlDocItem[] {
  const haz = booking.hazmatStatus === 'Haz'
  const croAuto = facts.cro && facts.croState !== 'Void' ? `${facts.cro.croNo ?? 'CRO'}${facts.croState === 'Expired' ? ' (expired)' : ''}` : null
  // every House BL of the booking with where it stands (Siddharth, 24 Dec), the first made on top
  const hblAll = facts.bls.filter((b) => b.role === 'House' && b.status !== 'Cancelled').sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || (a.blNumber ?? '').localeCompare(b.blNumber ?? '')).map((b) => `HBL ${b.blNumber ?? 'without a number'} · ${b.status}`)
  const hblAuto = hblAll.length ? hblAll.join(', ') : null
  const sob = booking.shippedOnBoard ? `On board ${ddmmyyyy(booking.shippedOnBoard)}` : null
  const cargo: KlDocItem[] = [
    { key: 'ci', label: 'Commercial invoice and packing list', docType: 'Commercial Invoice + Packing List', hint: 'From the shipper, for customs' },
    haz
      ? { key: 'msds', label: 'MSDS', docType: null, hint: 'Hazardous cargo: attach the safety data sheet', auto: facts.msdsPath ? 'Attached' : null }
      : { key: 'nonhaz', label: 'Non-haz declaration', docType: 'Non-Haz Declaration', hint: 'From the shipper, declaring the cargo safe' },
  ]
  if (booking.direction === 'Import') {
    return [
      { key: 'hbl', label: 'House BL', docType: null, hint: 'Made on this tab', auto: hblAuto, all: hblAll },
      { key: 'can', label: 'Cargo arrival notice', docType: 'CAN', hint: 'Sent to the consignee when the vessel arrives' },
      { key: 'do', label: 'Delivery order', docType: 'DO', hint: 'Issued after the tax invoice is paid' },
      { key: 'offloading', label: 'Off loading letter', docType: 'Offloading Letter', hint: 'Only when the depot asks for one', optional: true },
      ...cargo,
    ]
  }
  return [
    { key: 'cro', label: 'CRO', docType: null, hint: 'Issued on Container info', auto: croAuto },
    { key: 'vgm', label: 'VGM', docType: 'VGM', hint: 'Declared before the cut-off' },
    { key: 'clp', label: 'Container load plan', docType: 'CLP', hint: 'At gate-in' },
    { key: 'sb', label: 'Shipping bill', docType: 'Shipping Bill', hint: 'Filed with customs before sailing' },
    { key: 'hbl', label: 'House BL', docType: null, hint: 'Made on this tab', auto: hblAuto, all: hblAll },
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

export function KlDocChecklist({ booking, facts }: { booking: Booking; facts: KlBookingFacts }) {
  const { documents, uploadDocumentFile, getDocumentUrl } = useDataStore()
  const me = useCurrentUser()
  const docs = documents.filter((d) => d.bookingId === booking.id)
  const items = klDocItems(booking, facts)
  const needed = items.filter((i) => !i.optional)
  const done = needed.filter((i) => !!i.auto || (i.docType && docs.some((d) => d.docType === i.docType))).length
  return (
    <BkCard title="Documents" tag={<Chip kind={done === needed.length ? 'delivered' : 'outline'}>{done} of {needed.length}</Chip>}>
      {!booking.dbId && <p className="bk-note mb-3">This booking is not saved yet, so files cannot be attached.</p>}
      <div className="space-y-2">
        {items.map((it, i) => {
          if (it.key === 'msds') {
            return (
              <div key={it.key}>
                <MsdsSlot bookingDbId={booking.dbId} onChanged={facts.reload}
                  missingText="Not attached yet. Reminders go out until it is; the CRO is not held back." />
              </div>
            )
          }
          if (!it.docType) {
            return (
              <div key={it.key} className="flex items-center gap-3 rounded-btn border border-border bg-surface px-4 py-2.5">
                <span className="w-6 text-[11px] text-text-muted">{String(i + 1).padStart(2, '0')}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium text-text">{it.label}</p>
                  <p className="truncate text-[11px] text-text-muted">{it.hint}</p>
                </div>
                {it.all && it.all.length > 1 ? <ul className="flex shrink-0 flex-col items-end gap-1" data-testid="kl-hbl-list">{it.all.map((x) => <li key={x}><Chip kind="delivered">{x}</Chip></li>)}</ul> : it.auto ? <Chip kind="delivered">{it.auto}</Chip> : <Chip kind="outline">Not yet</Chip>}
              </div>
            )
          }
          return (
            <DocumentRow key={it.key} index={i} docType={it.docType} label={it.label} trigger={`${it.hint}${it.optional ? ' (only if needed)' : ''}`}
              files={docs.filter((d) => d.docType === it.docType)} status={it.auto || undefined} canUpload={!!booking.dbId}
              onUpload={(file) => uploadDocumentFile(booking.id, it.docType!, me?.name ?? 'Ops', file)}
              onView={getDocumentUrl} />
          )
        })}
      </div>
    </BkCard>
  )
}
