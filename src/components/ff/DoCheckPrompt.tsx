import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2 } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'
import { useDataStore } from '../../store/useDataStore'
import { linesOfFile } from '../../lib/lineInvoiceRead'
import { freeDaysFrom, joinOrders, readDeliveryOrder, type DeliveryOrder } from '../../lib/deliveryOrder'
import { useContainerRights } from '../../lib/containerRights'
import { Button } from '../ui/Button'
import { DateInput } from '../ui/DateInput'
import { Modal } from '../ui/Modal'

/**
 * Siddharth, 24 Dec: the delivery order is read when it is uploaded, whichever screen it came from (lib/ffDocs uploadFiles). The person checks and saves; nothing is written before that.
 * A DO of another booking is said first, with the way to take the file off. Drawn once, in the app's frame.
 */
interface Ask { ffId: string; files: File[]; /** the file was uploaded before and is only read again */ again?: boolean }

interface Check { ref: string; warnings: string[]; wrong: boolean; valid: string | null; free_days: number | null; inland: boolean; discharged: string | null; add: string[]; not_on_do: string[]; may_edit: boolean; may_boxes: boolean }
const daysOf = (d: DeliveryOrder) => [...new Set(d.boxes.map((b) => b.valid).filter((x): x is string => !!x))].sort().map((day) => { const nos = d.boxes.filter((b) => b.valid === day).map((b) => b.no); return { day, nos, n: nos.length } })
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

export function DoCheckPrompt() {
  const mayDates = useContainerRights().dates
  const [ask, set] = useState<Ask | null>(null)
  useEffect(() => {
    const on = (e: Event) => set((e as CustomEvent<Ask>).detail)
    window.addEventListener('do-uploaded', on)
    return () => window.removeEventListener('do-uploaded', on)
  }, [])
  const [d, setD] = useState<DeliveryOrder | null>(null)
  const [c, setC] = useState<Check | null>(null)
  const [state, setState] = useState<'reading' | 'form' | 'none' | 'done'>('reading')
  const [valid, setValid] = useState('')
  const [free, setFree] = useState('')
  const [guess, setGuess] = useState<number | null>(null)
  const [add, setAdd] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!ask) return
    let live = true
    setState('reading'); setD(null); setC(null); setErr(''); setMsg(''); setAdd(true)
    void (async () => {
      const read: DeliveryOrder[] = []
      for (const f of ask.files) { const l = await linesOfFile(f, f.name); const o = l && readDeliveryOrder(l); if (o && (o.valid || o.mbl || o.boxes.length)) read.push(o) }
      const o = joinOrders(read)
      if (!live) return
      if (!o) { setState('none'); return }
      const { data, error } = await supabase.rpc('do_check', { p_ff: ask.ffId, p_mbl: o.mbl, p_hbl: o.hbl, p_boxes: o.boxes.map((b) => b.no) })
      if (!live) return
      if (error || !data) { setState('none'); return }
      const k = data as Check, n = freeDaysFrom(o, k.discharged, k.inland)
      setD(o); setC(k); setGuess(n); setValid(o.valid ?? k.valid ?? ''); setFree(k.free_days !== null ? String(k.free_days) : n !== null ? String(n) : ''); setState('form')
    })()
    return () => { live = false }
  }, [ask])
  if (!ask) return null
  const close = () => set(null)
  const save = async () => {
    setBusy(true); setErr('')
    const { data, error } = await supabase.rpc('do_apply', { p_ff: ask.ffId, p_valid: valid || null, p_free: free.trim() === '' ? null : Number(free), p_boxes: add && c?.may_boxes ? d?.boxes.filter((b) => c.add.includes(b.no)) ?? [] : [] })
    // each container's own last day; when they share one, the date as typed
    const dates = error || !d || !mayDates ? [] : d.boxes.map((b) => ({ no: b.no, valid: d.differ ? b.valid : valid || b.valid })).filter((b) => b.valid)
    const put = dates.length ? await supabase.rpc('container_return_dates', { p_ff: ask.ffId, p_dates: dates }) : null
    setBusy(false)
    if (error) { setErr(error.message); return }
    void useDataStore.getState().refreshFfShipment(ask.ffId) // the booking on screen shows it
    window.dispatchEvent(new Event('mnr-return-dates')) // MNR and the return countdown read again
    // the validity is on the booking by now; a refused last day must not read as "Saved" (F47)
    if (put?.error) { setErr(`The DO validity and free days are saved, but the last day of each container is not: ${put.error.message}`); return }
    const n = Number(put?.data ?? 0)
    setMsg(`${n && /already had/.test(String(data)) ? '' : String(data)}${n ? ` Last day set on ${plural(n, 'container')}.` : ''}`.trim()); setState('done')
  }
  const past = !!valid && valid < new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  const warn = c ? [...c.warnings, ...(d?.differ ? [`The containers have different last days: ${daysOf(d).map((x) => `${x.n === 1 ? x.nos[0] : plural(x.n, 'container')} by ${fmtDate(x.day)}`).join(', ')}. Each keeps its own.`] : []), ...(!c.wrong && c.not_on_do.length ? [`${plural(c.not_on_do.length, 'container')} of the booking ${c.not_on_do.length === 1 ? 'is' : 'are'} not on this DO: ${c.not_on_do.join(', ')}.`] : []), ...(past ? [`This validity date has passed.`] : [])] : []
  const readOnly = !!c && !c.may_edit
  const freeBad = free.trim() !== '' && !/^\d{1,2}$/.test(free.trim())
  return (
    <Modal open onClose={close} title={state === 'form' || state === 'done' ? `Delivery order${c ? ` for ${c.ref}` : ''}` : 'Delivery order'}
      footer={<div className="flex flex-wrap justify-end gap-2">{state === 'form' && c && !c.wrong && !readOnly
        ? <><Button variant="ghost" onClick={close}>Not now</Button><Button disabled={busy || freeBad} onClick={() => void save()} data-testid="do-save">{busy ? 'Saving…' : 'Save to the booking'}</Button></>
        : <Button onClick={close}>{state === 'reading' ? 'Skip' : 'Close'}</Button>}</div>}>
      <div className="space-y-4 text-[14px] text-text" data-testid="do-check">
        {state === 'reading' && <p role="status">{ask.again ? 'Reading the delivery order…' : 'The file is uploaded. Reading it…'}</p>}
        {state === 'none' && <p>{ask.again ? 'Nothing could be read from the delivery order.' : 'The file is uploaded, but nothing could be read from it.'} Type the DO validity and free days on the booking.</p>}
        {state === 'done' && <p role="status" className="flex items-center gap-2 font-medium text-ok"><CheckCircle2 size={17} aria-hidden="true" />{msg}</p>}
        {state === 'form' && c && d && <>
          {warn.length > 0 && <ul role="alert" className="space-y-1.5 rounded-btn bg-ers px-3 py-2.5 text-er">{warn.map((w) => <li key={w} className="flex gap-2"><AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" /><span className="min-w-0 break-words">{w}</span></li>)}</ul>}
          <p className="text-[13px] text-text-muted">{[d.no && `${d.extended ? 'Extended DO' : 'DO'} ${d.no}`, d.issued && `issued ${fmtDate(d.issued)}`, d.mbl && `MBL ${d.mbl}`, d.hbl && `HBL ${d.hbl}`, d.boxes.length > 0 && plural(d.boxes.length, 'container')].filter(Boolean).join(' · ')}</p>
          {c.wrong ? <p>Nothing is filled in. Delete this file from the booking's Documents tab and upload it on the right booking.</p> : <>
            <div className="grid grid-cols-2 gap-3">
              <label className="block min-w-0"><span className="mb-1 block text-[13px] text-text-muted">DO valid up to</span><DateInput value={valid} onChange={setValid} disabled={readOnly} aria-label="DO valid up to" className="w-full" /></label>
              <label className="block min-w-0"><span className="mb-1 block text-[13px] text-text-muted">Free days</span><input value={free} disabled={readOnly} onChange={(e) => setFree(e.target.value)} inputMode="numeric" aria-label="Free days" className="w-full rounded-input border border-line bg-surface px-2.5 py-1.5 text-[16px] tabular-nums text-heading md:text-[14px]" /></label>
            </div>
            <ul className="space-y-1 text-[13px] text-text-muted">
              {c.valid && c.valid !== valid && <li>The booking has {fmtDate(c.valid)} now.</li>}
              {c.free_days !== null ? guess !== null && guess !== c.free_days && <li className="text-er">The booking has {c.free_days} free days; this DO works out to {guess}.</li>
                : guess !== null ? <li>{guess} days is worked out: discharged {fmtDate(c.discharged!)}, to the validity date, both days counted.</li>
                  : <li>Free days are not printed on this DO{d.extended ? ', and an extended DO cannot tell them' : c.inland ? ', and it goes on to another final place' : !c.discharged ? ', and no discharge date is entered yet' : ''}. Type them if you know them.</li>}
            </ul>
            {c.add.length > 0 ? c.may_boxes && <label className="flex cursor-pointer items-start gap-2.5"><input type="checkbox" checked={add} onChange={(e) => setAdd(e.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-primary" /><span className="min-w-0">Add {plural(c.add.length, 'container')} that {c.add.length === 1 ? 'is' : 'are'} not on the booking yet<span className="block break-words text-[13px] text-text-muted">{c.add.join(', ')}</span></span></label>
              : d.boxes.length > 0 && c.not_on_do.length === 0 && <p className="flex items-center gap-2 text-[13px] text-ok"><CheckCircle2 size={15} aria-hidden="true" />All {plural(d.boxes.length, 'container')} match the booking.</p>}
            {!readOnly && !mayDates && d.boxes.length > 0 && <p className="text-[13px] text-text-muted">The last day of each container is saved by MNR or an Admin. Until then the DO validity is counted for all of them.</p>}
            {readOnly && <p className="text-[13px] text-text-muted">You can see this but not change the booking.</p>}
          </>}
          {err && <p role="alert" className="font-medium text-er">{err}</p>}
        </>}
      </div>
    </Modal>
  )
}
