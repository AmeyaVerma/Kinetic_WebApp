import { RowOpen } from '../../../components/ui/RowOpen'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Card } from '../../../components/ui/Card'
import { Chip, type ChipVariant } from '../../../components/ui/Chip'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { Tabs } from '../../../components/ui/Tabs'
import { DateInput } from '../../../components/ui/DateInput'
import { CsvButton } from '../../../components/ui/CsvButton'
import { fmtDate, fmtDateTime } from '../../../lib/dates'
import { CustomerUploads } from '../../../components/portal/CustomerUploads'
import { fetchDownloadUrl, startDownload } from '../../../lib/portalDownload'
import { loadPortalData, type PortalBooking, type PortalDocument } from '../../../lib/portal'
import {
  NEXT_STEP_LABEL, boxNo, call, docLabel, inr, invoicesWithFile, loadCustomerBooking, rows,
  type BoxClock, type BoxWithMe, type CustBooking, type CustBookingDetail, type CustInvoice, type PortalMe,
} from './klPortal'
import { Field, INPUT, Kpi, Msg, Note, Steps, TD, TH, Title } from './PortalBits'
import { MyRequests } from './MyRequests'
import { RequestBooking, RequestBookingPage } from './RequestBooking'
import { loadDocAsks, openAsks, type DocAsk } from '../../../components/portalShell/portalApi'
import { DocAsksBanner, DocAsksList } from '../../../components/portalShell/DocAsks'

/**
 * P01 My bookings and P02 Import booking and DO (Kinetic customer portal, SQL 1010).
 * The customer sees only their own bookings (the database filters them), their own invoices and their boxes' free days.
 * Every action (request a booking, approve the HBL, request the DO, send a payment proof) is a request Kinetic accepts.
 */
const STATUS_CHIP: Record<string, ChipVariant> = {
  Booked: 'booked', 'CRO issued': 'booked', 'Empty out': 'transit', 'Gated in': 'transit', 'BL approved': 'transit', Sailed: 'transit',
  'BL released': 'transit', Arrived: 'arrived', Delivered: 'delivered', 'Empty returned': 'delivered', Hold: 'hold', Cancelled: 'hold',
}
const done = (s: string) => s === 'Empty returned' || s === 'Cancelled'

/**
 * `tab` and `onTab` given: the page is driven by the portal frame's menu (portal phase 4) and draws no tab bar of its own.
 * Left out: the tab bar shows, as before.
 */
export function CustomerPortal({ me, userId, tab: shownTab, onTab, navKey, money = true }: { me: PortalMe; userId: string; /** false: this login sees no invoice or amount (SQL 3624 sends none either). */ money?: boolean; tab?: string; onTab?: (k: string) => void; navKey?: string }) {
  const [ownTab, setOwnTab] = useState('bookings')
  const tab = shownTab ?? ownTab
  const [open, setOpen] = useState<string | null>(null)
  // A menu press closes an open booking, even on the page already showing.
  useEffect(() => { setOpen(null) }, [shownTab, navKey])
  const [bookings, setBookings] = useState<CustBooking[] | null>(null)
  const [invoices, setInvoices] = useState<CustInvoice[]>([])
  const [boxes, setBoxes] = useState<BoxWithMe[]>([])
  const [err, setErr] = useState('')

  const load = useCallback(async () => {
    const [b, i, x] = await Promise.all([rows<CustBooking>('kl_customer_my_bookings'), rows<CustInvoice>('kl_customer_invoices', { p_booking: null }), rows<BoxWithMe>('kl_customer_boxes_with_me')])
    setBookings(b.rows); setInvoices(i.rows); setBoxes(x.rows)
    setErr(b.error ?? i.error ?? x.error ?? '')
  }, [])
  useEffect(() => { void load() }, [load])

  const unpaid = invoices.filter((i) => i.status === 'Unpaid')
  const active = (bookings ?? []).filter((b) => !done(b.status))
  const waiting = (bookings ?? []).filter((b) => b.next_step)

  const tabs = [
    { key: 'bookings', label: 'My bookings', badge: active.length },
    { key: 'request', label: 'Request a booking' },
    ...(money ? [{ key: 'invoices', label: 'Invoices', badge: unpaid.length || undefined }] : []),
    { key: 'documents', label: 'Documents' },
    { key: 'boxes', label: 'Boxes with me', badge: boxes.length || undefined },
  ]
  const go = (k: string) => { setOpen(null); if (onTab) onTab(k); else setOwnTab(k) }

  return (
    <div className="space-y-5">
      {!onTab && <Tabs tabs={tabs} active={open ? 'bookings' : tab} onChange={go} />}
      {err && <Msg text={err} />}
      {open ? (
        <BookingDetail id={open} money={money} party={me.partyName ?? ''} onBack={() => { setOpen(null); void load() }} />
      ) : tab === 'bookings' ? (
        <MyBookings me={me} money={money} bookings={bookings} invoices={invoices} unpaid={unpaid} boxes={boxes} waiting={waiting} active={active} onOpen={setOpen} onTab={go} onSent={() => void load()} />
      ) : tab === 'request' ? (
        <RequestBookingPage onSent={() => void load()} onDone={() => go('bookings')} />
      ) : tab === 'invoices' && money ? (
        <InvoicesTab invoices={invoices} onOpen={setOpen} />
      ) : tab === 'documents' ? (
        <DocumentsTab userId={userId} invoices={invoices} />
      ) : (
        <BoxesTab boxes={boxes} onOpen={setOpen} />
      )}
    </div>
  )
}

function toPay(unpaid: CustInvoice[]) {
  const by = new Map<string, number>()
  for (const i of unpaid) by.set(i.currency, (by.get(i.currency) ?? 0) + Number(i.total ?? 0))
  return [...by.entries()]
}

function MyBookings({ me, money, bookings, invoices, unpaid, boxes, waiting, active, onOpen, onTab, onSent }: {
  me: PortalMe; money: boolean; bookings: CustBooking[] | null; invoices: CustInvoice[]; unpaid: CustInvoice[]; boxes: BoxWithMe[]; waiting: CustBooking[]; active: CustBooking[]
  onOpen: (id: string) => void; onTab: (k: string) => void; onSent: () => void
}) {
  const [showAll, setShowAll] = useState(false)
  const pay = toPay(unpaid)
  const dueFirst = unpaid.map((i) => i.due_date).filter(Boolean).sort()[0] ?? null
  const lefts = boxes.flatMap((b) => (b.free_left === null ? [] : [b.free_left])), minLeft = lefts.length ? Math.min(...lefts) : null
  const list = showAll ? bookings ?? [] : active
  const csv = invoices.map((i) => ({ Invoice: i.number ?? '', Booking: i.booking_ref, Kind: i.kind ?? '', Date: fmtDate(i.invoice_date), Due: fmtDate(i.due_date), Currency: i.currency, Amount: i.total ?? '', Status: i.status }))
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-text">My bookings</h1>
          <p className="text-fs-body text-text-muted">{me.partyName} · everything you ship with Kinetic Line</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {money && <CsvButton filename="kinetic-statement" rows={csv} label="Download statement" />}
          <Button onClick={() => onTab('request')}>Request a booking</Button>
        </div>
      </div>
      <div className={`grid grid-cols-2 gap-3 ${money ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
        <Kpi label="Active bookings" value={active.length} note={`${active.filter((b) => b.direction === 'Export').length} export · ${active.filter((b) => b.direction === 'Import').length} import`} />
        <Kpi label="Waiting for you" value={waiting.length} tone={waiting.length ? 'warn' : undefined}
          note={waiting.length ? Object.entries(waiting.reduce<Record<string, number>>((m, b) => { const k = NEXT_STEP_LABEL[b.next_step!]; m[k] = (m[k] ?? 0) + 1; return m }, {})).map(([k, n]) => `${n} ${k.toLowerCase()}`).join(' · ') : 'Nothing'} />
        <Kpi label="Boxes with you" value={boxes.length} note={minLeft === null ? 'None out' : `Fewest free days left: ${minLeft}`} tone={minLeft !== null && minLeft <= 1 ? 'warn' : undefined} />
        {money && <Kpi label="To pay" value={pay.length ? pay.map(([c, v]) => inr(c, v)).join(' + ') : '0'} tone={pay.length ? 'warn' : undefined}
          note={unpaid.length ? `${unpaid.length} invoice${unpaid.length > 1 ? 's' : ''}${dueFirst ? ` · due ${fmtDate(dueFirst)}` : ''}` : 'All paid'} />}
      </div>
      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <Card className="overflow-hidden">
          {bookings === null ? <p className="p-5 text-fs-body text-text-muted">Loading…</p> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px]">
                <thead><tr className="border-b border-border bg-surface-head"><th className={TH}>Booking</th><th className={TH}>Route</th><th className={TH}>Boxes</th><th className={TH}>Status</th><th className={TH}>Your next step</th></tr></thead>
                <tbody>
                  {list.map((b) => (
                    <tr key={b.booking_id} className="cursor-pointer border-b border-border last:border-0 hover:bg-accent-tint" onClick={() => onOpen(b.booking_id)}>
                      <td className={TD}><span className="font-mono font-medium"><RowOpen onOpen={() => onOpen(b.booking_id)}>{b.booking_ref}</RowOpen></span>
                        <span className="block text-fs-caption text-text-muted">{b.direction} · {b.direction === 'Import' && b.eta ? `arrives ${fmtDate(b.eta)}` : b.etd ? `ETD ${fmtDate(b.etd)}` : 'no date yet'}</span></td>
                      <td className={TD}>{b.pol ?? '?'} → {b.pod ?? '?'}</td>
                      <td className={`${TD} whitespace-nowrap`}>{b.boxes ?? ''}</td>
                      <td className={TD}><Chip variant={STATUS_CHIP[b.status] ?? 'booked'}>{b.status}</Chip></td>
                      <td className={TD}>{b.next_step ? <button className="font-medium text-chip-customs-fg underline-offset-2 hover:underline">{NEXT_STEP_LABEL[b.next_step]}</button> : <span className="text-text-muted">Nothing</span>}</td>
                    </tr>
                  ))}
                  {list.length === 0 && <tr><td colSpan={5} className="px-5 py-10 text-center text-fs-body text-text-muted">No bookings yet.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5 text-fs-caption text-text-muted">
            <span>Showing {list.length} of {(bookings ?? []).length} · only {me.partyName} bookings show here.</span>
            {(bookings ?? []).length > active.length && <button className="text-accent" onClick={() => setShowAll(!showAll)}>{showAll ? 'Show active only' : 'Show closed too'}</button>}
          </div>
        </Card>
        <RequestBooking onSent={onSent} />
      </div>
      <MyRequests />
    </>
  )
}

const EXPORT_STEPS = ['Booked', 'Empty out', 'Gated in', 'Sailed', 'Arrived', 'Boxes returned']
const IMPORT_STEPS = ['Booked', 'Sailed', 'Arrived', 'Paid', 'DO issued', 'Boxes returned']
function reached(b: CustBookingDetail, paid: boolean): number {
  const s = b.status
  if (b.direction === 'Import') {
    if (s === 'Empty returned') return 5
    if (b.do) return 4
    if (paid && ['Arrived', 'Delivered'].includes(s)) return 3
    if (['Arrived', 'Delivered'].includes(s)) return 2
    if (['Sailed', 'BL released'].includes(s)) return 1
    return 0
  }
  return ({ Booked: 0, 'CRO issued': 0, 'Empty out': 1, 'Gated in': 2, 'BL approved': 2, Sailed: 3, 'BL released': 3, Arrived: 4, Delivered: 4, 'Empty returned': 5 } as Record<string, number>)[s] ?? 0
}

function BookingDetail({ id, party, money, onBack }: { id: string; party: string; money: boolean; onBack: () => void }) {
  const [b, setB] = useState<CustBookingDetail | null>(null)
  const [inv, setInv] = useState<CustInvoice[]>([])
  const [clock, setClock] = useState<BoxClock[]>([])
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const [modal, setModal] = useState<null | 'do' | 'proof' | 'hbl_change'>(null)
  const load = useCallback(async () => {
    const [x, i, c] = await Promise.all([loadCustomerBooking(id), rows<CustInvoice>('kl_customer_invoices', { p_booking: id }), rows<BoxClock>('kl_customer_box_clock', { p_booking: id })])
    setB(x.b); setInv(i.rows); setClock(c.rows); setErr(x.error ?? i.error ?? c.error ?? '')
  }, [id])
  useEffect(() => { void load() }, [load])
  const paid = useMemo(() => inv.some((i) => i.kind === 'Tax Invoice' && i.status === 'Paid') && !inv.some((i) => i.kind === 'Tax Invoice' && i.status === 'Unpaid'), [inv])
  if (!b) return <div className="space-y-3"><button className="text-fs-body text-accent" onClick={onBack}>‹ My bookings</button>{err ? <Msg text={err} /> : <p className="text-fs-body text-text-muted">Loading…</p>}</div>

  const ask = async (type: string, payload: Record<string, unknown>, sent: string) => {
    setErr(''); setOk('')
    const e = await call('kl_portal_request', { p_type: type, p_booking: id, p_payload: payload, p_entity: null })
    if (e) { setErr(e); return false }
    setOk(sent); setModal(null); void load(); return true
  }
  const awaitingHbl = b.hbl?.lifecycle === 'Awaiting approval'
  const doState = b.do ? 'Issued' : b.do_requested ? 'Requested' : b.do_problem ? 'Waiting for payment' : 'Ready to request'
  const clockStartWord = b.direction === 'Import' ? 'Discharged' : 'Picked up'
  return (
    <div className="space-y-4">
      <button className="text-fs-body text-accent" onClick={onBack}>‹ My bookings</button>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-mono text-xl font-semibold text-text">{b.booking_ref}</h1>
            <Chip variant="booked">{b.direction}</Chip>
            <Chip variant={STATUS_CHIP[b.status] ?? 'booked'}>{b.status}</Chip>
          </div>
          <p className="mt-1 text-fs-body text-text-muted">
            {[`${b.pol ?? '?'} → ${b.pod ?? '?'}`, [b.line, b.vessel, b.voyage].filter(Boolean).join(' '), b.direction === 'Import' ? (b.eta ? `arrives ${fmtDate(b.eta)}` : '') : (b.etd ? `ETD ${fmtDate(b.etd)}` : ''), b.boxes].filter(Boolean).join(' · ')}
          </p>
        </div>
        {b.direction === 'Import' && !b.do && <Button disabled={b.do_requested} why={b.do_requested ? 'Your DO request is with Kinetic' : undefined} onClick={() => setModal('do')}>{b.do_requested ? 'DO requested' : 'Request DO'}</Button>}
      </div>
      {b.direction === 'Import' && !money
        ? <Steps steps={IMPORT_STEPS.filter((s) => s !== 'Paid')} reached={((r) => (r > 2 ? r - 1 : r))(reached(b, false))} />
        : <Steps steps={b.direction === 'Import' ? IMPORT_STEPS : EXPORT_STEPS} reached={reached(b, paid)} />}
      <Msg text={err} /><Msg text={ok} ok />

      {awaitingHbl && (
        <Card className="space-y-3 p-4">
          <Title>HBL draft to approve</Title>
          <p className="text-fs-body text-text-2">Kinetic sent you the draft house bill of lading{b.hbl?.number ? ` ${b.hbl.number}` : ''} by email. Check it, then approve it or ask for a change.</p>
          {b.hbl_approve_pending ? <Note>Your approval is with Kinetic.</Note> : (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => ask('bl_approve', { bl_id: b.hbl?.id, note: 'HBL draft approved' }, 'Approval sent. Kinetic finalises the HBL.')}>Approve HBL draft</Button>
              <Button variant="secondary" onClick={() => setModal('hbl_change')}>Ask for a change</Button>
            </div>
          )}
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {money && <Card className="overflow-hidden">
          <div className="p-4 pb-2"><Title>Invoices</Title><p className="text-fs-caption text-text-muted">{b.direction === 'Import' ? 'Pay before the DO can be issued' : 'Your invoices on this booking'}</p></div>
          <div className="overflow-x-auto px-4">
            <table className="w-full min-w-[420px] rounded-card border border-border">
              <thead><tr className="border-b border-border bg-surface-head"><th className={TH}>Invoice</th><th className={TH}>Date</th><th className={`${TH} text-right`}>Amount</th><th className={TH}>Status</th></tr></thead>
              <tbody>
                {inv.map((i) => (
                  <tr key={i.invoice_id} className="border-b border-border last:border-0">
                    <td className={TD}><span className="font-mono">{i.number}</span><span className="block text-fs-caption text-text-muted">{i.kind}</span></td>
                    <td className={`${TD} font-mono`}>{fmtDate(i.invoice_date)}</td>
                    <td className={`${TD} text-right font-mono`}>{inr(i.currency, i.total)}</td>
                    <td className={TD}><Chip variant={i.status === 'Paid' ? 'delivered' : i.status === 'Unpaid' ? 'customs' : 'booked'}>{i.status}</Chip></td>
                  </tr>
                ))}
                {inv.length === 0 && <tr><td colSpan={4} className="px-3 py-6 text-center text-fs-body text-text-muted">No invoice yet.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 p-4">
            <p className="max-w-sm text-fs-caption text-text-muted">Pay by NEFT to the account on the invoice, then send the payment details. Accounts confirms it.</p>
            {inv.some((i) => i.status === 'Unpaid') && <Button variant="secondary" onClick={() => setModal('proof')}>Send payment proof</Button>}
          </div>
        </Card>}

        {b.direction === 'Import' ? (
          <Card className="space-y-3 p-4">
            <div className="flex items-start justify-between gap-2"><Title>Delivery order</Title><Chip variant={b.do ? 'delivered' : b.do_problem && !b.do_requested ? 'customs' : 'transit'}>{doState}</Chip></div>
            <dl className="grid grid-cols-[110px_1fr] gap-y-2 text-fs-body">
              <dt className="text-text-muted">DO to</dt><dd className="text-text">{b.do?.deliver_to ?? `${party} or your CHA`}</dd>
              {b.do && <><dt className="text-text-muted">DO number</dt><dd className="font-mono text-text">{b.do.number}</dd></>}
              <dt className="text-text-muted">Valid till</dt><dd className="text-text">{b.do ? fmtDate(b.do.valid_till) : clock[0]?.first_charge_date ? `Free days end · ${fmtDate(dayBefore(clock[0].first_charge_date))}` : 'Set when issued'}</dd>
              <dt className="text-text-muted">Boxes</dt><dd className="font-mono text-text">{(b.do?.boxes?.length ? b.do.boxes : clock.map((c) => c.container_no)).map(boxNo).join(' · ') || '—'}</dd>
            </dl>
            <Note>{b.do ? 'The DO is issued. Kinetic sends it to you by email.' : 'Request DO is open now. Kinetic issues the DO once the invoice is paid; you get it here and by email.'}</Note>
          </Card>
        ) : (
          <Card className="space-y-2 p-4">
            <Title>Bill of lading</Title>
            <p className="text-fs-body text-text-2">{b.hbl ? `HBL ${b.hbl.number ?? '(number on issue)'} · ${b.hbl.status === 'Released' ? 'released' : b.hbl.lifecycle === 'Approved' ? 'approved by you' : b.hbl.lifecycle === 'Awaiting approval' ? 'draft waiting for you' : 'being prepared'}` : 'Kinetic sends the HBL draft for your approval once the boxes are gated in.'}</p>
          </Card>
        )}
      </div>

      <Card className="overflow-hidden">
        <div className="p-4 pb-2"><Title>Boxes and free days</Title>
          <p className="text-fs-caption text-text-muted">{b.direction === 'Import' ? `Free days count from discharge at ${b.pod ?? 'the port'}` : 'Free days count from pick-up at the depot'}</p></div>
        <div className="overflow-x-auto px-4 pb-2">
          <table className="w-full min-w-[720px] rounded-card border border-border">
            <thead><tr className="border-b border-border bg-surface-head"><th className={TH}>Container</th><th className={TH}>Type</th><th className={TH}>{clockStartWord}</th><th className={`${TH} text-right`}>Free days</th><th className={`${TH} text-right`}>Days used</th><th className={`${TH} text-right`}>Left</th><th className={TH}>Return empty to</th><th className={TH}>If late</th></tr></thead>
            <tbody>
              {clock.map((c) => (
                <tr key={c.container_no} className="border-b border-border last:border-0">
                  <td className={`${TD} font-mono`}>{boxNo(c.container_no)}</td>
                  <td className={TD}>{c.size_group ?? ''}</td>
                  <td className={`${TD} font-mono`}>{c.clock_start ? fmtDate(c.clock_start) : 'Not yet'}</td>
                  <td className={`${TD} text-right font-mono`}>{c.free_days ?? 'To be confirmed'}</td>
                  <td className={`${TD} text-right font-mono`}>{c.clock_start ? c.days_used : ''}</td>
                  <td className={`${TD} text-right font-mono ${c.free_left !== null && c.free_left <= 1 && c.clock_start && !c.clock_end ? 'text-chip-customs-fg' : ''}`}>{c.clock_end ? 'Returned' : c.clock_start ? c.free_left ?? '' : ''}</td>
                  <td className={TD}>{b.return_depot ?? 'As on your DO'}</td>
                  <td className={`${TD} text-text-muted`}>{c.rate_from_first_charge != null && c.first_charge_date ? `${c.currency ?? 'USD'} ${c.rate_from_first_charge} per day from ${fmtDate(c.first_charge_date)}` : ''}</td>
                </tr>
              ))}
              {clock.length === 0 && <tr><td colSpan={8} className="px-3 py-6 text-center text-fs-body text-text-muted">No boxes on this booking yet.</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="px-4 pb-4 text-fs-caption text-text-muted">Detention is your charge under the tariff on your booking. Return the box with an EIR; the day count stops on the depot&apos;s gate-in time.</p>
      </Card>

      <TextAsk open={modal === 'do'} title="Request the DO" label="Who collects it (you or your CHA), and anything Kinetic should know" required={false}
        onClose={() => setModal(null)} onSend={(t) => ask('do_request', { note: t || 'Please issue the DO' }, 'DO request sent.')} />
      <TextAsk open={modal === 'hbl_change'} title="Ask for a change to the HBL" label="What should change on the HBL" required
        onClose={() => setModal(null)} onSend={(t) => ask('bl_change', { bl_id: b.hbl?.id, note: t }, 'Change request sent.')} />
      <ProofModal open={modal === 'proof'} invoices={inv.filter((i) => i.status === 'Unpaid')} onClose={() => setModal(null)}
        onSend={(p) => ask('payment_proof', p, 'Payment details sent. Accounts confirms them.')} />
    </div>
  )
}

function TextAsk({ open, title, label, required, onClose, onSend }: { open: boolean; title: string; label: string; required: boolean; onClose: () => void; onSend: (t: string) => Promise<boolean> }) {
  const [t, setT] = useState('')
  const [e, setE] = useState('')
  return (
    <Modal open={open} onClose={onClose} title={title}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={async () => { if (required && !t.trim()) { setE('Type what you need.'); return } if (await onSend(t.trim())) setT('') }}>Send</Button></>}>
      <Field label={label} required={required}><textarea className={INPUT} rows={4} value={t} onChange={(x) => setT(x.target.value)} /></Field>
      <Msg text={e} />
    </Modal>
  )
}

function ProofModal({ open, invoices, onClose, onSend }: { open: boolean; invoices: CustInvoice[]; onClose: () => void; onSend: (p: Record<string, unknown>) => Promise<boolean> }) {
  const [inv, setInv] = useState('')
  const [ref, setRef] = useState('')
  const [on, setOn] = useState('')
  const [file, setFile] = useState('')
  const [e, setE] = useState('')
  const send = async () => {
    const pick = inv || invoices[0]?.invoice_id || ''
    if (!pick || !ref.trim() || !on) { setE('Choose the invoice and type the bank reference and the date.'); return }
    const i = invoices.find((x) => x.invoice_id === pick)
    if (await onSend({ invoice_id: pick, invoice_no: i?.number ?? null, reference: ref.trim(), paid_on: on, file_name: file.trim() || null, note: `Paid ${i?.number ?? ''}, ref ${ref.trim()}` })) { setRef(''); setOn(''); setFile('') }
  }
  return (
    <Modal open={open} onClose={onClose} title="Send payment proof" subtitle="Accounts matches it with the bank and confirms"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={send}>Send</Button></>}>
      <div className="space-y-3">
        <Field label="Invoice" required><select className={INPUT} value={inv || invoices[0]?.invoice_id || ''} onChange={(x) => setInv(x.target.value)}>{invoices.map((i) => <option key={i.invoice_id} value={i.invoice_id}>{i.number}</option>)}</select></Field>
        <Field label="Bank reference (UTR)" required><input className={INPUT} value={ref} onChange={(x) => setRef(x.target.value)} /></Field>
        <Field label="Paid on" required><DateInput value={on} onChange={setOn} aria-label="Paid on" /></Field>
        <Field label="Receipt file name" hint="Upload the receipt under Documents first, then type its name here."><input className={INPUT} value={file} onChange={(x) => setFile(x.target.value)} /></Field>
        <Msg text={e} />
      </div>
    </Modal>
  )
}

function InvoicesTab({ invoices, onOpen }: { invoices: CustInvoice[]; onOpen: (id: string) => void }) {
  const csv = invoices.map((i) => ({ Invoice: i.number ?? '', Booking: i.booking_ref, Kind: i.kind ?? '', Date: fmtDate(i.invoice_date), Due: fmtDate(i.due_date), Currency: i.currency, Amount: i.total ?? '', Status: i.status }))
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 p-4"><Title>Invoices</Title><CsvButton filename="kinetic-invoices" rows={csv} label="Download statement" /></div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px]">
          <thead><tr className="border-b border-border bg-surface-head"><th className={TH}>Invoice</th><th className={TH}>Booking</th><th className={TH}>Date</th><th className={TH}>Due</th><th className={`${TH} text-right`}>Amount</th><th className={TH}>Status</th></tr></thead>
          <tbody>
            {invoices.map((i) => (
              <tr key={i.invoice_id} className="cursor-pointer border-b border-border last:border-0 hover:bg-accent-tint" onClick={() => onOpen(i.booking_id)}>
                <td className={TD}><span className="font-mono"><RowOpen onOpen={() => onOpen(i.booking_id)} label={`${i.number}, booking ${i.booking_ref}`}>{i.number}</RowOpen></span><span className="block text-fs-caption text-text-muted">{i.kind}</span></td>
                <td className={`${TD} font-mono`}>{i.booking_ref}</td>
                <td className={`${TD} font-mono`}>{fmtDate(i.invoice_date)}</td>
                <td className={`${TD} font-mono`}>{fmtDate(i.due_date)}</td>
                <td className={`${TD} text-right font-mono`}>{inr(i.currency, i.total)}</td>
                <td className={TD}><Chip variant={i.status === 'Paid' ? 'delivered' : i.status === 'Unpaid' ? 'customs' : 'booked'}>{i.status}</Chip></td>
              </tr>
            ))}
            {invoices.length === 0 && <tr><td colSpan={6} className="px-5 py-10 text-center text-fs-body text-text-muted">No invoices yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

/** KC08: Published (from Kinetic), Asked from you (SQL 1213) and Uploaded by you, with a banner while Kinetic waits on papers. */
function DocumentsTab({ userId, invoices }: { userId: string; invoices: CustInvoice[] }) {
  const [docs, setDocs] = useState<PortalDocument[]>([])
  const [bks, setBks] = useState<PortalBooking[]>([])
  const [asks, setAsks] = useState<DocAsk[]>([])
  const [view, setView] = useState('published')
  const [withFile, setWithFile] = useState<Set<string> | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    void loadPortalData().then((d) => { setDocs(d.documents); setBks(d.bookings) })
    void invoicesWithFile().then(setWithFile)
    void loadDocAsks().then(setAsks).catch((e: unknown) => setErr(e instanceof Error ? e.message : 'Could not load what is asked from you.'))
  }, [])
  const refOf = useMemo(() => new Map(bks.map((b) => [b.id, b.bookingRef])), [bks])
  const open = async (body: Record<string, unknown>) => {
    setErr('')
    try { startDownload(await fetchDownloadUrl(body)) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not open the file.') }
  }
  const asked = openAsks(asks).length
  return (
    <div className="space-y-4">
      <DocAsksBanner company="kinetic" asks={asks} onShow={view === 'asked' ? undefined : () => setView('asked')} />
      <Tabs tabs={[{ key: 'published', label: 'Published' }, { key: 'asked', label: 'Asked from you', badge: asked || undefined }, { key: 'mine', label: 'Uploaded by you' }]} active={view} onChange={setView} />
      <Msg text={err} />
      {view === 'asked' ? <DocAsksList asks={asks} threadPath="/requests" />
        : view === 'mine' ? <CustomerUploads userId={userId} bookings={bks} /> : (
      <Card className="overflow-hidden">
        <div className="p-4 pb-2"><Title>Documents from Kinetic</Title></div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px]">
            <thead><tr className="border-b border-border bg-surface-head"><th className={TH}>Booking</th><th className={TH}>Document</th><th className={TH}>Date</th><th className={TH} /></tr></thead>
            <tbody>
              {invoices.filter((i) => i.status !== 'Cancelled').map((i) => (
                <tr key={i.invoice_id} className="border-b border-border">
                  <td className={`${TD} font-mono`}>{i.booking_ref}</td><td className={TD}>{i.kind} {i.number}</td><td className={`${TD} font-mono`}>{fmtDate(i.invoice_date)}</td>
                  <td className={`${TD} text-right`}>{!withFile || withFile.has(i.invoice_id) ? <Button size="sm" variant="secondary" onClick={() => open({ invoice_id: i.invoice_id, kind: 'invoice' })}>Open</Button> : <span className="text-fs-caption text-text-muted">Ask us for the copy</span>}</td>
                </tr>
              ))}
              {docs.map((d) => (
                <tr key={d.id} className="border-b border-border last:border-0">
                  <td className={`${TD} font-mono`}>{refOf.get(d.bookingId) ?? ''}</td><td className={TD}>{docLabel(d.docType)}</td><td className={`${TD} font-mono`}>{d.uploadedAt ? fmtDateTime(d.uploadedAt) : ''}</td>
                  <td className={`${TD} text-right`}>{d.hasFile ? <Button size="sm" variant="secondary" onClick={() => open({ booking_document_id: d.id })}>Open</Button> : null}</td>
                </tr>
              ))}
              {invoices.length + docs.length === 0 && <tr><td colSpan={4} className="px-5 py-10 text-center text-fs-body text-text-muted">No documents have been shared with you yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
      )}
    </div>
  )
}

/** Days from today to an ISO date (negative when it has passed). Dates are compared as plain calendar days. */
const daysTo = (iso: string) => Math.round((new Date(`${iso}T00:00:00`).getTime() - new Date(new Date().toLocaleDateString('en-CA') + 'T00:00:00').getTime()) / 86_400_000)
const dayBefore = (iso: string) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() - 1); return d.toLocaleDateString('en-CA') }

/**
 * KC07 Boxes with me: Kinetic boxes out with the customer, with free days only (never detention amounts).
 * "Ending soon" is the last free day within 2 days, the same rule as the free-days alert (SQL 1213). "Ask for more days"
 * opens a request on that booking with the box in the topic. Return to comes from kl_customer_box_depots (1213); before
 * 1213 the column is simply empty.
 */
function BoxesTab({ boxes, onOpen }: { boxes: BoxWithMe[]; onOpen: (id: string) => void }) {
  const navigate = useNavigate()
  const [depots, setDepots] = useState<Map<string, string>>(new Map())
  useEffect(() => {
    void rows<{ booking_id: string; return_depot: string | null }>('kl_customer_box_depots').then((r) => {
      setDepots(new Map(r.rows.filter((d) => d.return_depot).map((d) => [d.booking_id, d.return_depot as string])))
    })
  }, [])
  const stage = (b: BoxWithMe): 'past' | 'soon' | 'ok' => {
    if (!b.first_charge_date) return 'ok'
    const left = daysTo(b.first_charge_date)
    return left <= 0 ? 'past' : left <= 3 ? 'soon' : 'ok'
  }
  const soon = boxes.filter((b) => stage(b) === 'soon').length
  const past = boxes.filter((b) => stage(b) === 'past').length
  const ask = (b: BoxWithMe) => navigate(`/requests?${new URLSearchParams({ ref: b.booking_ref, topic: `Extra free days for ${boxNo(b.container_no)}` })}`)
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-text">Boxes with me</h1>
        <p className="text-fs-body text-text-muted">Kinetic boxes out with you now. Return them before the free days end, or ask us for more days.</p>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Kpi label="Boxes with you" value={boxes.length} />
        <Kpi label="Free days ending soon" value={soon} note="Return within 2 days" tone={soon ? 'warn' : undefined} />
        <Kpi label="Past free days" value={past} note={past ? 'Please return them now' : 'None'} tone={past ? 'bad' : undefined} />
      </div>
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px]">
            <thead><tr className="border-b border-border bg-surface-head">
              <th className={TH}>Container</th><th className={TH}>Type</th><th className={TH}>Booking</th><th className={TH}>Picked up</th><th className={TH}>Return to</th>
              <th className={`${TH} text-right`}>Free days left</th><th className={TH} />
            </tr></thead>
            <tbody>
              {boxes.map((b) => {
                const st = stage(b)
                return (
                  <tr key={b.container_no} className="cursor-pointer border-b border-border last:border-0 hover:bg-accent-tint" onClick={() => onOpen(b.booking_id)}>
                    <td className={`${TD} font-mono`}><RowOpen onOpen={() => onOpen(b.booking_id)}>{boxNo(b.container_no)}</RowOpen></td>
                    <td className={TD}>{b.size_group ?? ''}</td>
                    <td className={`${TD} font-mono`}>{b.booking_ref}</td>
                    <td className={`${TD} font-mono`}>{fmtDate(b.clock_start)}</td>
                    <td className={TD}>{depots.get(b.booking_id) ?? <span className="text-text-muted">Ask us</span>}</td>
                    <td className={`${TD} text-right`}>
                      <span className={`font-mono ${st === 'past' ? 'font-semibold text-chip-hold-fg' : st === 'soon' ? 'font-semibold text-chip-customs-fg' : ''}`}>{st === 'past' ? 'Over' : b.free_left ?? 'To be confirmed'}</span>
                      {b.first_charge_date && <span className="block text-fs-caption text-text-muted">{st === 'past' ? `ended ${fmtDate(dayBefore(b.first_charge_date))}` : `return by ${fmtDate(dayBefore(b.first_charge_date))}`}</span>}
                    </td>
                    <td className={`${TD} text-right`}>
                      <Button size="sm" variant="secondary" onClick={(e) => { e.stopPropagation(); ask(b) }}>Ask for more days</Button>
                    </td>
                  </tr>
                )
              })}
              {boxes.length === 0 && <tr><td colSpan={7} className="px-5 py-10 text-center text-fs-body text-text-muted">No Kinetic boxes are out with you.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="border-t border-border px-4 py-2.5"><Note>Only free days show here. Any detention comes on your Kinetic invoice.</Note></div>
      </Card>
    </div>
  )
}
