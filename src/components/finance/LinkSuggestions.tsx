import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { MoreRows } from '../ui/rksCards'
import { Card } from '../ops/ui'
import { fmtDay, plural } from '../ops/format'

/**
 * "Suggest auto link transactions as a suggestion for Sudarshan sir in his home page as a card" (Siddharth, 24 Dec, SQL 3010). Exact amounts from the
 * Zoho bank feed. Nothing links until it is pressed; "Link all" takes only those with one payment and one bill of that amount for that vendor.
 */
interface Sug { key: string; kind: 'invoice' | 'bill' | 'doc' | 'loose'; no?: string; party: string; amount: number; open?: number; on?: string | null; utr?: string | null; ref?: string | null; ff?: string | null; invoice?: string; doc?: string | null; sure: boolean; same?: number | null }
export function useLinkSuggestions(enabled: boolean) {
  const [rows, setRows] = useState<Sug[] | null>(null)
  const load = useCallback(async () => {
    if (!enabled) { setRows(null); return }
    const { data, error } = await supabase.rpc('link_suggestions')
    setRows(error ? null : (data as Sug[] | null))
  }, [enabled])
  useEffect(() => { void load() }, [load])
  return { rows, load }
}
const inr = (n: number) => `₹${Number(n).toLocaleString('en-IN', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 })}`
const vendor = (p: string) => p.replace(/\s+(S\.A\.|PRIVATE|PVT|LIMITED|LTD).*$/i, '')

export function LinkSuggestionsCard({ rows, reload }: { rows: Sug[]; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(''), [all, setAll] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  if (!rows.length && !msg) return null
  const run = async (key: string, p: PromiseLike<{ data?: unknown; error: { message: string } | null }>, ok: (n: unknown) => string) => {
    setBusy(key); setMsg(null)
    const { data, error } = await p
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: ok(data) })
    await reload(); setBusy('')
    window.dispatchEvent(new Event('purchase-docs-changed'))
  }
  const sure = rows.filter((r) => r.sure), shown = all ? rows : rows.slice(0, 5)
  const word = (r: Sug) => r.kind === 'invoice' ? <>Received from <b className="font-semibold">{vendor(r.party)}</b> for {r.no}</> : r.kind === 'loose' ? <>Received from <b className="font-semibold">{vendor(r.party)}</b>, no invoice fits</> : r.kind === 'doc' ? <>Uploaded invoice is Zoho bill <b className="font-semibold">{r.no}</b></> : <>Paid <b className="font-semibold">{vendor(r.party)}</b> for {r.no}</>
  const sub = (r: Sug) => [r.ref, r.on && fmtDay(r.on), r.utr && `ref ${r.utr}`, r.kind === 'invoice' && Number(r.open) - r.amount > 1 && `${inr(Number(r.open) - r.amount)} less, 2% TDS`, r.same && `${r.same} payments of about this amount, check first`].filter(Boolean).join(' · ')
  return (
    <Card title={<span className="inline-flex items-center gap-2">Transactions to link <span className="rkc-pill">{rows.length}</span></span>}
      right={sure.length > 1 ? <Button size="sm" disabled={!!busy} onClick={() => void run('all', supabase.rpc('link_suggestion_accept', { p_keys: sure.map((r) => r.key) }), (n) => `${n} linked.`)} data-testid="link-all">{busy === 'all' ? 'Linking…' : `Link ${sure.length} exact matches`}</Button> : undefined}>
      <ul className="divide-y divide-border" data-testid="link-suggestions">{shown.map((r) => (
        <li key={r.key} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-2.5">
          <span className="min-w-0 flex-1 basis-60"><span className="block text-[13.5px] text-text">{word(r)}</span><span className="block text-[12.5px] text-text-muted">{sub(r)}</span></span>
          <b className="text-[14px] font-semibold tabular-nums text-text">{inr(r.amount)}</b>
          <span className="flex gap-2">
            {r.kind === 'invoice' ? <Link className="inline-flex min-h-9 items-center rounded-btn border border-border px-3 text-[13px] font-semibold text-link hover:bg-accent-tint" to={r.ff ? `/freight/${r.ff}?tab=invoicing&invoice=${r.invoice}` : r.ref ? `/nvocc/${encodeURIComponent(r.ref)}?tab=invoicing&invoice=${r.invoice}` : `/accounts?invoice=${r.invoice}`}>Record payment</Link>
              : r.kind === 'loose' ? <Link className="inline-flex min-h-9 items-center rounded-btn border border-border px-3 text-[13px] font-semibold text-link hover:bg-accent-tint" to="/accounts">Open Invoicing</Link>
                : <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => void run(r.key, supabase.rpc('link_suggestion_accept', { p_keys: [r.key] }), () => 'Linked.')}>{busy === r.key ? 'Linking…' : 'Link'}</Button>}
            <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void run(r.key, supabase.rpc('link_suggestion_skip', { p_key: r.key }), () => 'Removed from the list.')}>Not this</Button>
          </span>
        </li>))}</ul>
      <div className="px-3 pb-2"><MoreRows n={rows.length} max={5} all={all} onToggle={() => setAll((v) => !v)} /></div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`px-5 pb-3 text-[13px] ${msg.ok ? 'text-ok' : 'text-er'}`}>{msg.text}</p>}
      {rows.length === 0 && <p className="px-5 pb-3 text-[13px] text-text-muted">{plural(0, 'transaction')} left to link.</p>}
    </Card>
  )
}
