import { useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { toConnect, toType, typeGuess } from '../../lib/myWork'
import { useSalesYetToMake } from '../finance/SalesYetToMake'
import type { PurchaseDoc } from './PurchaseDocs'
import { cash } from './ZohoPayPicker'

const CHARGE: Record<string, string> = { freight: 'freight', local: 'local charges', other: 'other charges' }
const listed = (x: string[]) => (x.length > 1 ? `${x.slice(0, -1).join(', ')} and ${x[x.length - 1]}` : x[0])

/**
 * Line invoices of this booking whose charges are on a sales invoice or proforma already (Home: "Connect 3 line invoices to INV1", SQL 4037). One press hangs them on it, so
 * nobody makes a second sales invoice for the same charges. A new invoice for something extra is still made with + Sales invoice.
 */
export function ConnectBilled({ ffId, bookingRef, docs, land }: { ffId?: string; /** a Kinetic NVOCC booking */ bookingRef?: string; docs: PurchaseDoc[]; /** opened by the Home line: brought into sight */ land: boolean }) {
  const rows = useSalesYetToMake(!!(ffId || bookingRef)), mine = rows?.find((r) => (ffId ? r.ff_id === ffId : !r.ff_id && r.booking_ref === bookingRef))
  const groups = mine ? toConnect(mine, docs) : [], loose = mine ? toType(mine, docs) : null, freightIn = docs.some((d) => d.kind === 'freight')
  const [pick, setPick] = useState<Record<string, string>>({}), [busy, setBusy] = useState(''), [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null)
  const box = useRef<HTMLDivElement>(null), n = groups.length + (loose?.docs.length ?? 0)
  useEffect(() => { if (land && n) box.current?.scrollIntoView({ block: 'center' }) }, [land, n])
  const connect = async (g: (typeof groups)[number]) => {
    const to = pick[g.kind] || (g.on.length === 1 ? g.on[0].id : '')
    if (!to || busy) return
    setBusy(g.kind); setSaid(null)
    let done = 0, bad = ''
    for (const id of g.docs) {
      const { error } = await supabase.rpc('purchase_pick_set', { p_doc: id, p_invoice: to, p_on: true })
      if (error) { bad = error.message; break }
      done++
    }
    setBusy('')
    const ref = g.on.find((x) => x.id === to)?.ref ?? 'the sales invoice'
    setSaid(bad ? { ok: false, text: `${done ? `${done} connected. ` : ''}${bad}` } : { ok: true, text: `${done} line ${done === 1 ? 'invoice' : 'invoices'} connected to ${ref}.` })
    if (done) window.dispatchEvent(new Event('purchase-docs-changed'))
  }
  if (!n && !said) return null
  return (
    <div ref={box} className="space-y-2" data-testid="connect-billed">
      {groups.map((g) => {
        const many = g.docs.length > 1, chosen = pick[g.kind] || (g.on.length === 1 ? g.on[0].id : '')
        return (
          <div key={g.kind} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-btn bg-was px-3 py-2 text-[13px] text-wa">
            <span className="min-w-[220px] flex-1">{g.docs.length} {many ? 'line invoices' : 'line invoice'} for {CHARGE[g.kind]} {many ? 'are' : 'is'} not connected to a sales invoice. {listed(g.on.map((x) => x.ref))} already {g.on.length === 1 ? 'bills' : 'bill'} {many ? 'them' : 'it'}.</span>
            {g.on.length > 1 && <select className="rounded-input border border-line bg-surface px-2 py-1.5 text-heading" aria-label="Sales invoice to connect to" value={chosen} onChange={(e) => setPick((p) => ({ ...p, [g.kind]: e.target.value }))}>
              <option value="">Choose the sales invoice</option>{g.on.map((x) => <option key={x.id} value={x.id}>{x.ref}</option>)}</select>}
            <button type="button" className="min-h-9 rounded-btn bg-primary px-3 text-[13px] font-semibold text-white disabled:opacity-50" disabled={!chosen || !!busy} onClick={() => void connect(g)}>
              {busy === g.kind ? 'Connecting…' : `Connect ${many ? `all ${g.docs.length}` : 'it'}${chosen ? ` to ${g.on.find((x) => x.id === chosen)?.ref}` : ''}`}</button>
          </div>
        )
      })}
      {loose?.docs.map((d) => <Untyped key={d.id} d={d} on={loose.on} freightIn={freightIn} say={setSaid} />)}
      {said && <p role={said.ok ? 'status' : 'alert'} className={`text-[13px] ${said.ok ? 'text-ok' : 'text-er'}`}>{said.text}</p>}
    </div>
  )
}

type Kind = 'freight' | 'local' | 'other'
/** One purchase that was kept without its type: say freight or local, choose the sales invoice, one press for both. */
function Untyped({ d, on, freightIn, say }: { d: PurchaseDoc; on: Record<Kind, { id: string; ref: string }[]>; /** one line freight invoice per booking */ freightIn: boolean; say: (m: { ok: boolean; text: string } | null) => void }) {
  const guess = typeGuess(d)
  const [kind, setKind] = useState<Kind | ''>(guess === 'freight' && freightIn ? '' : guess), [to, setTo] = useState(''), [busy, setBusy] = useState(false)
  const list = kind ? on[kind] : [], chosen = list.some((x) => x.id === to) ? to : list.length === 1 ? list[0].id : ''
  const save = async () => {
    if (!kind || !chosen || busy) return
    setBusy(true); say(null)
    const typed = kind === 'other' ? null : await supabase.rpc('purchase_doc_set_kind', { p_doc: d.id, p_kind: kind })
    const { error } = typed?.error ? typed : await supabase.rpc('purchase_pick_set', { p_doc: d.id, p_invoice: chosen, p_on: true })
    setBusy(false)
    say(error ? { ok: false, text: `${d.file_name}: ${error.message}` } : { ok: true, text: `${d.file_name} is connected to ${list.find((x) => x.id === chosen)?.ref}.` })
    if (!error || typed) window.dispatchEvent(new Event('purchase-docs-changed'))
  }
  const box = 'min-h-9 rounded-input border border-line bg-surface px-2 py-1.5 text-heading', charges = (d.inv?.charges ?? []).map((c) => c.name.toLowerCase())
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-btn bg-was px-3 py-2 text-[13px] text-wa" data-testid="connect-untyped">
      <span className="min-w-[220px] flex-1"><b className="break-all font-semibold">{d.file_name}</b>{d.inv?.total != null && <> · {cash(d.inv.total, d.inv.currency)}</>} is not connected to a sales invoice.{charges.length > 0 && <span className="block text-[12px]">On it: {charges.slice(0, 3).join(', ')}{charges.length > 3 ? ` and ${charges.length - 3} more` : ''}</span>}</span>
      <select className={box} aria-label={`Freight or local: ${d.file_name}`} value={kind} onChange={(e) => setKind(e.target.value as Kind | '')}>
        <option value="">Freight or local?</option><option value="freight" disabled={freightIn}>Line freight{freightIn ? ' (already in)' : ''}</option><option value="local">Line local</option><option value="other">Other vendor</option></select>
      {kind && (list.length ? <select className={box} aria-label={`Sales invoice for ${d.file_name}`} value={chosen} onChange={(e) => setTo(e.target.value)}><option value="">Choose the sales invoice</option>{list.map((x) => <option key={x.id} value={x.id}>{x.ref}</option>)}</select>
        : <span>No sales invoice for {CHARGE[kind]} yet.</span>)}
      <button type="button" className="min-h-9 rounded-btn bg-primary px-3 text-[13px] font-semibold text-white disabled:opacity-50" disabled={!chosen || busy} onClick={() => void save()}>{busy ? 'Connecting…' : 'Connect'}</button>
    </div>
  )
}
