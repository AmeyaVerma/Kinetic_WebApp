import { useEffect, useMemo, useState } from 'react'
import { Card } from '../../../components/ui/Card'
import { Button } from '../../../components/ui/Button'
import { Tabs } from '../../../components/ui/Tabs'
import { CustomerUploads } from '../../../components/portal/CustomerUploads'
import { supabase } from '../../../lib/supabaseClient'
import { fmtDateTime } from '../../../lib/dates'
import { fetchDownloadUrl, startDownload } from '../../../lib/portalDownload'
import type { PortalBooking } from '../../../lib/portal'
import { rows, type AgentBooking } from './klPortal'
import { INPUT, Msg, Note, TD, TH, Title } from './PortalBits'
import { loadDocAsks, openAsks, type DocAsk } from '../../../components/portalShell/portalApi'
import { DocAsksBanner, DocAsksList } from '../../../components/portalShell/DocAsks'

/**
 * KA08 Documents (portal pack): what Kinetic attached to the agent's bookings, and what the agent sent in.
 *
 * "From Kinetic" reads booking_documents with the agent's own login, so the policy "portal reads its booking
 * documents" (portal_can_see_booking: the agent is the booking's POD agent or sent its booking request) decides what
 * shows; nothing is filtered again here. Invoices are left out on top of that (the pack: customer invoices are never
 * shared with agents), and the download function refuses them too. Files open through portal-download
 * (booking_document_id), which signs a one-minute link and records the download.
 *
 * "Asked from you" lists documents Kinetic asked this agent for (SQL 1213); each opens its message thread to reply with the file.
 *
 * "Uploaded by you" is the same upload panel customers use (customer_uploads, policy "portal adds uploads"), limited
 * to the agent's own bookings.
 */
/** has_file from portal_my_documents (SQL 2820); storage_path only from the old direct read, before 2820. */
interface Doc { id: string; booking_id: string; doc_type: string; status: string | null; storage_path?: string | null; has_file?: boolean; uploaded_at: string | null }

const TYPE_LABEL: Record<string, string> = {
  CRO: 'Container release order', HBL: 'House BL', MBL: 'Master BL', MANIFEST: 'Manifest', AN: 'Arrival notice',
  ARRIVAL_NOTICE: 'Arrival notice', DO: 'Delivery order', EIR: 'EIR', RO: 'Release order',
}
const label = (t: string) => TYPE_LABEL[t.toUpperCase()] ?? t.replace(/_/g, ' ')

/** `canUpload` false (Viewer): the uploads list shows without the upload form; the database refuses a Viewer's insert anyway. */
export function AgentDocuments({ userId, canUpload }: { userId: string; canUpload: boolean }) {
  const [tab, setTab] = useState('kinetic')
  const [bks, setBks] = useState<AgentBooking[] | null>(null)
  const [docs, setDocs] = useState<Doc[] | null>(null)
  const [type, setType] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const [asks, setAsks] = useState<DocAsk[]>([])

  useEffect(() => { void loadDocAsks().then(setAsks).catch((e: unknown) => setErr(e instanceof Error ? e.message : 'Could not load what is asked from you.')) }, [])
  useEffect(() => {
    let live = true
    void Promise.all([
      rows<AgentBooking>('kl_agent_my_bookings'),
      // Security audit H3 (SQL 2820): documents come through portal_my_documents, never the table; before 2820 the old read stands in.
      supabase.rpc('portal_my_documents').then((r) => /could not find the function|does not exist|schema cache/i.test(r.error?.message ?? '') || r.error?.code === 'PGRST202'
        ? supabase.from('booking_documents').select('id, booking_id, doc_type, status, storage_path, uploaded_at').order('uploaded_at', { ascending: false })
        : r),
    ]).then(([b, d]) => {
      if (!live) return
      setBks(b.rows)
      setDocs(((d.data as Doc[] | null) ?? []).filter((x) => !/invoice/i.test(x.doc_type)))
      setErr(b.error ?? d.error?.message ?? '')
    })
    return () => { live = false }
  }, [])

  const refOf = useMemo(() => new Map((bks ?? []).map((b) => [b.booking_id, b.booking_ref])), [bks])
  // Only documents on bookings this agent handles: the list from kl_agent_my_bookings is the agent's own view.
  const mine = useMemo(() => (docs ?? []).filter((d) => refOf.has(d.booking_id)), [docs, refOf])
  const types = useMemo(() => [...new Set(mine.map((d) => d.doc_type))].sort(), [mine])
  const shown = type ? mine.filter((d) => d.doc_type === type) : mine
  const uploadBookings: PortalBooking[] = useMemo(() => (bks ?? []).map((b) => ({
    id: b.booking_id, bookingRef: b.booking_ref, direction: b.direction === 'Import' ? 'Import' : 'Export', pol: b.pol, pod: b.pod,
    vesselName: null, voyageNo: null, etd: b.etd, eta: b.eta, containerQty: null, commodity: null, cancelled: b.status === 'Cancelled',
  })), [bks])

  const open = async (d: Doc) => {
    setErr(''); setBusy(d.id)
    try { startDownload(await fetchDownloadUrl({ booking_document_id: d.id })) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not open the file.') }
    setBusy('')
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-text">Documents</h1>
        <p className="text-fs-body text-text-muted">House BLs once released, draft BLs, arrival notices and delivery orders for your bookings</p>
      </div>
      <DocAsksBanner company="kinetic" asks={asks} onShow={tab === 'asked' ? undefined : () => setTab('asked')} />
      <Tabs tabs={[{ key: 'kinetic', label: 'From Kinetic', badge: mine.length || undefined }, { key: 'asked', label: 'Asked from you', badge: openAsks(asks).length || undefined }, { key: 'mine', label: 'Uploaded by you' }]} active={tab} onChange={setTab} />
      <Msg text={err} />
      {tab === 'asked' ? <DocAsksList asks={asks} threadPath="/agent/messages" /> : tab === 'kinetic' ? (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-end justify-between gap-3 p-4 pb-2">
            <Title>From Kinetic</Title>
            <select className={`${INPUT} w-56`} value={type} onChange={(e) => setType(e.target.value)} aria-label="Type">
              <option value="">All types</option>
              {types.map((t) => <option key={t} value={t}>{label(t)}</option>)}
            </select>
          </div>
          {docs === null ? <p className="p-5 text-fs-body text-text-muted">Loading…</p> : shown.length === 0 ? (
            <p className="p-5 text-fs-body text-text-muted">No documents on your bookings yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px]">
                <thead><tr className="border-b border-border bg-surface-head"><th className={TH}>Document</th><th className={TH}>Booking</th><th className={TH}>Type</th><th className={TH}>Published</th><th className={TH} /></tr></thead>
                <tbody>
                  {shown.map((d) => (
                    <tr key={d.id} className="border-b border-border last:border-0">
                      <td className={TD}>{label(d.doc_type)}{d.status ? <span className="block text-fs-caption text-text-muted">{d.status}</span> : null}</td>
                      <td className={`${TD} font-mono`}>{refOf.get(d.booking_id) ?? ''}</td>
                      <td className={TD}>{d.doc_type}</td>
                      <td className={`${TD} font-mono`}>{d.uploaded_at ? fmtDateTime(d.uploaded_at) : ''}</td>
                      <td className={`${TD} text-right`}>
                        {(d.has_file ?? !!d.storage_path) ? <Button size="sm" variant="secondary" disabled={busy === d.id} onClick={() => void open(d)}>Download</Button>
                          : <span className="text-fs-caption text-text-muted">No file yet</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="p-4 pt-2"><Note>Customer invoices are never shown here.</Note></div>
        </Card>
      ) : bks === null ? <p className="text-fs-body text-text-muted">Loading…</p> : (
        <>
          {!canUpload && <Note>Your login can look at documents but not send them.</Note>}
          <CustomerUploads userId={userId} bookings={canUpload ? uploadBookings : []} />
        </>
      )}
    </div>
  )
}
