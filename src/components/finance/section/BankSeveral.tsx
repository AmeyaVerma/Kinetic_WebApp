import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { supabase } from '../../../lib/supabaseClient'
import { containerShort } from '../../../lib/containerLabel'
import { fmtDate } from '../../../lib/dates'
import { amountIn } from '../shared'
import { Button } from '../../ui/Button'
import { useAuthStore } from '../../../store/useAuthStore'
import { companyKindOf } from '../../../lib/companyKind'
import { payRpc, stampPaid } from '../../../lib/payRpc'
import { inHeldOrder, rksMotion, stampGap } from '../../../lib/doneMotion'
import { PaidStamp } from '../../ui/doneMotion'
import { PayReason } from '../../invoicing/PayReason'
import { fitsWithTds, planOf, type OpenDoc, type RowPick } from './bankSeveral'

/**
 * One payment for several invoices or bills (Siddharth, 24 Dec; SQL 3210): the open ones of the customer who paid, or of the vendor we paid, oldest
 * first. Tick what the payment covers; the amounts fill in and can be changed. All are saved in one step or none. Less than is due leaves the rest
 * due; more than the ticked ones leaves the extra on the payment, not matched.
 */
export function BankSeveral({ txnId, isIn, isAdmin, currency, left, preTick, onSaved, onStamping }: {
  txnId: string; isAdmin: boolean; isIn: boolean; currency: string; left: number; /** an invoice ticked from the start (opened from its Paid panel) */ preTick?: string; onSaved: (text: string) => void; /** the rows just paid are being stamped: keep the list on screen for that moment */ onStamping?: (on: boolean) => void
}) {
  const rks = useAuthStore((s) => companyKindOf(s.companies.find((c) => c.id === s.activeCompanyId)?.name) === 'rks') // the round-off without TDS is RKS only (SQL 3302)
  const [q, setQ] = useState('')
  const [docs, setDocs] = useState<OpenDoc[] | null>(null)
  const [kept, setKept] = useState<OpenDoc[]>([]) // ticked rows stay on the list while another name is searched
  const [picks, setPicks] = useState<Record<string, RowPick>>({})
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [ask, setAsk] = useState<'' | 'anyone' | 'admin'>('')
  const [stamped, setStamped] = useState<OpenDoc[]>([]) // paid by the press just made: stamped one after another, then off the list
  const [held, setHeld] = useState<string[] | null>(null) // and until then every row keeps its place
  const stampEnd = useRef(0), here = useRef(true), hush = useRef(onStamping)
  hush.current = onStamping
  useEffect(() => { here.current = true; return () => { here.current = false; window.clearTimeout(stampEnd.current); hush.current?.(false) } }, [])
  const word = isIn ? 'invoice' : 'bill'

  const load = useCallback(async (term: string) => {
    const { data, error } = await supabase.rpc('bank_open_docs', { p_txn: txnId, p_q: term.trim() || null })
    if (error) { setErr(error.message); setDocs([]); return }
    setErr(''); setDocs(((data as { rows?: OpenDoc[] } | null)?.rows) ?? [])
  }, [txnId])
  useEffect(() => { const t = window.setTimeout(() => void load(q), q ? 300 : 0); return () => window.clearTimeout(t) }, [q, load])
  useEffect(() => { if (preTick && docs?.some((d) => d.id === preTick)) setPicks((p) => (Object.keys(p).length ? p : { [preTick]: { rate: 0 } })) }, [preTick, docs])

  const list = useMemo(() => { const here = new Set((docs ?? []).map((d) => d.id)); const all = [...kept.filter((d) => picks[d.id] && !here.has(d.id)), ...stamped.filter((d) => !here.has(d.id)), ...(docs ?? [])]; return inHeldOrder(all, all, held, (d) => d.id) }, [docs, kept, picks, stamped, held])
  const plan = useMemo(() => planOf(list, picks, left, isIn && rks && (currency || 'INR') === 'INR'), [list, picks, left, isIn, rks, currency])
  const row = useMemo(() => new Map(plan.rows.map((r) => [r.doc.id, r])), [plan])
  const toggle = (d: OpenDoc) => { setErr(''); setAsk(''); setKept((k) => (k.some((x) => x.id === d.id) ? k : [...k, d])); setPicks((p) => { const n = { ...p }; if (n[d.id]) delete n[d.id]; else n[d.id] = { rate: 0 }; return n }) }
  const patch = (id: string, x: Partial<RowPick>) => { setErr(''); setAsk(''); setPicks((p) => ({ ...p, [id]: { ...p[id], ...x } })) }
  const n = plan.rows.length, needLetter = plan.rows.filter((r) => r.tds > 0 && !r.doc.letter_in), short = plan.rows.filter((r) => !r.bad && r.short > 0.005), rounded = plan.rows.reduce((a, r) => a + r.round, 0)

  const save = async (reason = '') => {
    setBusy(true); setErr(''); setAsk('')
    const items = plan.rows.map((r) => (isIn ? { invoice_id: r.doc.id, amount: r.amount, tds: r.tds } : { bill_source: r.doc.bill_source, bill_ref: r.doc.bill_ref, doc_no: r.doc.doc_no, amount: r.amount }))
    const { data, error, ask: who } = await payRpc('bank_match_many', { p_txn: txnId, p_items: items }, reason)
    setBusy(false)
    if (error) { setErr(error); setAsk(who); return }
    const mine = isIn && rksMotion() ? plan.rows.map((r) => r.doc) : []
    if (mine.length) { onStamping?.(true); setHeld(list.map((x) => x.id)); setStamped([]); window.clearTimeout(stampEnd.current) }
    const d = data as { saved: number; amount: number; tds: number; pending: string[]; left: number }
    setPicks({}); setKept([])
    onSaved(`${amountIn(currency, d.amount)} ${isIn ? 'recorded on' : 'matched to'} ${d.saved} ${word}${d.saved === 1 ? '' : 's'}${d.tds > 0 ? `, with TDS ${amountIn(currency, d.tds)}` : ''}.${d.pending.length ? ` TDS declaration not received yet: ${d.pending.join(', ')}.` : ''}${d.left > 0.005 ? ` ${amountIn(currency, d.left)} of the payment is not matched yet.` : ''}`)
    if (!mine.length) { void load(q); return }
    // the payment is saved and said above; the rows it paid in full stay a moment longer, stamped, while the list reads itself again
    const ids = await stampPaid(mine.map((x) => x.id)), paid = mine.filter((x) => ids.includes(x.id))
    setStamped(paid)
    await load(q)
    if (!here.current) return
    window.clearTimeout(stampEnd.current)
    stampEnd.current = window.setTimeout(() => { setStamped([]); setHeld(null); onStamping?.(false) }, paid.length ? 1500 : 0)
  }

  const input = 'h-8 rounded-btn border border-border bg-surface px-2 text-[12.5px] text-text outline-none focus:border-accent'
  return (
    <div data-testid="bank-several">
      <label className="relative flex items-center">
        <Search size={14} className="pointer-events-none absolute left-2.5 text-text-muted" aria-hidden="true" />
        <input type="search" className={`${input} w-full pl-8`} value={q} onChange={(e) => setQ(e.target.value)} aria-label={isIn ? 'Find invoices' : 'Find bills'}
          placeholder={isIn ? 'Another customer, invoice no., booking no. or HBL' : 'Another vendor, bill no., booking no. or MBL'} />
      </label>
      {docs === null ? <p className="mt-3 text-[12.5px] text-text-muted">Looking…</p> : list.length === 0 ? (
        <p className="mt-3 text-[12.5px] text-text-muted">{q.trim() ? `No open ${word} found.` : `No open ${word} found for this name. Type the ${isIn ? 'customer' : 'vendor'} above.`}</p>
      ) : (
        <ul className="mt-2 max-h-[52vh] divide-y divide-border overflow-y-auto rounded-btn border border-border">
          {list.map((d) => {
            const nth = stamped.findIndex((x) => x.id === d.id)
            if (nth >= 0) return (
              <li key={d.id} className="flex items-center justify-between gap-3 px-3 py-2.5" data-testid="bank-several-paid">
                <span className="min-w-0"><span className="block truncate font-semibold text-text">{d.kind} {d.doc_no}</span><span className="block truncate text-[11.5px] text-text-muted">{[d.party, d.booking_ref].filter(Boolean).join(' · ')}</span></span>
                <PaidStamp after={nth * stampGap(stamped.length)} className="mr-2" />
              </li>
            )
            const p = picks[d.id], r = row.get(d.id), cont = containerShort({ count: d.count, size: d.size, type: d.type })
            return (
              <li key={d.id} className={`px-3 py-2.5 ${p ? 'bg-accent-tint/40' : ''}`} data-testid="bank-several-row">
                <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
                  <label className="flex min-w-0 flex-1 basis-56 cursor-pointer items-start gap-2.5">
                    <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--accent)]" checked={!!p} onChange={() => toggle(d)} />
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-text">{d.kind} {d.doc_no}</span>
                      <span className="block truncate text-[11.5px] text-text-muted">{[d.party, d.booking_ref, cont, d.date && fmtDate(d.date), d.settled && 'paid in Zoho'].filter(Boolean).join(' · ')}</span>
                    </span>
                  </label>
                  <span className="shrink-0 text-right"><span className="block text-[11px] text-text-muted">{isIn ? 'Balance' : 'Open'}</span><span className="font-mono text-[13px] tabular-nums text-text">{amountIn(currency, Number(d.open))}</span></span>
                </div>
                {p && r && (
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 pl-[26px]">
                    {isIn && Number(d.taxable ?? 0) > 0 && (
                      <label className="flex items-center gap-2 text-[12px] text-text-muted">TDS
                        <select className={input} value={p.rate} onChange={(e) => patch(d.id, { rate: Number(e.target.value) })} aria-label={`TDS on ${d.doc_no}`}>
                          {[0, 1, 2, 10].map((x) => <option key={x} value={x}>{x ? `${x}%` : 'None'}</option>)}
                        </select>
                        {r.tds > 0 && <span className="font-mono tabular-nums text-text">{amountIn(currency, r.tds)}</span>}
                      </label>
                    )}
                    {r.tds > 0 && <span className={`rounded-full px-2 py-px text-[10.5px] font-semibold ${d.letter_in ? 'bg-ok-soft text-ok' : 'bg-was text-wa'}`}>{d.letter_in ? 'Declaration in' : 'Declaration not in'}</span>}
                    <label className="ml-auto flex items-center gap-2 text-[12px] text-text-muted">{isIn ? 'Received' : 'Paid'}
                      <input type="number" min="0" step="any" className={`${input} w-32 text-right font-mono ${r.bad ? '!border-danger' : ''}`} aria-label={`Amount for ${d.doc_no}`} value={p.typed ?? String(r.amount)} onChange={(e) => patch(d.id, { typed: e.target.value })} />
                    </label>
                    {r.bad ? <p className="basis-full text-right text-[11.5px] text-danger">{r.bad}.</p>
                      : r.short > 0.005 ? <p className="basis-full text-right text-[11.5px] font-medium text-wa" data-testid="bank-several-short">{amountIn(currency, r.short)} stays unpaid on it.</p>
                        : r.round > 0 ? <p className="basis-full text-right text-[11.5px] text-text-muted">Round-off {amountIn(currency, r.round)}</p> : null}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {fitsWithTds(list, picks, left) && (
        <p className="mt-2 flex flex-wrap items-center gap-2 rounded-btn border border-accent px-3 py-2 text-[12.5px] text-text" data-testid="bank-several-tds">It is short by just the 2% TDS on these.
          <Button size="sm" variant="secondary" onClick={() => setPicks((p) => Object.fromEntries(Object.keys(p).map((k) => [k, { rate: 2 }])))}>TDS 2% on all of them</Button></p>
      )}
      {err && (ask ? <div className="mt-2"><PayReason text={err} ask={ask} isAdmin={isAdmin} onGo={(w) => save(w)} onCancel={() => { setErr(''); setAsk('') }} /></div> : <p role="alert" className="mt-2 text-[12.5px] text-danger">{err}</p>)}
      {n > 0 && (
        <div className="sticky bottom-0 mt-3 flex flex-wrap items-center justify-between gap-3 rounded-btn border border-border bg-surface px-3 py-3 shadow-card">
          <div className="min-w-0 text-[12.5px]">
            <p className="text-text">{n} ticked · <b className="font-mono tabular-nums">{amountIn(currency, plan.total)}</b>{plan.tds > 0 ? ` · TDS ${amountIn(currency, plan.tds)}` : ''}</p>
            <p className={plan.rest < -0.005 ? 'font-medium text-danger' : plan.rest > 0.005 ? 'text-text-muted' : 'text-success'} data-testid="bank-several-rest">
              {plan.rest < -0.005 ? `${amountIn(currency, -plan.rest)} more than the payment has` : plan.rest > 0.005 ? `${amountIn(currency, plan.rest)} of the payment stays not matched` : 'Adds up to the payment exactly'}</p>
            {short.length > 0 && <p className="font-medium text-wa" data-testid="bank-several-stays">Not fully paid after this: {short.map((r) => `${r.doc.doc_no} (${amountIn(currency, r.short)})`).join(', ')}</p>}
            {rounded > 0 && <p className="text-text-muted">Round-off {amountIn(currency, rounded)}, up to ₹1 an invoice.</p>}
            {needLetter.length > 0 && <p className="text-text-muted">TDS declaration not received for {needLetter.length}. You can add it later.</p>}
          </div>
          <Button size="sm" disabled={busy || !plan.ok} onClick={() => void save()} data-testid="bank-several-save">{busy ? 'Saving…' : `${isIn ? 'Record on' : 'Match'} ${n} ${word}${n === 1 ? '' : 's'}`}</Button>
        </div>
      )}
    </div>
  )
}
