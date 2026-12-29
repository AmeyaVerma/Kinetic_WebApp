import './top.css'
import { isCleared } from '../../lib/holdReasons'
import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, Check } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import type { FfShipment } from '../../lib/types'
import { shortDay, whatIsLeft, type Glance, type May, type Todo } from '../../lib/bookingGlance'
import { bookingRebate, isPrepaidTerms, loadPartyNames, savedAgentRate } from '../../lib/agentRates'
import { useLineTracking } from '../../lib/lineTracking'
import { fpodDiffersFrom } from '../../lib/fpod'
import { cutoffDay } from '../../lib/rksCutoff'
import { useZohoBooksAccess } from '../../lib/zohoBooks'
import { CutoffWarning } from './CutoffWarning'
import type { BookingSteps } from './useBookingSteps'
import { AdminOnlyTag, BkCard, Chip, Skel, bkDate, todayIst } from './ui'

/** "USD 900", with cents only when there are any */
const amount = (n: number, cur: string) => `${cur} ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
const TONE = { red: 'hold', amber: 'customs', grey: 'booked' } as const

/** The Overview of an RKS booking (mockup 5): what is left, the shipment in short, and the rates (Admins only). Everything else is one press away on its own tab. */
export function OverviewGlance({ shipment: f, steps, glance: g, docs, may, go, admin, mayEditRates, onEditRates, onChangeDates }: {
  shipment: FfShipment; steps: BookingSteps; glance: Glance | null | undefined
  /** the mandatory documents that are not in; null while they load */
  docs: string[] | null
  may: May; go: (tab: string, make?: 'freight' | 'local', step?: string) => void; admin: boolean; mayEditRates: boolean; onEditRates: () => void
  /** Change sailing dates, for whoever may change the booking */
  onChangeDates?: () => void
}) {
  const zoho = useZohoBooksAccess()
  return (
    <div className="space-y-4">
      <div className={`grid items-start gap-4 ${admin ? 'lg:grid-cols-3' : 'lg:grid-cols-2'}`}>
        <LeftCard list={!f.bookingType || f.workflowStatus === 'Cancelled' ? [] : g === undefined || docs === null || !steps.ready ? null : g ? whatIsLeft(g, steps.next ? { code: steps.next.code ?? null, name: steps.nextName, planned: steps.nextPlanned } : null, docs, may).filter((x) => !f.onHold || x.key === 'empties') : []} f={f} go={go} closed={!!g?.closed_on} failed={g === null} />
        <ShipmentCard f={f} g={g ?? null} go={go} full={may.has('shipment')} onChangeDates={onChangeDates} />
        {admin && f.dbId && <RatesCard f={f} onEdit={onEditRates} canEdit={mayEditRates} />}
      </div>
      {zoho.show && f.dbId && (
        <Link to={`/finance/booking/${f.dbId}`} className="inline-flex min-h-10 items-center gap-1.5 text-[13px] font-semibold text-link hover:underline" data-testid="booking-zoho-in-finance">Zoho sales and purchases for this booking <ArrowUpRight size={14} aria-hidden="true" /></Link>
      )}
    </div>
  )
}

function LeftCard({ list, f, go, closed, failed }: { list: Todo[] | null; f: FfShipment; go: (tab: string, make?: 'freight' | 'local', step?: string) => void; closed: boolean; /** the facts could not be read: never say that nothing is left */ failed: boolean }) {
  const [all, setAll] = useState(false)
  const shown = list && !all ? list.slice(0, 5) : list ?? []
  return (
    <BkCard title="What is left" bodyClass="pb-2">
      <div data-testid="what-is-left">
        {!f.bookingType ? <p className="bk-muted px-5 pb-2 text-[13px]">{isCleared(f) ? 'Nothing. The number waits for a new shipment.' : 'Choose Import or Export first.'}</p>
          : f.workflowStatus === 'Cancelled' ? <p className="bk-muted px-5 pb-2 text-[13px]">Nothing. This booking is cancelled.</p>
          : failed ? <p className="bk-danger px-5 pb-2 text-[13px]">What is left could not be read. Reload the page.</p>
          : f.onHold && !list?.length ? <p className="bk-muted px-5 pb-2 text-[13px]">This booking is on hold. What is left shows again once it is resumed.</p>
          : list === null ? <div className="space-y-2 px-5 pb-2"><Skel h={38} /><Skel h={38} /></div>
          : list.length === 0 ? <p className="flex items-center gap-2 px-5 pb-2 text-[13px]"><Check size={15} className="bk-success" aria-hidden="true" />{closed ? 'Nothing. This booking is closed.' : 'Nothing. It closes by itself once everything is paid and back.'}</p>
          : shown.map((x) => (
            <div key={x.key} className="bkt-row">
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-bold" style={{ color: 'var(--bk-text)' }}>{x.title}</p>
                <p className="bk-muted text-[12px]">{x.sub}</p>
              </div>
              {x.chip && <Chip kind={TONE[x.chip.tone]}>{x.chip.text}</Chip>}
              {x.go && <button type="button" className="bk-btn bk-btn-sm shrink-0" aria-label={`${x.go.label}: ${x.title}`} onClick={() => go(x.go!.tab, x.go!.make, x.go!.step)}>{x.go.label}</button>}
            </div>
          ))}
        {list && list.length > 5 && <button type="button" className="bk-link min-h-10 px-5 text-[13px] font-semibold" onClick={() => setAll((v) => !v)}>{all ? 'Show fewer' : `${list.length - 5} more`}</button>}
      </div>
    </BkCard>
  )
}

function Pair({ k, children, mono }: { k: string; children: ReactNode; mono?: boolean }) {
  return <div className="min-w-0"><div className="k">{k}</div><div className={`v ${mono ? 'bk-mono' : ''}`}>{children || <span className="bk-muted font-normal">Not set</span>}</div></div>
}

/** The six facts people look for, then only those others that are filled. All of them are on the Shipment tab. */
function ShipmentCard({ f, g, go, full, onChangeDates }: { f: FfShipment; g: Glance | null; go: (tab: string, make?: 'freight' | 'local') => void; full: boolean; onChangeDates?: () => void }) {
  const t = g?.today ?? todayIst(), air = f.mode === 'Air' || f.mode === 'Road', imp = f.bookingType !== 'Export'
  const lineUrl = useLineTracking()(f.lineName, f.mblNo)
  const same = (a?: string | null, b?: string | null) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase()
  const last = g?.last_day, fromDo = !!f.doValidUpto
  const free = f.freeDays != null ? `${f.freeDays}${fromDo ? ' (DO)' : ''}` : last ? `Till ${shortDay(last, t)}${fromDo ? ' (DO)' : ''}` : ''
  const more: [string, ReactNode, boolean?][] = [
    ['Consignee', f.consignee && !same(f.consignee, f.customerName) ? f.consignee : null],
    ['Overseas agent', f.agentName],
    ['Line booking no.', air ? null : f.lineBookingNo, true],
    ['Agent booking no.', f.agentBookingNo, true],
    ['Customer reference', f.customerReference, true],
    ['Final port', fpodDiffersFrom(f.fpod, f.destination, f.fpodPortId, f.destinationPortId) ? [f.fpod, f.fpodEta ? `ETA ${shortDay(f.fpodEta.slice(0, 10), t)}` : ''].filter(Boolean).join(' · ') : null],
    ['Gate-in cut-off', !imp && !air ? bkDate(cutoffDay(f.plannedCyCutoff)) : null],
    ['Freight terms', [f.mblFreightTerms ? `MBL ${f.mblFreightTerms}` : '', f.hblFreightTerms ? `HBL ${f.hblFreightTerms}` : ''].filter(Boolean).join(', ')],
    ['CHA', f.chaName], ['CFS', imp ? f.cfsName : null],
  ]
  return (
    <BkCard title="Shipment" action={full ? <button type="button" className="bk-link text-[13px] font-semibold" onClick={() => go('shipment')}>All details</button> : undefined}>
      <div className="bkt-pair keep-grid" data-testid="overview-shipment">
        <Pair k="Shipper">{f.shipper}</Pair>
        <Pair k={air ? 'Airline' : 'Line'}>{air ? f.airline : f.lineName}</Pair>
        <Pair k="HBL no." mono>{f.hblNo}</Pair>
        <Pair k={air ? 'AWB no.' : 'MBL no.'} mono>{air ? f.awbNo : f.mblNo}</Pair>
        <Pair k="ETD / ETA">
          {f.polEtd || f.podEta ? `${shortDay(f.polEtd?.slice(0, 10), t) || 'No ETD'} / ${shortDay(f.podEta?.slice(0, 10), t) || 'No ETA'}` : null}
          {onChangeDates && <button type="button" className="bk-link block text-[12px] font-semibold" onClick={onChangeDates} data-testid="change-dates">Change dates</button>}
        </Pair>
        {imp && !air ? <Pair k="Free days">{free}</Pair> : <Pair k="Commodity">{f.commodity}</Pair>}
        {more.filter(([, v]) => v).map(([k, v, mono]) => <Pair key={k} k={k} mono={mono}>{v}</Pair>)}
      </div>
      <CutoffWarning shipment={f} className="mt-3" />
      {lineUrl && <a className="bk-link mt-2 inline-flex min-h-9 items-center text-[13px] font-semibold" href={lineUrl} target="_blank" rel="noopener noreferrer">Track with the line</a>}
    </BkCard>
  )
}

interface RateRow { container_type: string; currency: string | null; sell_rate: number | null; buy_rate: number | null; rebate_rate: number | null; line_paid_rate: number | null; incentive_rate?: number | null; rebate_direction?: string | null; rebate_party_id?: string | null }
/** The saved rates per container, to read. Edit opens the full form under the cards. Admins only, here and in the database. */
function RatesCard({ f, onEdit, canEdit }: { f: FfShipment; onEdit: () => void; canEdit: boolean }) {
  const [rows, setRows] = useState<RateRow[] | null>(null)
  const [party, setParty] = useState('')
  const [err, setErr] = useState(false)
  useEffect(() => {
    let live = true
    const read = async () => {
      const { data, error } = await supabase.from('ff_agent_rates').select('container_type, currency, sell_rate, buy_rate, rebate_rate, line_paid_rate, incentive_rate, rebate_direction, rebate_party_id').eq('ff_shipment_id', f.dbId!).order('container_type')
      if (!live) return
      const list = (data as RateRow[] | null) ?? []
      setErr(!!error); setRows(list)
      const id = bookingRebate(list as never).partyId
      const names = id ? await loadPartyNames([id]) : null
      if (live) setParty(id ? names?.get(id) ?? '' : '')
    }
    void read()
    // saved in the form below: read again, so the card never shows an older figure
    const again = () => void read()
    window.addEventListener('rks-rates-saved', again)
    return () => { live = false; window.removeEventListener('rks-rates-saved', again) }
  }, [f.dbId])
  const prepaid = isPrepaidTerms(f.mblFreightTerms, null), dir = rows ? bookingRebate(rows as never).dir : 'from', who = party || (dir === 'from' ? f.agentName ?? '' : '')
  return (
    <BkCard title="Rates" tag={<AdminOnlyTag />} action={canEdit && rows?.length ? <button type="button" className="bk-btn bk-btn-sm" onClick={onEdit} data-testid="rates-edit">Edit</button> : undefined}>
      <div data-testid="overview-rates">
        {rows === null ? <Skel h={80} /> : err ? <p className="bk-danger text-[13px]">The rates could not be read. Reload the page.</p>
          : rows.length === 0 ? (
            // 29 Dec (Siddharth): the small "Enter" link was not seen, so the blank figures and a full button stand here
            <>
              <div className="bkt-pair keep-grid">
                {['Sell / unit', 'Buy / unit', ...(prepaid ? [] : ['Payable to line', 'Rebate'])].map((k) => <Pair key={k} k={k}>{null}</Pair>)}
              </div>
              {canEdit && <button type="button" className="bk-btn bk-btn-primary mt-3 w-full justify-center" onClick={onEdit} data-testid="rates-edit">Enter rates</button>}
            </>
          )
          : rows.map((r, i) => {
            const v = savedAgentRate(r, prepaid), cur = r.currency ?? 'USD', m = (x: number | null) => (x ? amount(x, cur) : null)
            return (
              <div key={r.container_type} className={i ? 'mt-3 border-t pt-3' : ''} style={i ? { borderColor: 'var(--bk-row)' } : undefined}>
                {rows.length > 1 && <p className="mb-1.5 text-[12px] font-semibold bk-text-2">{r.container_type}</p>}
                <div className="bkt-pair keep-grid">
                  <Pair k="Sell / unit">{m(v.sell)}</Pair>
                  <Pair k="Buy / unit">{m(v.buy)}</Pair>
                  {!prepaid && <Pair k="Payable to line">{m(v.paid)}</Pair>}
                  {!prepaid && <Pair k="Rebate">{v.rebate ? `${amount(v.rebate, cur)}${who ? `, ${dir === 'from' ? 'from' : 'to'} ${who}` : ''}` : 'None'}</Pair>}
                  {v.incentive > 0 && <Pair k="Incentive">{m(v.incentive)}</Pair>}
                </div>
              </div>
            )
          })}
        {rows && !(f.mblFreightTerms ?? '').trim() && <p className="bk-note bk-note-warn mt-3">Collect or Prepaid is not set. {canEdit ? `Press ${rows.length ? 'Edit' : 'Enter rates'} to choose it.` : ''}</p>}
      </div>
    </BkCard>
  )
}
