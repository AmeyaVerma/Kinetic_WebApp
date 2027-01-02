import { isCertLine } from '../../lib/freightSell'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { fmtDate } from '../../lib/dates'
import { amt, portName, withCur } from '../../lib/localCharges'
import { isFreightLine } from '../../lib/freightDue'
import type { EditorLine } from '../../lib/invoiceCalc'
import { missingFor, pastRoute, type PastNeed } from '../../lib/pastLocals'

/**
 * Local charges on a sales invoice (owner, 26 Dec; SQL 3602): an empty LOCAL invoice is filled from the customer's own rates, else the standard ones, for the booking's real
 * containers and BLs; and every local line says when its rate does not fit: under or over the agreed rate, or not what this customer paid last time. It points out, it does
 * not stop. Lines a person typed are never touched. Nothing here prints on the invoice.
 * January change 11 (SQL 4096): for a customer on the list lc_from_past it starts instead with the items and rates last invoiced for the same line, POL and final destination.
 */
interface Fill { /** from the booking's own list (SQL 4098): saved by somebody, or still the standard. hold: a reefer tariff, put in by the button only */ list?: boolean; saved?: boolean; hold?: boolean; by?: string | null; at?: string | null; lines: { item_id: string | null; name: string; sac: string | null; gst: number; qty: number; uom: string; currency: string; rate: number; own: boolean; ex_rate: number }[]; notes: string[]; port?: string; dir?: string; day?: string; day_kind?: string; boxes?: { type: string; n: number }[]; bls?: number; /** SQL 4096: for a customer whose Local invoice starts from the last one; null when there is none */ past?: { id: string; no: string; on: string; ref: string } | null; need?: PastNeed }
interface CheckRow { i: number; agreed?: number; own?: boolean; /** compared with the locals saved on the booking (SQL 4098) */ saved?: boolean; agent?: boolean; diff?: number; last?: number; last_no?: string; last_on?: string; last_diff?: number; none?: string }
interface Check { rows: CheckRow[]; differ: number; less: number; compared: number; under: boolean; reason?: string | null }

let seq = 0
const sig = (l: EditorLine) => JSON.stringify([l.name, l.qty, l.uom, l.rate, l.currency, l.exRate, l.narration, l.discount, l.discountPct ?? 0, l.gstRate])
const net = (l: EditorLine) => (l.discountPct !== undefined ? l.rate * (1 - l.discountPct / 100) : l.qty > 0 ? l.rate - l.discount / (l.qty * (l.exRate > 0 ? l.exRate : 1)) : l.rate)
const DAY = { sailing: 'the sailing date', arrival: 'the arrival date', today: "today's date, because the booking has no date yet" } as Record<string, string>

export function useLocalOnInvoice({ on, ffId, bookingId, partyId, date, currency, invoiceId, lines, setLines, local, auto, percentDiscount, zeroGst, fromPast, withFreight = false, want = false }: {
  /** a sales invoice on a booking that can still be changed */
  on: boolean; ffId: string | null; bookingId: string | null; partyId: string | null; date: string; currency: string; invoiceId: string | null
  lines: EditorLine[]; setLines: (f: (ls: EditorLine[]) => EditorLine[]) => void
  /** the invoice type is Local (or Additional local) */
  local: boolean
  /** a new, empty Local invoice: filled by itself */
  auto: boolean
  percentDiscount: boolean; zeroGst: boolean
  /** this customer's Local invoices start from past ones (the list under the lines is there) */
  fromPast: boolean
  /** Kinetic NVOCC: the booking's locals may also stand on the freight invoice */
  withFreight?: boolean
  /** opened with "Put in an invoice" on the booking's saved locals: they are filled in once */
  want?: boolean
}) {
  const [fill, setFill] = useState<Fill | null>(null); const [err, setErr] = useState(''); const [check, setCheck] = useState<Check | null>(null)
  const [reason, setReason] = useState<string | null>(null)
  const mine = useRef<Map<string, string>>(new Map()) // the lines filled by itself, as they were put in
  const list = useRef(lines); list.current = lines
  const place = on && !!partyId && (ffId || bookingId)
  // the freight certificate's charge stands on its own (useCertOnInvoice): it neither counts here nor goes with these lines
  const rest = (ls: EditorLine[]) => ls.filter((l) => !isCertLine(l.name)), cert = (ls: EditorLine[]) => ls.filter((l) => isCertLine(l.name))
  const untouched = (all: EditorLine[]) => { const ls = rest(all); return ls.length === mine.current.size && ls.every((l) => mine.current.get(l.key) === sig(l)) }

  const get = useCallback(async (have: EditorLine[]) => {
    const { data, error } = await supabase.rpc('lc_for_invoice', { p_ff: ffId, p_booking: ffId ? null : bookingId, p_party: partyId, p_date: date || null, p_invoice: invoiceId, p_have: have.map((l) => ({ item_id: l.itemId, name: l.name, uom: l.uom, qty: l.qty, rate: l.rate, currency: l.currency })) })
    if (error) { setErr(error.message); return null }
    setErr(''); return data as Fill
  }, [ffId, bookingId, partyId, date, invoiceId])
  const asLines = (f: Fill): EditorLine[] => f.lines.map((l) => ({
    key: `lc${++seq}`, itemId: l.item_id, name: l.name, sac: l.sac, narration: '', qty: Number(l.qty), uom: l.uom, currency: l.currency, exRate: Number(l.ex_rate), rate: Number(l.rate), discount: 0,
    ...(percentDiscount ? { discountPct: 0 } : {}), gstRate: zeroGst ? 0 : Number(l.gst), source: 'local', validTo: null }))

  // by itself: only a new Local invoice with no lines, or with the lines it filled before and nobody changed (another customer or date)
  const autoNow = !!place && auto && local && currency === 'INR'
  useEffect(() => {
    if (!autoNow || !(rest(list.current).length === 0 || (mine.current.size > 0 && untouched(list.current)))) return
    let live = true
    void get([]).then((f) => {
      if (!live || !f || !(rest(list.current).length === 0 || (mine.current.size > 0 && untouched(list.current)))) return
      setFill(f); if (f.hold) return; const add = rest(asLines(f)); mine.current = new Map(add.map((l) => [l.key, sig(l)])); setLines((ls) => [...add, ...cert(ls)])
    })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoNow, get, zeroGst])
  // the type was changed to Freight: what was filled by itself and not touched goes again
  useEffect(() => {
    // not asked of `auto`: it is already false by then, the type being Freight
    if (local || !mine.current.size || !untouched(list.current)) return
    mine.current = new Map(); setFill(null); setLines(cert)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [local])
  const byButton = async () => {
    const f = await get(lines); if (!f) return
    setFill(f); const add = rest(asLines(f))
    if (add.length) setLines((ls) => { if (!rest(ls).length) mine.current = new Map(add.map((l) => [l.key, sig(l)])); return [...ls, ...add] })
  }

  // the saved locals of the booking, asked for on its page: once, when the customer is known
  const wanted = useRef(false)
  useEffect(() => {
    if (!want || !place || wanted.current || currency !== 'INR') return
    wanted.current = true; void byButton()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want, place, currency])

  // the check, half a second after the typing stops
  const asked = JSON.stringify(lines.map((l, i) => ({ i, item_id: l.itemId, name: l.name, uom: l.uom, qty: l.qty, rate: Math.round(net(l) * 100) / 100, currency: l.currency, ex: l.currency === 'INR' ? 1 : l.exRate, f: isFreightLine(l.name) })).filter((l) => !l.f && l.name.trim() && l.rate > 0))
  const keys = useRef<string[]>([]); const [rowKeys, setRowKeys] = useState<string[]>([])
  keys.current = lines.map((l) => l.key)
  useEffect(() => {
    if (!place || asked === '[]') { setCheck(null); return }
    let live = true
    const t = setTimeout(() => {
      const at = keys.current
      void supabase.rpc('lc_check_lines', { p_ff: ffId, p_booking: ffId ? null : bookingId, p_party: partyId, p_invoice: invoiceId, p_lines: JSON.parse(asked) }).then(({ data, error }) => {
        if (!live) return
        setCheck(error ? null : (data as Check)); setRowKeys(at)
      })
    }, 500)
    return () => { live = false; clearTimeout(t) }
  }, [place, asked, ffId, bookingId, partyId, invoiceId])

  const rowOf = useMemo(() => new Map((check?.rows ?? []).map((r) => [rowKeys[r.i], r])), [check, rowKeys])
  const under = !!check?.under
  const why = reason ?? check?.reason ?? ''
  const reasonMissing = under && why.trim().length < 5
  const applyAgreed = (k?: string) => setLines((ls) => ls.map((l) => { const r = rowOf.get(l.key); return r?.diff !== undefined && r.agreed !== undefined && (!k || l.key === k) ? { ...l, rate: Number(r.agreed), discount: 0, ...(l.discountPct !== undefined ? { discountPct: 0 } : {}) } : l }))

  /** Under the line's name: what does not fit, in words. */
  const note = (l: EditorLine): ReactNode => {
    const r = rowOf.get(l.key); if (!r) return null
    const now = Math.round(net(l) * 100) / 100
    // the line may have been changed since it was asked: say only what is still true
    const d = r.agreed !== undefined ? now - Number(r.agreed) : 0
    const off = r.diff !== undefined && Math.abs(d) >= 0.01
    return (
      <span className="mt-1 block max-w-[230px] space-y-1 text-[12px] leading-snug max-md:max-w-none max-md:text-[13px]" data-testid="lc-note">
        {off && <span className={`block font-medium ${d < 0 ? 'text-danger' : 'text-warning'}`}>{d < 0 ? 'Less' : 'More'} than {r.saved ? "this booking's saved" : r.agent ? "this agent's" : r.own ? "this customer's" : 'the standard'} local charges: {amt(now)}, agreed {amt(r.agreed)}
          <button type="button" onClick={() => applyAgreed(l.key)} className="ml-1.5 inline-flex min-h-6 items-center font-semibold text-link underline max-md:min-h-10">Use agreed rate</button></span>}
        {r.last !== undefined && <span className="block text-text-2">Last time this customer paid {now > Number(r.last) ? 'less' : 'more'}: {l.currency === 'INR' ? '' : `${l.currency} `}{amt(r.last)} on {r.last_no}, {fmtDate(r.last_on)}</span>}
        {r.none && <span className="block text-text-2">{r.none}</span>}
      </span>
    )
  }

  const past = fill?.past !== undefined, lacks = past && !fill?.past ? missingFor(fill?.need) : ''
  const boxes = fill?.boxes?.map((b) => `${b.n} x ${b.type}`).join(', ')
  const strip: ReactNode = !place ? null : (
    <section aria-label="Local charges" data-testid="lc-strip" className="space-y-2 rounded-btn border border-border px-3 py-2.5 text-[14px] text-text empty:hidden">
      {(local || withFreight) && <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-1 basis-60" data-testid="lc-say">{fill?.past ? <>Charges and rates of <b>{fill.past.no}</b>, {fmtDate(fill.past.on)}, the last local invoice for {pastRoute(fill.need)}{boxes ? `; quantities for ${boxes}, ${fill.bls} BL${fill.bls === 1 ? '' : 's'}` : ''}. Change any of them before approval.</>
          : past ? <b>{lacks ? `The booking has no ${lacks} yet, so no earlier invoice can be matched and nothing is filled in.` : `No earlier local invoice for ${pastRoute(fill?.need)}, so nothing is filled in. Type the charges.`}</b>
          : fill?.list ? <>{fill.hold && !lines.some((l) => l.source === 'local') ? 'Not filled in by itself, because these are reefer charges. ' : ''}{fill.saved ? <>Local charges <b>saved on this booking</b>{fill.by ? ` by ${fill.by}, ${fmtDate(fill.at)}` : ''}</> : <>The <b>standard</b> local charges: none are saved on this booking yet</>}{boxes ? `. ${boxes}, ${fill.bls} BL${fill.bls === 1 ? '' : 's'}` : ''}.</>
          : withFreight && !fill ? 'The local charges of this booking can be on this invoice too.'
          : fromPast ? 'The charges come from the last local invoice for the same line, POL and final destination.' : fill?.port ? <>Local charges for <b>{portName(fill.port)}, {String(fill.dir).toLowerCase()}</b>{boxes ? `: ${boxes}, ${fill.bls} BL${fill.bls === 1 ? '' : 's'}` : ''}. Rates of {fmtDate(fill.day)}, {DAY[fill.day_kind ?? 'today']}.</> : 'Local charges come from the rates of the port, for the containers and BLs of the booking.'}</p>
        {!(past && !fill?.past) && <Button type="button" size="sm" variant="secondary" className="max-md:min-h-11 disabled:opacity-60" data-testid="lc-fill" disabled={currency !== 'INR'} why="Local charges are filled on an INR invoice" onClick={byButton as never}>{fromPast ? lines.length ? 'Add missing charges from it' : 'Fill from the last invoice' : withFreight ? 'Add the local charges' : lines.length ? 'Add missing local charges' : 'Fill local charges'}</Button>}
      </div>}
      {(local || withFreight) && currency !== 'INR' && <p className="text-text-muted">Local charges are filled on an INR invoice; a charge agreed in USD keeps its own currency and the ERP's rate of the day.</p>}
      {err && <p role="alert" className="font-medium text-danger">{err}</p>}
      {!!fill?.notes.length && <ul className="list-disc space-y-0.5 pl-5" data-testid="lc-notes">{fill.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      {!!check?.differ && <div className="flex flex-wrap items-center justify-between gap-2" role="status"><p data-testid="lc-total" className="min-w-0 font-semibold">{check.differ} rate{check.differ === 1 ? ' differs' : 's differ'}{Math.abs(check.less) >= 1 ? `, ${withCur('INR', Math.abs(check.less))} ${check.less > 0 ? 'less' : 'more'} than agreed` : ', the same in total'}</p>
        {check.differ > 1 && <Button type="button" size="sm" variant="secondary" className="max-md:min-h-11" onClick={() => applyAgreed()}>Use agreed rates</Button>}</div>}
      {under && <label className="block">Why a rate is under the agreed one (the approvers see it; it is not printed)
        <input value={why} maxLength={500} onChange={(e) => setReason(e.target.value)} data-testid="lc-reason" aria-invalid={reasonMissing || undefined} aria-describedby="lc-reason-say" className="mt-1 w-full rounded-input border border-border bg-surface px-3 py-2 text-[14px] text-text max-md:min-h-11 max-md:text-[16px]" />
        {reasonMissing && <span id="lc-reason-say" className="mt-1 block text-[12px] text-text-muted">A few words are needed before it goes for approval.</span>}</label>}
    </section>
  )
  /** after the invoice is saved: the reason stays with it */
  const saveReason = async (id: string): Promise<string | null> => {
    if (reason === null && !(check?.reason && !under)) return null
    if (under ? why.trim().length < 5 : !check?.reason) return null
    const { error } = await supabase.rpc('lc_reason_set', { p_invoice: id, p_reason: under ? why.trim() : '' })
    return error ? error.message : null
  }
  const hasStrip = !!place && (local || withFreight || !!check?.differ || under)
  return { strip: hasStrip ? strip : null, note, reasonMissing, saveReason }
}
