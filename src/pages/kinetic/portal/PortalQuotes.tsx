import { useCallback, useEffect, useState } from 'react'
import { Card } from '../../../components/ui/Card'
import { Button } from '../../../components/ui/Button'
import { DateInput } from '../../../components/ui/DateInput'
import { rows as readRows, call } from './klPortal'
import { Field, INPUT, Msg, Note, TD, TH, Title } from './PortalBits'
import { BASIS_LABEL, STATUS_LABEL, boxesLabel, laneLabel, round2, tidyBoxes, tidyLines, totalsByCurrency, unitsOf, type QuoteBoxes, type QuoteLine, type QuoteStatus } from '../../../lib/quoteRequests'

/**
 * Quotes in the Kinetic customer portal (SQL 1800). "No instant quotes": the customer asks (lane, boxes, cargo, when), Kinetic sales
 * price it and send it; the customer sees the quote here (sell only, never a buy) and accepts or declines it while it is valid.
 * Reads and writes only through portal_my_quotes, portal_request_quote and portal_answer_quote, which keep a login to its own company.
 */
const BOX_TYPES = ['20GP', '40GP', '40HC', '20RF', '40RF', '20OT', '40OT', '20FR', '40FR']
const money = (n: number) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)
const day = (d: string | null) => (d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '')
const WHY = [{ k: 'rate', l: 'The rate is too high' }, { k: 'customer_dropped', l: 'Our plans changed' }, { k: 'no_space', l: 'The sailing does not suit us' }]

interface MyQuote {
  id: string; request_no: string; received_at: string; status: QuoteStatus; direction: string; service: string; pol: string | null; pod: string | null; fpod: string | null
  containers: QuoteBoxes[]; cargo_date: string | null; commodity: string | null; quote_lines: QuoteLine[]; valid_until: string | null; quote_note: string | null
  quote_terms: string | null; quote_version: number; last_sent_at: string | null; booking_ref: string | null
}
const portalStatus = (s: QuoteStatus) => (s === 'New' ? 'Being priced' : s === 'Withdrawn' ? 'Closed' : STATUS_LABEL[s] === 'Quote sent' ? 'Ready for you' : STATUS_LABEL[s])

export function PortalQuotes({ canAsk }: { canAsk: boolean }) {
  const [list, setList] = useState<MyQuote[] | null>(null)
  const [err, setErr] = useState('')
  const [asking, setAsking] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const load = useCallback(async () => {
    const r = await readRows<Record<string, unknown>>('portal_my_quotes')
    setErr(r.error ?? '')
    setList(r.rows.map((x) => ({ ...(x as unknown as MyQuote), containers: tidyBoxes(x.containers), quote_lines: tidyLines(x.quote_lines), quote_version: Number(x.quote_version) || 0 })))
  }, [])
  useEffect(() => { void load() }, [load])
  const shown = list?.find((q) => q.id === open) ?? null

  if (shown) return <QuoteView q={shown} canAsk={canAsk} onBack={() => setOpen(null)} onChanged={() => void load()} />
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2"><div className="mr-auto"><Title note="Kinetic prices each request by hand and sends it back here">Quotes</Title></div>
        {canAsk && !asking && <Button onClick={() => setAsking(true)}>Ask for a quote</Button>}</div>
      {asking && <AskForQuote onDone={(sent) => { setAsking(false); if (sent) void load() }} />}
      {err && <Msg text={err} />}
      <Card className="overflow-x-auto p-0">
        {list === null ? <p className="p-6 text-center text-fs-caption text-text-muted">Reading your quotes…</p>
          : list.length === 0 ? <p className="p-6 text-center text-fs-caption text-text-muted">No quotes yet. Ask for one and Kinetic sales will send it here.</p>
          : <table className="w-full"><thead><tr><th className={TH}>Request</th><th className={TH}>Lane</th><th className={TH}>Boxes</th><th className={TH}>Status</th><th className={TH}>Valid until</th></tr></thead>
            <tbody>{list.map((q) => (
              <tr key={q.id} className="cursor-pointer border-t border-border hover:bg-surface-2" onClick={() => setOpen(q.id)} tabIndex={0} onKeyDown={(k) => { if (k.key === 'Enter') setOpen(q.id) }}>
                <td className={TD}><span className="font-medium">{q.request_no}</span><div className="text-fs-caption text-text-muted">{day(q.received_at)}</div></td>
                <td className={TD}>{laneLabel(q)}</td><td className={TD}>{boxesLabel(q.containers)}</td>
                <td className={TD}><span className={q.status === 'Quoted' ? 'font-semibold text-accent' : ''}>{portalStatus(q.status)}</span>{q.booking_ref && <div className="text-fs-caption text-text-muted">Booking {q.booking_ref}</div>}</td>
                <td className={TD}>{q.quote_version > 0 ? day(q.valid_until) : ''}</td>
              </tr>))}</tbody></table>}
      </Card>
    </div>
  )
}

function AskForQuote({ onDone }: { onDone: (sent: boolean) => void }) {
  const [f, setF] = useState({ direction: 'Export', service: 'NVOCC', pol: '', pod: '', fpod: '', commodity: '', cargoDate: '', remarks: '' })
  const [boxes, setBoxes] = useState<{ type: string; n: string }[]>([{ type: '20GP', n: '1' }])
  const [msg, setMsg] = useState({ text: '', ok: false })
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }))
  const send = async () => {
    const good = boxes.filter((b) => Number(b.n) > 0)
    if (!f.pol.trim() || !f.pod.trim() || !f.commodity.trim() || !good.length) { setMsg({ text: 'Fill in the fields marked *.', ok: false }); return }
    setBusy(true)
    const e = await call('portal_request_quote', { p_payload: { ...f, containers: good.map((b) => ({ type: b.type, n: String(Number(b.n)) })) } })
    setBusy(false)
    if (e) { setMsg({ text: e, ok: false }); return }
    onDone(true)
  }
  return (
    <Card className="space-y-3 p-4">
      <Title>Ask for a quote</Title>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Service"><select className={INPUT} value={f.service} onChange={(e) => set('service', e.target.value)}><option value="NVOCC">NVOCC</option><option value="Forwarding">Freight forwarding</option></select></Field>
        <Field label="Import or export"><select className={INPUT} value={f.direction} onChange={(e) => set('direction', e.target.value)}><option>Export</option><option>Import</option></select></Field>
        <Field label="Load port" required><input className={INPUT} value={f.pol} onChange={(e) => set('pol', e.target.value)} placeholder="Nhava Sheva" /></Field>
        <Field label="Discharge port" required><input className={INPUT} value={f.pod} onChange={(e) => set('pod', e.target.value)} placeholder="Jebel Ali" /></Field>
        <Field label="Final destination"><input className={INPUT} value={f.fpod} onChange={(e) => set('fpod', e.target.value)} placeholder="If not the discharge port" /></Field>
        <Field label="Cargo ready"><DateInput value={f.cargoDate} onChange={(v) => set('cargoDate', v)} aria-label="Cargo ready" /></Field>
      </div>
      <Field label="Boxes" required>
        <div className="space-y-2">
          {boxes.map((b, i) => (
            <div key={i} className="flex items-center gap-2">
              <input className={`${INPUT} w-20`} inputMode="numeric" aria-label="How many" value={b.n} onChange={(e) => setBoxes(boxes.map((x, j) => (j === i ? { ...x, n: e.target.value.replace(/\D/g, '').slice(0, 3) } : x)))} />
              <select className={`${INPUT} w-32`} aria-label="Box type" value={b.type} onChange={(e) => setBoxes(boxes.map((x, j) => (j === i ? { ...x, type: e.target.value } : x)))}>{BOX_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
              {boxes.length > 1 && <button type="button" className="text-fs-caption text-text-muted underline" onClick={() => setBoxes(boxes.filter((_, j) => j !== i))}>Remove</button>}
            </div>))}
          <button type="button" className="text-fs-caption text-accent underline" onClick={() => setBoxes([...boxes, { type: '40HC', n: '1' }])}>Add another type</button>
        </div>
      </Field>
      <Field label="Cargo" required><input className={INPUT} value={f.commodity} onChange={(e) => set('commodity', e.target.value)} placeholder="Ceramic floor tiles, palletised" /></Field>
      <Field label="Anything else"><textarea className={INPUT} rows={2} value={f.remarks} onChange={(e) => set('remarks', e.target.value)} maxLength={1000} /></Field>
      <Note>Quotes are not instant. Kinetic sales price your request and send the quote here, where you can accept it.</Note>
      <Msg text={msg.text} ok={msg.ok} />
      <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => onDone(false)}>Cancel</Button><Button onClick={() => void send()} disabled={busy}>{busy ? 'Sending…' : 'Send request'}</Button></div>
    </Card>
  )
}

function QuoteView({ q, canAsk, onBack, onChanged }: { q: MyQuote; canAsk: boolean; onBack: () => void; onChanged: () => void }) {
  const [deciding, setDeciding] = useState(false)
  const [why, setWhy] = useState('')
  const [wanted, setWanted] = useState('')
  const [note, setNote] = useState('')
  const [msg, setMsg] = useState({ text: '', ok: false })
  const [busy, setBusy] = useState(false)
  const totals = totalsByCurrency(q.quote_lines, q.containers)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
  const open = q.status === 'Quoted' && !!q.valid_until && q.valid_until >= today
  const answer = async (accept: boolean) => {
    setBusy(true)
    const e = await call('portal_answer_quote', { p_id: q.id, p_accept: accept, p_reason: accept ? null : why, p_wanted: !accept && why === 'rate' && wanted ? Number(wanted) : null, p_note: note || null })
    setBusy(false)
    if (e) { setMsg({ text: e, ok: false }); return }
    setMsg({ text: accept ? 'Thank you. Kinetic will confirm the booking with a booking number.' : 'Thank you for letting us know.', ok: true })
    onChanged()
  }
  const terms = (q.quote_terms ?? '').split(/\n+/).map((t) => t.trim()).filter(Boolean)
  return (
    <div className="space-y-4">
      <button type="button" className="text-fs-caption text-accent underline" onClick={onBack}>Back to quotes</button>
      <Card className="space-y-3 p-4">
        <Title note={`${q.service === 'NVOCC' ? 'NVOCC' : 'Freight forwarding'} · ${q.direction} · asked ${day(q.received_at)}`}>{`Quote ${q.request_no}${q.quote_version > 1 ? ` (version ${q.quote_version})` : ''}`}</Title>
        <p className="text-fs-body">{laneLabel(q)} · {boxesLabel(q.containers)}{q.commodity ? ` · ${q.commodity}` : ''}</p>
        {q.quote_version === 0 ? <Note>Kinetic sales are pricing this request. The quote shows here as soon as it is sent.</Note> : <>
          <table className="w-full"><thead><tr><th className={TH}>Charge</th><th className={TH}>Basis</th><th className={`${TH} text-right`}>Rate</th><th className={`${TH} text-right`}>Units</th><th className={`${TH} text-right`}>Amount</th></tr></thead>
            <tbody>{q.quote_lines.map((l, i) => { const u = unitsOf(l, q.containers); return (
              <tr key={i} className="border-t border-border"><td className={TD}>{l.charge}</td><td className={TD}>{BASIS_LABEL[l.basis]}{l.basis === 'box' && l.box ? ` (${l.box})` : ''}</td>
                <td className={`${TD} text-right tabular-nums`}>{l.currency} {money(l.amount)}</td><td className={`${TD} text-right`}>{u}</td><td className={`${TD} text-right tabular-nums`}>{l.currency} {money(round2(l.amount * u))}</td></tr>) })}</tbody></table>
          <p className="text-right text-fs-body font-semibold">Total {totals.map((t) => `${t.currency} ${money(t.amount)}`).join(' + ')}</p>
          <p className="text-fs-caption text-text-muted">Valid until {day(q.valid_until)}{q.quote_note ? `. ${q.quote_note}` : ''}</p>
          {terms.length > 0 && <details><summary className="cursor-pointer text-fs-caption text-accent">Terms and conditions</summary><ol className="mt-2 list-decimal space-y-1 pl-5 text-fs-caption text-text-muted">{terms.map((t, i) => <li key={i}>{t}</li>)}</ol></details>}
        </>}
        {q.status !== 'Quoted' && q.quote_version > 0 && <Note>{portalStatus(q.status)}{q.booking_ref ? `: booking ${q.booking_ref}` : ''}.</Note>}
        {q.status === 'Quoted' && !open && <Note>This quote has expired. Ask for a new one and Kinetic will price it again.</Note>}
        <Msg text={msg.text} ok={msg.ok} />
        {open && canAsk && !deciding && <div className="flex justify-end gap-2"><Button variant="secondary" disabled={busy} onClick={() => setDeciding(true)}>Decline</Button><Button disabled={busy} onClick={() => void answer(true)}>Accept quote</Button></div>}
        {open && canAsk && deciding && (
          <div className="space-y-3 border-t border-border pt-3">
            <Field label="Why not?" required><select className={INPUT} value={why} onChange={(e) => setWhy(e.target.value)}><option value="">Choose</option>{WHY.map((w) => <option key={w.k} value={w.k}>{w.l}</option>)}</select></Field>
            {why === 'rate' && <Field label="What freight per box would work for you?"><input className={INPUT} inputMode="decimal" value={wanted} onChange={(e) => setWanted(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="Optional" /></Field>}
            <Field label="Note"><input className={INPUT} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>
            <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setDeciding(false)}>Cancel</Button><Button disabled={busy || !why} onClick={() => void answer(false)}>Send</Button></div>
          </div>)}
      </Card>
    </div>
  )
}
