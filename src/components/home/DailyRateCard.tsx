import { useEffect, useState } from 'react'
import { Card } from '../ui/Card'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { useAuthStore } from '../../store/useAuthStore'

interface Item { currency: string; rate: number; rate_date: string; updated: boolean; has_proof: boolean; proof_path: string | null; proof_name: string | null; entered_by: string | null; entered_at: string | null }
interface Payload { today: string; usd_updated: boolean; items: Item[] }

/**
 * Daily exchange rate on Home (ERP rule, 8 Dec). The database answers only to Admin and people holding the "Daily exchange rate on Home" tick
 * (home_fx_rate()); anyone else gets nothing back, so the card does not render. Today is Indian time. A day with no rate, or a rate with no
 * proof, shows NOT UPDATED with the last known rate and its date underneath (weekends and holidays too, until a rate is entered).
 */
export function DailyRateCard() {
  const company = useAuthStore((s) => s.activeCompanyId)
  const [d, setD] = useState<Payload | null>(null)
  const [msg, setMsg] = useState('')
  useEffect(() => {
    let live = true
    void supabase.rpc('home_fx_rate').then(({ data, error }) => { if (live) setD(error ? null : (data as Payload | null)) })
    return () => { live = false }
  }, [company])
  if (!d) return null
  const usd = d.items.find((i) => i.currency === 'USD')
  const others = d.items.filter((i) => i.currency !== 'USD')
  const openProof = async (i: Item) => {
    if (!i.proof_path) return
    const { data, error } = await supabase.storage.from('ff-doc-files').createSignedUrl(i.proof_path, 120, i.proof_name ? { download: i.proof_name } : undefined)
    if (error || !data) { setMsg(error?.message ?? 'Could not open the proof.'); return }
    window.open(data.signedUrl, '_blank')
  }
  const stale = !d.usd_updated
  return (
    <Card className={`px-5 py-[18px] ${stale ? "border-er" : ""}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-medium text-mut">Exchange rate today · {fmtDate(d.today)}</div>
        {stale && <span className="rounded-full bg-ers px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-er">Not updated</span>}
      </div>
      {usd ? (
        <>
          <div className={`my-1.5 text-[28px] font-bold leading-tight ${stale ? 'text-faint' : 'text-ink'}`}>{stale ? '—' : `₹${Number(usd.rate).toFixed(2)}`}<span className="ml-1.5 text-xs font-medium text-mut">per USD</span></div>
          {stale ? (
            <div className="text-xs text-mut">Last known: ₹{Number(usd.rate).toFixed(2)} on {fmtDate(usd.rate_date)}{!usd.has_proof ? ' (no proof attached)' : ''}</div>
          ) : (
            <div className="text-xs text-mut">Updated by {usd.entered_by ?? '—'}{usd.entered_at ? `, ${fmtDateTime(usd.entered_at)}` : ''}{' · '}
              <button className="text-link hover:underline" onClick={() => void openProof(usd)}>View proof</button></div>
          )}
        </>
      ) : <div className="my-1.5 text-sm text-er">NOT UPDATED: no USD rate has been entered yet.</div>}
      {others.length > 0 && (
        <ul className="mt-2 space-y-0.5 border-t border-line pt-2 text-xs text-mut">
          {others.map((i) => (
            <li key={i.currency} className="flex justify-between gap-2"><span>{i.currency}: ₹{Number(i.rate).toFixed(2)}</span>
              <span>{i.updated ? <button className="text-link hover:underline" onClick={() => void openProof(i)}>proof</button> : <span className="font-semibold text-er">not updated · last {fmtDate(i.rate_date)}</span>}</span></li>
          ))}
        </ul>
      )}
      {msg && <p className="mt-1 text-xs text-er">{msg}</p>}
    </Card>
  )
}
