import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { readAll } from '../../lib/readAll'
import { useAccess, useFreightRights } from '../../lib/access'
import { BL_SHOW_DAYS, BL_SLOTS, blMissing, blNotIn, sailWords, type BlNotInRow, type BlShip } from '../../lib/blNotIn'
import { chipOf, isLive, type OpsBooking } from './data'
import { DueRow } from './DueRow'
import { isoDay, plural, todayIso } from './format'
import { Card } from './ui'

/**
 * "HBL or MBL not received" (Siddharth, 28 Dec): a card on Home and a list on Bookings for freight bookings sailing in 3 days or less, or sailed,
 * with the HBL or the MBL missing. Both use the rows the page has already read and the rules in lib/blNotIn.ts; only the BL files are read here.
 */
export type BlRow = BlNotInRow & { b: OpsBooking }
export interface BlNotInData { rows: BlRow[]; hold: number; noEtd: number }

/** An export at customs has not sailed yet; an import at customs has. */
const hasSailed = (b: OpsBooking): boolean => {
  const at = chipOf({ ...b, onHold: false }).kind
  return at === 'transit' || at === 'arrived' || at === 'delivered' || (at === 'customs' && b.type === 'Import')
}
const shipOf = (b: OpsBooking): BlShip => ({
  id: b.id, hbl: b.hbl, mbl: b.mbl, sea: b.mode !== 'Air' && b.mode !== 'Road', live: isLive(b), onHold: b.onHold, sailed: hasSailed(b), etd: isoDay(b.etd),
})

/** Null when the files could not be read, so nothing is called missing by mistake. */
export async function loadBlNotIn(all: OpsBooking[]): Promise<BlNotInData | null> {
  const ships = all.map(shipOf).filter((s) => s.live && s.sea), today = todayIso()
  // only the bookings still without a number need their files read
  const ask = ships.filter((s) => blMissing(s, undefined)).map((s) => s.id), files = new Map<string, Set<string>>()
  for (let i = 0; i < ask.length; i += 150) {
    const { data, error } = await readAll((from, to) => supabase.from('ff_doc_files').select('ff_shipment_id, slot').in('ff_shipment_id', ask.slice(i, i + 150))
      .in('slot', BL_SLOTS).is('deleted_at', null).is('prev_use_id', null).order('id').range(from, to))
    if (error) return null
    for (const f of data as unknown as { ff_shipment_id: string; slot: string }[]) files.set(f.ff_shipment_id, (files.get(f.ff_shipment_id) ?? new Set()).add(f.slot))
  }
  const r = blNotIn(ships, files, today), by = new Map(all.map((b) => [b.id, b]))
  // the next to sail first, then the ones that sailed last; the oldest at the end
  const order = (x: BlRow) => (x.toEtd === null ? 9999 : x.toEtd >= 0 && !x.sailed ? x.toEtd : 100 - x.toEtd)
  return {
    rows: [...r.rows].map(([id, x]) => ({ ...x, b: by.get(id)! })).sort((a, b) => order(a) - order(b) || a.b.ref.localeCompare(b.b.ref)),
    hold: r.hold.length, noEtd: r.noEtd.length,
  }
}

/** undefined while loading, null when it could not be read, is switched off, or the person may not see Documents (the card and the list then hide). */
export function useBlNotIn(all: OpsBooking[] | undefined, enabled = true): BlNotInData | null | undefined {
  const may = useAccess().can('rb.documents.view'), on = enabled && may
  const [data, setData] = useState<BlNotInData | null | undefined>(undefined)
  useEffect(() => {
    if (!on || !all) return
    let live = true
    void loadBlNotIn(all).then((d) => { if (live) setData(d) }, () => { if (live) setData(null) })
    return () => { live = false }
  }, [all, on])
  return on ? data : null
}
export const useBlRows = (data: BlNotInData | null | undefined) => useMemo(() => new Map((data?.rows ?? []).map((r) => [r.b.id, r])), [data])

export const blMissingWords = (r: BlNotInRow): string => `${r.missing} missing`
/** "2 on hold and 5 with no ETD are not in this list." */
export const blLeftOut = (d: BlNotInData): string => {
  const parts = [d.hold ? `${d.hold} on hold` : '', d.noEtd ? `${d.noEtd} with no ETD` : ''].filter(Boolean)
  return parts.length ? `Also without a BL, not listed: ${parts.join(' and ')}.` : ''
}

export function BlNotInCard({ data, className = '', wide = true }: { data: BlNotInData | null | undefined; className?: string; /** the card has the whole row */ wide?: boolean }) {
  const { list } = useFreightRights()
  if (data === null) return null
  const rows = data?.rows, shown = rows?.slice(0, 5)
  return (
    <Card className={className}
      title={<span className="inline-flex items-center gap-2">HBL or MBL not received{rows && rows.length > 0 && <span className={`rkc-pill rkc-pill-${rows.some((r) => r.red) ? 'danger' : 'warn'}`}>{rows.length}</span>}</span>}
      right={<span className="text-xs text-text-muted">Sailing in {BL_SHOW_DAYS} days or less, or sailed</span>}>
      <div className="rkc-pad" data-testid="bl-not-in">
        {!shown ? (
          <div aria-busy="true"><span className="shimmer block h-10 rounded-chip" /><span className="shimmer mt-2 block h-10 rounded-chip" /></div>
        ) : !shown.length ? (
          <p className="rkc-muted">Every booking sailing in {BL_SHOW_DAYS} days or less, or sailed, has its HBL and MBL.</p>
        ) : (
          <ul className="rkc-week-list !mt-0">
            {shown.map((r) => (
              <li key={r.b.id}><DueRow wide={wide} r={{ id: r.b.id, ref: r.b.ref, customer: r.b.customer, vessel: r.b.vessel, voyage: r.b.voyage, pod: r.b.pod, eta: r.b.etd, late: r.red ? 1 : 0 }} day="ETD"
                to={`/freight/${r.b.id}?tab=documents`} title="Open the booking's Documents to add the BL" words={blMissingWords(r)} arrival={sailWords(r)} /></li>
            ))}
          </ul>
        )}
        {rows && data && (rows.length > 5 || blLeftOut(data)) && (
          <p className="rkc-note">{blLeftOut(data)}{' '}
            {rows.length > 5 && list && <Link to="/freight?view=nobl" className="rkc-link !ml-0">All {plural(rows.length, 'booking')}</Link>}</p>
        )}
      </div>
    </Card>
  )
}
