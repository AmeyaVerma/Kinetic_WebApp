import { useCallback, useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { toastOk } from '../ui/Toast'
import { fmtDate } from '../../lib/dates'
import { useAccess } from '../../lib/access'
import { money, sumWords, typedAmount } from '../../lib/localWords'
import { cleanRows, localsDiff, perWord, qtyOf, sumLocals, typedRows, wrongRow, type BkLocal, type BkLocals, type BkPer, type TypedLocal } from '../../lib/savedLocals'

const box = 'rounded-input border border-border bg-surface px-2 py-1 text-[14px] text-text max-md:min-h-[44px]'

/**
 * Kinetic NVOCC (siddharth, 2 Jan 2027; SQL 4098): the local charges of this booking, in one list. The standard ones until somebody saves them; what is ticked goes into
 * the local invoice, or into the freight invoice beside the freight. Admins set the rates, the people who make invoices tick what applies; the database keeps to that too.
 */
export function SavedLocals({ bookingId, bookingRef, onInvoice }: { bookingId: string; bookingRef: string; onInvoice?: (bill: 'local' | 'freight') => void }) {
  const access = useAccess()
  const [s, setS] = useState<BkLocals | null>(null), [err, setErr] = useState('')
  const [rows, setRows] = useState<TypedLocal[] | null>(null), [ask, setAsk] = useState(false), [bad, setBad] = useState(''), extra = useRef(0)
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('booking_locals_get', { p_booking: bookingId })
    if (error) { setErr(error.message); return }
    setErr(''); setS(data as BkLocals)
  }, [bookingId])
  useEffect(() => { void load() }, [load])
  if (err) return <Card className="px-5 py-4 text-[14px]" role="alert"><b className="text-heading">Saved local charges</b><p className="mt-1 text-danger">{err}</p></Card>
  if (!s) return null

  const makes = access.can('acc.invoice.create.use') || access.can('kb.invoicing.use')
  const rates = s.can_rates, mayEdit = !s.shut && (rates || (s.can_tick && s.rows.length > 0))
  const now: BkLocal[] = rows ? cleanRows(rows) : s.rows
  const sum = sumLocals(now, s.boxes, s.bls), boxes = s.boxes.map((b) => `${b.n} x ${b.type}`).join(', ')
  const diff = rows ? localsDiff(s.rows, now) : []
  const start = () => { setRows(typedRows(s.rows)); setBad('') }
  const stop = () => { setRows(null); setBad(''); setAsk(false) }
  const set = (key: string, p: Partial<TypedLocal>) => { setBad(''); setRows((l) => l && l.map((r) => (r.key === key ? { ...r, ...p } : r))) }
  const add = () => setRows((l) => [...(l ?? typedRows(s.rows)), { key: `n${Date.now()}${++extra.current}`, name: '', per: 'container', type_id: null, type: null, currency: 'INR', amount: null, text: '', on: true }])
  const check = () => {
    const w = wrongRow(rows!); if (w) return setBad(w)
    if (!diff.length && s.saved) return setBad('Nothing was changed.')
    setAsk(true)
  }
  const save = async (list: BkLocal[]) => {
    const { error } = await supabase.rpc('booking_locals_save', { p_booking: bookingId, p_rows: list, p_version: s.version })
    setAsk(false)
    if (error) return setBad(error.message)
    stop(); await load(); toastOk(`Local charges of ${bookingRef} saved`)
  }

  const head = 'px-3 py-2 text-left text-xs font-semibold text-muted'
  const line = (r: BkLocal | TypedLocal) => {
    const t = rows ? (r as TypedLocal) : null, amount = t ? typedAmount(t.text) : r.amount, q = qtyOf(r, s.boxes, s.bls), typing = !!t && rates
    return (
      <tr key={r.key} data-testid="bk-local" data-key={r.key} className={`border-t border-border ${r.on ? '' : 'text-muted'} max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:gap-y-1 max-md:px-4 max-md:py-2.5`}>
        <td className="max-md:!border-0 max-md:!bg-transparent max-md:!shadow-none w-10 px-3 py-2 max-md:w-auto max-md:p-0">
          <input type="checkbox" checked={r.on} disabled={!t} onChange={(e) => set(r.key, { on: e.target.checked })} aria-label={`Charge ${r.name || 'this'} on this booking`} className="h-[18px] w-[18px] accent-[var(--brand)]" /></td>
        <td className="max-md:!border-0 max-md:!bg-transparent max-md:!shadow-none px-3 py-2 text-[14px] max-md:min-w-0 max-md:flex-1 max-md:p-0">
          {typing ? <input value={r.name} maxLength={120} aria-label="Charge" placeholder="Name of the charge" onChange={(e) => set(r.key, { name: e.target.value })} className={`${box} w-full min-w-[11rem]`} /> : <span className={r.on ? 'text-text' : ''}>{r.name}</span>}</td>
        <td className="max-md:!border-0 max-md:!bg-transparent max-md:!shadow-none whitespace-nowrap px-3 py-2 text-right text-[14px] max-md:basis-full max-md:p-0 max-md:pl-8 max-md:text-left">
          {typing ? <span className="inline-flex gap-1.5">
            <select value={r.currency} aria-label={`Currency of ${r.name}`} onChange={(e) => set(r.key, { currency: e.target.value })} className={box}>{[...new Set(['INR', 'USD', r.currency])].map((c) => <option key={c} value={c}>{c === 'INR' ? '₹' : c === 'USD' ? '$' : c}</option>)}</select>
            <input value={t.text} aria-label={`Rate of ${r.name}`} inputMode="decimal" placeholder="At actuals" onChange={(e) => set(r.key, { text: e.target.value })} className={`${box} w-28 text-right font-mono ${typedAmount(t.text) === undefined ? 'border-danger' : ''}`} />
            <select value={r.per === 'container' && r.type_id ? r.type_id : r.per} aria-label={`Unit of ${r.name}`} className={box}
              onChange={(e) => { const b = s.boxes.find((x) => x.type_id === e.target.value); set(r.key, b ? { per: 'container', type_id: b.type_id, type: b.type } : { per: e.target.value as BkPer, type_id: null, type: null }) }}>
              <option value="container">per container</option>{s.boxes.filter((b) => b.type_id && (s.boxes.length > 1 || b.type_id === r.type_id)).map((b) => <option key={b.type_id} value={b.type_id!}>per {b.type}</option>)}
              {r.type_id && !s.boxes.some((b) => b.type_id === r.type_id) && <option value={r.type_id}>per {r.type}</option>}
              <option value="bl">per BL</option><option value="shipment">per shipment</option></select>
          </span> : <><b className={`font-mono font-semibold ${r.on ? 'text-heading' : ''}`}>{money(r.amount, r.currency)}</b> <span className="text-[13px] text-muted">{perWord(r)}</span></>}</td>
        <td className="max-md:!border-0 max-md:!bg-transparent max-md:!shadow-none px-3 py-2 text-right font-mono text-[14px] max-md:hidden">{r.on ? q : ''}</td>
        <td className="max-md:!border-0 max-md:!bg-transparent max-md:!shadow-none whitespace-nowrap px-3 py-2 text-right font-mono text-[14px] max-md:hidden">{r.on ? (amount == null ? <span className="font-sans text-[13px] text-muted">Type it on the invoice</span> : money(Math.round(amount * q * 100) / 100, r.currency)) : ''}</td>
        {typing && <td className="max-md:!border-0 max-md:!bg-transparent max-md:!shadow-none w-10 pr-2 text-right max-md:w-auto max-md:p-0"><button type="button" aria-label={`Take out ${r.name || 'this charge'}`} title="Take out" onClick={() => setRows((l) => l && l.filter((x) => x.key !== r.key))} className="inline-flex h-8 w-8 items-center justify-center rounded-btn text-muted hover:bg-surface-2 hover:text-danger max-md:h-11 max-md:w-11"><X size={16} /></button></td>}
      </tr>)
  }
  const list: (BkLocal | TypedLocal)[] = rows ?? s.rows.filter((r) => r.on), off = rows ? [] : s.rows.filter((r) => !r.on)
  return (
    <Card className="overflow-hidden" data-testid="saved-locals">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-5 py-4">
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold text-heading">Saved local charges</h3>
          <p className="mt-0.5 text-[13px] text-muted" data-testid="bk-locals-say">
            {s.saved ? `Saved for this booking by ${s.by ?? 'somebody'}, ${fmtDate(s.at)}` : s.from === 'none' ? 'None yet' : 'The standard charges, not saved for this booking yet'}{boxes ? `. ${boxes}, ${s.bls} BL${s.bls === 1 ? '' : 's'}` : ''}
          </p>
        </div>
        <p className="text-right max-md:text-left"><b className="font-mono text-[17px] font-semibold text-heading" data-testid="bk-locals-sum">{sumWords(sum)}</b>{Object.keys(sum).length > 0 && <span className="ml-1.5 text-[13px] text-muted">+ GST</span>}</p>
      </div>
      {s.notes.length > 0 && <ul className="px-5 pb-3 text-[14px] text-text-2">{s.notes.map((n) => <li key={n}>{n}{s.from === 'none' && rates && !rows ? ' Add the charges of this booking here.' : ''}</li>)}</ul>}
      {list.length > 0 && <table className="w-full border-t border-border max-md:block">
        <thead className="max-md:hidden"><tr><th className={head}><span className="sr-only">Charged</span></th><th className={head}>Charge</th><th className={`${head} text-right`}>Rate</th><th className={`${head} text-right`}>Qty</th><th className={`${head} text-right`}>Amount</th>{rows && rates && <th className={head}><span className="sr-only">Take out</span></th>}</tr></thead>
        <tbody className="max-md:block">{list.map(line)}</tbody>
      </table>}
      {off.length > 0 && <div className="border-t border-border px-5 py-3" data-testid="bk-locals-off"><p className="text-[13px] font-semibold text-muted">Not charged on this booking{mayEdit ? '. Press Change to tick one that applies' : ''}</p>
        <ul className="mt-1.5 flex flex-wrap gap-x-6 gap-y-1 text-[13px] text-text-2">{off.map((r) => <li key={r.key}>{r.name} <span className="whitespace-nowrap font-mono text-muted">{money(r.amount, r.currency)}</span></li>)}</ul></div>}
      {rows && rates && <div className="border-t border-border px-5 py-2.5"><button type="button" data-testid="bk-local-add" onClick={add} className="text-[14px] font-semibold text-link hover:underline max-md:min-h-[44px]">+ Add a charge</button></div>}
      {!rows && !!s.remarks?.length && <details className="border-t border-border px-5 py-2.5 text-[13px] text-muted"><summary className="cursor-pointer font-medium text-text-2">Remarks of the tariff</summary><ul className="mt-2 list-disc space-y-0.5 pl-4">{s.remarks.map((x) => <li key={x}>{x}</li>)}</ul></details>}
      {bad && <p role="alert" className="px-5 py-2 text-[14px] text-danger">{bad}</p>}
      {(mayEdit || (makes && onInvoice) || s.shut) && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3">
        {rows ? <span className="text-[13px] text-muted">{rates ? 'Tick what this booking is charged. An empty rate means at actuals.' : 'Tick what this booking is charged. An Admin sets the rates.'}</span>
          : s.shut ? <span className="text-[13px] text-muted">{s.shut} Its local charges stay as they are.</span>
          : <span className="flex flex-wrap gap-2">
            {mayEdit && <Button size="sm" variant="secondary" data-testid="bk-locals-edit" onClick={s.rows.length ? start : add}>{s.rows.length ? 'Change' : 'Add charges'}</Button>}
            {mayEdit && !s.saved && s.rows.length > 0 && <Button size="sm" variant="secondary" data-testid="bk-locals-keep" onClick={() => save(s.rows)}>Save for this booking</Button>}</span>}
        {rows ? <span className="flex gap-2"><Button size="sm" variant="secondary" onClick={stop}>Cancel</Button><Button size="sm" data-testid="bk-locals-save" onClick={check}>Save</Button></span>
          : makes && onInvoice && s.rows.some((r) => r.on) && <span className="flex flex-wrap items-center gap-2"><span className="text-[13px] text-muted">Put in a</span>
            <Button size="sm" data-testid="bk-locals-local" onClick={() => onInvoice('local')}>Local charges invoice</Button><Button size="sm" data-testid="bk-locals-freight" onClick={() => onInvoice('freight')}>Freight + locals invoice</Button></span>}
      </div>}
      <Modal open={ask} onClose={() => setAsk(false)} title="Are you sure?" subtitle={`Only ${bookingRef} changes. The standard rates and the invoices already made stay as they are.`}
        footer={<><Button variant="secondary" onClick={() => setAsk(false)}>No, go back</Button><Button data-testid="bk-locals-sure" onClick={() => save(now)}>Yes, save</Button></>}>
        <ul className="divide-y divide-border">{diff.length ? diff.map((d) => <li key={d.name + d.now} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-2 text-[14px]"><span className="text-text">{d.name}</span><span><s className="text-muted">{d.was}</s> <b className="ml-2 text-heading">{d.now}</b></span></li>) : <li className="py-2 text-[14px] text-text">The charges are saved as they stand.</li>}</ul>
      </Modal>
    </Card>
  )
}
