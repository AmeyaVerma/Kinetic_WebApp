import { useEffect, useRef, useState } from 'react'
import { DollarSign } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { useDismiss } from '../../lib/useDismiss'
import { useAuthStore } from '../../store/useAuthStore'
import { EnterRate } from '../ops/EnterRate'
import { fmtDay } from '../ops/format'
import { useOpsRole } from '../ops/role'

interface Rate { rate_date: string; currency: string; rate_inr: number | string; entered_by: string | null }
const ORDER = ['USD', 'EUR', 'AED', 'GBP', 'SGD']
const inr = (n: number | string) => `₹${Number(n).toFixed(2)}`
const todayIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

/** Siddharth, 23 Dec: a $ between the search and light / dark; a click shows today's exchange rate, View history the earlier ones. RKS and Kinetic.
 *  Who sees it: Admins and the "topbar.fx.view" tick (SQL 2950). Same table as Accounts > Exchange rates (fx_rates); Siddharth, 23 Dec: only Sudarshan sir
 *  uploads the rate here: the one staff login on the server's list of people who enter rates (fx_can_edit); Admins on it use Accounts > Exchange rates. */
export function FxButton({ className = '' }: { className?: string }) {
  const can = useAccess().can('topbar.fx.view')
  const company = useAuthStore((s) => s.activeCompanyId)
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false)
  const [rows, setRows] = useState<Rate[] | null>(null)
  const [err, setErr] = useState(false)
  const [again, setAgain] = useState(0)
  const [editor, setEditor] = useState(false)
  const [entering, setEntering] = useState(false)
  const [said, setSaid] = useState('')
  const { admin } = useOpsRole()
  const box = useRef<HTMLDivElement>(null)
  useDismiss(open, () => setOpen(false), box)
  useEffect(() => { setRows(null); setOpen(false) }, [company])
  useEffect(() => {
    if (!open || admin) { setEditor(false); return }
    let live = true
    void Promise.resolve(supabase.rpc('fx_can_edit')).then(({ data, error }) => { if (live) setEditor(!error && data === true) }, () => undefined)
    return () => { live = false }
  }, [open, admin, company])
  useEffect(() => { if (open) { setAll(false); setEntering(false); setSaid('') } }, [open])
  useEffect(() => {
    if (!open) return
    let live = true
    setErr(false)
    const fail = () => { if (live) setErr(true) }
    void Promise.resolve(supabase.from('fx_rates').select('rate_date, currency, rate_inr, entered_by').lte('rate_date', todayIst()).order('rate_date', { ascending: false }).limit(500))
      .then(({ data, error }) => { if (error) fail(); else if (live) setRows((data as Rate[] | null) ?? []) }, fail)
    return () => { live = false }
  }, [open, again])
  if (!can) return null

  const today = todayIst()
  const of = (c: string) => (rows ?? []).filter((r) => r.currency === c)
  const curs = [...new Set((rows ?? []).map((r) => r.currency))].sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99))
  const days = [...new Set((rows ?? []).map((r) => r.rate_date))]
  const [usd, was] = of('USD')
  const diff = usd && was ? Number(usd.rate_inr) - Number(was.rate_inr) : null
  const fresh = usd?.rate_date === today
  const day = new Date(today + 'T00:00:00Z').getUTCDay()
  const foot = 'min-h-10 flex-1 px-4 py-2 text-left text-fs-table font-semibold text-link hover:bg-accent-tint'
  return (
    <div ref={box} className={`relative ${className}`}>
      <button type="button" aria-label="Exchange rate" title="Exchange rate" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid="fx-button"
        className="press flex h-9 w-9 items-center justify-center rounded-card text-text-muted hover:bg-surface-head hover:text-text"><DollarSign size={18} /></button>
      {open && (
        <div role="dialog" aria-label="Exchange rate" data-testid="fx-card" className="absolute right-0 z-50 mt-2 w-[300px] overflow-hidden rounded-card border border-line bg-surface text-left shadow-[0_12px_40px_rgba(0,0,0,.18)] max-sm:w-[min(300px,calc(100vw-2rem))]">
          <div className="px-4 py-3">
            <p className="text-fs-table font-semibold text-text">{!rows || fresh || !usd ? "Today's exchange rate" : 'Last exchange rate'}</p>
            {err && !rows ? <p role="alert" className="mt-1 text-fs-table text-danger">The rate could not be read. Close this and try again.</p>
              : !rows ? <p className="mt-1 text-fs-table text-text-muted" aria-busy="true">Loading…</p>
                : !usd ? <p className="mt-1 text-fs-table text-text-muted">No USD rate is entered yet.</p>
                  : <>
                    <p className="mt-1 flex items-baseline gap-2"><span className="text-[26px] font-bold leading-tight tabular-nums text-text">{inr(usd.rate_inr)}</span><span className="text-fs-table text-text-muted">per USD</span></p>
                    <p className="text-fs-caption text-text-muted">{fmtDay(usd.rate_date)}{diff !== null && was ? ` · ${Math.abs(diff) < 0.005 ? 'same as' : `${diff > 0 ? 'up' : 'down'} ₹${Math.abs(diff).toFixed(2)} from`} ${fmtDay(was.rate_date)}` : ''}</p>
                    {!fresh && <p className="mt-1 text-fs-caption font-semibold text-warning">Today's rate is not entered yet</p>}
                    {curs.length > 1 && <ul className="mt-2 space-y-0.5 border-t border-border pt-2 text-fs-table">{curs.filter((c) => c !== 'USD').map((c) => { const r = of(c)[0]; return (
                      <li key={c} className="flex justify-between gap-3"><span className="text-text-muted">{c}{r.rate_date !== usd.rate_date && ` (${fmtDay(r.rate_date)})`}</span><span className="tabular-nums text-text">{inr(r.rate_inr)}</span></li>
                    ) })}</ul>}
                  </>}
          </div>
          {said && <p role="status" className="border-t border-border px-4 py-2 text-fs-table font-medium text-ok">{said}</p>}
          {entering && <EnterRate current={(c) => { const r = of(c)[0]; return r?.rate_date === today ? Number(r.rate_inr) : null }} last={(c) => { const r = of(c)[0]; return r ? { rate: Number(r.rate_inr), day: r.rate_date } : null }} onCancel={() => setEntering(false)} onSaved={(l) => { setSaid(l); setEntering(false); setAgain((n) => n + 1) }} />}
          {all && rows && (
            <div className="max-h-[260px] overflow-y-auto border-t border-border" data-testid="fx-history">
              <table className="w-full text-fs-table">
                <thead className="sticky top-0 bg-surface-head text-fs-caption text-text-muted"><tr><th className="py-1.5 pl-4 pr-2 text-left font-semibold">Date</th>{curs.map((c) => <th key={c} className="px-2 py-1.5 text-right font-semibold last:pr-4">{c}</th>)}</tr></thead>
                <tbody>{days.map((d) => <tr key={d} className="border-t border-border"><td className="whitespace-nowrap py-1.5 pl-4 pr-2 text-text">{fmtDay(d)}</td>{curs.map((c) => { const r = of(c).find((x) => x.rate_date === d); return <td key={c} className="px-2 py-1.5 text-right tabular-nums text-text last:pr-4">{r ? Number(r.rate_inr).toFixed(2) : '–'}</td> })}</tr>)}</tbody>
              </table>
            </div>
          )}
          {!entering && (!!rows?.length || editor) && <div className="flex divide-x divide-border border-t border-border">
            {!!rows?.length && <button type="button" onClick={() => setAll((v) => !v)} aria-expanded={all} className={foot} data-testid="fx-history-button">{all ? 'Hide history' : 'View history'}</button>}
            {/* no rate is needed on a weekend, as on the Exchange rates page */}
            {editor && day !== 0 && day !== 6 && <button type="button" onClick={() => { setSaid(''); setAll(false); setEntering(true) }} className={foot} data-testid="fx-enter-open">{fresh ? 'Change rate' : "Upload today's rate"}</button>}
          </div>}
        </div>
      )}
    </div>
  )
}
