import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Mail, Send } from 'lucide-react'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { freeForCustomer, mixedDays } from '../../lib/klFreeDays'
import { loadNvClocks, type NvClockRow } from '../../pages/kinetic/klNvData'
import { nvFreeTill } from '../../pages/kinetic/klNvList'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { mailtoLink } from '../../lib/jobOrder'
import type { Booking } from '../../lib/types'
import { withCheckLine } from '../../lib/send'
import { systemCheckLine, type CheckLine } from '../../lib/systemCheck'
import { blockReason, useKlBookingGate } from '../../lib/kycBlock'
import { loadBookingBoxes } from '../../pages/kinetic/klBookings'
import { currentCro, hblNumber } from './klBookingRules'
import {
  KL_MAIL_KINDS, KL_MAIL_SETTING_KEY, fillKlMail, klMailGaps, klMailTemplatesFrom,
  type KlMailFacts, type KlMailKind, type KlMailTemplate,
} from '../../lib/klMailTemplates'

/**
 * Part 7 (18 Dec): the Send menu on a Kinetic NVOCC booking: CRO, Arrival notice and DO. Each opens the mail made from the template in
 * Settings > Email templates, filled from this booking. Nothing is sent by the app (same as the CFS job order): staff check the mail,
 * open it in Outlook, attach the file and press Send there. Opening it in Outlook is recorded in the send log.
 */
export function KlSendMenu({ booking }: { booking: Booking }) {
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<KlMailKind | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  // 1730 (change 5): while Kinetic's KYC block is on and the customer is short, the three mails are grey with the reason
  const kyc = useKlBookingGate(booking.dbId)
  const kycWhy = kyc?.blocked ? `Blocked: ${blockReason(kyc)}` : null
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  if (!booking.dbId) return null
  return (
    <div ref={ref} className="relative inline-block">
      <Button size="sm" variant="secondary" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} data-testid="kl-send-menu"><Send size={13} /> Send <ChevronDown size={13} /></Button>
      {open && (
        <div role="menu" className="absolute left-0 z-30 mt-1 w-64 rounded-card border border-line bg-surface p-1 shadow-card">
          {KL_MAIL_KINDS.map((k) => (
            <button key={k.kind} type="button" role="menuitem" className="block w-full rounded-btn px-3 py-2 text-left text-[13px] hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
              disabled={!!kycWhy} title={kycWhy ?? undefined}
              onClick={() => { setKind(k.kind); setOpen(false) }}>
              <span className="font-medium text-heading">{k.label}</span> <span className="text-muted">{k.who}</span>
            </button>
          ))}
          {kycWhy && <p role="alert" data-testid="kl-send-kyc-blocked" className="px-3 py-2 text-[11px] text-er">{kycWhy}</p>}
        </div>
      )}
      {kind && <KlMailDialog booking={booking} kind={kind} onClose={() => setKind(null)} />}
    </div>
  )
}

function KlMailDialog({ booking, kind, onClose }: { booking: Booking; kind: KlMailKind; onClose: () => void }) {
  const user = useCurrentUser()
  const meta = KL_MAIL_KINDS.find((k) => k.kind === kind)!
  const [tpl, setTpl] = useState<KlMailTemplate | null>(null)
  const [facts, setFacts] = useState<KlMailFacts | null>(null)
  const [extraTo, setExtraTo] = useState('')
  const [to, setTo] = useState('')
  const [cc, setCc] = useState('')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [opened, setOpened] = useState(false)
  const [copied, setCopied] = useState(false)
  // change 8 (1760): the DO mail ends with "Approved by system" when the DO passed the payment and TDS checks; a failed check says why
  const [check, setCheck] = useState<CheckLine | null>(null)
  useEffect(() => {
    if (kind !== 'do' || !booking.dbId) return
    let live = true
    void systemCheckLine('bookings', booking.dbId).then((c) => { if (live) setCheck(c) })
    return () => { live = false }
  }, [kind, booking.dbId])

  useEffect(() => {
    let live = true
    const dbId = booking.dbId as string
    void (async () => {
      const [{ data: s }, bx, { data: bl }, clocks, cha] = await Promise.all([
        supabase.from('kl_settings').select('value').eq('key', KL_MAIL_SETTING_KEY).maybeSingle(),
        loadBookingBoxes(dbId),
        supabase.from('bls').select('role, status, bl_number, created_at').eq('booking_id', dbId),
        booking.direction === 'Import' ? loadNvClocks([dbId]) : Promise.resolve(new Map<string, NvClockRow[]>()),
        kind === 'do' && booking.chaId ? supabase.from('parties').select('email').eq('id', booking.chaId).maybeSingle() : Promise.resolve({ data: null }),
      ])
      const cro = currentCro(bx.cros)
      let depot = cro?.depotName ?? null
      if (!depot && booking.depotId) {
        const { data: d } = await supabase.from('empty_depots').select('name').eq('id', booking.depotId).maybeSingle()
        depot = (d as { name?: string } | null)?.name ?? null
      }
      type B = { role: string; status: string; bl_number: string | null; created_at: string | null }
      const hbl = hblNumber(((bl ?? []) as B[]).map((x) => ({ role: x.role, status: x.status, blNumber: x.bl_number, createdAt: x.created_at })), booking.hblNo)
      // Free days till: an import's last free day once the discharge is in, before that (or with types that differ) the days themselves; an export
      // shows the days to gate-in. Nothing is said while nobody has checked them.
      const imp = booking.direction === 'Import', days = freeForCustomer(booking, 't', null, true)
      const freeTill = imp
        ? (mixedDays(booking, 't') ? null : nvFreeTill(clocks.get(dbId) ?? [], booking)) ?? (days ? `${days} days from the discharge` : null)
        : ((cro?.freeDays ?? (booking.freeDays ? null : booking.freeDaysOrigin)) ? `${cro?.freeDays ?? booking.freeDaysOrigin} free days from gate out` : freeForCustomer(booking, 'p', null, true) || null)
      const liveBoxes = bx.boxes.filter((b) => !b.releasedAt)
      if (!live) return
      setTpl(klMailTemplatesFrom((s as { value?: unknown } | null)?.value)[kind])
      setExtraTo(((cha as { data: { email?: string | null } | null }).data?.email ?? '').trim())
      setFacts({
        bookingNo: booking.bookingRef, hbl, line: booking.shippingLine ?? null, vessel: booking.vesselName, voyage: booking.voyageNo, eta: booking.eta || null,
        pol: booking.pol, pod: booking.pod,
        boxes: liveBoxes.map((b) => ({ no: b.containerNo, type: b.sizeGroup || b.type })),
        bookedQty: Number(booking.numberOfContainers ?? booking.containerQty) || booking.containerQty || null, bookedType: booking.sizeOfContainer || booking.containerType,
        freeDaysTill: freeTill, depot, croNo: cro?.croNo ?? null,
        consignee: booking.consignee, notifyParty: booking.notifyParty, shipper: booking.shipper, senderName: user?.name ?? '',
      })
    })()
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booking.dbId, kind])

  // build the mail once; staff can change every box afterwards
  useEffect(() => {
    if (!tpl || !facts) return
    setTo([tpl.to, extraTo].map((x) => x.trim()).filter(Boolean).join('; '))
    setCc(tpl.cc)
    setSubject(fillKlMail(tpl.subject, facts))
    setBody(withCheckLine(fillKlMail(tpl.body, facts), check?.line ?? null))
  }, [tpl, facts, extraTo, check])

  const gaps = useMemo(() => (tpl && facts ? klMailGaps(tpl, facts) : []), [tpl, facts])
  const openOutlook = () => {
    window.location.href = mailtoLink(to, cc, subject, body)
    setOpened(true)
    void Promise.resolve(supabase.rpc('log_send', { p_channel: 'email', p_table: 'bookings', p_record: booking.dbId, p_kind: meta.label, p_ref: booking.bookingRef, p_to: to, p_subject: subject })).then(() => undefined, () => undefined)
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(`${subject}\n\n${body}`); setCopied(true) } catch { setCopied(false) }
  }
  const ready = !!tpl && !!facts
  return (
    <Modal open onClose={onClose} wide title={`Send ${meta.label}`} subtitle={`${booking.bookingRef} · ${meta.who}`}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>Close</Button>
          <Button variant="secondary" disabled={!ready || !subject.trim() || !body.trim()} onClick={() => void copy()}>{copied ? 'Copied' : 'Copy the text'}</Button>
          <Button disabled={!ready || !to.trim() || !subject.trim() || !body.trim()} why={to.trim() ? undefined : 'Type who the mail goes to'} onClick={openOutlook}><Mail size={14} /> Open in Outlook</Button>
        </>
      )}>
      {!ready ? <p className="text-sm text-muted">Loading…</p> : (
        <div className="space-y-3">
          {gaps.length > 0 && (
            <p className="rounded-btn border border-line bg-surface-2 px-3 py-2 text-xs text-accent-orange">Not on the booking yet, so left blank in the mail: {gaps.map((g) => g.replace(/[{}]/g, '')).join(', ')}. Fill them in below or on the booking first.</p>
          )}
          <label className="block text-[11px] text-muted">To (separate with ;)
            <TextInput className="mt-1" value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@company.com" />
          </label>
          <label className="block text-[11px] text-muted">Cc
            <TextInput className="mt-1" value={cc} onChange={(e) => setCc(e.target.value)} />
          </label>
          <label className="block text-[11px] text-muted">Subject
            <TextInput className="mt-1" value={subject} onChange={(e) => setSubject(e.target.value)} />
          </label>
          <label className="block text-[11px] text-muted">Mail
            <textarea className="mt-1 w-full rounded-btn border border-line bg-surface px-3 py-2 text-sm" rows={14} value={body} onChange={(e) => setBody(e.target.value)} />
          </label>
          {kind === 'do' && check?.line && <p className="text-[11px] text-muted" data-testid="kl-do-check-line">The mail ends with "{check.line}"</p>}
          {kind === 'do' && !check?.line && check?.failed && <p className="rounded-btn border border-line bg-surface-2 px-3 py-2 text-xs text-accent-orange" data-testid="kl-do-check-failed">No Approved by system line on this mail: {check.failed}</p>}
          <p className="text-[11px] text-muted">Nothing is sent from here. Open the mail in Outlook, attach the {meta.label}{kind === 'arrival' ? '' : ' file'}, check it and press Send there.{opened ? ' The mail was opened in Outlook.' : ''}</p>
        </div>
      )}
    </Modal>
  )
}
