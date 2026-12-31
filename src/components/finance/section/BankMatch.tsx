import { DepositFromBank, useDepositRights } from '../../deposits/Deposits'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Link2, Search, Sparkles, X } from 'lucide-react'
import { isTopDialog, useDialogKeys } from '../../ui/useDialogKeys'
import { supabase } from '../../../lib/supabaseClient'
import { isMissingInDb } from '../../../lib/zohoErrors'
import { amountIn } from '../shared'
import { Button } from '../../ui/Button'
import { BankSeveral } from './BankSeveral'
import { payRpc } from '../../../lib/payRpc'
import { HistoryFold } from '../../admin/HistoryFold'
import { PayReason } from '../../invoicing/PayReason'
import { bookingPath, linkLabel, matchChip, round2, type BankLink, type BankSuggestion, type LineMatch } from './bankMatchText'

/**
 * Bank matching (SQL 2010, 19 Dec, Ameya: "add option to match a money out transaction and money in transaction to bookings too, also invoices
 * can self match with the amount themselves as suggestions and user will approve"; later: "tell me who it is matched from, if its wrong, we can
 * remove the matching and match when its paid for").
 *
 * Next to each bank line: what the ERP has matched it to and who did it, or the best suggestion. The panel lists the matches (each can be removed
 * with a reason), the suggestions (Confirm records the payment on the invoice the same way Paid does, or ties money out to its bill and booking),
 * and a match by hand. Suggestions are never applied on their own. Profit does not change: invoices and bills already count; a bank line only shows
 * they were paid. Nothing is written to Zoho.
 */
export interface MatchLine { txn_id: string; date: string; amount: number; direction: 'in' | 'out'; payee: string; description: string; reference: string; currency: string }

/** The ERP matches and suggestions for the lines dated from `from`, read again when `tick` changes. */
export function useBankMatches(from: string, enabled: boolean, tick: number) {
  const [state, setState] = useState<Record<string, LineMatch>>({})
  const [missing, setMissing] = useState(false)
  const load = useCallback(async () => {
    if (!enabled) return
    const { data, error } = await supabase.rpc('bank_match_state', { p_from: from })
    if (error) { setMissing(isMissingInDb(error)); return }
    setMissing(false)
    setState((data as Record<string, LineMatch>) ?? {})
  }, [from, enabled])
  useEffect(() => { void load() }, [load, tick])
  return { state, missing, reload: load }
}

/** The small line under a bank line: matched to what and by whom, or the best suggestion, or a quiet Match. */
export function BankMatchChip({ line, m, onOpen }: { line: MatchLine; m: LineMatch | undefined; onOpen: () => void }) {
  const c = matchChip(line.amount, m)
  const tone = c.tone === 'matched' ? 'border-[color-mix(in_srgb,var(--success)_45%,transparent)] text-success'
    : c.tone === 'suggested' ? 'border-[color-mix(in_srgb,var(--accent)_45%,transparent)] text-accent'
    : 'border-border text-text-muted hover:text-text'
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); onOpen() }} data-testid="bank-match-chip" title={c.title}
      className={`mt-1 inline-flex max-w-full items-center gap-1.5 truncate rounded-full border bg-surface px-2.5 py-0.5 text-[11px] font-medium transition hover:bg-surface-head ${tone}`}>
      {c.tone === 'matched' ? <Link2 size={11} aria-hidden="true" /> : c.tone === 'suggested' ? <Sparkles size={11} aria-hidden="true" /> : null}
      <span className="truncate">{c.text}</span>
    </button>
  )
}

interface InvoiceHit { invoice_id: string; doc_no: string; doc_kind: string; party: string | null; date: string | null; booking_ref: string | null; balance: number; tds2: number }
interface BillHit { /** doc: a vendor invoice uploaded on an NVOCC booking (SQL 3663) */ bill_source: 'erp' | 'zoho' | 'doc'; bill_ref: string; doc_no: string; party: string | null; date: string | null; total: number | null }
const billWord = (b: BillHit) => (b.bill_source === 'zoho' ? 'Zoho bill' : b.bill_source === 'doc' ? 'Vendor invoice' : 'Bill')
interface BookingHit { booking_id: string; booking_ref: string; hbl_no: string | null; mbl_no: string | null; bills: BillHit[] }

/** The side panel for one bank line. `isAdmin`: may remove a match that recorded a payment (that voids the payment, as Void does). */
export function BankMatchPanel({ line, m, isAdmin, onClose, onChanged, several, preTick }: { /** opens on Several, with this invoice ticked (from its Paid panel) */ several?: boolean; preTick?: string; line: MatchLine; m: LineMatch | undefined; isAdmin: boolean; onClose: () => void; onChanged: () => void }) {
  const isIn = line.direction === 'in'
  const left = m ? Number(m.left) : line.amount
  const links = m?.links ?? []
  const sugs = m?.suggestions ?? []
  const depositRights = useDepositRights(), mayDeposit = (line.currency || 'INR') === 'INR' && (isIn ? depositRights.add : depositRights.back)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [stopped, setStopped] = useState<{ text: string; ask: '' | 'anyone' | 'admin'; go: (reason: string) => Promise<void> } | null>(null) // SQL 3302: another payer; a reason passes it
  const [stamping, setStamping] = useState(false) // Several: the rows just paid are being stamped
  const [removing, setRemoving] = useState<string | null>(null)
  const [why, setWhy] = useState('')
  const [amounts, setAmounts] = useState<Record<string, string>>({})
  const [mode, setMode] = useState<'invoice' | 'several' | 'booking' | 'deposit'>(several ? 'several' : isIn ? 'invoice' : 'booking')
  const [q, setQ] = useState('')
  const [invHits, setInvHits] = useState<InvoiceHit[]>([])
  const [bookHits, setBookHits] = useState<BookingHit[]>([])
  const [pick, setPick] = useState<{ booking: BookingHit; bill: BillHit | null } | null>(null)
  const [note, setNote] = useState('')

  // the keyboard goes into the panel, stays in it, and goes back to the bank line that opened it
  const panel = useRef<HTMLElement>(null)
  useDialogKeys(panel, true, 'window')
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && isTopDialog(panel.current)) { e.preventDefault(); onClose() } }
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [onClose])

  // search by hand (after a short pause)
  useEffect(() => {
    const term = q.trim()
    if (term.length < 2 || mode === 'several' || mode === 'deposit') { setInvHits([]); setBookHits([]); return }
    let live = true
    const t = window.setTimeout(() => {
      if (mode === 'invoice') {
        void supabase.rpc('bank_invoice_search', { p_q: term, p_currency: line.currency || 'INR' })
          .then(({ data, error }) => { if (live) setInvHits(error ? [] : ((data as InvoiceHit[]) ?? [])) })
      } else {
        void supabase.rpc('bank_booking_search', { p_q: term })
          .then(({ data, error }) => { if (live) setBookHits(error ? [] : ((data as BookingHit[]) ?? [])) })
      }
    }, 300)
    return () => { live = false; window.clearTimeout(t) }
  }, [q, mode, line.currency])

  const amountOf = (key: string, dflt: number) => Number(amounts[key] ?? round2(dflt))
  const done = (text: string) => { setStopped(null); setMsg({ ok: true, text }); setQ(''); setPick(null); setNote(''); setAmounts({}); onChanged() }

  const payInvoice = async (invoiceId: string, amount: number, docNo: string, reason = ''): Promise<void> => {
    setMsg(null); setStopped(null)
    if (!(amount > 0)) { setMsg({ ok: false, text: 'Enter an amount above zero.' }); return }
    const { data, error, ask } = await payRpc<{ tds?: number }>('bank_record_receipt', {
      p_txn: line.txn_id, p_invoice: invoiceId, p_amount: amount, p_on: null, p_mode: null, p_reference: null, p_tds: 0,
      p_proof_path: null, p_proof_name: null, p_note: null,
    }, reason)
    if (ask) { setStopped({ text: error, ask, go: (w) => payInvoice(invoiceId, amount, docNo, w) }); return }
    if (error) { setMsg({ ok: false, text: error }); return }
    const tds = Number(data?.tds ?? 0)
    done(`Payment of ${amountIn(line.currency, amount)} recorded on ${docNo}${tds > 0 ? `, with TDS ${amountIn(line.currency, tds)} worked out from the balance` : ''}.`)
  }
  const linkBooking = async (bookingId: string | null, bill: { bill_source: string; bill_ref: string } | null, amount: number, what: string) => {
    setMsg(null)
    if (!(amount > 0)) { setMsg({ ok: false, text: 'Enter an amount above zero.' }); return }
    const { error } = bill?.bill_source === 'doc' ? await supabase.rpc('purchase_doc_pay', { p_doc: bill.bill_ref, p_txn: line.txn_id, p_amount: amount }) : await supabase.rpc('bank_link_booking', {
      p_txn: line.txn_id, p_booking: bookingId, p_amount: amount, p_bill_source: bill?.bill_source ?? null, p_bill_ref: bill?.bill_ref ?? null, p_note: note.trim() || null,
    })
    if (error) { setMsg({ ok: false, text: error.message }); return }
    done(`Matched ${amountIn(line.currency, amount)} to ${what}.`)
  }
  const approve = async (s: BankSuggestion, i: number) => {
    const amt = amountOf(`s${i}`, s.amount)
    if (s.kind === 'invoice' && s.invoice_id) await payInvoice(s.invoice_id, amt, s.doc_no)
    else if (s.bill_source && s.bill_ref) await linkBooking(s.booking_id, { bill_source: s.bill_source, bill_ref: s.bill_ref }, amt, `bill ${s.doc_no}`)
  }
  const remove = async (l: BankLink) => {
    setMsg(null)
    const { error } = await supabase.rpc('bank_unlink', { p_link: l.id, p_reason: why })
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setRemoving(null); setWhy('')
    setMsg({ ok: true, text: l.kind === 'receipt' && !l.paid_before ? 'Match removed and its payment voided. The bank line is free to match again.' : 'Match removed. The bank line is free to match again.' })
    onChanged()
  }

  const input = 'h-8 rounded-btn border border-border bg-surface px-2 text-[12.5px] text-text outline-none focus:border-accent'
  return (
    <div className="fixed inset-0 z-50" data-testid="bank-match-panel">
      <div className="absolute inset-0 bg-black/10" onClick={onClose} />
      <aside ref={panel} role="dialog" aria-modal="true" aria-label={`${isIn ? 'Money in' : 'Money out'} ${line.date}, ${line.payee || line.description || 'no payee'}`} tabIndex={-1} style={{ outline: 'none' }} className="absolute right-0 top-0 flex h-full w-full flex-col border-l border-border bg-surface shadow-card md:w-[min(720px,56vw)]">
        <header className="flex items-start justify-between gap-3 border-b border-border px-6 py-5">
          <div className="min-w-0">
            <p className="text-[11.5px] font-medium uppercase tracking-wider text-text-muted">{isIn ? 'Money in' : 'Money out'} · {line.date}</p>
            <h3 className="mt-0.5 truncate text-[16px] font-semibold text-text">{line.payee || line.description || 'No payee'}</h3>
            <p className="mt-0.5 truncate font-mono text-[11px] text-text-muted" title={line.description}>{line.description}{line.reference ? ` · Ref ${line.reference}` : ''}</p>
          </div>
          <div className="shrink-0 text-right">
            <p className={`text-[18px] font-bold tabular-nums ${isIn ? 'text-success' : 'text-danger'}`}>{isIn ? '+' : '−'} {amountIn(line.currency, line.amount)}</p>
            <p className="text-[11.5px] text-text-muted" data-testid="bank-match-left">{left > 0.005 ? `${amountIn(line.currency, left)} not matched yet` : 'Fully matched'}</p>
          </div>
          <button onClick={onClose} className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-text-muted hover:bg-surface-head" aria-label="Close"><X size={16} /></button>
        </header>

        <div className="flex-1 space-y-7 overflow-y-auto px-6 py-6 text-[13px]">
          {msg && <p className={`rounded-btn px-3 py-2 text-[12.5px] ${msg.ok ? 'bg-[color-mix(in_srgb,var(--success)_10%,transparent)] text-success' : 'bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] text-danger'}`} data-testid="bank-match-msg">{msg.text}</p>}
          {stopped && <PayReason text={stopped.text} ask={stopped.ask} isAdmin={isAdmin} onGo={stopped.go} onCancel={() => setStopped(null)} />}

          <section>
            <h4 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-text-muted">Matched in the ERP</h4>
            {links.length === 0 ? <p className="text-[12.5px] text-text-muted">Not matched to anything in the ERP yet.</p> : (
              <ul className="space-y-2">
                {links.map((l) => (
                  <li key={l.id} className="rounded-btn border border-border px-3 py-2.5" data-testid="bank-match-link">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold text-text">{linkLabel(l)}</p>
                        <p className="mt-0.5 text-[11.5px] text-text-muted">
                          {l.party ? `${l.party} · ` : ''}{l.booking_ref ? <Link className="text-accent hover:underline" to={bookingPath(l)}>{l.booking_ref}</Link> : null}
                          {l.booking_ref ? ' · ' : ''}Matched by {l.by ?? 'someone'} on {String(l.at).slice(0, 10)}{l.note ? ` · ${l.note}` : ''}
                        </p>
                      </div>
                      <span className="shrink-0 font-mono text-[13px] font-semibold tabular-nums text-text">{amountIn(line.currency, Number(l.amount))}</span>
                    </div>
                    {removing === l.id ? (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <input className={`${input} min-w-[14rem] flex-1`} value={why} onChange={(e) => setWhy(e.target.value)} aria-label="Why remove this match" placeholder="Why remove it? (e.g. wrong customer)" maxLength={200} autoFocus />
                        <Button size="sm" disabled={!why.trim()} onClick={() => remove(l)}>{l.kind === 'receipt' && !l.paid_before ? 'Remove and void payment' : 'Remove'}</Button>
                        <Button size="sm" variant="ghost" onClick={() => { setRemoving(null); setWhy('') }}>Keep</Button>
                      </div>
                    ) : l.kind === 'deposit' || l.kind === 'deposit_back' ? <p className="mt-1.5 text-[11px] text-text-muted">To take it off, void it under Finance, Security deposits.</p>
                    : (l.kind !== 'receipt' || l.paid_before || isAdmin) ? (
                      <button className="mt-1.5 text-[11.5px] font-medium text-danger hover:underline" onClick={() => { setRemoving(l.id); setWhy('') }} data-testid="bank-match-remove">Remove this match</button>
                    ) : <p className="mt-1.5 text-[11px] text-text-muted">This match recorded a payment; an Admin can remove it (the payment is voided with it).</p>}
                    <HistoryFold table="bank_txn_links" recordId={l.id} className="mt-1.5" />
                  </li>
                ))}
              </ul>
            )}
          </section>

          {left > 0.005 && sugs.length > 0 && mode !== 'several' && (
            <section>
              <h4 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-text-muted">Suggested, for you to confirm</h4>
              <ul className="space-y-2">
                {sugs.map((s, i) => (
                  <li key={`${s.invoice_id ?? s.bill_ref}-${i}`} className="rounded-btn border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] px-3 py-2.5" data-testid="bank-match-suggestion">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2 font-semibold text-text">
                          {s.kind === 'invoice' ? `Invoice ${s.doc_no}` : `${s.bill_source === 'zoho' ? 'Zoho bill' : 'Bill'} ${s.doc_no}`}
                          <Confidence c={s.confidence} />
                        </p>
                        <p className="mt-0.5 text-[11.5px] text-text-muted">{s.party}{s.booking_ref ? ` · ${s.booking_ref}` : ''} · {s.kind === 'invoice' ? 'balance' : 'open'} {amountIn(line.currency, Number(s.open))}</p>
                        <p className="mt-0.5 text-[11.5px] text-text-2">{s.reasons}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <input type="number" min="0" step="any" aria-label="Amount" className={`${input} w-28 text-right font-mono`} value={amounts[`s${i}`] ?? String(round2(s.amount))}
                          onChange={(e) => setAmounts({ ...amounts, [`s${i}`]: e.target.value })} />
                        <Button size="sm" onClick={() => approve(s, i)} data-testid="bank-match-approve"><Check size={13} className="mr-1 inline" />Confirm</Button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[11px] text-text-muted">{isIn
                ? 'Confirm records the payment on the invoice, the same as Paid, with the bank reference as the UTR. A payment matched here needs no payment advice file.'
                : 'Confirm ties this payment to the bill and its booking. Profit does not change: the bill is already counted as the booking\'s cost.'}</p>
            </section>
          )}

          {(left > 0.005 || (stamping && mode === 'several')) && (
            <section>
              <h4 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-text-muted">Match by hand</h4>
              {(
                <div className="mb-3 inline-flex rounded-full border border-border bg-surface-head p-0.5 text-[12px]" role="group" aria-label="Match to">
                  {(isIn ? [['invoice', 'One invoice'], ['several', 'Several invoices'], ['booking', 'A booking (no invoice yet)'], ...(mayDeposit ? [['deposit', 'Security deposit'] as const] : [])] as const : [['booking', 'One bill or booking'], ['several', 'Several bills'], ...(mayDeposit ? [['deposit', 'Deposit given back'] as const] : [])] as const).map(([v, l]) => (
                    <button key={v} type="button" aria-pressed={mode === v} onClick={() => { setMode(v); setQ(''); setPick(null) }}
                      className={`h-7 rounded-full px-3 font-medium ${mode === v ? 'bg-surface text-text shadow-sm' : 'text-text-muted hover:text-text'}`}>{l}</button>
                  ))}
                </div>
              )}
              {mode === 'several' && <BankSeveral txnId={line.txn_id} isIn={isIn} isAdmin={isAdmin} currency={line.currency || 'INR'} left={left} preTick={preTick} onSaved={(t) => done(t)} onStamping={setStamping} />}
              {mode === 'deposit' && <DepositFromBank txn={line.txn_id} isIn={isIn} left={left} onDone={done} onError={(t) => setMsg({ ok: false, text: t })} />}
              {mode !== 'several' && mode !== 'deposit' && <label className="relative flex items-center">
                <Search size={14} className="pointer-events-none absolute left-2.5 text-text-muted" aria-hidden="true" />
                <input type="search" className={`${input} w-full pl-8`} value={q} onChange={(e) => { setQ(e.target.value); setPick(null) }} data-testid="bank-match-search"
                  placeholder={mode === 'invoice' ? 'Invoice no., customer, booking no. or HBL' : 'Booking no., HBL or MBL'} />
              </label>}

              {mode === 'invoice' && invHits.length > 0 && (
                <ul className="mt-2 divide-y divide-border rounded-btn border border-border">
                  {invHits.map((h) => (
                    <li key={h.invoice_id} className="flex items-center justify-between gap-3 px-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-text">{h.doc_kind === 'Proforma' ? 'Proforma' : 'Invoice'} {h.doc_no}</p>
                        <p className="truncate text-[11.5px] text-text-muted">{h.party}{h.booking_ref ? ` · ${h.booking_ref}` : ''} · balance {amountIn(line.currency, Number(h.balance))}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <input type="number" min="0" step="any" aria-label="Amount" className={`${input} w-28 text-right font-mono`}
                          value={amounts[`i${h.invoice_id}`] ?? String(round2(Math.min(left, Number(h.balance))))} onChange={(e) => setAmounts({ ...amounts, [`i${h.invoice_id}`]: e.target.value })} />
                        <Button size="sm" onClick={() => payInvoice(h.invoice_id, amountOf(`i${h.invoice_id}`, Math.min(left, Number(h.balance))), h.doc_no)}>Record payment</Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {mode === 'booking' && !pick && bookHits.length > 0 && (
                <ul className="mt-2 divide-y divide-border rounded-btn border border-border">
                  {bookHits.map((b) => (
                    <li key={b.booking_id} className="px-3 py-2">
                      <p className="font-semibold text-text">{b.booking_ref}<span className="ml-2 text-[11.5px] font-normal text-text-muted">{[b.hbl_no && `HBL ${b.hbl_no}`, b.mbl_no && `MBL ${b.mbl_no}`].filter(Boolean).join(' · ')}</span></p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {!isIn && b.bills.map((x) => (
                          <button key={`${x.bill_source}${x.bill_ref}`} type="button" onClick={() => setPick({ booking: b, bill: x })}
                            className="rounded-full border border-border px-2.5 py-0.5 text-[11.5px] hover:border-accent hover:text-accent">
                            {billWord(x)} {x.doc_no} · {x.party ?? ''}{x.total == null ? '' : ` · ${amountIn('INR', Number(x.total), 0)}`}
                          </button>
                        ))}
                        <button type="button" onClick={() => setPick({ booking: b, bill: null })} className="rounded-full border border-dashed border-border px-2.5 py-0.5 text-[11.5px] text-text-2 hover:border-accent hover:text-accent">
                          {isIn ? 'Match to this booking' : 'This booking, no bill yet'}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {mode === 'booking' && q.trim().length >= 3 && !pick && bookHits.length === 0 && <p className="mt-2 text-[12px] text-text-muted">No booking found.</p>}

              {pick && (
                <div className="mt-3 rounded-btn border border-accent px-3 py-3">
                  <p className="font-semibold text-text">{pick.bill ? `${billWord(pick.bill)} ${pick.bill.doc_no} on ${pick.booking.booking_ref}` : `Booking ${pick.booking.booking_ref}`}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <input type="number" min="0" step="any" aria-label="Amount" className={`${input} w-32 text-right font-mono`}
                      value={amounts.pick ?? String(round2(pick.bill?.total != null ? Math.min(left, Number(pick.bill.total)) : left))} onChange={(e) => setAmounts({ ...amounts, pick: e.target.value })} />
                    <input className={`${input} min-w-[12rem] flex-1`} value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note" placeholder={isIn ? 'Note (e.g. advance)' : 'Note (optional)'} maxLength={200} />
                    <Button size="sm" onClick={() => linkBooking(pick.booking.booking_id, pick.bill, amountOf('pick', pick.bill?.total != null ? Math.min(left, Number(pick.bill.total)) : left),
                      pick.bill ? `bill ${pick.bill.doc_no}` : `booking ${pick.booking.booking_ref}`)}>Match</Button>
                    <Button size="sm" variant="ghost" onClick={() => setPick(null)}>Back</Button>
                  </div>
                  <p className="mt-2 text-[11px] text-text-muted">{isIn ? 'No payment is recorded on an invoice; the booking shows the money came in.' : 'Profit does not change: costs come from the bills.'}</p>
                </div>
              )}
            </section>
          )}

          <p className="text-[11px] text-text-muted">
            The coloured tag on the line (Matched, Categorised, Uncategorised) is Zoho's own status and is not changed from here. This panel is the ERP's matching;
            nothing is written to Zoho.
          </p>
        </div>
      </aside>
    </div>
  )
}

function Confidence({ c }: { c: string }) {
  const tone = c === 'High' ? 'bg-[color-mix(in_srgb,var(--success)_14%,transparent)] text-success'
    : c === 'Medium' ? 'bg-accent-tint text-accent' : 'bg-surface-head text-text-2'
  return <span className={`rounded-full px-2 py-px text-[10.5px] font-semibold ${tone}`}>{c}</span>
}
