import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { fyCode } from '../../lib/klDomain'

/**
 * Part 8 (18 Dec): Settings > Booking numbers at Kinetic. One preview card per series, each reading the counter the database really
 * numbers from (the generator in brackets), with the prefix from the company settings:
 *   NVOCC booking  booking_series (KLNVO) + FY + 6 digits, counter nvocc_booking for this FY   (allocate_booking_ref)
 *   House BL       KL + POL + POD + 6 digits (21 Dec, SQL 2450), its own card below: KlBlNumberCard
 *   Tax invoice    invoice_series (KLINV) + FY + 6 digits, one counter that does not restart   (create_tax_invoice: KLINV / ALL)
 *   Freight job    ff_booking_series (KLF) + FY + 6 digits, counter ff_shipment for this FY     (assign_ff_ref)
 * Read only: a draft never takes a number and nothing here gives one.
 */
interface Spec { key: string; label: string; what: string; col: 'booking_series' | 'bl_series' | 'invoice_series' | 'ff_booking_series'; fallback: string; series: string; perYear: boolean; when: string }
export const KL_NUMBER_SPECS: Spec[] = [
  { key: 'nvocc', label: 'NVOCC bookings', what: 'NVOCC booking number', col: 'booking_series', fallback: 'KLNVO', series: 'nvocc_booking', perYear: true, when: 'Given when an NVOCC booking is saved.' },
  { key: 'inv', label: 'Tax invoices', what: 'tax invoice number', col: 'invoice_series', fallback: 'KLINV', series: 'KLINV', perYear: false, when: 'Given when a proforma becomes a Tax Invoice. Proformas, credit and debit notes keep their own series.' },
  { key: 'klf', label: 'Freight jobs', what: 'freight job number', col: 'ff_booking_series', fallback: 'KLF', series: 'ff_shipment', perYear: true, when: 'Given when a freight job is confirmed (drafts have none).' },
]

export function klNextNumber(prefix: string, fy: string, last: number): string {
  return `${prefix}${fy}${String(last + 1).padStart(6, '0')}`
}

/** What kl_bl_number_settings() gives (SQL 2450). */
interface BlNumbering { start: number; per_lane: boolean; one_series_last: number | null; given: number }

/**
 * House BL numbers (Siddharth, 21 Dec): KL + POL + POD + 6 digits, e.g. KLSOHNSA000000. Starts at 000000 until an Admin sets
 * where it starts; one running count across all lanes, or a count per lane. A new start only moves counters forward, so a
 * number already given is never given again, and the database skips any number already on a BL or a booking.
 */
export function KlBlNumberCard({ isAdmin }: { isAdmin: boolean }) {
  const [cfg, setCfg] = useState<BlNumbering | null | undefined>(undefined)
  const [start, setStart] = useState('')
  const [perLane, setPerLane] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const read = () =>
    void supabase.rpc('kl_bl_number_settings').then(({ data, error }) => {
      const c = error ? null : ((data as BlNumbering | null) ?? null)
      setCfg(c)
      if (c) {
        setStart(String(c.start))
        setPerLane(c.per_lane)
      }
    })
  useEffect(read, [])
  const next = cfg ? (cfg.per_lane || cfg.one_series_last === null ? cfg.start : Math.max(cfg.one_series_last + 1, cfg.start)) : 0
  const save = async () => {
    const n = Number(start)
    if (!Number.isInteger(n) || n < 0 || n > 999999) {
      setMsg('The start is a whole number from 0 to 999999.')
      return
    }
    setBusy(true)
    const { error } = await supabase.rpc('set_kl_bl_numbering', { p_start: n, p_per_lane: perLane })
    setBusy(false)
    setMsg(error ? error.message : 'Saved.')
    if (!error) read()
  }
  return (
    <div className="rounded-card border border-border bg-surface-head/40 p-4" data-testid="kl-number-hbl">
      <p className="text-fs-caption font-medium uppercase tracking-wide text-text-muted">House BLs</p>
      <p className="mt-1 font-mono text-lg font-semibold text-text">
        {cfg === undefined ? '…' : `KLSOHNSA${String(next).padStart(6, '0')}`}
      </p>
      <p className="mt-1 text-fs-caption text-text-2">
        {cfg === null
          ? 'The BL numbering could not be read. The database update for it (SQL 2450) may not be run yet.'
          : cfg === undefined
            ? ''
            : `Next house BL number, Sohar to Nhava Sheva shown. ${cfg.given} given so far. ${cfg.per_lane ? 'Each lane counts on its own.' : 'One running count across all lanes.'}`}
      </p>
      <p className="mt-1 text-fs-caption text-text-muted">
        KL, the port of loading and port of discharge (last 3 letters of each UN/LOCODE), then 6 digits. Given when a house BL is added. It never restarts in April.
      </p>
      {isAdmin && cfg && (
        <div className="mt-3 space-y-2 border-t border-border pt-3">
          <label className="flex items-center gap-2 text-fs-body text-text">
            Start from
            <input
              value={start}
              onChange={(e) => setStart(e.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric"
              className="w-24 rounded-btn border border-border bg-surface px-2 py-1 font-mono"
            />
          </label>
          <label className="flex items-center gap-2 text-fs-body text-text">
            <input type="checkbox" checked={perLane} onChange={(e) => setPerLane(e.target.checked)} />
            A separate count for each lane
          </label>
          <button type="button" disabled={busy} onClick={() => void save()} className="rounded-btn border border-border px-3 py-1.5 text-fs-body font-medium text-accent hover:bg-surface-head">
            {busy ? 'Saving…' : 'Save'}
          </button>
          {msg && <p className="text-fs-caption text-text-2">{msg}</p>}
        </div>
      )}
    </div>
  )
}

export function KlNumberPreviews({ isAdmin = false }: { isAdmin?: boolean }) {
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
      <KlBlNumberCard isAdmin={isAdmin} />
    </div>
  )
}
