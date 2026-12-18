import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { fyCode } from '../../lib/klDomain'

/**
 * Part 8 (18 Dec): Settings > Booking numbers at Kinetic. One preview card per series, each reading the counter the database really
 * numbers from (the generator in brackets), with the prefix from the company settings:
 *   NVOCC booking  booking_series (KLNVO) + FY + 6 digits, counter nvocc_booking for this FY   (allocate_booking_ref)
 *   House BL       bl_series (KLMTD) + FY + 6 digits, counter nvocc_bl for this FY             (Document maker, kl_next_no)
 *   Tax invoice    invoice_series (KLINV) + FY + 6 digits, one counter that does not restart   (create_tax_invoice: KLINV / ALL)
 *   Freight job    ff_booking_series (KLF) + FY + 6 digits, counter ff_shipment for this FY     (assign_ff_ref)
 * Read only: a draft never takes a number and nothing here gives one.
 */
interface Spec { key: string; label: string; what: string; col: 'booking_series' | 'bl_series' | 'invoice_series' | 'ff_booking_series'; fallback: string; series: string; perYear: boolean; when: string }
export const KL_NUMBER_SPECS: Spec[] = [
  { key: 'nvocc', label: 'NVOCC bookings', what: 'NVOCC booking number', col: 'booking_series', fallback: 'KLNVO', series: 'nvocc_booking', perYear: true, when: 'Given when an NVOCC booking is saved.' },
  { key: 'inv', label: 'Tax invoices', what: 'tax invoice number', col: 'invoice_series', fallback: 'KLINV', series: 'KLINV', perYear: false, when: 'Given when a proforma becomes a Tax Invoice. Proformas, credit and debit notes keep their own series.' },
  { key: 'hbl', label: 'House BLs', what: 'house BL number', col: 'bl_series', fallback: 'KLMTD', series: 'nvocc_bl', perYear: true, when: 'Given when a house BL is made. It is not the booking number.' },
  { key: 'klf', label: 'Freight jobs', what: 'freight job number', col: 'ff_booking_series', fallback: 'KLF', series: 'ff_shipment', perYear: true, when: 'Given when a freight job is confirmed (drafts have none).' },
]

export function klNextNumber(prefix: string, fy: string, last: number): string {
  return `${prefix}${fy}${String(last + 1).padStart(6, '0')}`
}

export function KlNumberPreviews() {
  const fy = fyCode()
  const [prefix, setPrefix] = useState<Record<string, string> | null>(null)
  const [last, setLast] = useState<Record<string, number> | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    void supabase.from('company_settings').select('booking_series, bl_series, invoice_series, ff_booking_series').maybeSingle().then(({ data }) => {
      const d = (data ?? {}) as Record<string, string | null | undefined>
      if (live) setPrefix(Object.fromEntries(KL_NUMBER_SPECS.map((s) => [s.key, (d[s.col] ?? '').trim().toUpperCase() || s.fallback])))
    })
    void supabase.from('document_sequences').select('series, fy_code, last_value').in('series', KL_NUMBER_SPECS.map((s) => s.series)).in('fy_code', [fy, 'ALL'])
      .then(({ data, error }) => {
        if (!live) return
        if (error) { setLast(null); return }
        const rows = (data ?? []) as { series: string; fy_code: string; last_value: number }[]
        setLast(Object.fromEntries(KL_NUMBER_SPECS.map((s) => {
          const r = rows.find((x) => x.series === s.series && x.fy_code === (s.perYear ? fy : 'ALL'))
          return [s.key, Number(r?.last_value ?? 0)]
        })))
      })
    return () => { live = false }
  }, [fy])
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {KL_NUMBER_SPECS.map((s) => {
        const p = prefix?.[s.key] ?? s.fallback
        const n = last ? last[s.key] : undefined
        return (
          <div key={s.key} className="rounded-card border border-border bg-surface-head/40 p-4" data-testid={`kl-number-${s.key}`}>
            <p className="text-fs-caption font-medium uppercase tracking-wide text-text-muted">{s.label}</p>
            <p className="mt-1 font-mono text-lg font-semibold text-text">{last === null ? `${p}${fy}000001` : n === undefined || !prefix ? '…' : klNextNumber(p, fy, n)}</p>
            <p className="mt-1 text-fs-caption text-text-2">
              {last === null ? 'The counter could not be read just now; numbers look like this.' : n === undefined ? '' : `Next ${s.what}. ${n} given ${s.perYear ? 'so far this year' : 'so far'}.`}
            </p>
            <p className="mt-1 text-fs-caption text-text-muted">Prefix {p}, financial year {fy}, then 6 digits{s.perYear ? ', restarting each April' : ' from one running count'}. {s.when}</p>
          </div>
        )
      })}
    </div>
  )
}
