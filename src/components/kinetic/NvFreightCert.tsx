import { useCallback, useEffect, useState } from 'react'
import { FileText } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useFeature } from '../../lib/features'
import { useAccess } from '../../lib/access'
import { blockReason, useKlBookingGate } from '../../lib/kycBlock'
import { fmtDate } from '../../lib/dates'
import { openInTab } from '../../lib/openFile'
import { certFreightOf, type CertAnswer } from '../../lib/nvFreightCert'
import type { Booking } from '../../lib/types'
import { lockedCerts, type LockedCert } from '../../lib/certLocked'
import { CertLocked } from '../ff/CertLocked'
import { NvCertDialog } from '../ff/IssueDocumentDialog'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'

interface Made { id: string; version: number; generated_at: string; storage_path: string | null; no: string | null }

/** SQL 4062: the freight certificate of an NVOCC import: generated, re-issued and opened here, in the window RKS has. The freight is the Sell; without it Generate waits and says so. */
export function NvFreightCert({ booking, canMake, why, slim, onMade }: { booking: Booking; canMake: boolean; why?: string; /** a row of the Lifecycle tab */ slim?: boolean; onMade?: () => void }) {
  const on = useFeature('nv_freight_certificate') && booking.direction === 'Import' && !!booking.dbId, id = booking.dbId
  const [a, setA] = useState<CertAnswer | null>(null), [made, setMade] = useState<Made[]>([]), [open, setOpen] = useState(false), [all, setAll] = useState(false), [err, setErr] = useState(''), [locked, setLocked] = useState<Map<string, LockedCert>>(new Map())
  const read = useCallback(async () => {
    if (!on || !id) return
    const [f, { data }, held] = await Promise.all([certFreightOf(id), supabase.from('document_versions').select('id, version, generated_at, storage_path, no:snapshot->>number').eq('booking_id', id).eq('doc_type', 'freight_cert').order('version', { ascending: false }), lockedCerts({ bookingId: id })])
    setLocked(held); setA(f); setMade((data as Made[] | null) ?? [])
  }, [on, id])
  useEffect(() => { void read() }, [read, booking])
  if (!on) return null
  const last = made[0], shut = last && locked.get(last.storage_path ?? ''), stop = why ?? a?.problem
  const view = async (m: Made) => {
    setErr('')
    let bad = ''
    const ok = await openInTab(async () => { const { data, error } = await supabase.storage.from('generated-documents').createSignedUrl(m.storage_path ?? '', 60); if (error || !data) { bad = error?.message ?? ''; return null } return data.signedUrl })
    if (!ok) setErr(bad || 'Could not open the file.')
  }
  const body = (
    <>
      <div className={slim ? 'min-w-0 flex-1 max-md:basis-[55%]' : ''}>
        <p className="text-[13px] font-medium text-text">Freight certificate</p>
        <p className="text-[12px] text-text-muted">{last ? `${last.no ?? 'Issued'}, ${last.version === 1 ? 'original' : `revision ${last.version - 1}`}, ${fmtDate(last.generated_at)}` : a === null ? 'Reading the Sell' : a.problem ? a.problem : `USD ${[...new Set((a.lines ?? []).map((l) => Number(l.rate).toLocaleString('en-US', { minimumFractionDigits: 2 })))].join(' and ')} per container, from the Sell`}</p>
        {last && a?.problem && <p className="text-[12px] text-danger">{a.problem}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {last && !shut && <Button size="sm" variant="ghost" className="max-md:min-h-[40px]" onClick={() => void view(last)}>View</Button>}
        {made.length > 1 && <Button size="sm" variant="ghost" className="max-md:min-h-[40px]" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Hide older' : `Older (${made.length - 1})`}</Button>}
        <Button size="sm" variant="secondary" className="disabled:opacity-50 max-md:min-h-[40px]" disabled={!canMake || !a || !!a.problem} why={stop} onClick={() => setOpen(true)}>{last ? 'Re-issue' : 'Generate'}</Button>
      </div>
      {shut && <CertLocked path={last.storage_path!} cert={shut} onSigned={async () => { await read(); onMade?.() }} />}
      {all && <ul className="w-full space-y-1 text-[12px] text-text-muted">{made.slice(1).map((m) => <li key={m.id}>{locked.has(m.storage_path ?? '') ? <span>{m.version === 1 ? 'Original' : `Revision ${m.version - 1}`}, {fmtDate(m.generated_at)}, never signed</span> : <button type="button" className="font-medium text-link hover:underline" onClick={() => void view(m)}>{m.version === 1 ? 'Original' : `Revision ${m.version - 1}`}, {fmtDate(m.generated_at)}</button>} (superseded)</li>)}</ul>}
      {err && <p role="alert" className="w-full text-[12px] text-danger">{err}</p>}
    </>
  )
  return (
    <>
      {slim ? <div data-testid="nv-freight-cert" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-btn border border-line bg-surface-2/40 px-3 py-2"><FileText size={15} aria-hidden="true" className="shrink-0 text-text-muted" />{body}</div>
        : <Card className="space-y-2 p-3" data-testid="nv-freight-cert">{body}</Card>}
      {open && <NvCertDialog booking={booking} onClose={() => setOpen(false)} onIssued={() => { void read(); onMade?.() }} />}
    </>
  )
}

/** siddharth, 30 Dec: the same row on the Overview, for whoever may make a certificate (SQL 4069). */
export function NvCertOnOverview({ booking }: { booking: Booking }) {
  const { can } = useAccess(), kyc = useKlBookingGate(booking.dbId)
  if (booking.cancelled || !(can('kb.documents.use') || can('rb.documents.use') || can('rb.documents.freight_cert.use'))) return null
  return <NvFreightCert booking={booking} slim canMake={!kyc?.blocked} why={kyc?.blocked ? `Blocked: ${blockReason(kyc)}` : undefined} />
}
