import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { FileDown, Plus, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useCompanyKind, BRAND } from '../../lib/company'
import { Modal } from '../ui/Modal'
import { DateInput } from '../ui/DateInput'
import { SendButton } from '../ui/SendButton'
import { Chip } from '../ops/ui'
import { useIsAdmin } from '../finance/shared'
import { downloadBlob } from '../../lib/xlsxBook'
import { klQuoteBlob, quoteFileName } from '../../lib/pdf/kinetic/klQuoteDoc'
import {
  BASIS_LABEL, CLOSE_REASONS, QUOTE_CURRENCIES, SOURCE_LABEL, STATUS_LABEL, answerForCustomer, boxesLabel, closeLabel, closeRequest, durationLabel,
  freightOf, laneLabel, markBooked, matchBuyRates, minutesBetween, quoteProblems, reopenRequest, round2, sendQuote, totalsByCurrency, unitsOf,
  type BuyRate, type CloseReason, type QuoteBasis, type QuoteCurrency, type QuoteLine, type QuoteRequest, type QuoteStatus,
} from '../../lib/quoteRequests'
import '../ops/ops.css'

/**
 * One quote request: what the customer asked for, the quote (SELL only: freight and local charges per box, per BL or per shipment),
 * valid until and a note, then Send quote. Nothing is priced by the system. Admins also see the buy rates on file for the lane and the
 * margin per box, worked out here and never saved; staff see neither. After the quote goes: the PDF, Send (WhatsApp, or email once
 * set up), the customer's answer (they can also answer in the portal), Convert to booking, Mark booked, Close and Reopen.
 */
const todayIst = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const money = (n: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(n)
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }) : '')
const CHARGES = ['Ocean freight', 'THC at origin', 'THC at destination', 'BL fee', 'Seal', 'Documentation', 'Detention free days', 'Haulage', 'Customs clearance']

export const statusChip = (s: QuoteStatus) => <Chip kind={s === 'Booked' || s === 'Accepted' ? 'delivered' : s === 'Declined' || s === 'Withdrawn' || s === 'Expired' ? 'hold' : s === 'Quoted' ? 'transit' : 'customs'}>{STATUS_LABEL[s]}</Chip>

interface EditLine { charge: string; basis: QuoteBasis; box: string; amount: string; currency: QuoteCurrency }
const toEdit = (l: QuoteLine): EditLine => ({ charge: l.charge, basis: l.basis, box: l.box ?? '', amount: String(l.amount), currency: l.currency })
const fromEdit = (l: EditLine): QuoteLine => ({ charge: l.charge.trim(), basis: l.basis, box: l.basis === 'box' && l.box ? l.box : null, amount: Number(l.amount) || 0, currency: l.currency })

function starterLines(q: QuoteRequest): EditLine[] {
  const types = [...new Set(q.containers.map((c) => c.type))]
  return [...types.map((t) => ({ charge: 'Ocean freight', basis: 'box' as const, box: t, amount: '', currency: 'USD' as const })),
    { charge: 'THC at origin', basis: 'box', box: '', amount: '', currency: 'INR' }, { charge: 'BL fee', basis: 'bl', box: '', amount: '', currency: 'INR' }]
}

export function QuotePanel({ request, defaultDays, terms, onClose, onChanged }: {
  request: QuoteRequest | null
  defaultDays: number
  terms: string
  onClose: () => void
  onChanged: () => void
}) {
  const admin = useIsAdmin()
  const kind = useCompanyKind()
  const navigate = useNavigate()
  const q = request
  const [lines, setLines] = useState<EditLine[]>([])
  const [valid, setValid] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null)
  const [closing, setClosing] = useState<null | 'close' | 'decline'>(null)
  const [reason, setReason] = useState<CloseReason | ''>('')
  const [wanted, setWanted] = useState('')
  const [why, setWhy] = useState('')
  const [bookRef, setBookRef] = useState('')
  const [buy, setBuy] = useState<BuyRate[] | null>(null)
  const today = todayIst()

  useEffect(() => {
    if (!q) return
    setLines(q.quote_lines.length ? q.quote_lines.map(toEdit) : starterLines(q))
    setValid(q.valid_until && q.valid_until >= today ? q.valid_until : addDays(today, defaultDays))
    setNote(q.quote_note ?? ''); setMsg(null); setClosing(null); setReason(''); setWanted(''); setWhy(''); setBookRef(''); setBusy(false)
  }, [q, defaultDays, today])

  // Admin only: buy rates on file (rate_cards side 'buy'; the table refuses staff, so staff never load them)
  useEffect(() => {
    setBuy(null)
    if (!q || !admin) return
    void supabase.from('rate_cards').select('id, vendor_name, origin, destination, equipment, charge_code, rate, currency, valid_from, valid_to')
      .eq('side', 'buy').eq('active', true).limit(2000)
      .then(({ data }) => setBuy(((data ?? []) as BuyRate[]).map((r) => ({ ...r, rate: Number(r.rate) }))))
  }, [q, admin])

  const parsed = useMemo(() => lines.map(fromEdit), [lines])
  const totals = q ? totalsByCurrency(parsed, q.containers) : []
  const problems = quoteProblems(parsed, valid, today)
  const editable = !!q && !['Booked', 'Withdrawn'].includes(q.status)
  const dirty = !!q && (JSON.stringify(parsed) !== JSON.stringify(q.quote_lines) || valid !== q.valid_until || (note.trim() || null) !== q.quote_note)
  const types = q ? [...new Set(q.containers.map((c) => c.type))] : []

  if (!q) return null
  const run = async (f: () => Promise<string | null>, ok: string) => {
    setBusy(true); setMsg(null)
    const e = await f()
    setBusy(false)
    if (e) { setMsg({ text: e, ok: false }); return false }
    setMsg({ text: ok, ok: true }); onChanged(); return true
  }
  const send = () => void run(() => sendQuote(q.id, parsed, valid, note), q.quote_version ? 'The new version is sent. The customer sees it in the portal.' : 'Quote sent. The customer sees it in the portal; download the PDF or use Send to pass it on.')
  const pdfNow = async () => { try { downloadBlob(await klQuoteBlob(q), quoteFileName(q)) } catch (e) { setMsg({ text: `The PDF could not be made: ${e instanceof Error ? e.message : 'unknown problem'}`, ok: false }) } }
  const convert = () => {
    onClose()
    navigate(q.service === 'NVOCC' ? `/nvocc?fromQuote=${q.id}` : `/freight?fromQuote=${q.id}`)
  }
  const waitMin = minutesBetween(q.received_at, q.quoted_at)
  const L = 'ops-cap block'

  return (
    <Modal open onClose={onClose} wide title={`Quote request ${q.request_no}`}
      subtitle={`${q.customer_name} · ${SOURCE_LABEL[q.source]} · received ${when(q.received_at)} · ${q.quoted_at ? `quoted in ${durationLabel(waitMin)}` : `waiting ${durationLabel(waitMin)}`}`}
      footer={<div className="ops flex w-full flex-wrap items-center gap-2">
        {msg ? <span className={`mr-auto text-[12px] ${msg.ok ? 'ops-muted' : 'ops-danger'}`} role="alert">{msg.text}</span>
          : <span className="ops-cap mr-auto" role={editable && problems.length ? 'alert' : undefined}>{editable && dirty && problems.length ? `Still needed: ${problems.join(', ')}.` : ''}</span>}
        {q.quote_version > 0 && <button type="button" className="ops-btn" onClick={() => void pdfNow()}><FileDown size={13} aria-hidden="true" />Quote PDF</button>}
        {q.quote_version > 0 && <SendButton kind="Quote" refNo={q.request_no} company={BRAND[kind].short} customer={q.contact_name ?? q.customer_name} email={q.contact_email} phone={q.contact_phone} recordTable="quote_requests" recordId={q.id} getPdf={pdfNow} />}
        <button type="button" className="ops-btn" onClick={onClose}>Close</button>
        {editable && <button type="button" className="ops-btn ops-btn-primary" disabled={busy || problems.length > 0 || (!dirty && q.status === 'Quoted')} onClick={send} data-testid="quote-send">
          {busy ? 'Sending…' : q.quote_version ? 'Send new version' : 'Send quote'}</button>}
      </div>}>
      <div className="ops space-y-5" data-testid="quote-panel">
        <section className="flex flex-wrap items-center gap-2">
          {statusChip(q.status)}
          <span className="ops-cap">{q.service === 'NVOCC' ? 'NVOCC' : 'Freight forwarding'} · {q.direction}</span>
          {q.quote_version > 1 && <span className="ops-cap">Version {q.quote_version}</span>}
          {q.last_sent_at && <span className="ops-cap">Last sent {when(q.last_sent_at)}{q.quoted_by_name ? ` by ${q.quoted_by_name}` : ''}</span>}
          {q.status === 'Booked' && q.booking_ref && <span className="ops-cap">Booking {q.booking_kind === 'nvocc' ? <Link className="ops-link font-semibold" to={`/nvocc/${q.booking_ref}`}>{q.booking_ref}</Link> : q.booking_id ? <Link className="ops-link font-semibold" to={`/freight/${q.booking_id}`}>{q.booking_ref}</Link> : q.booking_ref}</span>}
          {(q.status === 'Declined' || q.status === 'Withdrawn') && <span className="ops-cap">{closeLabel(q.decline_reason)}{q.wanted_rate != null ? `, wanted ${money(q.wanted_rate)}` : ''}{q.decline_note ? `. ${q.decline_note}` : ''}</span>}
        </section>

        <section className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-card border border-border p-3 text-[13px] sm:grid-cols-4">
          <div><p className="ops-cap">Lane</p><p className="font-medium">{laneLabel(q)}</p></div>
          <div><p className="ops-cap">Boxes</p><p className="font-medium">{boxesLabel(q.containers)}</p></div>
          <div><p className="ops-cap">Cargo</p><p>{q.commodity || '—'}</p></div>
          <div><p className="ops-cap">Cargo ready</p><p>{q.cargo_date ? new Date(`${q.cargo_date}T00:00:00`).toLocaleDateString('en-GB') : '—'}</p></div>
          <div className="col-span-2"><p className="ops-cap">Contact</p><p>{[q.contact_name, q.contact_email, q.contact_phone].filter(Boolean).join(' · ') || '—'}</p></div>
          {q.remarks && <div className="col-span-2"><p className="ops-cap">Remarks</p><p>{q.remarks}</p></div>}
        </section>

        <section aria-label="Quote">
          <div className="flex items-center gap-2"><p className="ops-h2 mr-auto">Quote (sell)</p>
            {editable && <button type="button" className="ops-btn ops-btn-sm" onClick={() => setLines([...lines, { charge: '', basis: 'box', box: '', amount: '', currency: 'USD' }])}><Plus size={12} aria-hidden="true" />Add charge</button>}</div>
          <datalist id="quote-charges">{CHARGES.map((c) => <option key={c} value={c} />)}</datalist>
          <div className="mt-2 overflow-x-auto">
            <table className="ops-table">
              <thead><tr><th>Charge</th><th>Basis</th><th>Box</th><th>Cur.</th><th className="text-right">Rate</th><th className="text-right">Units</th><th className="text-right">Amount</th><th /></tr></thead>
              <tbody>
                {lines.map((l, i) => {
                  const set = (patch: Partial<EditLine>) => setLines(lines.map((x, j) => (j === i ? { ...x, ...patch } : x)))
                  const units = unitsOf(fromEdit(l), q.containers)
                  return (
                    <tr key={i}>
                      <td><input className="ops-input w-44" list="quote-charges" disabled={!editable} value={l.charge} onChange={(e) => set({ charge: e.target.value })} aria-label="Charge" /></td>
                      <td><select className="ops-input" disabled={!editable} value={l.basis} onChange={(e) => set({ basis: e.target.value as QuoteBasis })} aria-label="Basis">{(Object.keys(BASIS_LABEL) as QuoteBasis[]).map((b) => <option key={b} value={b}>{BASIS_LABEL[b]}</option>)}</select></td>
                      <td>{l.basis === 'box' ? <select className="ops-input" disabled={!editable} value={l.box} onChange={(e) => set({ box: e.target.value })} aria-label="Box type"><option value="">All boxes</option>{types.map((t) => <option key={t}>{t}</option>)}</select> : <span className="ops-muted">—</span>}</td>
                      <td><select className="ops-input" disabled={!editable} value={l.currency} onChange={(e) => set({ currency: e.target.value as QuoteCurrency })} aria-label="Currency">{QUOTE_CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></td>
                      <td className="text-right"><input className="ops-input w-24 text-right" inputMode="decimal" disabled={!editable} value={l.amount} onChange={(e) => set({ amount: e.target.value.replace(/[^0-9.]/g, '') })} aria-label="Rate" placeholder="0" /></td>
                      <td className="text-right tabular-nums">{units}</td>
                      <td className="text-right tabular-nums">{money(round2((Number(l.amount) || 0) * units))}</td>
                      <td>{editable && <button type="button" className="ops-btn ops-btn-sm" aria-label="Remove this charge" onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 size={12} aria-hidden="true" /></button>}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-right text-[13px] font-semibold">Total {totals.length ? totals.map((t) => `${t.currency} ${money(t.amount)}`).join(' + ') : '—'}</p>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className={L}>Valid until*<div className="mt-1"><DateInput value={valid} onChange={(v: string) => setValid(v)} /></div></label>
            <label className={`${L} sm:col-span-2`}>Note on the quote<input className="ops-input mt-1 w-full" disabled={!editable} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Subject to space and equipment" /></label>
          </div>
          {!terms.trim() && <p className="ops-cap mt-2">No quote terms are saved yet, so the PDF prints only the validity line. An Admin adds them under Terms on this page.</p>}
        </section>

        {admin && <BuyReference q={q} lines={parsed} buy={buy} today={today} />}

        <section className="flex flex-wrap items-center gap-2 rounded-card border border-border p-3" aria-label="Next step">
          <p className="ops-h2 mr-2">Next step</p>
          {q.status === 'Quoted' && <>
            <button type="button" className="ops-btn ops-btn-sm" disabled={busy} onClick={() => void run(() => answerForCustomer(q.id, true), 'Recorded: the customer accepted.')}>Customer accepted</button>
            <button type="button" className="ops-btn ops-btn-sm" disabled={busy} onClick={() => setClosing('decline')}>Customer declined</button>
          </>}
          {(q.status === 'Accepted' || q.status === 'Quoted') && <button type="button" className="ops-btn ops-btn-sm ops-btn-primary" onClick={convert} data-testid="quote-convert">Convert to booking</button>}
          {!['Booked', 'Withdrawn'].includes(q.status) && <>
            <span className="flex items-center gap-1"><input className="ops-input w-40" placeholder="Booking number" value={bookRef} onChange={(e) => setBookRef(e.target.value)} aria-label="Booking number" />
              <button type="button" className="ops-btn ops-btn-sm" disabled={busy || !bookRef.trim()} onClick={() => void run(() => markBooked(q.id, q.service === 'NVOCC' ? 'nvocc' : 'ff', null, bookRef), `Marked booked as ${bookRef.trim()}.`)}>Mark booked</button></span>
            <button type="button" className="ops-btn ops-btn-sm" disabled={busy} onClick={() => setClosing('close')}>Close request</button>
          </>}
          {['Declined', 'Withdrawn', 'Expired'].includes(q.status) && <button type="button" className="ops-btn ops-btn-sm" disabled={busy} onClick={() => void run(() => reopenRequest(q.id), 'Reopened.')}>Reopen</button>}
          {q.status === 'Booked' && <span className="ops-cap">Booked. Nothing left to do here.</span>}
        </section>

        {closing && (
          <section className="grid grid-cols-1 gap-3 rounded-card border border-border p-3 sm:grid-cols-4" aria-label={closing === 'close' ? 'Close request' : 'Customer declined'}>
            <label className={L}>{closing === 'close' ? 'Why is it closed?*' : 'Why did they say no?*'}
              <select className="ops-input mt-1 w-full" value={reason} onChange={(e) => setReason(e.target.value as CloseReason | '')}>
                <option value="">Choose a reason</option>{CLOSE_REASONS.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</select></label>
            {reason === 'rate' && <label className={L}>Rate they wanted (freight per box)<input className="ops-input mt-1 w-full text-right" inputMode="decimal" value={wanted} onChange={(e) => setWanted(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="Optional" /></label>}
            <label className={`${L} ${reason === 'rate' ? '' : 'sm:col-span-2'}`}>Note<input className="ops-input mt-1 w-full" value={why} onChange={(e) => setWhy(e.target.value)} maxLength={300} /></label>
            <div className="flex items-end gap-2">
              <button type="button" className="ops-btn ops-btn-sm" onClick={() => setClosing(null)}>Cancel</button>
              <button type="button" className="ops-btn ops-btn-sm ops-btn-primary" disabled={!reason || busy}
                onClick={() => void run(() => (closing === 'close' ? closeRequest(q.id, reason as CloseReason, why) : answerForCustomer(q.id, false, reason as CloseReason, wanted ? Number(wanted) : null, why)), closing === 'close' ? 'Request closed. Its enquiry is marked Lost.' : 'Recorded: the customer declined. Its enquiry is marked Lost.')}>Save</button>
            </div>
          </section>
        )}
      </div>
    </Modal>
  )
}

/** Admin only: buy rates on file for this lane and the margin per box against the freight being quoted. Never saved, never on the PDF. */
function BuyReference({ q, lines, buy, today }: { q: QuoteRequest; lines: QuoteLine[]; buy: BuyRate[] | null; today: string }) {
  const types = [...new Set(q.containers.map((c) => c.type))]
  return (
    <section className="rounded-card border border-dashed border-border p-3" aria-label="Buy rates, Admin only">
      <p className="ops-h2">Buy rates on file <span className="ops-cap">(Admin only, reference; staff do not see this)</span></p>
      {buy === null && <p className="ops-cap mt-1">Reading the buy rates…</p>}
      {buy && types.map((t) => {
        const hits = matchBuyRates(buy, q.pol, q.pod, t, today)
        const sell = lines.filter((l) => l.basis === 'box' && (l.box === t || !l.box))
        const freight = freightOf(sell)
        const low = hits[0]
        const margin = freight && low && freight.currency === low.currency ? round2(freight.amount - low.rate) : null
        return (
          <div key={t} className="mt-2">
            <p className="text-[12px] font-semibold">{t}{margin !== null && <span className={`ml-2 ${margin < 0 ? 'ops-danger' : 'ops-muted'}`}>Margin per box on freight: {low.currency} {money(margin)}</span>}</p>
            {hits.length === 0 ? <p className="ops-cap">No buy rate on file for {laneLabel(q)}, {t}, valid today. Add rates under Buy rates.</p> : (
              <table className="ops-table mt-1"><thead><tr><th>Line or agent</th><th>Charge</th><th className="text-right">Buy</th><th>Valid</th></tr></thead>
                <tbody>{hits.slice(0, 5).map((r) => <tr key={r.id}><td>{r.vendor_name}</td><td>{r.charge_code ?? 'Ocean freight'}</td><td className="text-right tabular-nums">{r.currency} {money(r.rate)}</td><td className="ops-cap">{[r.valid_from, r.valid_to].map((d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-GB') : '…')).join(' to ')}</td></tr>)}</tbody></table>
            )}
          </div>
        )
      })}
    </section>
  )
}
