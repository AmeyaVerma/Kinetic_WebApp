import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, ArrowUpRight, CheckCircle2 } from 'lucide-react'
import { Modal } from '../../ui/Modal'
import { fmtDay } from '../../ui/format'
import { useUrlParam } from '../../../lib/useUrlState'
import { amountIn } from '../shared'
import { FeedNote, FinTable, RuleNote, type FinCol } from './ui'
import { inr } from './staffFinanceCalc'
import type { Feed } from './financeApi'
import type { ZohoLate } from './staffFinanceApi'
import { ZOHO_OFF, useNoZoho } from '../../../lib/zohoState'

/**
 * RKS Finance Overview (Ameya, 19 Dec): "add a warning card showing no. invoices and purchases not booked in zoho within 15 days or in
 * the same month, also, when we click on the card the invoice details show up". The card counts, from SQL 2100:
 *  - invoices: issued ERP Tax Invoices, Debit and Credit Notes not in Zoho (or only a draft there);
 *  - purchases: bookings with a Tax Invoice but no purchase bill booked in Zoho against them.
 * Late = 15 days after the date or the month's end has passed, whichever came first. A click opens the list, kept in the address
 * (?zlate=invoices|purchases) so a reload keeps it open. Invoices need the Sales register box, purchases the Purchases box.
 */

type Side = 'invoices' | 'purchases'
type Show = 'late' | 'all'

export function ZohoLateCard({ feed, seeInvoices, seeBuys }: { feed: Feed<ZohoLate[]> | undefined; seeInvoices: boolean; seeBuys: boolean }) {
  const [open, setOpen] = useUrlParam<'' | Side>('zlate', '', (v) => v === 'invoices' || v === 'purchases')
  const [show, setShow] = useUrlParam<Show>('zshow', 'late', (v) => v === 'all')
  const rows = feed?.state === 'ready' ? feed.data : null, off = useNoZoho()
  const part = (side: 'invoice' | 'purchase') => {
    const xs = rows?.filter((r) => r.side === side) ?? []
    const late = xs.filter((r) => r.state === 'late')
    const due = xs.filter((r) => r.state === 'due').sort((a, b) => (a.deadline ?? '').localeCompare(b.deadline ?? ''))
    return { all: xs, late, due, next: due[0]?.deadline ?? null }
  }
  const inv = part('invoice'), buy = part('purchase')
  const lateCount = (seeInvoices ? inv.late.length : 0) + (seeBuys ? buy.late.length : 0)
  const dueCount = (seeInvoices ? inv.due.length : 0) + (seeBuys ? buy.due.length : 0)
  const tone = !rows || off && !lateCount && !dueCount ? 'muted' : lateCount > 0 ? 'bad' : dueCount > 0 ? 'warn' : 'ok'
  const color = tone === 'bad' ? 'var(--danger)' : tone === 'warn' ? 'var(--warning)' : tone === 'ok' ? 'var(--success)' : 'var(--border)'

  if (feed && feed.state !== 'ready') return <section className="rounded-[14px] border border-border bg-surface px-5 py-4"><FeedNote feed={feed} compact /></section>

  const half = (side: Side, label: string, p: ReturnType<typeof part>) => (
    <button type="button" onClick={() => { setShow(p.late.length ? 'late' : 'all'); setOpen(side) }} data-testid={`zoho-late-${side}`}
      className="group flex min-w-0 flex-1 items-start justify-between gap-3 rounded-[10px] px-4 py-3 text-left transition-colors hover:bg-surface-head focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
      <span className="min-w-0">
        <span className="block text-[12px] font-medium text-text-2">{label}</span>
        <span className={`mt-1 block text-[28px] font-bold leading-8 tabular-nums ${p.late.length ? 'text-danger' : 'text-text'}`}>{rows ? p.late.length : '…'}</span>
        <span className="mt-1 block text-[12px] text-text-muted">
          {!rows ? 'Reading…' : p.late.length ? `late for Zoho${p.due.length ? `, and ${p.due.length} more due by ${fmtDay(p.next)}` : ''}`
            : p.due.length ? `none late; ${p.due.length} due by ${fmtDay(p.next)}` : off ? `none to book yet; ${ZOHO_OFF}` : 'all booked in Zoho on time'}
        </span>
      </span>
      <ArrowUpRight size={15} className="mt-1 shrink-0 text-text-muted transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-accent" />
    </button>
  )

  return (
    <>
      <section className="overflow-hidden rounded-[14px] border bg-surface" style={{ borderColor: `color-mix(in srgb, ${color} 55%, transparent)` }} data-testid="zoho-late-card">
        <header className="flex flex-wrap items-center gap-2 px-5 pt-4" style={{ color }}>
          {tone === 'ok' ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
          <h3 className="text-[14px] font-semibold text-text">Not booked in Zoho on time</h3>
          <span className="text-[11.5px] text-text-muted">within 15 days or the same month, whichever comes first</span>
        </header>
        <div className="flex flex-col gap-1 px-2 pb-2 pt-1 sm:flex-row sm:divide-x sm:divide-border">
          {seeInvoices && half('invoices', 'Invoices not in Zoho', inv)}
          {seeBuys && half('purchases', 'Purchases not in Zoho (bookings)', buy)}
        </div>
      </section>
      <Modal wide open={!!open && !!rows} onClose={() => setOpen('')} title="Not booked in Zoho on time"
        subtitle="Due in Zoho 15 days after the date, or by the last day of that month if that comes first">
        {rows && open && <LateList side={open} rows={open === 'invoices' ? inv.all : buy.all} show={show} setShow={setShow}
          tabs={[...(seeInvoices ? [['invoices', `Invoices (${inv.late.length} late)`] as [Side, string]] : []), ...(seeBuys ? [['purchases', `Purchases (${buy.late.length} late)`] as [Side, string]] : [])]}
          setSide={(s) => setOpen(s)} />}
      </Modal>
    </>
  )
}

function LateList({ side, rows, show, setShow, tabs, setSide }: { side: Side; rows: ZohoLate[]; show: Show; setShow: (s: Show) => void; tabs: [Side, string][]; setSide: (s: Side) => void }) {
  const nav = useNavigate()
  const list = useMemo(() => (show === 'late' ? rows.filter((r) => r.state === 'late') : rows), [rows, show])
  const pill = (on: boolean) => `rounded px-3 py-1 text-[12px] font-medium ${on ? 'bg-accent text-accent-ink shadow-sm' : 'text-text-2 hover:text-text'}`
  const when = (r: ZohoLate) => (r.state === 'late' ? <span className="font-medium text-danger">{r.days_late} {r.days_late === 1 ? 'day' : 'days'} late</span>
    : <span className="text-warning">due by {fmtDay(r.deadline)}</span>)
  const cols: FinCol<ZohoLate>[] = side === 'invoices' ? [
    { key: 'no', label: 'Invoice', value: (r) => r.number },
    { key: 'kind', label: 'Type', value: (r) => r.doc_kind },
    { key: 'party', label: 'Customer', value: (r) => r.party },
    { key: 'date', label: 'Date', value: (r) => r.doc_date ?? '', render: (r) => fmtDay(r.doc_date) },
    { key: 'deadline', label: 'Due in Zoho by', value: (r) => r.deadline ?? '', render: (r) => fmtDay(r.deadline) },
    { key: 'late', label: 'Status', num: true, value: (r) => (r.state === 'late' ? r.days_late : -1), render: when },
    { key: 'total', label: 'Total', num: true, value: (r) => r.total ?? 0, render: (r) => (r.total == null ? '' : amountIn(r.currency ?? 'INR', r.total, 0)) },
    { key: 'inr', label: 'Total (₹)', num: true, value: (r) => Math.round(r.total_inr ?? 0), render: (r) => (r.total_inr == null ? '' : inr(r.total_inr)) },
    { key: 'booking', label: 'Booking', value: (r) => r.booking_ref ?? '' },
    { key: 'why', label: 'Where it stands', value: (r) => r.note },
  ] : [
    { key: 'no', label: 'Booking', value: (r) => r.number },
    { key: 'party', label: 'Customer', value: (r) => r.party },
    { key: 'date', label: 'First invoice', value: (r) => r.doc_date ?? '', render: (r) => fmtDay(r.doc_date) },
    { key: 'deadline', label: 'Bill due in Zoho by', value: (r) => r.deadline ?? '', render: (r) => fmtDay(r.deadline) },
    { key: 'late', label: 'Status', num: true, value: (r) => (r.state === 'late' ? r.days_late : -1), render: when },
    { key: 'invoices', label: 'Invoices on it', value: (r) => r.note.replace(/^.*Invoiced on /, '') },
  ]
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {tabs.length > 1 && (
          <span className="inline-flex rounded-btn border border-border bg-surface p-0.5" role="group" aria-label="Invoices or purchases">
            {tabs.map(([k, l]) => <button key={k} type="button" aria-pressed={side === k} onClick={() => setSide(k)} className={pill(side === k)}>{l}</button>)}
          </span>
        )}
        <span className="inline-flex rounded-btn border border-border bg-surface p-0.5" role="group" aria-label="Which ones">
          <button type="button" aria-pressed={show === 'late'} onClick={() => setShow('late')} className={pill(show === 'late')}>Late only</button>
          <button type="button" aria-pressed={show === 'all'} onClick={() => setShow('all')} className={pill(show === 'all')}>Late and due soon</button>
        </span>
      </div>
      <RuleNote>
        {side === 'invoices'
          ? 'Issued Tax Invoices, Debit Notes and Credit Notes that are not in Zoho, or are only a draft there. Click a line to open its booking\'s invoices.'
          : 'Bookings with a Tax Invoice but no purchase bill in Zoho against them. Zoho finds the booking from the booking no., HBL or MBL typed in the bill\'s Order Number, or you can link the bill from the Purchase register. Click a line to open the booking.'}
      </RuleNote>
      <FinTable title={side === 'invoices' ? 'Invoices not in Zoho' : 'Bookings with no purchase bill in Zoho'} rows={list} cols={cols}
        initialSort={{ col: 'late', desc: true }}
        empty={show === 'late' ? 'Nothing is late. Pick "Late and due soon" to see what is coming up.' : 'Everything here is booked in Zoho.'}
        href={(r) => (r.booking_ref ? `/freight/${encodeURIComponent(r.booking_ref)}${side === 'invoices' ? '?tab=invoicing' : ''}` : undefined)} onRow={(r) => { if (r.booking_ref) nav(`/freight/${encodeURIComponent(r.booking_ref)}${side === 'invoices' ? '?tab=invoicing' : ''}`) }} />
    </div>
  )
}
