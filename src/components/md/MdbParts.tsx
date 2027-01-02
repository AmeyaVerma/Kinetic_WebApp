import { useEffect, useState, type ReactNode } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { AdminOnly, Card } from '../ops/ui'
import { inr } from '../ops/format'
import { profitTone } from '../../lib/profitTone'
import { MdWait } from './MdRow'
import './booking.css'

/** One fact of the shipment: its label above, the value under it. Nothing entered reads "Not set". */
export const Fact = ({ k, children, sub }: { k: string; children?: ReactNode; sub?: ReactNode }) => <div><dt>{k}</dt><dd>{children || <span className="font-normal text-text-muted">Not set</span>}{sub && <small>{sub}</small>}</dd></div>
export const Facts = ({ children, testId }: { children: ReactNode; testId?: string }) => <dl className="mdb-facts" data-testid={testId}>{children}</dl>

interface Parts { closed_on: string | null; local_sales_inr: number | null; local_cost_inr: number | null; local_inr: number | null; local_missing: string[] | null }
/** Local charges: sales less purchases, the same figures as the Profit page (SQL 4083). Counted as profit once the booking is closed (change 4). */
export function LocalProfit({ id, teu, again, children }: { id: string; teu: number; again: number; children?: ReactNode }) {
  const [p, setP] = useState<Parts | null | undefined>(undefined)
  useEffect(() => {
    let on = true
    void Promise.resolve(supabase.rpc('booking_profit_parts', { p_booking: id })).then(({ data, error }) => { if (on) setP(error ? null : ((data as Parts[] | null)?.[0] ?? null)) }, () => { if (on) setP(null) })
    return () => { on = false }
  }, [id, again])
  const v = p?.local_inr ?? null, gaps = p?.local_missing ?? [], counted = !!p?.closed_on && v !== null
  return <Card title={<span className="inline-flex items-center gap-2">Local charges profit <AdminOnly /></span>}>
    {p === undefined ? <MdWait /> : <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 pb-4 max-md:px-4" data-testid="local-profit">
      <p className="text-[13.5px] text-text">{p === null ? 'Could not be read just now.' : <>Local sales {inr(p.local_sales_inr ?? 0)} less local purchases {inr(p.local_cost_inr ?? 0)}<span className="block text-[12.5px] text-text-muted">Before GST.{gaps.length ? ` Missing: ${gaps.join(', ')}.` : ''}</span></>}</p>
      {p && <p className="sm:text-right">{counted ? <><b className={`text-[22px] font-semibold tabular-nums ${profitTone(v)}`}>{v < 0 ? '−' : ''}{inr(Math.abs(v))}</b>{teu > 0 && <span className="block text-[12.5px] text-text-muted">{v < 0 ? '−' : ''}{inr(Math.abs(Math.round(v / teu)))} per TEU</span>}</> : <b className="text-[14px] font-semibold text-text-muted">{p.closed_on ? 'Not complete' : 'Counted when the booking is closed'}</b>}</p>}
    </div>}
    {children}
  </Card>
}
