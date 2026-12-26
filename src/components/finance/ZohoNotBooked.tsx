import { useEffect, useState } from 'react'
import { ActionList } from '../ui/rksCards'
import { Card } from '../ops/ui'
import { zohoLate, type ZohoLate } from './section/staffFinanceApi'
import { ZOHO_OFF, useNoZoho } from '../../lib/zohoState'

/** Invoices and bookings not booked in Zoho yet (SQL 2100's list). Null when this person cannot read it (no Finance boxes). */
export function useZohoLate(enabled = true): ZohoLate[] | null | undefined {
  const [rows, setRows] = useState<ZohoLate[] | null | undefined>(undefined)
  useEffect(() => {
    if (!enabled) { setRows(null); return }
    let live = true
    void zohoLate().then((f) => { if (live) setRows(f.state === 'ready' ? f.data : null) }, () => { if (live) setRows(null) })
    return () => { live = false }
  }, [enabled])
  return enabled ? rows : null
}

/**
 * "Invoices not booked in Zoho yet" (Ameya, 21 Dec: "add invoices not booked in zoho yet card in invoices and home"). It is the ERP's
 * own list of what has not reached Zoho (pushed or not), from fin_zoho_late, so it opens Finance for the detail. Hidden for anyone
 * the list refuses (staff without a Finance box).
 */
export function ZohoNotBookedCard({ rows, compact = false }: { rows: ZohoLate[] | null | undefined; compact?: boolean }) {
  const off = useNoZoho()
  if (rows === null) return null
  const inv = rows?.filter((r) => r.side === 'invoice')
  const buy = rows?.filter((r) => r.side === 'purchase')
  const late = (x: ZohoLate[] | undefined) => x?.filter((r) => r.state === 'late').length ?? 0
  const soonest = (x: ZohoLate[] | undefined) => x?.filter((r) => r.state !== 'late' && r.deadline).map((r) => r.deadline!).sort()[0]
  const line = (x: ZohoLate[] | undefined) => {
    if (!x) return undefined
    if (!x.length) return off ? ZOHO_OFF : 'All in Zoho'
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
