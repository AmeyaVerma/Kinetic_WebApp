import { useViewCount } from '../../components/list/SaveView'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { blockReason, useKlBookingGate } from '../../lib/kycBlock'
import { KycBlockedLine } from '../../components/kyc/KycBlock'
import { Link } from 'react-router-dom'
import { PageHeader } from '../../components/ui/PageHeader'
import { Tabs } from '../../components/ui/Tabs'
import { Card, CardHeader } from '../../components/ui/Card'
import { Chip, type ChipVariant } from '../../components/ui/Chip'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { DialogFocus } from '../../components/ui/DialogFocus'
import { CsvButton } from '../../components/ui/CsvButton'
import { DateInput } from '../../components/ui/DateInput'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { useAccess } from '../../lib/access'
import { useFeature } from '../../lib/features'
import { isMine, whoName } from '../../lib/deliveryOrders'
import { nvDoTurn } from '../../lib/klWork'
import { useMyLanes } from '../../components/ops/useDeliveryOrders'
import { WorkButton, WorkPill } from '../../components/ops/WorkPills'
import { useModuleOpen } from '../../components/layout/routeAccess'
import { useKlMoney } from '../../lib/klMoney'
import { displayContainerNo } from '../../lib/klDomain'
import { fmtDate, istDay } from '../../lib/dates'
import { NotSwitchedOn } from './KlState'
import { KlReleaseGate } from '../../components/kinetic/KlReleaseGate'
import { klRpc, loadDo, loadDoBoard, type DoRow, type DoState, type KlDo } from './klRelease'
import { SendToCustomer } from '../../components/kinetic/SendToCustomer'
import { klDocPdf } from '../../lib/klPortalDocs'
import { useDataStore } from '../../store/useDataStore'
import { useCurrentUser } from '../../store/useAuthStore'
import { useUrlParam } from '../../lib/useUrlState'
import { useInTab } from '../../components/ui/inTab'

/**
 * K15 DO desk. Import delivery orders, issued only when the one release rule (SQL 3521) says so: invoices made and paid, the agent's confirmation
 * where the agent collects, the original House BL back and the line's DO received. Customs out of charge is shown but not needed. The DO prints from the booking's Documents tab (main's document engine), which reads the DO number and dates
 * that issuing writes on the booking. The unpaid amount shows only to Admin and kl.amounts.view.
 */
const TABS: DoState[] = ['Arriving', 'Ready to issue', 'Waiting payment', 'Waiting documents', 'Issued']
const STATE_CHIP: Record<DoState, ChipVariant> = { Arriving: 'transit', 'Ready to issue': 'delivered', 'Waiting payment': 'hold', 'Waiting documents': 'customs', Issued: 'arrived' }
const LABEL: Partial<Record<DoState, string>> = { 'Waiting payment': 'Waiting for payment or agent', 'Waiting documents': 'Waiting for papers' }
const INV_CHIP: Record<DoRow['invoiceState'], ChipVariant> = { Paid: 'delivered', Unpaid: 'hold', Proforma: 'booked', 'No invoice': 'booked' }
const plusDays = (n: number) => istDay(new Date(Date.now() + n * 86400000))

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
  // whose turn each DO is, and the one button for it (switch delivery_orders); the release itself keeps its one rule in the database
  const turns = useFeature('delivery_orders'), lanes = useMyLanes(), open = useModuleOpen()
  const card = useRef<HTMLDivElement>(null)
  const show = (r: DoRow) => { setSel(r.bookingId); requestAnimationFrame(() => { card.current?.scrollIntoView({ block: 'nearest' }); card.current?.focus({ preventScroll: true }) }) }
  // My work today opens the desk on one booking (?open=)
  const [asked] = useState(() => new URLSearchParams(window.location.search).get('open'))

  // the customer pressed Request DO on the portal (SQL 3823); sending the DO closes it
  const rules = useFeature('portal_rules')
  const [wanted, setWanted] = useState<ReadonlySet<string>>(new Set())
  const load = useCallback(async () => {
    setBoard(await loadDoBoard())
    if (!rules) return
    const { data } = await supabase.rpc('kl_do_asked')
    setWanted(new Set(((data as { booking_id: string }[] | null) ?? []).map((x) => x.booking_id)))
  }, [rules])
  useEffect(() => { void load() }, [load])

  const rows = useMemo(() => board?.rows ?? [], [board])
  const found = asked ? rows.find((r) => r.bookingRef === asked) : undefined, went = useRef(false)
  useEffect(() => { if (found && !went.current) { went.current = true; setTab(found.state); setSel(found.bookingId) } }, [found, setTab])
  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const r of rows) c[r.state] = (c[r.state] ?? 0) + 1
    return c
  }, [rows])
  const shown = useMemo(() => rows.filter((r) => r.state === tab), [rows, tab])
  useViewCount(board ? shown.length : null)
  const row = rows.find((r) => r.bookingId === sel) ?? shown[0] ?? null

  const invoiceText = (r: DoRow) => (r.invoiceState === 'Unpaid' && r.unpaidTotal !== null ? `Unpaid ${r.unpaidCurrency ?? ''} ${r.unpaidTotal.toLocaleString('en-IN')}` : r.invoiceState === 'Proforma' ? 'Proforma sent' : r.invoiceState)
  const turnOf = (r: DoRow) => nvDoTurn(r.needs, { issued: !!r.doId, arriving: r.state === 'Arriving' })
  const turnPill = (r: DoRow) => {
    const t = turnOf(r), mine = isMine(t.who, lanes)
    return <WorkPill tone={mine ? 'danger' : t.who === 'customer' || t.who === 'agent' || t.who === 'containers' ? 'muted' : 'accent'}>{`${mine ? 'You' : whoName(t.who, {})}: ${t.text}`}</WorkPill>
  }
  const rowButton = (r: DoRow) => {
    const t = turnOf(r), booking = `/nvocc/${encodeURIComponent(r.bookingRef)}`
    if (t.act === 'containers') return <WorkButton to={`${booking}?tab=documents`} label={`Print the DO of ${r.bookingRef}`}>Print DO</WorkButton>
    if (t.act === 'release') return mayUse && r.state === 'Ready to issue' ? <WorkButton main onClick={() => { setSel(r.bookingId); setIssuing(true) }} label={`Issue the DO of ${r.bookingRef}`}>Issue DO</WorkButton> : <WorkButton to={booking} label={`Open ${r.bookingRef}`}>Open</WorkButton>
    if (t.text === 'mark it arrived first') return <WorkButton main={isMine(t.who, lanes)} to={`${booking}?tab=container`} label={`Enter the arrival of ${r.bookingRef}`}>Mark arrived</WorkButton>
    if (t.who === 'accounts' || t.who === 'customer') return <WorkButton main={isMine(t.who, lanes)} to={`${booking}?tab=${lanes.accounts || admin ? 'invoicing' : 'documents'}`} label={`${lanes.accounts || admin ? 'Invoices' : 'Open'}: ${r.bookingRef}`}>{lanes.accounts || admin ? 'Invoices' : 'Open'}</WorkButton>
    return <WorkButton main={isMine(t.who, lanes)} onClick={() => show(r)} label={`What the DO of ${r.bookingRef} waits for`}>{t.who === 'agent' ? 'Mark collection' : 'Mark it'}</WorkButton>
  }
  const heads = turns ? ['Booking · HBL', 'Consignee', 'Vessel · Arrived', 'Invoice', 'Waiting on', 'Last free day', 'DO', ''] : ['Booking · HBL', 'Consignee', 'Vessel · Arrived', 'Invoice', 'Waits for', 'Free days till', 'DO']
  const csvRows = shown.map((r) => ({
    Booking: r.bookingRef, HBL: r.hblNo ?? '', Consignee: r.consignee ?? '', Vessel: r.vessel ?? '', Arrived: fmtDate(r.arrivedAt), ETA: fmtDate(r.eta),
    Invoice: r.invoiceState, ...(seesAmounts ? { Unpaid: r.unpaidTotal ?? '', Currency: r.unpaidCurrency ?? '' } : {}),
    ...(turns ? { 'Waiting on': (({ who, text }) => `${whoName(who, {})}: ${text}`)(turnOf(r)) } : {}), 'Waits for': r.doId ? '' : r.waits.join(', '), 'Free days till': fmtDate(r.freeTill), DO: r.doNo ?? '', 'Valid till': fmtDate(r.doValidTill), Status: r.state,
  }))

  return (
    <div className="space-y-5">
      <PageHeader title="DO desk" subtitle="Import delivery orders. Each goes out once its invoices, the House BL and the line’s DO are in order"
        actions={mayUse ? <Button disabled={!row || row.state !== 'Ready to issue'} className="disabled:opacity-50" why="Pick a booking that is ready to issue" onClick={() => setIssuing(true)}>Issue DO</Button> : undefined} />
      <Tabs tabs={TABS.map((t) => ({ key: t, label: LABEL[t] ?? t, badge: counts[t] ?? 0 }))} active={tab} onChange={(k) => { setTab(k as DoState); setSel(null) }} />
      {board?.missing && <NotSwitchedOn what="The DO desk" file="1006" />}
      {board?.error && <p role="alert" className="text-fs-body text-chip-hold-fg">{board.error}</p>}
      {msg && <div role="status" className="rounded-card border border-border bg-surface px-4 py-3 text-fs-body text-text">{msg}</div>}

      {!board?.missing && (
        <Card className="overflow-x-auto">
          <div className="flex justify-end border-b border-border px-4 py-3"><CsvButton filename="do-desk" label="Download delivery orders (CSV)" rows={csvRows} /></div>
          <table className="w-full min-w-[820px] text-fs-body">
            <thead className="bg-surface-head text-left text-fs-caption uppercase tracking-wide text-text-muted">
              <tr>{heads.map((h) => <th key={h || 'act'} scope="col" className="px-4 py-2.5 font-medium">{h || <span className="sr-only">Action</span>}</th>)}</tr>
            </thead>
            <tbody>
              {board === null && <tr><td colSpan={heads.length} className="px-4 py-6 text-center text-text-muted">Loading…</td></tr>}
              {board && shown.length === 0 && <tr><td colSpan={heads.length} className="px-4 py-6 text-center text-text-muted">No import booking here.</td></tr>}
              {shown.map((r) => (
                <tr key={r.bookingId} onClick={() => setSel(r.bookingId)} className={`cursor-pointer border-t border-border hover:bg-surface-head ${row?.bookingId === r.bookingId ? 'bg-surface-head' : ''}`}>
                  <td className="px-4 py-2.5">
                    <Link to={`/nvocc/${encodeURIComponent(r.bookingRef)}?tab=documents`} onClick={(e) => e.stopPropagation()} className="inline-flex min-h-6 items-center font-mono text-text underline-offset-2 hover:underline max-md:min-h-10">{r.bookingRef}</Link>
                    {r.hblNo && <p className="font-mono text-fs-caption text-text-muted">{r.hblNo}</p>}
                    {wanted.has(r.bookingId) && <p><Chip variant="customs">Customer asked for the DO</Chip></p>}
                  </td>
                  <td className="px-4 py-2.5 text-text">{r.consignee ?? ''}</td>
                  <td className="px-4 py-2.5 text-text">{r.vessel ?? ''}<p className="text-fs-caption text-text-muted">{r.arrivedAt ? `Arrived ${fmtDate(r.arrivedAt)}` : r.eta ? `ETA ${fmtDate(r.eta)}` : ''}</p></td>
                  <td className="px-4 py-2.5"><Chip variant={INV_CHIP[r.invoiceState]}>{invoiceText(r)}</Chip>{r.overrideRelease && <p className="text-fs-caption text-text-muted">Released by Admin</p>}{r.releasePending && <p className="text-fs-caption text-text-muted">Release asked</p>}</td>
                  {turns ? <td className="min-w-[260px] max-w-[300px] px-4 py-2.5">{turnPill(r)}{!r.doId && r.problem && <p className="mt-1 text-[12px] text-text-2" title={r.problem} data-testid="do-why">Cannot go out yet: {r.waits.join(', ') || r.problem}</p>}</td>
                    : <td className="px-4 py-2.5 text-[12px] text-text-2">{r.doId ? '' : r.waits.join(', ') || 'Nothing'}</td>}
                  <td className="px-4 py-2.5 text-text">{fmtDate(r.freeTill)}</td>
                  <td className="px-4 py-2.5"><Chip variant={STATE_CHIP[r.state]}>{r.state === 'Issued' ? `Issued ${fmtDate(r.doIssuedAt)}` : LABEL[r.state] ?? r.state}</Chip>
                    <button type="button" aria-pressed={row?.bookingId === r.bookingId} aria-label={`${row?.bookingId === r.bookingId ? 'Shown' : 'Show'} the release of ${r.bookingRef}`} onClick={(e) => { e.stopPropagation(); setSel(r.bookingId) }} className="ml-2 min-h-6 min-w-6 text-[12px] font-semibold text-link hover:underline max-md:!min-h-10 max-md:min-w-10">{row?.bookingId === r.bookingId ? 'Shown' : 'Show'}</button></td>
                  {turns && <td className="px-4 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>{rowButton(r)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {turns && open('freight') && <p className="px-1 text-[13px] text-text-muted">Delivery orders of freight forwarding, which the line gives, are on <Link className="font-semibold text-link hover:underline" to="/delivery-orders">Delivery orders</Link>.</p>}

      {!board?.missing && row && (
        <div ref={card} tabIndex={-1} aria-label={`Release of ${row.bookingRef}`} role="group" className="grid scroll-mt-24 outline-none grid-cols-1 items-start gap-5 lg:grid-cols-2">
          <DoPreview row={row} admin={admin} sends={rules && mayUse && (admin || can('kb.documents.use') || can('kf.documents.use'))} onSent={() => void load()} onDone={(t) => { setMsg(t); void load() }} />
          <div className="space-y-5">
            <KlReleaseGate key={row.bookingId} bookingId={row.bookingId} bookingRef={row.bookingRef} onChanged={() => void load()} />
            <AlsoHere row={row} mayUse={mayUse} onDone={load} />
          </div>
        </div>
      )}

      <IssueModal row={issuing ? row : null} onClose={() => setIssuing(false)} onDone={(t) => { setIssuing(false); setMsg(t); setTab('Issued'); void load() }} />
    </div>
  )
}

function DoPreview({ row, admin, sends, onSent, onDone }: { row: DoRow; admin: boolean; sends: boolean; onSent: () => void; onDone: (msg: string) => void }) {
  const me = useCurrentUser()
  const makePdf = async () => {
    await useDataStore.getState().fetchBookings() // the DO number and dates are on the booking since it was issued
    const b = useDataStore.getState().bookings.find((x) => x.dbId === row.bookingId)
    if (!b) throw new Error('The booking could not be read just now. Try again.')
    return { blob: await klDocPdf(b, 'do', me?.name ?? ''), name: `${row.bookingRef}_DO.pdf` }
  }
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
        {line('Free days till', row.freeTill ? `${fmtDate(row.freeTill)} · then CRO tariff` : row.arrivedAt ? 'Free days not checked yet, see Container info' : 'Clock not started')}
        {d && line('Empty return', d.emptyDepot ?? 'Not set: no return depot was on the booking')}
        {d && line('Valid till', fmtDate(d.validTill))}
        {d && line('Issued', `${fmtDate(d.issuedAt)}${d.issuedBy ? ` · ${d.issuedBy}` : ''}`)}
        {d && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Link to={`/nvocc/${encodeURIComponent(row.bookingRef)}?tab=documents`} className="rounded-btn border border-border px-3 py-1.5 font-medium text-accent hover:bg-surface-head">Print DO</Link>
            {admin && <Button variant="secondary" size="sm" onClick={() => setVoiding(true)}>Cancel DO</Button>}
            {sends && <SendToCustomer key={row.bookingId} bookingId={row.bookingId} slot="DO" make={makePdf} onSent={onSent} />}
          </div>
        )}
      </div>
      <Modal open={voiding} onClose={() => setVoiding(false)} title={`Cancel ${d?.doNo ?? 'the DO'}`} subtitle="A re-issue gets the next number."
        footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setVoiding(false)}>Keep it</Button><Button disabled={!reason.trim()} className="disabled:opacity-50" onClick={() => void voidDo()}>Cancel DO</Button></div>}>
        <DialogFocus />
        <textarea aria-label="Reason (required)" aria-invalid={!!err} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} className="w-full rounded-input border border-border bg-surface px-3 py-2 text-fs-body text-text" placeholder="Reason (required)" />
        {err && <p role="alert" className="mt-2 text-fs-body text-chip-hold-fg">{err}</p>}
      </Modal>
    </Card>
  )
}

/** Customs and detention, beside the release card: neither holds the DO */
function AlsoHere({ row, mayUse, onDone }: { row: DoRow; mayUse: boolean; onDone: () => void }) {
  const [err, setErr] = useState('')
  const ooc = async () => {
    setErr('')
    const r = await klRpc('kl_set_do_check', { p_booking: row.bookingId, p_check: 'ooc', p_done: !row.ooc })
    if (r.error) setErr(r.error); else onDone()
  }
  return (
    <Card className="divide-y divide-[color:var(--row-line)] text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-5">
        <span className="font-medium text-text">Customs out of charge <span className="font-normal text-text-muted">(does not hold the DO)</span></span>
        <span className="flex items-center gap-3">
          {mayUse && <button type="button" className="min-h-6 font-semibold text-link hover:underline max-md:min-h-10" onClick={() => void ooc()}>{row.ooc ? 'Take the mark away' : 'Mark'}</button>}
          <Chip className="!text-[12px]" variant={row.ooc ? 'delivered' : 'booked'}>{row.ooc ? 'Out of charge' : 'Not yet'}</Chip>
        </span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-5">
        <span className="font-medium text-text">Detention <span className="font-normal text-text-muted">(billed on return)</span></span>
        <Chip className="!text-[12px]" variant={row.overDays > 0 ? 'hold' : 'booked'}>{row.overDays > 0 ? `${row.overDays} days over` : 'Within free days'}</Chip>
      </div>
      {err && <p role="alert" className="px-4 py-3 font-medium text-danger md:px-5">{err}</p>}
    </Card>
  )
}

type Has = { return_depot_id: string | null; igm_no: string | null; hbl_date: string | null; hbl_no: string | null; cha_id: string | null }
const TERMINAL = 'terminal or CFS'
function IssueModal({ row, onClose, onDone }: { row: DoRow | null; onClose: () => void; onDone: (msg: string) => void }) {
  const [deliverTo, setDeliverTo] = useState('')
  const [terminal, setTerminal] = useState('')
  const [valid, setValid] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  // 1730 (change 5): while Kinetic's KYC block is on and the customer is short, Issue DO is grey with the reason (running bookings carry on)
  const kyc = useKlBookingGate(row?.bookingId ?? null)
  const kycBlocked = !!kyc?.blocked
  // what the DO will print blank is said here first: without a return depot it is silent about the empty
  const [has, setHas] = useState<Has | null>(null), depot = has ? !!has.return_depot_id : null
  useEffect(() => {
    if (!row) return
    let live = true
    setHas(null)
    void Promise.resolve(supabase.from('bookings').select('return_depot_id, igm_no, hbl_date, hbl_no, cha_id').eq('id', row.bookingId).maybeSingle()).then(({ data, error }) => { if (live && !error) setHas((data as Has | null) ?? null) }, () => undefined)
    return () => { live = false }
  }, [row])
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
  const blanks = has ? ([[terminal.trim(), TERMINAL], [has.hbl_no, 'B/L number'], [has.hbl_date, 'B/L date'], [has.igm_no, 'IGM number'], [has.cha_id, 'CHA']] as [string | null, string][]).filter(([v]) => !v?.trim()).map(([, t]) => t) : []
  return (
    <Modal open={!!row} onClose={onClose} title={`Issue DO · ${row?.bookingRef ?? ''}`} subtitle={depot === false ? undefined : "The empty goes back to the booking's return depot."}
      footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={busy || !deliverTo.trim() || !valid || kycBlocked} why={kycBlocked && kyc ? `Blocked: ${blockReason(kyc)}` : undefined} className="disabled:opacity-50" onClick={() => void issue()}>Issue DO</Button></div>}>
      <DialogFocus />
      <div className="space-y-3 text-fs-body">
        <label className="block"><span className="text-fs-caption text-text-muted">To (terminal or CFS)</span><input value={terminal} onChange={(e) => setTerminal(e.target.value)} className="mt-1 w-full rounded-input border border-border bg-surface px-3 py-2 text-text" placeholder="For example: DP World Nhava Sheva (NSICT)" /></label>
        <label className="block"><span className="text-fs-caption text-text-muted">Deliver to</span><input value={deliverTo} onChange={(e) => setDeliverTo(e.target.value)} className="mt-1 w-full rounded-input border border-border bg-surface px-3 py-2 text-text" /></label>
        <label className="block"><span className="text-fs-caption text-text-muted">Valid till</span><DateInput value={valid} onChange={setValid} className="mt-1 w-48" aria-label="Valid till" /></label>
        {blanks.length > 0 && row && <p role="status" data-testid="do-blanks" className="text-amber-800 dark:text-amber-200">Will print blank: {blanks.join(', ')}.{blanks.some((b) => b !== TERMINAL) && <> <Link className="font-semibold underline" to={`/nvocc/${encodeURIComponent(row.bookingRef)}?tab=shipment`}>Fill in the booking first</Link></>}</p>}
        {depot === false && row && <p role="status" className="text-chip-hold-fg">No return depot is set on this booking, so the DO will not say where the empty goes. <Link className="font-semibold underline" to={`/nvocc/${encodeURIComponent(row.bookingRef)}?tab=shipment`}>Set it on the booking first</Link></p>}
        {kycBlocked && kyc && <KycBlockedLine partyId={kyc.partyId} partyName={kyc.partyName} status={kyc.status} missing={kyc.missing} what="Issuing the DO is" />}
        {err && <p role="alert" className="text-chip-hold-fg">{err}</p>}
      </div>
    </Modal>
  )
}
