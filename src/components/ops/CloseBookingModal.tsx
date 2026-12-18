import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useOpsRole } from './role'
import { checklistFor } from '../../lib/docChecklist'
import { Modal } from '../ui/Modal'
import { Skel } from './ui'
import { useFfKind } from '../../lib/company'

/**
 * 34 Close (T2). The checklist: the booking's mandatory documents (import: MBL, HBL, DO, offloading letter), all invoices raised and
 * payment received. A missing document needs a reason, and closing with a document missing is for an Admin only. Staff send the close for
 * approval (request_booking_close files it); an Admin closes at once. The server still checks the last lifecycle step and payment.
 * No amount is read or shown: invoices are counted by status only.
 */

interface Line { label: string; ok: boolean; detail?: string; doc?: boolean }

/**
 * Counts only: how many tax invoices the booking has and how many are drafts (0645). Staff never read the invoices table from here (W2).
 * Until 0645 is applied, Admin and Accounts fall back to reading invoice statuses (no amounts); staff get null and the line says it is not checked here.
 */
async function invoiceState(ff: string, money: boolean): Promise<{ tax: number; drafts: number } | null> {
  const { data, error } = await supabase.rpc('t2_close_invoice_state', { p_ff: ff })
  if (!error) {
    const r = ((data as { tax_n: number; draft_n: number }[] | null) ?? [])[0]
    return { tax: Number(r?.tax_n ?? 0), drafts: Number(r?.draft_n ?? 0) }
  }
  if (!money) return null
  const res = await supabase.from('invoices').select('status').eq('ff_shipment_id', ff).eq('doc_kind', 'Tax Invoice').is('deleted_at', null)
  if (res.error) return null
  const rows = ((res.data as { status: string | null }[] | null) ?? []).filter((i) => i.status !== 'Cancelled' && i.status !== 'Void')
  return { tax: rows.length, drafts: rows.filter((i) => (i.status ?? '') === 'Draft').length }
}

export function CloseBookingModal({ open, booking, onClose, onDone }: {
  open: boolean
  booking: { id: string; ref: string; type: 'Import' | 'Export' | ''; mode: string } | null
  onClose: () => void
  onDone: (result: 'closed' | 'requested', message: string) => void
}) {
  const { admin: isAdmin, money } = useOpsRole()
  const ffRules = useFfKind() === 'rks'
  const direct = isAdmin || ffRules // 1016/1020: RKS and Kinetic staff close at once, no approval
  const [lines, setLines] = useState<Line[] | null>(null)
  const [lastStepOk, setLastStepOk] = useState(true)
  const [missingWhy, setMissingWhy] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!open || !booking) return
    setLines(null); setMissingWhy(''); setNote(''); setErr('')
    let live = true
    void (async () => {
      const [files, inv, blk] = await Promise.all([
        supabase.from('ff_doc_files').select('slot, status').eq('ff_shipment_id', booking.id).is('deleted_at', null),
        invoiceState(booking.id, money),
        supabase.rpc('booking_close_blockers', { p_ff: booking.id }),
      ])
      if (!live) return
      const have = new Set(((files.data as { slot: string; status: string | null }[] | null) ?? []).filter((f) => f.status !== 'Superseded').map((f) => f.slot))
      const items = booking.type ? checklistFor({ bookingType: booking.type, mode: booking.mode as never, hazmatStatus: undefined }, have).filter((c) => c.mandatory) : []
      // an "either" pair (export MBL or HBL) is one line
      const docLines: Line[] = []
      const seen = new Set<string>()
      for (const c of items) {
        if (seen.has(c.slot)) continue
        if (c.either) {
          seen.add(c.either)
          docLines.push({ label: `${c.label} or ${c.either === 'HBL' ? 'HBL' : 'MBL'}`, ok: have.has(c.slot) || have.has(c.either), doc: true })
        } else docLines.push({ label: c.label, ok: have.has(c.slot), doc: true })
        seen.add(c.slot)
      }
      const blockers = (blk.data as string[] | null) ?? []
      const unpaid = blockers.some((b) => /not fully paid/i.test(b))
      setLastStepOk(!blockers.some((b) => /last step/i.test(b)))
      setLines([
        ...docLines,
        inv == null
          ? { label: 'All invoices raised', ok: true, detail: 'Not checked here yet. An Admin checks it before closing.' }
          : { label: 'All invoices raised', ok: inv.tax > 0 && inv.drafts === 0, detail: inv.tax === 0 ? 'No tax invoice yet' : inv.drafts ? `${inv.drafts} still in draft` : undefined },
        { label: 'Payment received', ok: !unpaid && !blk.error, detail: blk.error ? 'Could not check' : unpaid ? 'Open invoices are not fully paid' : undefined },
      ])
    })()
    return () => { live = false }
  }, [open, booking, money])

  const missingDocs = (lines ?? []).filter((l) => l.doc && !l.ok)
  const otherOpen = (lines ?? []).filter((l) => !l.doc && !l.ok)
  const staffBlocked = !isAdmin && missingDocs.length > 0
  const ready = !!lines && !busy && otherOpen.length === 0 && lastStepOk && !staffBlocked && (missingDocs.length === 0 || missingWhy.trim().length > 0)

  const submit = async () => {
    if (!booking || !ready) return
    setBusy(true); setErr('')
    const parts = [note.trim(), missingDocs.length ? `Closed without ${missingDocs.map((d) => d.label).join(', ')}: ${missingWhy.trim()}` : ''].filter(Boolean)
    const { data, error } = await supabase.rpc('request_booking_close', { p_ff: booking.id, p_note: parts.join(' · ') || null })
    setBusy(false)
    if (error) { setErr(error.message); return }
    const result = data === 'closed' ? 'closed' : 'requested'
    onDone(result, result === 'closed' ? `${booking.ref} is closed.` : `Close request for ${booking.ref} sent to an Admin.`)
  }

  return (
    <Modal open={open} onClose={onClose} title={booking ? `Close ${booking.ref}` : 'Close booking'}
      subtitle={direct ? 'Check the list, then close.' : 'An Admin approves the close.'}
      footer={<>
        <button type="button" className="ops-btn" onClick={onClose}>Back</button>
        <button type="button" className="ops-btn ops-btn-primary" disabled={!ready} onClick={() => void submit()}>{busy ? 'Saving…' : direct ? 'Close booking' : 'Send for approval'}</button>
      </>}>
      <div className="ops space-y-3">
        {!lines ? <div className="space-y-2"><Skel h={20} /><Skel h={20} /><Skel h={20} /><Skel h={20} /></div> : (
          <ul className="space-y-1.5">
            {lines.map((l) => (
              <li key={l.label} className="flex items-center gap-2">
                <span className={l.ok ? 'ops-dot-ok' : 'ops-dot-miss'} aria-hidden="true" />
                <span className="flex-1">{l.label}</span>
                <span className={`ops-cap ${l.ok ? 'ops-success' : 'ops-danger'}`}>{l.ok ? 'Done' : l.detail ?? 'Missing'}</span>
              </li>
            ))}
            {!lastStepOk && <li className="flex items-center gap-2"><span className="ops-dot-miss" aria-hidden="true" /><span className="flex-1">Last lifecycle step ticked</span><span className="ops-cap ops-danger">Not yet</span></li>}
          </ul>
        )}
        {lines && missingDocs.length > 0 && (isAdmin
          ? <label className="ops-cap block">Reason for closing without {missingDocs.map((d) => d.label).join(', ')}*
              <textarea className="ops-input mt-1 w-full" rows={2} value={missingWhy} onChange={(e) => setMissingWhy(e.target.value)} maxLength={300} /></label>
          : <p className="ops-warn text-[12px]">Upload {missingDocs.map((d) => d.label).join(', ')} first. Only an Admin can close a booking with a document missing.</p>)}
        {lines && (otherOpen.length > 0 || !lastStepOk) && <p className="ops-cap">The booking can close once every line above is done.</p>}
        <label className="ops-cap block">Note (optional)
          <input className="ops-input mt-1 w-full" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} /></label>
        {err && <p className="ops-err">{err}</p>}
      </div>
    </Modal>
  )
}
