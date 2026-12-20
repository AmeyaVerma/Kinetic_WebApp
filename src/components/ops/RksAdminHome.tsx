import { useEffect, useState } from 'react'
import type { NavigateFunction } from 'react-router-dom'
import { InHero } from '../ui/heroSlot'
import { ActionList, HeroFigures, Meters, SplitBar, WeekStrip } from '../ui/rksCards'
import { Card, OpsPage, AdminOnly } from './ui'
import { addDays, inr, isoDay, plural, todayIso, usd } from './format'
import { arrivingThisWeek, lineBookingPending, weekOf, type FreeRow, type OpsBooking } from './data'
import { loadReleaseHold, releaseHoldCounts } from '../../lib/releaseHold'
import { OPEN_BELL_APPROVALS } from '../layout/RksNotifications'
import { zohoLate, type ZohoLate } from '../finance/section/staffFinanceApi'
import { RateTile, type AttentionRow, type Base, type Fx } from './OpsHome'

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/** This week, Monday to Sunday, as the week strip's days (the same week Bookings > Arriving this week counts). */
function weekDays(): { iso: string; dow: string; day: string }[] {
  const w = weekOf(todayIso())
  return DOW.map((dow, i) => { const iso = addDays(w.from, i); return { iso, dow, day: String(Number(iso.slice(8, 10))) } })
}

/** Invoices and bookings not booked in Zoho yet (SQL 2100's list). Null when this person cannot read it (no Finance boxes). */
export function useZohoLate(): ZohoLate[] | null | undefined {
  const [rows, setRows] = useState<ZohoLate[] | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    void zohoLate().then((f) => { if (live) setRows(f.state === 'ready' ? f.data : null) }, () => { if (live) setRows(null) })
    return () => { live = false }
  }, [])
  return rows
}

/**
 * "Invoices not booked in Zoho yet" (Ameya, 21 Dec: "add invoices not booked in zoho yet card in invoices and home"). It is the ERP's
 * own list of what has not reached Zoho (pushed or not), from fin_zoho_late, so it opens Finance for the detail. Hidden for anyone
 * the list refuses (staff without a Finance box).
 */
export function ZohoNotBookedCard({ rows, compact = false }: { rows: ZohoLate[] | null | undefined; compact?: boolean }) {
  if (rows === null) return null
  const inv = rows?.filter((r) => r.side === 'invoice')
  const buy = rows?.filter((r) => r.side === 'purchase')
  const late = (x: ZohoLate[] | undefined) => x?.filter((r) => r.state === 'late').length ?? 0
  const soonest = (x: ZohoLate[] | undefined) => x?.filter((r) => r.state !== 'late' && r.deadline).map((r) => r.deadline!).sort()[0]
  const line = (x: ZohoLate[] | undefined) => {
    if (!x) return undefined
    if (!x.length) return 'All in Zoho'
    const l = late(x); const s = soonest(x)
    return [l ? `${l} past the deadline` : '', s ? `next due ${s.slice(8, 10)}/${s.slice(5, 7)}` : ''].filter(Boolean).join(' · ') || 'In time'
  }
  return (
    <Card title="Not booked in Zoho yet" className={compact ? '' : 'h-full'}>
      <div data-testid="zoho-not-booked">
        <ActionList rows={rows === undefined ? undefined : [
          { key: 'inv', title: 'Invoices not in Zoho', sub: line(inv), count: inv?.length ?? 0, tone: late(inv) ? 'danger' : inv?.length ? 'warn' : 'ok', to: '/finance', button: 'Open' },
          ...(buy ? [{ key: 'buy', title: 'Billed bookings with no Zoho bill', sub: line(buy), count: buy.length, tone: (late(buy) ? 'danger' : buy.length ? 'warn' : 'ok') as 'danger' | 'warn' | 'ok', to: '/finance', button: 'Open' }] : []),
        ]} />
        <p className="rkc-pad rkc-muted -mt-1 text-[12px]">Deadline: 15 days after the document or the month's end, whichever comes first.</p>
      </div>
    </Card>
  )
}

type Owed = { inr: number; usd: number; n: number; customers: number; pf: { n: number; inr: number; usd: number } } | null | undefined
type Collected = { inr: number; usd: number; n: number } | null | undefined

export function RksAdminHome(p: {
  first: string; nav: NavigateFunction; err: string; ready: boolean; live: OpsBooking[] | undefined; base: Base | undefined
  free: FreeRow[] | undefined; ending: FreeRow[] | undefined; endingBookings: number; underDetention: number | undefined; approvals: number | undefined
  bl: { n: number; red: number } | null | undefined; owed: Owed; collected: Collected; unbilled: number | undefined
  attention: AttentionRow[] | undefined; fxMissing: boolean; fx: Fx | null | undefined; onFxSaved: () => void
}) {
  const { ready, live } = p
  const [rel, setRel] = useState<{ n: number; hold: number } | null | undefined>(undefined)
  useEffect(() => {
    let on = true
    void loadReleaseHold().then((r) => { if (on) setRel(r.error ? null : releaseHoldCounts(r.rows)) })
    return () => { on = false }
  }, [])
  const zoho = useZohoLate()
  const today = todayIso()
  const days = weekDays()

  const imports = live?.filter((b) => b.type === 'Import').length ?? 0
  const exports = live?.filter((b) => b.type === 'Export').length ?? 0
  const arriving = live?.filter((b) => arrivingThisWeek(b, today))
  const hold = live?.filter((b) => b.onHold).length
  const linePending = live?.filter(lineBookingPending).length

  // the to-do list: only what needs someone today
  const todo = !ready || p.bl === undefined || rel === undefined ? undefined : [
    ...(rel && rel.n ? [{ key: 'release', title: 'Release BL not received', sub: rel.hold ? `${rel.hold} on hold by agent` : 'Arrived imports waiting for the release BL', count: rel.n, tone: 'danger' as const, to: '/freight?view=release', button: 'Open' }] : []),
    ...(p.bl && p.bl.n ? [{ key: 'bl', title: 'BL pending', sub: p.bl.red ? `${p.bl.red} red: not surrendered, released or handed in` : 'Not surrendered, released or handed in', count: p.bl.n, tone: (p.bl.red ? 'danger' : 'warn') as 'danger' | 'warn', to: '/freight?view=bl', button: 'Open' }] : []),
    ...(linePending ? [{ key: 'line', title: 'Line booking no. missing', sub: 'Booking pending with the line', count: linePending, tone: 'warn' as const, to: '/freight?view=line', button: 'Fix' }] : []),
    ...(p.base && p.base.docsIncomplete.size ? [{ key: 'docs', title: 'Documents pending', sub: 'Mandatory documents not all uploaded', count: p.base.docsIncomplete.size, tone: 'warn' as const, to: '/freight?view=docs', button: 'Open' }] : []),
    ...(p.endingBookings ? [{ key: 'free', title: 'Free days ending', sub: `${plural(p.ending?.length ?? 0, 'container')} within 3 days`, count: p.endingBookings, tone: 'warn' as const, to: '/detention?max=3', button: 'MNR' }] : []),
    ...(p.approvals ? [{ key: 'close', title: 'Close requests', sub: 'Waiting for your decision', count: p.approvals, tone: 'accent' as const, onClick: () => window.dispatchEvent(new Event(OPEN_BELL_APPROVALS)), button: 'Decide' }] : []),
    ...(p.attention ?? []).filter((a) => a.key !== 'free' && a.key !== 'fx').map((a) => ({ key: a.key, title: a.title, sub: a.line, tone: a.tone, to: a.to, button: 'Open' })),
  ]

  // containers at destination, from the free-days board
  const free = p.free
  const out = free?.filter((r) => !r.returned && r.discharged)
  const parts = free === undefined ? undefined : [
    { key: 'in', label: 'Inside free days', value: out!.filter((r) => !(r.over > 0) && !(r.left !== null && r.left <= 3)).length, tone: 'a' as const, to: '/mnr-tracking' },
    { key: 'soon', label: 'Ending in 3 days', value: out!.filter((r) => !(r.over > 0) && r.left !== null && r.left <= 3).length, tone: 'b' as const, to: '/detention?max=3' },
    { key: 'over', label: 'Over free days', value: out!.filter((r) => r.over > 0).length, tone: 'danger' as const, to: '/detention?view=over' },
    { key: 'back', label: 'Empty returned', value: free.filter((r) => !!r.returned).length, tone: 'muted' as const, to: '/mnr-tracking' },
  ]
  const noFree = free?.filter((r) => !r.returned && r.discharged && r.freeDays == null).length ?? 0

  // what is missing on open bookings
  const sea = live?.filter((b) => b.mode !== 'Air' && b.mode !== 'Road')
  const meters = !ready || !sea ? undefined : [
    { key: 'hbl', label: 'No HBL no.', n: sea.filter((b) => !b.hbl.trim()).length, of: sea.length, to: '/freight?view=open', action: 'Open' },
    { key: 'mbl', label: 'No MBL no.', n: sea.filter((b) => !b.mbl.trim()).length, of: sea.length, to: '/freight?view=open', action: 'Open' },
    { key: 'line', label: 'No line booking no.', n: linePending ?? 0, of: sea.length, to: '/freight?view=line', action: 'Fix' },
    { key: 'vessel', label: 'No vessel or voyage', n: sea.filter((b) => !b.vessel.trim() || !b.voyage.trim()).length, of: sea.length, to: '/freight?view=open', action: 'Open' },
  ]

  const owed = p.owed
  return (
    <OpsPage title={`${greetingNow()}${p.first ? `, ${p.first}` : ''}`} sub={todayLongNow()}
      actions={<>
        <button type="button" className="ops-btn" onClick={() => p.nav('/enquiries?new=1')} data-testid="home-add-enquiry">Add enquiry</button>
        <button type="button" className="ops-btn ops-btn-primary" onClick={() => p.nav('/freight?new=1')}>New booking</button>
      </>}>
      {p.err && <p className="ops-err">{p.err}</p>}
      <InHero>
        <HeroFigures testId="home-ops-cards" items={[
          { label: 'Open bookings', value: ready ? live!.length : undefined, note: ready ? `${imports} imports · ${exports} exports` : undefined, to: '/freight?view=open' },
          { label: 'Arriving this week', value: ready ? arriving!.length : undefined, note: 'Monday to Sunday', to: '/freight?view=arriving' },
          { label: 'On hold', value: ready ? hold : undefined, note: 'paused bookings', to: '/freight?view=hold' },
          { label: 'Over free days', value: p.underDetention, note: p.underDetention ? 'containers in detention' : 'no container in detention', tone: p.underDetention ? 'danger' : undefined, to: p.underDetention ? '/detention?view=over' : '/detention?max=3' },
        ]} />
      </InHero>

      <div className="m-stagger grid grid-cols-1 gap-3 xl:grid-cols-[1.15fr_1fr]">
        <Card title="Needs you today" right={<a className="ops-link" href="/freight">All bookings</a>}>
          <div data-testid="home-todo"><ActionList rows={todo} empty="Nothing needs you today." /></div>
          {p.fxMissing && <div className="px-5 pb-4"><RateTile fx={p.fx} rks onSaved={p.onFxSaved} /></div>}
        </Card>
        <Card title="Arriving this week" right={<a className="ops-link" href="/freight?view=arriving">Open list</a>}>
          <div data-testid="arriving-7">
            <WeekStrip days={days} empty="No import is due this week." items={!ready ? undefined : arriving!.map((b) => ({
              key: b.id, iso: isoDay(b.eta) ?? today, title: b.ref, sub: `${b.customer} · ${b.pol || 'POL'} to ${b.pod || 'POD'}`,
              chip: (isoDay(b.eta) ?? today) < today ? <span className="rkc-pill rkc-pill-warn">ETA passed</span> : undefined, to: `/freight/${b.id}`,
            })).sort((a, b) => a.iso.localeCompare(b.iso))} />
          </div>
        </Card>
      </div>

      <div className="m-stagger grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Card title="Containers at destination" right={<a className="ops-link" href="/mnr-tracking">MNR</a>}>
          <SplitBar parts={parts} note={noFree ? `${plural(noFree, 'container')} out with no free days set.` : undefined} />
        </Card>
        <Card title={<span className="inline-flex items-center gap-2">Money <AdminOnly /></span>} right={<a className="ops-link" href="/finance/invoice-payments?iview=outstanding">Receivables</a>}>
          <div className="rkc-pad" data-testid="home-money-cards">
            <p className="text-[12.5px] text-text-muted">Customers owe us</p>
            <p className="text-[28px] font-bold leading-tight text-text">{owed === undefined ? '–' : owed === null ? '—' : inr(owed.inr)}</p>
            <p className="text-[12.5px] text-text-muted">{owed ? `${plural(owed.n, 'invoice')} · ${plural(owed.customers, 'customer')}${owed.usd ? ` · ${usd(owed.usd)}` : ''}` : ''}</p>
          </div>
          <ActionList rows={owed === undefined || p.collected === undefined || p.unbilled === undefined ? undefined : [
            ...(owed && owed.pf.n ? [{ key: 'pf', title: 'Proformas not invoiced', sub: inr(owed.pf.inr), count: owed.pf.n, tone: 'warn' as const, to: '/accounts?type=Proforma', button: 'Open' }] : []),
            ...(p.unbilled ? [{ key: 'unbilled', title: 'Unbilled shipments', sub: 'Moving or delivered, no tax invoice', count: p.unbilled, tone: 'warn' as const, to: '/accounts?tile=unbilled', button: 'Open' }] : []),
            ...(p.collected ? [{ key: 'in', title: 'Collected this month', sub: `${plural(p.collected.n, 'payment')}`, count: inr(p.collected.inr), tone: 'ok' as const, to: '/finance/invoice-payments?iview=received', button: 'Open' }] : []),
          ]} empty="Nothing open." />
        </Card>
        <ZohoNotBookedCard rows={zoho} />
        <Card title="Missing on open bookings" right={<a className="ops-link" href="/freight?view=open">Bookings</a>}>
          <div data-testid="home-missing"><Meters rows={meters} /></div>
        </Card>
      </div>
    </OpsPage>
  )
}

const greetingNow = () => {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date()))
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}
const todayLongNow = () => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date())
