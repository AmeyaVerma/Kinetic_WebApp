import { useEffect, useState } from 'react'
import { Send } from 'lucide-react'
import { createPortal } from 'react-dom'
import { Button } from './Button'
import { Textarea, TextInput } from './Field'
import { supabase } from '../../lib/supabaseClient'
import { EMAIL_SENDER_READY, sendTemplate, splitContacts, whatsappLink, withCheckLine } from '../../lib/send'
import { useFeature } from '../../lib/features'
import { systemCheckLine, type CheckLine } from '../../lib/systemCheck'

/**
 * E1.7: a Send button for any document. Contacts are pre-filled, a template is filled in, the PDF is named as the attachment, and every use is logged.
 * A person always presses Send. Email is OFF until the sender is set: until then nothing about email shows at RKS and Kinetic (audit F74), and the other companies see the button switched off, as before. WhatsApp only opens WhatsApp with the message.
 */
export function SendButton({ kind, refNo, company, customer, email, phone, recordTable, recordId, getPdf, systemCheck, menu }: {
  kind: string; refNo: string; company: string; customer?: string | null; email?: string | null; phone?: string | null
  recordTable: string; recordId: string; getPdf?: () => Promise<void>
  /** Change 8 (RKS invoices): end the message with "Approved by system" when the document passed its system check (SQL 1580). */
  systemCheck?: boolean
  /** Opened from a menu: no button of its own */
  menu?: { open: boolean; onClose: () => void }
}) {
  const hasPdf = kind !== 'Booking'
  const needsSender = useFeature('mail_needs_sender')
  const showEmail = EMAIL_SENDER_READY || !needsSender
  const t = sendTemplate(kind, refNo, company, customer, hasPdf)
  const [own, setOwn] = useState(false)
  const open = menu ? menu.open : own
  const setOpen = (v: boolean) => { if (menu) { if (!v) menu.onClose() } else setOwn(v) }
  const [to, setTo] = useState(email ?? '')
  const [subject, setSubject] = useState(t.subject)
  const [body, setBody] = useState(t.body)
  const [wa, setWa] = useState(phone ?? '')
  const [msg, setMsg] = useState('')
  // Siddharth 84: an address or number that arrives after the button was drawn still fills an empty box (never overwrites typing)
  useEffect(() => { if (email) setTo((v) => v || email) }, [email])
  useEffect(() => { if (phone) setWa((v) => v || phone) }, [phone])
  const [check, setCheck] = useState<CheckLine | null>(null)
  useEffect(() => {
    if (!open || !systemCheck || recordTable !== 'invoices') return
    let live = true
    void systemCheckLine('invoices', recordId).then((c) => {
      if (!live) return
      setCheck(c)
      if (c.line) setBody((b) => withCheckLine(b, c.line))
    })
    return () => { live = false }
  }, [open, systemCheck, recordTable, recordId])

  // Escape closes it, as every other window
  useEffect(() => {
    if (!open) return
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }) // setOpen follows the menu's own state, so it is read again each time

  const log = (channel: 'email' | 'whatsapp') => { void Promise.resolve(supabase.rpc('log_send', { p_channel: channel, p_table: recordTable, p_record: recordId, p_kind: kind, p_ref: refNo, p_to: channel === 'email' ? to : wa, p_subject: subject })).then(() => undefined, () => undefined) }
  const openWhatsapp = () => {
    const link = whatsappLink(wa, `${subject}\n\n${body}`)
    if (!link) return setMsg('Type a WhatsApp number with the country code.')
    log('whatsapp'); window.open(link, '_blank', 'noopener')
    setMsg(hasPdf ? 'WhatsApp is open with the message. Attach the PDF there and press Send yourself.' : 'WhatsApp is open with the message. Press Send there yourself.')
  }
  const emailIt = () => {
    if (!EMAIL_SENDER_READY) return setMsg('Email not set up yet.')
    if (splitContacts(to).length === 0) return setMsg('Add at least one email address.')
    log('email')
  }
  return (
    <>
      {!menu && <Button size="sm" variant="secondary" onClick={() => setOpen(true)} data-testid="send-button"><Send size={13} /> Send</Button>}
      {/* on the page itself: inside the booking's glass header it stood in the header, under the tabs */}
      {open && createPortal(
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/40 p-4" role="dialog" aria-label={`Send ${kind}`}>
          <div className="w-full max-w-lg space-y-3 rounded-card bg-surface p-5 shadow-xl">
            <p className="text-sm font-semibold text-heading">Send {kind} {refNo}{showEmail ? '' : ' by WhatsApp'}</p>
            {showEmail && <label className="block text-[11px] font-semibold text-muted">To (email)<TextInput className="mt-0.5" value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@company.com" /></label>}
            <label className="block text-[11px] font-semibold text-muted">WhatsApp number<TextInput className="mt-0.5" value={wa} onChange={(e) => setWa(e.target.value)} placeholder="+91..." /></label>
            <label className="block text-[11px] font-semibold text-muted">Subject<TextInput className="mt-0.5" value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
            <label className="block text-[11px] font-semibold text-muted">Message<Textarea className="mt-0.5 w-full px-3 py-2 font-normal" rows={6} value={body} onChange={(e) => setBody(e.target.value)} /></label>
            {hasPdf && <p className="text-xs text-muted">Attach the PDF of {kind} {refNo} in WhatsApp yourself. {getPdf && <button className="text-link hover:underline" onClick={() => void getPdf()}>Open the PDF</button>}</p>}
            {check?.failed && <p className="rounded-btn bg-surface-2 px-3 py-2 text-xs text-accent-orange">No Approved by system line: {check.failed}</p>}
            {msg && <p className="rounded-btn bg-surface-2 px-3 py-2 text-xs text-heading">{msg}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button size="sm" variant="secondary" onClick={() => setOpen(false)}>Close</Button>
              <Button size="sm" onClick={openWhatsapp}>Open WhatsApp</Button>
              {showEmail && <Button size="sm" variant="secondary" disabled={!EMAIL_SENDER_READY} onClick={emailIt}>{EMAIL_SENDER_READY ? 'Send email' : 'Email not set up yet'}</Button>}
            </div>
          </div>
        </div>, document.body)}
    </>
  )
}
