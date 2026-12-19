import { useCallback, useEffect, useMemo, useState } from 'react'
import { blockReason, useKlBookingGate } from '../../lib/kycBlock'
import { KycBlockedLine } from '../../components/kyc/KycBlock'
import { Link } from 'react-router-dom'
import { PageHeader } from '../../components/ui/PageHeader'
import { Tabs } from '../../components/ui/Tabs'
import { Card, CardHeader } from '../../components/ui/Card'
import { Chip, type ChipVariant } from '../../components/ui/Chip'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { CsvButton } from '../../components/ui/CsvButton'
import { DateInput } from '../../components/ui/DateInput'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { useAccess } from '../../lib/access'
import { useKlMoney } from '../../lib/klMoney'
import { displayContainerNo } from '../../lib/klDomain'
import { fmtDate } from '../../lib/dates'
import { NotSwitchedOn } from './KlState'
import { klRpc, loadDo, loadDoBoard, type DoRow, type DoState, type KlDo } from './klRelease'
import { useUrlParam } from '../../lib/useUrlState'
import { useInTab } from '../../components/ui/inTab'

/**
 * K15 DO desk. Import delivery orders, issued only when the invoice is paid or an Admin approved the release (1006).
 * The HBL must be released, surrendered or seaway and the line's DO received; customs out of charge is shown but not
 * needed. The DO prints from the booking's Documents tab (main's document engine), which reads the DO number and dates
 * that issuing writes on the booking. The unpaid amount shows only to Admin and kl.amounts.view.
 */
const TABS: DoState[] = ['Arriving', 'Ready to issue', 'Waiting payment', 'Waiting documents', 'Issued']
const STATE_CHIP: Record<DoState, ChipVariant> = { Arriving: 'transit', 'Ready to issue': 'delivered', 'Waiting payment': 'hold', 'Waiting documents': 'customs', Issued: 'arrived' }
const INV_CHIP: Record<DoRow['invoiceState'], ChipVariant> = { Paid: 'delivered', Unpaid: 'hold', Proforma: 'booked', 'No invoice': 'booked' }
const plusDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10) }

export function DoDeskPage() {
  const admin = useIsAdminView()
  const { can } = useAccess()
  const { seesAmounts } = useKlMoney()
  const mayUse = admin || can('kl.do_desk.use')
  const [board, setBoard] = useState<{ rows: DoRow[]; missing: boolean; error: string | null } | null>(null)
  // Ameya (19 Dec): the open tab stays in the address, so a reload keeps it (?sub= when shown inside a merged page's own ?tab=)
  const [tab, setTab] = useUrlParam<DoState>(useInTab() ? 'sub' : 'tab', 'Arriving', (v) => (TABS as string[]).includes(v))
  const [sel, setSel] = useState<string | null>(null)
  const [issuing, setIssuing] = useState(false)
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => { setBoard(await loadDoBoard()) }, [])
  useEffect(() => { void load() }, [load])

  const rows = useMemo(() => board?.rows ?? [], [board])
  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const r of rows) c[r.state] = (c[r.state] ?? 0) + 1
    return c
  }, [rows])
  const shown = useMemo(() => rows.filter((r) => r.state === tab), [rows, tab])
  const row = rows.find((r) => r.bookingId === sel) ?? shown[0] ?? null

  const invoiceText = (r: DoRow) => (r.invoiceState === 'Unpaid' && r.unpaidTotal !== null ? `Unpaid ${r.unpaidCurrency ?? ''} ${r.unpaidTotal.toLocaleString('en-IN')}` : r.invoiceState === 'Proforma' ? 'Proforma sent' : r.invoiceState)
  const csvRows = shown.map((r) => ({
    Booking: r.bookingRef, HBL: r.hblNo ?? '', Consignee: r.consignee ?? '', Vessel: r.vessel ?? '', Arrived: fmtDate(r.arrivedAt), ETA: fmtDate(r.eta),
    Invoice: r.invoiceState, ...(seesAmounts ? { Unpaid: r.unpaidTotal ?? '', Currency: r.unpaidCurrency ?? '' } : {}),
    'Free days till': fmtDate(r.freeTill), DO: r.doNo ?? '', 'Valid till': fmtDate(r.doValidTill), Status: r.state,
  }))

  return (
    <div className="space-y-5">
      <PageHeader title="DO desk" subtitle="Import delivery orders · issued only when the invoice is paid or an Admin approves"
        actions={mayUse ? <Button disabled={!row || row.state !== 'Ready to issue'} className="disabled:opacity-50" title={row?.state !== 'Ready to issue' ? 'Pick a booking that is ready to issue' : undefined} onClick={() => setIssuing(true)}>Issue DO</Button> : undefined} />
      <Tabs tabs={TABS.map((t) => ({ key: t, label: t, badge: counts[t] ?? 0 }))} active={tab} onChange={(k) => { setTab(k as DoState); setSel(null) }} />
      {board?.missing && <NotSwitchedOn what="The DO desk" file="1006" />}
      {board?.error && <p className="text-fs-body text-chip-hold-fg">{board.error}</p>}
      {msg && <div className="rounded-card border border-border bg-surface px-4 py-3 text-fs-body text-text">{msg}</div>}

      {!board?.missing && (
        <Card className="overflow-x-auto">
          <div className="flex justify-end border-b border-border px-4 py-3"><CsvButton filename="do-desk" rows={csvRows} /></div>
          <table className="w-full min-w-[820px] text-fs-body">
            <thead className="bg-surface-head text-left text-fs-caption uppercase tracking-wide text-text-muted">
              <tr>{['Booking · HBL', 'Consignee', 'Vessel · Arrived', 'Invoice', 'Free days till', 'DO'].map((h) => <th key={h} className="px-4 py-2.5 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody>
              {board === null && <tr><td colSpan={6} className="px-4 py-6 text-center text-text-muted">Loading…</td></tr>}
              {board && shown.length === 0 && <tr><td colSpan={6} className="px-4 py-6 text-center text-text-muted">No import booking here.</td></tr>}
              {shown.map((r) => (
                <tr key={r.bookingId} onClick={() => setSel(r.bookingId)} className={`cursor-pointer border-t border-border hover:bg-surface-head ${row?.bookingId === r.bookingId ? 'bg-surface-head' : ''}`}>
                  <td className="px-4 py-2.5">
                    <Link to={`/nvocc/${encodeURIComponent(r.bookingRef)}?tab=documents`} onClick={(e) => e.stopPropagation()} className="font-mono text-text hover:text-accent">{r.bookingRef}</Link>
                    {r.hblNo && <p className="font-mono text-fs-caption text-text-muted">{r.hblNo}</p>}
                  </td>
                  <td className="px-4 py-2.5 text-text">{r.consignee ?? ''}</td>
                  <td className="px-4 py-2.5 text-text">{r.vessel ?? ''}<p className="text-fs-caption text-text-muted">{r.arrivedAt ? `Arrived ${fmtDate(r.arrivedAt)}` : r.eta ? `ETA ${fmtDate(r.eta)}` : ''}</p></td>
                  <td className="px-4 py-2.5"><Chip variant={INV_CHIP[r.invoiceState]}>{invoiceText(r)}</Chip>{r.overrideRelease && <p className="text-fs-caption text-text-muted">Released by Admin</p>}{r.releasePending && <p className="text-fs-caption text-text-muted">Release asked</p>}</td>
                  <td className="px-4 py-2.5 text-text">{fmtDate(r.freeTill)}</td>
                  <td className="px-4 py-2.5"><Chip variant={STATE_CHIP[r.state]}>{r.state === 'Issued' ? `Issued ${fmtDate(r.doIssuedAt)}` : r.state}</Chip></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {!board?.missing && row && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <DoPreview row={row} admin={admin} onDone={(t) => { setMsg(t); void load() }} />
          <ReleaseCheck row={row} mayUse={mayUse} seesAmounts={seesAmounts} onDone={load} />
        </div>
      )}

      <IssueModal row={issuing ? row : null} onClose={() => setIssuing(false)} onDone={(t) => { setIssuing(false); setMsg(t); setTab('Issued'); void load() }} />
    </div>
  )
}

function DoPreview({ row, admin, onDone }: { row: DoRow; admin: boolean; onDone: (msg: string) => void }) {
  const [d, setD] = useState<KlDo | null>(null)
  const [voiding, setVoiding] = useState(false)
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')
  useEffect(() => { let live = true; void loadDo(row.bookingId).then((x) => { if (live) setD(x) }); return () => { live = false } }, [row.bookingId, row.doId])
  const line = (label: string, value: React.ReactNode) => <div className="grid grid-cols-[7rem_1fr] gap-3 py-1.5"><span className="text-text-muted">{label}</span><span className="text-text">{value}</span></div>
  const voidDo = async () => {
    if (!d) return
    const r = await klRpc('kl_void_do', { p_do: d.id, p_reason: reason })
    if (r.error) { setErr(r.error); return }
    setVoiding(false); setReason(''); onDone(`${d.doNo} cancelled.`)
  }
  return (
    <Card>
      <CardHeader title={`DO preview · ${row.bookingRef}`} />
      <div className="px-5 pb-5 text-fs-body">
        <p className="-mt-2 mb-3 text-fs-caption text-text-muted">Printed on Kinetic letterhead from the booking's Documents tab</p>
        {line('DO no.', <span className="font-mono">{d?.doNo ?? `${row.bookingRef}-D01 (on issue)`}</span>)}
        {line('To', d?.toTerminal ?? 'Terminal or CFS, chosen on issue')}
        {line('Deliver to', d?.deliverTo ?? `${row.consignee ?? 'The consignee'} or their CHA`)}
        {d && line('Boxes', <span className="font-mono">{d.boxes.map(displayContainerNo).join(' · ') || '—'}</span>)}
        {line('Free days till', row.freeTill ? `${fmtDate(row.freeTill)} · then CRO tariff` : 'Clock not started')}
        {d && line('Empty return', d.emptyDepot ?? 'Booking return depot')}
        {d && line('Valid till', fmtDate(d.validTill))}
        {d && line('Issued', `${fmtDate(d.issuedAt)}${d.issuedBy ? ` · ${d.issuedBy}` : ''}`)}
        {d && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Link to={`/nvocc/${encodeURIComponent(row.bookingRef)}?tab=documents`} className="rounded-btn border border-border px-3 py-1.5 font-medium text-accent hover:bg-surface-head">Print DO</Link>
            {admin && <Button variant="secondary" size="sm" onClick={() => setVoiding(true)}>Cancel DO</Button>}
          </div>
        )}
      </div>
      <Modal open={voiding} onClose={() => setVoiding(false)} title={`Cancel ${d?.doNo ?? 'the DO'}`} subtitle="A re-issue gets the next number."
        footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setVoiding(false)}>Keep it</Button><Button disabled={!reason.trim()} className="disabled:opacity-50" onClick={() => void voidDo()}>Cancel DO</Button></div>}>
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} className="w-full rounded-input border border-border bg-surface px-3 py-2 text-fs-body text-text" placeholder="Reason (required)" />
        {err && <p className="mt-2 text-fs-body text-chip-hold-fg">{err}</p>}
      </Modal>
    </Card>
  )
}

function ReleaseCheck({ row, mayUse, seesAmounts, onDone }: { row: DoRow; mayUse: boolean; seesAmounts: boolean; onDone: () => void }) {
  const [err, setErr] = useState('')
  const tick = async (check: string, done: boolean) => {
    setErr('')
    const r = await klRpc('kl_set_do_check', { p_booking: row.bookingId, p_check: check, p_done: done })
    if (r.error) setErr(r.error); else onDone()
  }
  const paid = row.invoiceState === 'Paid' || row.invoiceState === 'No invoice'
  const item = (label: string, ok: boolean, text: string, check?: string) => (
    <div className="flex items-center justify-between gap-3 py-2">
      <span className="text-text">{label}</span>
      <span className="flex items-center gap-2">
        {check && mayUse && !row.doId && <button className="text-fs-caption text-accent hover:underline" onClick={() => void tick(check, !ok)}>{ok ? 'Undo' : 'Mark'}</button>}
        <Chip variant={ok ? 'delivered' : 'hold'}>{text}</Chip>
      </span>
    </div>
  )
  return (
    <Card>
      <CardHeader title="Release check" />
      <div className="px-5 pb-5 text-fs-body">
        <p className="-mt-2 mb-2 text-fs-caption text-text-muted">Same gate as the BL release</p>
        {item('Invoice paid in Zoho', paid || row.overrideRelease, row.overrideRelease && !paid ? 'Released by Admin' : row.invoiceState === 'Unpaid' && seesAmounts && row.unpaidTotal !== null ? `Unpaid ${row.unpaidCurrency ?? ''} ${row.unpaidTotal.toLocaleString('en-IN')}` : row.invoiceState === 'Proforma' ? 'Proforma only' : row.invoiceState)}
        {item('HBL surrendered or seaway', row.hblOk, row.hblOk ? 'Done' : 'Not yet', 'hbl_surrendered')}
        {item('Line DO received by Kinetic', row.lineDoReceived, row.lineDoReceived ? 'Received' : 'Not yet', 'line_do_received')}
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-text">Customs out of charge</span>
          <span className="flex items-center gap-2">
            {mayUse && <button className="text-fs-caption text-accent hover:underline" onClick={() => void tick('ooc', !row.ooc)}>{row.ooc ? 'Undo' : 'Mark'}</button>}
            <Chip variant="booked">{row.ooc ? 'Out of charge' : 'Not needed to issue'}</Chip>
          </span>
        </div>
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-text">Detention running</span>
          <Chip variant={row.overDays > 0 ? 'hold' : 'booked'}>{row.overDays > 0 ? `${row.overDays} days over` : 'Within free days'}</Chip>
        </div>
        {err && <p className="mt-2 text-chip-hold-fg">{err}</p>}
        {row.problem && !row.doId && <p className="mt-3 rounded-card bg-surface-head px-3 py-2 text-text-2">{row.problem}</p>}
        <p className="mt-3 rounded-card bg-surface-head px-3 py-2 text-fs-caption text-text-2">
          Unpaid: staff ask an Admin to release from the booking's <Link to={`/nvocc/${encodeURIComponent(row.bookingRef)}?tab=documents`} className="text-accent hover:underline">Documents tab</Link>; an Admin can approve with a reason. Detention keeps running and is billed on return.
        </p>
      </div>
    </Card>
  )
}

function IssueModal({ row, onClose, onDone }: { row: DoRow | null; onClose: () => void; onDone: (msg: string) => void }) {
  const [deliverTo, setDeliverTo] = useState('')
  const [terminal, setTerminal] = useState('')
  const [valid, setValid] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  // 1730 (change 5): while Kinetic's KYC block is on and the customer is short, Issue DO is grey with the reason (running bookings carry on)
  const kyc = useKlBookingGate(row?.bookingId ?? null)
  const kycBlocked = !!kyc?.blocked
  useEffect(() => {
    if (!row) return
    setErr(''); setTerminal('')
    setDeliverTo(row.consignee ? `${row.consignee} or their CHA` : '')
    setValid(row.freeTill && row.freeTill >= plusDays(0) ? row.freeTill : plusDays(7))
  }, [row])
  const issue = async () => {
    if (!row) return
    setBusy(true)
    const r = await klRpc('kl_issue_do', { p_booking: row.bookingId, p_deliver_to: deliverTo, p_valid_till: valid, p_to_terminal: terminal || null, p_empty_depot: null })
    setBusy(false)
    if (r.error) setErr(r.error)
    else onDone(`${String(r.data)} issued. Print it from the booking's Documents tab.`)
  }
  return (
    <Modal open={!!row} onClose={onClose} title={`Issue DO · ${row?.bookingRef ?? ''}`} subtitle="The empty goes back to the booking's return depot."
      footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={busy || !deliverTo.trim() || !valid || kycBlocked} why={kycBlocked && kyc ? `Blocked: ${blockReason(kyc)}` : undefined} className="disabled:opacity-50" onClick={() => void issue()}>Issue DO</Button></div>}>
      <div className="space-y-3 text-fs-body">
        <label className="block"><span className="text-fs-caption text-text-muted">To (terminal or CFS)</span><input value={terminal} onChange={(e) => setTerminal(e.target.value)} className="mt-1 w-full rounded-input border border-border bg-surface px-3 py-2 text-text" placeholder="For example: DP World Nhava Sheva (NSICT)" /></label>
        <label className="block"><span className="text-fs-caption text-text-muted">Deliver to</span><input value={deliverTo} onChange={(e) => setDeliverTo(e.target.value)} className="mt-1 w-full rounded-input border border-border bg-surface px-3 py-2 text-text" /></label>
        <label className="block"><span className="text-fs-caption text-text-muted">Valid till</span><DateInput value={valid} onChange={setValid} className="mt-1 w-48" aria-label="Valid till" /></label>
        {kycBlocked && kyc && <KycBlockedLine partyId={kyc.partyId} partyName={kyc.partyName} status={kyc.status} missing={kyc.missing} what="Issuing the DO is" />}
        {err && <p className="text-chip-hold-fg">{err}</p>}
      </div>
    </Modal>
  )
}
