import { useEffect, useMemo, useState } from 'react'
import { Download, Mail } from 'lucide-react'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import { listFiles, signedUrl, slotLabel, type DocFile, type SlotKey } from '../../lib/ffDocs'
import { fmtDateTime } from '../../lib/dates'
import { needsJobOrder } from '../../lib/jobOrders'
import { jobOrderBody, jobOrderMissing, jobOrderSubject, mailtoLink, type CfsMail, type JobOrderStatus } from '../../lib/jobOrder'
import type { FfShipment } from '../../lib/types'
import { mailNote } from '../../lib/typedChecks'
import { Hint } from '../ui/Hint'

const PHONE_KEY = 'shippingdesk.senderPhone'

interface Cont { id: string; size_type: string | null }
interface Attach { slot: SlotKey; file: DocFile; draft: boolean }

/** MBL and HBL: the final if there is one, else the draft (labelled as a draft). */
function pickAttachments(files: DocFile[]): Attach[] {
  const live = (slot: string) => files.find((f) => f.slot === slot && f.status !== 'Superseded')
  const out: Attach[] = []
  for (const [fin, dr] of [['MBL', 'MBL_DRAFT'], ['HBL', 'HBL_DRAFT']] as const) {
    const a = live(fin)
    if (a) { out.push({ slot: fin, file: a, draft: false }); continue }
    const d = live(dr)
    if (d) out.push({ slot: dr, file: d, draft: true })
  }
  return out
}

/**
 * R6: sends nothing by itself. It builds the mail (To, Cc, subject, body from the CFS master), lets staff edit it, opens it in Outlook, and when
 * they confirm "I sent it" the mail is recorded on the booking and lifecycle step 7 is ticked. The Microsoft 365 send is not connected yet.
 */
export function JobOrderDialog({ shipment, open, onClose, onSent }: { shipment: FfShipment; open: boolean; onClose: () => void; onSent: () => void }) {
  const user = useCurrentUser()
  const s = shipment as unknown as { vesselName?: string; voyageNo?: string; eta?: string; mblNo?: string }
  const [cfs, setCfs] = useState<CfsMail | null>(null)
  const [conts, setConts] = useState<Cont[]>([])
  const [files, setFiles] = useState<DocFile[]>([])
  const [status, setStatus] = useState<JobOrderStatus | null>(null)
  const [ready, setReady] = useState(false)
  const [to, setTo] = useState('')
  const [cc, setCc] = useState('')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [phone, setPhone] = useState(() => { try { return localStorage.getItem(PHONE_KEY) ?? '' } catch { return '' } })
  const [opened, setOpened] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!open || !shipment.dbId) return
    let live = true
    setReady(false); setOpened(false); setErr('')
    void (async () => {
      const [{ data: c }, { data: ct }, st, fl] = await Promise.all([
        shipment.cfsId ? supabase.from('cfs').select('id, name, code, mail_to, mail_cc, contact_names, mail_body').eq('id', shipment.cfsId).maybeSingle() : Promise.resolve({ data: null }),
        supabase.from('ff_containers').select('id, size_type').eq('ff_shipment_id', shipment.dbId as string).order('created_at').order('id'),
        supabase.rpc('job_order_status', { p_ff: shipment.dbId as string }),
        listFiles(shipment.dbId as string),
      ])
      if (!live) return
      setCfs((c as CfsMail | null) ?? null); setConts((ct as Cont[]) ?? []); setStatus((st.data as JobOrderStatus | null) ?? null); setFiles(fl); setReady(true)
    })()
    return () => { live = false }
  }, [open, shipment.dbId, shipment.cfsId])

  const types = useMemo(() => conts.map((c) => c.size_type), [conts])
  const facts = useMemo(() => ({ vessel: s.vesselName, voyage: s.voyageNo, blNo: s.mblNo || shipment.hblNo, eta: s.eta, types, cfsId: shipment.cfsId }),
    [s.vesselName, s.voyageNo, s.mblNo, shipment.hblNo, s.eta, types, shipment.cfsId])
  const missing = useMemo(() => jobOrderMissing(facts, cfs), [facts, cfs])
  const revised = !!status?.sent
  const attachments = useMemo(() => pickAttachments(files), [files])

  // build the mail once the data is in; staff can edit every box afterwards
  useEffect(() => {
    if (!ready || !cfs || missing.length > 0) return
    setTo(cfs.mail_to ?? ''); setCc(cfs.mail_cc ?? '')
    setSubject(jobOrderSubject(facts, revised))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, cfs, missing.length, revised])
  useEffect(() => {
    if (!ready || !cfs || missing.length > 0) return
    const tpl = cfs.mail_body ?? ''
    setBody(jobOrderBody(tpl, cfs, types, { name: user?.name ?? '', phone: phone || '{sender phone}' }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, cfs, missing.length, phone, user?.name])

  const download = async (a: Attach) => {
    const url = await signedUrl(a.file.storage_path, a.file.file_name)
    if (!url) { setErr('Could not open that file.'); return }
    window.open(url, '_blank', 'noopener')
  }
  const link = mailtoLink(to, cc, subject, body)
  const badMail = mailNote(to) ?? mailNote(cc)
  const openOutlook = () => {
    try { if (phone) localStorage.setItem(PHONE_KEY, phone) } catch { /* ignore */ }
    window.location.href = link
    setOpened(true)
  }
  const record = async () => {
    if (!shipment.dbId) return
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('record_job_order_mail', {
      p_ff: shipment.dbId, p_cfs: shipment.cfsId ?? null, p_to: to, p_cc: cc || null, p_subject: subject, p_body: body,
      p_attachments: attachments.map((a) => ({ slot: a.slot, name: a.file.file_name, draft: a.draft })), p_via: 'Outlook', p_revised: revised,
    })
    setBusy(false)
    if (error) { setErr(error.message); return }
    onSent(); onClose()
  }

  return (
    <Modal open={open} onClose={onClose} wide title={revised ? 'Send a revised job order' : 'Send job order to the CFS'} subtitle={`${shipment.ref ?? ''} · ${shipment.cfsName ?? 'no CFS yet'}`}
      footer={missing.length > 0 || !cfs ? <Button variant="ghost" onClick={onClose}>Close</Button> : (
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="secondary" disabled={!to.trim() || !!badMail || !subject.trim() || !body.trim()} why={badMail ?? undefined} onClick={openOutlook}><Mail size={14} /> Open in Outlook</Button>
          <Button disabled={busy || !opened} why={opened ? undefined : 'Open the mail in Outlook and send it first'} onClick={() => void record()}>{busy ? 'Recording…' : 'I sent it'}</Button>
        </>
      )}>
      {!ready ? <p className="text-sm text-muted">Loading…</p> : (
        <div className="space-y-3">
          {revised && (
            <p className="rounded-btn border border-line bg-infs px-3 py-2 text-xs text-inf">
              A job order was already sent to {status?.cfs_name ?? 'the CFS'} on {status?.sent_at ? fmtDateTime(status.sent_at) : '—'} by {status?.sent_by ?? '—'}
              {status?.changed ? ` (${status.containers ?? 0} container${status.containers === 1 ? '' : 's'} then, ${status.now_containers ?? 0} now${status.cfs_id !== status.now_cfs_id ? ', the CFS has changed' : ''}). Send a revised job order?` : '. Sending again records a revised job order.'}
            </p>
          )}
          {missing.length > 0 && (
            <p className="rounded-btn border border-line bg-surface-2 px-3 py-2 text-xs text-accent-orange">Cannot build the mail yet. Missing: {missing.join(', ')}.</p>
          )}
          {missing.length === 0 && cfs && (
            <>
              <label className="block text-[11px] text-muted">To (separate with ;)
                <TextInput className="mt-1" value={to} onChange={(e) => setTo(e.target.value)} />
                <Hint text={mailNote(to)} />
              </label>
              <label className="block text-[11px] text-muted">Cc
                <TextInput className="mt-1" value={cc} onChange={(e) => setCc(e.target.value)} />
                <Hint text={mailNote(cc)} />
              </label>
              <label className="block text-[11px] text-muted">Subject
                <TextInput className="mt-1" value={subject} onChange={(e) => setSubject(e.target.value)} />
              </label>
              <label className="block text-[11px] text-muted">Your contact number (kept on this computer, goes in the mail)
                <TextInput className="mt-1" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 …" />
              </label>
              <label className="block text-[11px] text-muted">Mail
                <textarea className="mt-1 w-full rounded-btn border border-line bg-surface px-3 py-2 text-sm" rows={12} value={body} onChange={(e) => setBody(e.target.value)} />
              </label>
              <div className="rounded-btn border border-line bg-surface-2/50 p-3 text-[11px] text-muted">
                <p className="font-semibold text-heading">Attach these to the mail (Outlook cannot take them from a link)</p>
                {attachments.length === 0 && <p className="mt-1 text-wa">No MBL or HBL (final or draft) is uploaded on this booking.</p>}
                {attachments.map((a) => (
                  <p key={a.file.id} className="mt-1 flex items-center gap-2">
                    <span className="font-medium text-body">{slotLabel(a.slot)}{a.draft ? ' (draft)' : ''}:</span> {a.file.file_name}
                    <Button size="sm" variant="ghost" onClick={() => void download(a)}><Download size={12} /> Download</Button>
                  </p>
                ))}
              </div>
              <p className="text-[11px] text-muted">Nothing is sent from here. Open the mail in Outlook, attach the files, send it, then press "I sent it" so it is recorded and step 7 is ticked.</p>
            </>
          )}
          {err && <p className="text-[11px] text-accent-coral">{err}</p>}
        </div>
      )}
    </Modal>
  )
}

export interface BookingMail { id: string; sent_at: string; sender_name: string | null; cfs_name: string | null; to_addrs: string; cc_addrs: string | null; subject: string; body: string; revised: boolean; sent_via: string; attachments: { slot: string; name: string; draft: boolean }[] }

/** The mails sent from a booking, newest first. After a Reuse (M6 130) only the mails of the current use (sent from reusedAt); older ones are under Previous use. */
export function useBookingMails(ffId: string | undefined, tick: number, since?: string | null): BookingMail[] {
  const [rows, setRows] = useState<BookingMail[]>([])
  useEffect(() => {
    if (!ffId) return
    let live = true
    void supabase.from('ff_mails').select('id, sent_at, sender_name, cfs_name, to_addrs, cc_addrs, subject, body, revised, sent_via, attachments').eq('ff_shipment_id', ffId).gte('sent_at', since ?? '1970-01-01T00:00:00Z').order('sent_at', { ascending: false })
      .then(({ data }) => { if (live) setRows((data as BookingMail[] | null) ?? []) })
    return () => { live = false }
  }, [ffId, tick, since])
  return rows
}

/** Mails sent list: one line each, click to read it. */
export function MailsSent({ mails }: { mails: BookingMail[] }) {
  if (mails.length === 0) return null
  return (
    <div className="mt-2 space-y-1">
      <p className="text-[11px] font-semibold text-heading">Mails sent</p>
      {mails.map((m) => (
        <details key={m.id} className="rounded-btn border border-line bg-surface-2/40 px-3 py-1.5 text-[11px] text-muted">
          <summary className="cursor-pointer">{fmtDateTime(m.sent_at)} · {m.revised ? 'Revised job order' : 'Job order'} to {m.cfs_name ?? m.to_addrs} · by {m.sender_name ?? '—'}</summary>
          <p className="mt-1"><b>To:</b> {m.to_addrs}{m.cc_addrs ? <> · <b>Cc:</b> {m.cc_addrs}</> : null}</p>
          <p><b>Subject:</b> {m.subject}</p>
          <p><b>Attached:</b> {m.attachments.length ? m.attachments.map((a) => `${a.name}${a.draft ? ' (draft)' : ''}`).join(', ') : 'none listed'}</p>
          <pre className="mt-1 whitespace-pre-wrap font-sans text-body">{m.body}</pre>
        </details>
      ))}
    </div>
  )
}

/** The button used in the Destination block and on step 7: shows what is missing instead of failing. */
export function SendJobOrderButton({ shipment, onSent, size = 'sm' }: { shipment: FfShipment; onSent: () => void; size?: 'sm' | 'md' }) {
  const [open, setOpen] = useState(false)
  const access = useAccess()
  if (!access.can('rb.job_order.send.use')) return null
  if (!needsJobOrder(shipment.fpod, shipment.destination)) return <p className="text-[12px] text-muted" data-testid="no-job-order">No job order: FPOD is {shipment.fpod?.trim() || shipment.destination}. Job orders are only for Nhava Sheva.</p>
  return (
    <>
      <Button size={size} variant="secondary" onClick={() => setOpen(true)}><Mail size={12} /> Send job order</Button>
      {open && <JobOrderDialog shipment={shipment} open onClose={() => setOpen(false)} onSent={onSent} />}
    </>
  )
}
