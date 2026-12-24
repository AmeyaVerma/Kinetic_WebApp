import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { Modal } from '../ui/Modal'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { useAccess } from '../../lib/access'
import { useKlMoney } from '../../lib/klMoney'
import { fmtDateTime } from '../../lib/dates'
import { useCurrentUser } from '../../store/useAuthStore'
import { supabase } from '../../lib/supabaseClient'
import { NotSwitchedOn } from '../../pages/kinetic/KlState'
import { decideRelease, klRpc, loadReleaseGate, setSurrenderStep, type ReleaseGate } from '../../pages/kinetic/klRelease'

/**
 * K06 on the booking's Documents tab (Kinetic NVOCC): the release gate. Original BLs and the DO stay locked until every
 * Tax Invoice of the booking is paid (main's release rule). Before payment, staff ask an Admin with a reason; the Admin
 * approves with a reason or declines. The request and who decided it are kept here and in Approvals. Once the gate is
 * open, an issued House BL can be marked Released (1006 checks the gate again on the server).
 */
export function KlReleaseGate({ bookingId, bookingRef, rule, isImport = false, onChanged }: {
  /** an import booking: its DO also waits for every other invoice, not only the tax invoices (SQL 3170), so the gate shows that too */ isImport?: boolean
  bookingId: string
  bookingRef: string
  /** Kinetic NVOCC (audit K-F51): the page's own rule from releaseGate(), which also locks the gate while no tax invoice
   *  exists. The server agrees once SQL 1331 is applied; before that this keeps the buttons locked on screen. */
  rule?: { open: boolean; reason: string | null }
  onChanged?: () => void
}) {
  const admin = useIsAdminView()
  const { can } = useAccess()
  const { seesAmounts } = useKlMoney()
  const me = useCurrentUser()
  const mayAsk = admin || can('kl.do_desk.use') || can('kb.documents.use')
  const [gate, setGate] = useState<ReleaseGate | null>(null)
  const [hbls, setHbls] = useState<{ id: string; blNumber: string | null; status: string; blType: string }[]>([])
  // 2460 surrender steps per HBL (null when 2460 is not run yet: the lines are just not shown)
  const [surr, setSurr] = useState<Record<string, { oblAt: string | null; sentAt: string | null; confirmedAt: string | null }> | null>(null)
  const [modal, setModal] = useState<'ask' | 'approve' | 'decline' | null>(null)
  const [reason, setReason] = useState('')
  const [doProblem, setDoProblem] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const [g, b] = await Promise.all([
      loadReleaseGate(bookingId, seesAmounts),
      supabase.from('bls').select('id, bl_number, status, bl_type').eq('booking_id', bookingId).eq('role', 'House').neq('status', 'Cancelled'),
    ])
    setGate(g)
    if (isImport) { const d = await supabase.rpc('kl_do_payment_problem', { p_booking: bookingId }); setDoProblem(d.error ? null : (d.data as string | null) ?? null) }
    setHbls(((b.data ?? []) as { id: string; bl_number: string | null; status: string; bl_type: string }[]).map((x) => ({ id: x.id, blNumber: x.bl_number, status: x.status, blType: x.bl_type })))
    const sr = await supabase.from('kl_bl_surrenders').select('bl_id, obl_returned_at, sent_at, confirmed_at').eq('booking_id', bookingId)
    type S = { bl_id: string; obl_returned_at: string | null; sent_at: string | null; confirmed_at: string | null }
    setSurr(sr.error ? null : Object.fromEntries(((sr.data ?? []) as S[]).map((x) => [x.bl_id, { oblAt: x.obl_returned_at, sentAt: x.sent_at, confirmedAt: x.confirmed_at }])))
  }, [bookingId, seesAmounts, isImport])
  useEffect(() => { void load() }, [load])

  if (!gate) return null
  if (gate.missing) return <NotSwitchedOn what="The release gate" file="1006" />

  const pending = gate.requests.find((r) => r.status === 'Pending') ?? null
  const last = gate.requests[0] ?? null
  // An Admin override always opens it; otherwise both the server's answer and the page's rule must say open
  const blOpen = !!gate.override || (gate.problem === null && (rule?.open ?? true))
  const open = blOpen && !doProblem
  const holding = doProblem ?? gate.problem ?? (rule && !rule.open ? rule.reason : null)

  const act = async () => {
    setBusy(true); setMsg('')
    let err: string | null = null
    if (modal === 'ask') err = (await klRpc('kl_request_release', { p_booking: bookingId, p_reason: reason })).error
    else if (modal === 'approve' && pending) err = await decideRelease(pending.id, true, me?.name ?? 'Admin')
    else if (modal === 'approve') err = (await klRpc('override_release', { p_booking: bookingId, p_ff: null, p_reason: reason })).error
    else if (modal === 'decline' && pending) err = await decideRelease(pending.id, false, me?.name ?? 'Admin', reason)
    setBusy(false)
    if (err) { setMsg(err); return }
    window.dispatchEvent(new Event('kl-release-changed'))
    setMsg(modal === 'ask' ? 'Sent to an Admin.' : modal === 'decline' ? 'Declined. The person who asked sees your reason.' : 'Released. The BL and the DO can go out.')
    setModal(null); setReason('')
    void load()
    onChanged?.()
  }
  const originalsBack = async (id: string) => {
    setMsg('')
    const err = await setSurrenderStep(id, 'obl_returned', true)
    setMsg(err ?? 'Originals back. The BL is now on the Surrendered list.')
    void load()
  }
  /** Where a surrendered HBL stands, in a few words (2460). */
  const surrenderLine = (h: { id: string; blType: string; status: string }) => {
    if (!surr || (h.status !== 'Issued' && h.status !== 'Released')) return null
    const s = surr[h.id]
    if (h.blType === 'Original' && !s?.oblAt) return null
    if (h.blType !== 'Original' && h.blType !== 'Surrender') return null
    if (s?.confirmedAt) return `Surrender confirmed by agent ${fmtDateTime(s.confirmedAt)}`
    if (s?.sentAt) return `Surrender sent to agent ${fmtDateTime(s.sentAt)}`
    return 'Surrendered, not sent to the agent yet'
  }
  const releaseBl = async (id: string) => {
    setMsg('')
    const r = await klRpc('kl_release_bl', { p_bl: id })
    setMsg(r.error ?? 'HBL marked as released.')
    void load()
    onChanged?.()
  }

  const row = (label: string, value: React.ReactNode) => (
    <div className="grid grid-cols-[8rem_1fr] gap-3 py-1.5"><span className="text-text-muted">{label}</span><span className="text-text">{value}</span></div>
  )

  return (
    <div className="rounded-card border border-border bg-surface p-5" data-testid="kl-release-gate">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-fs-section font-semibold text-text">Release gate</p>
          <p className="text-fs-caption text-text-muted">Original and telex release BLs, and import DOs, stay locked until the charges are paid</p>
        </div>
        <Chip variant={open ? 'delivered' : 'hold'}>{open ? 'Open' : 'Locked'}</Chip>
      </div>

      <div className="mt-3 text-fs-body">
        {!open && row('Holding it', holding)}
        {gate.unpaid && gate.unpaid.length > 0 && row('Unpaid', gate.unpaid.map((u) => `${u.ref} · ${u.currency} ${u.total.toLocaleString('en-IN')}`).join(', '))}
        {open && !gate.override && row('Why open', rule ? 'The tax invoice is raised and paid' : 'Nothing unpaid is holding it')}
        {gate.override && row('Released by', `${gate.override.approvedBy} · ${fmtDateTime(gate.override.approvedAt)}`)}
        {gate.override && row('Reason given', gate.override.reason)}
        {pending && row('Requested by', `${pending.requestedBy} · ${fmtDateTime(pending.requestedAt)}`)}
        {pending && row('Reason given', pending.reason)}
        {!pending && last?.status === 'Rejected' && row('Last request', `Declined by ${last.decidedBy ?? 'Admin'}: ${last.rejectReason ?? ''}`)}
        {hbls.map((h) => row(`HBL ${h.blNumber ?? ''}`, (
          <span className="flex flex-wrap items-center gap-2">
            <span>{h.status}{h.blType !== 'Draft' ? ` · ${h.blType}` : ''}</span>
            {h.status === 'Issued' && blOpen && mayAsk && <button className="text-fs-caption text-accent hover:underline" onClick={() => void releaseBl(h.id)}>Mark released</button>}
            {surr && h.blType === 'Original' && (h.status === 'Issued' || h.status === 'Released') && !surr[h.id]?.oblAt && blOpen && mayAsk && (
              <button className="text-fs-caption text-accent hover:underline" onClick={() => void originalsBack(h.id)}>Originals back 3/3</button>
            )}
            {surrenderLine(h) && <Link to="/documents?tab=bl&sub=surrendered" className="text-fs-caption text-text-2 hover:underline">{surrenderLine(h)}</Link>}
          </span>
        )))}
      </div>

      {!open && (
        <div className="mt-4 flex flex-wrap gap-2">
          {admin && <Button onClick={() => { setReason(''); setModal('approve') }}>Approve release with reason</Button>}
          {admin && pending && <Button variant="secondary" onClick={() => { setReason(''); setModal('decline') }}>Decline</Button>}
          {!admin && mayAsk && !pending && <Button onClick={() => { setReason(''); setModal('ask') }}>Ask Admin to release</Button>}
          {!admin && pending && <Chip variant="customs">Waiting for an Admin</Chip>}
        </div>
      )}
      {msg && <p className="mt-3 text-fs-body text-text-2">{msg}</p>}
      <p className="mt-3 text-fs-caption text-text-muted">
        Only Admin approves. The request, who decided it and why are kept on the booking and in <Link to="/approvals" className="text-accent hover:underline">Approvals</Link>. Detention keeps running and is billed on return.
      </p>

      <Modal open={!!modal} onClose={() => setModal(null)}
        title={modal === 'ask' ? `Ask to release ${bookingRef}` : modal === 'decline' ? 'Decline the release' : `Release ${bookingRef} before payment`}
        subtitle={modal === 'ask' ? 'An Admin decides. Your reason goes with the request; no amount does.' : modal === 'approve' && pending ? `${pending.requestedBy} asked: ${pending.reason}` : undefined}
        footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setModal(null)}>Cancel</Button>
          <Button disabled={busy || (!(modal === 'approve' && pending) && !reason.trim())} className="disabled:opacity-50" onClick={() => void act()}>
            {modal === 'ask' ? 'Send to Admin' : modal === 'decline' ? 'Decline' : 'Approve release'}</Button></div>}>
        {!(modal === 'approve' && pending) && (
          <label className="block text-fs-body">
            <span className="text-fs-caption text-text-muted">Reason (required)</span>
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} className="mt-1 w-full rounded-input border border-border bg-surface px-3 py-2 text-text"
              placeholder={modal === 'decline' ? 'Tell them why' : 'For example: regular customer, pays every Friday'} />
          </label>
        )}
        {msg && modal && <p className="mt-2 text-fs-body text-chip-hold-fg">{msg}</p>}
      </Modal>
    </div>
  )
}
