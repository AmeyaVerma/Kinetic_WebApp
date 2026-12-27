import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { toastOk } from '../ui/Toast'
import { fmtDate } from '../../lib/dates'
import { useAccess } from '../../lib/access'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { everyBooking, loadLocals, money, PER_WORD, saveBookingLocals, saveLocals, sheetDiff, sumWords, typedAmount, withChanges, type LocalSheet, type SheetChanges, type SheetFor, type SheetPer, type SheetRow } from '../../lib/reeferLocals'

type Typed = SheetRow & { text: string }
const box = 'rounded-input border border-border bg-surface px-2 py-1 text-[13px] text-text max-md:min-h-[40px]'
const typed = (rows: SheetRow[]): Typed[] => rows.map((r) => ({ ...r, text: r.amount == null ? '' : String(r.amount) }))
const clean = (rows: Typed[]): SheetRow[] => rows.map(({ text, ...r }) => ({ ...r, name: r.name.trim(), amount: typedAmount(text) ?? null }))

/**
 * One line that opens to Kinetic's 40' reefer export local charges (SQL 4002). On the Invoicing page and on Local charges (kr/009): the same standard rates, changed by an Admin.
 * On a booking (`on`): the same rates with what is different for this booking only. Every save asks "Are you sure?" with old and new side by side.
 */
export function ReeferLocals({ on, opened = false }: { on?: SheetFor; opened?: boolean }) {
  const access = useAccess(), admin = useIsAdminView()
  const may = admin || access.can('acc.invoice.create.use') || access.can('local_charges.page.view')
  const [s, setS] = useState<LocalSheet | null>(null), [open, setOpen] = useState(opened), [rows, setRows] = useState<Typed[] | null>(null), [remarks, setRemarks] = useState('')
  const [ask, setAsk] = useState(false), [bad, setBad] = useState(''), extra = useRef(0)
  const booking = on?.booking, ff = on?.ff
  const load = useCallback(() => loadLocals(booking || ff ? { booking, ff, ref: '', boxes: 1 } : undefined), [booking, ff])
  useEffect(() => { if (!may) return; let live = true; void load().then((x) => { if (live) setS(x) }, () => { if (live) setS(null) }); return () => { live = false } }, [load, may])
  if (!may || !s) return null

  const shown = withChanges(s.rows, s.changes), boxes = on?.boxes ?? 1, own = s.rows.filter((r) => s.changes[r.key]).length
  const mayEdit = on ? s.can_booking && access.can('acc.invoice.create.use') || admin && s.can_booking : s.can_edit && admin
  const start = () => { setRows(typed(shown)); setRemarks(s.remarks.join('\n')); setBad(''); setOpen(true) }
  const stop = () => { setRows(null); setBad(''); setAsk(false) }
  const set = (key: string, p: Partial<Typed>) => { setBad(''); setRows((l) => l && l.map((r) => (r.key === key ? { ...r, ...p } : r))) }
  const now = rows ? clean(rows) : [], notes = remarks.split('\n').map((x) => x.trim()).filter(Boolean)
  const diff = rows ? sheetDiff(shown, now) : [], notesNew = !!rows && !on && notes.join('\n') !== s.remarks.join('\n')
  const check = () => {
    const wrong = rows!.find((r) => !r.name.trim() || typedAmount(r.text) === undefined)
    if (wrong) return setBad(wrong.name.trim() ? `${wrong.name}: "${wrong.text}" is not an amount.` : 'A charge has no name.')
    if (!diff.length && !notesNew) return setBad('Nothing was changed.')
    setBad(''); setAsk(true)
  }
  const save = async () => {
    try {
      if (on) {
        const ch: SheetChanges = {}
        for (const r of now) { const std = s.rows.find((x) => x.key === r.key); if (std && (std.amount !== r.amount || std.currency !== r.currency)) ch[r.key] = { amount: r.amount, currency: r.currency } }
        await saveBookingLocals(on, ch, s.booking_version)
      } else await saveLocals(now, notes, s.version)
      stop(); setS(await load()); toastOk(on ? `Local charges of ${on.ref} saved` : 'Standard rates saved')
    } catch (e) { setAsk(false); setBad(e instanceof Error ? e.message : 'Not saved. Try again.') }
  }

  const line = (r: SheetRow) => { const std = s.changes[r.key] ? s.rows.find((x) => x.key === r.key) : undefined
    return (
      <li key={r.key} data-testid="reefer-line" className="flex items-baseline justify-between gap-3 py-1.5">
        <span className="text-[13px] text-text">{r.name}{std && <span className="ml-2 rounded-badge bg-was px-1.5 py-px text-[11px] font-semibold text-wa">This booking</span>}</span>
        <span className="ml-auto shrink-0 text-right text-[13px]">
          {std && <s className="mr-2 font-mono text-xs text-muted" title="Standard rate">{money(std.amount, std.currency)}</s>}
          <b className={r.amount == null ? 'font-medium text-muted' : 'font-mono font-semibold text-heading'}>{money(r.amount, r.currency)}</b>{r.per && <span className="ml-1.5 text-xs text-muted">{PER_WORD[r.per]}</span>}
        </span>
      </li>) }
  const field = (r: Typed) => { const std = on ? s.rows.find((x) => x.key === r.key) : undefined, off = !!std && (typedAmount(r.text) !== std.amount || r.currency !== std.currency)
    return (
      <li key={r.key} data-testid="reefer-edit-line" className="flex flex-wrap items-center gap-2 py-1.5">
        {on ? <span className="min-w-[9rem] flex-1 text-[13px] text-text">{r.name}{off && <button type="button" className="ml-2 text-xs font-semibold text-link hover:underline" onClick={() => set(r.key, { text: std!.amount == null ? '' : String(std!.amount), currency: std!.currency })}>Back to {money(std!.amount, std!.currency)}</button>}</span>
          : <input value={r.name} aria-label="Charge" maxLength={120} placeholder="Name of the charge" onChange={(e) => set(r.key, { name: e.target.value })} className={`${box} min-w-[9rem] flex-1`} />}
        <select value={r.currency} aria-label={`Currency of ${r.name}`} onChange={(e) => set(r.key, { currency: e.target.value })} className={box}><option value="INR">₹</option><option value="USD">$</option></select>
        <input value={r.text} aria-label={`Rate of ${r.name}`} inputMode="decimal" placeholder="At actuals" onChange={(e) => set(r.key, { text: e.target.value })} className={`${box} w-24 text-right font-mono ${typedAmount(r.text) === undefined ? 'border-danger' : ''}`} />
        {on ? <span className="w-[5.5rem] text-xs text-muted">{PER_WORD[r.per]}</span> : <>
          <select value={r.per} aria-label={`Unit of ${r.name}`} onChange={(e) => set(r.key, { per: e.target.value as SheetPer })} className={box}><option value="container">per container</option><option value="bl">per BL</option><option value="">no unit</option></select>
          <button type="button" aria-label={`Take out ${r.name || 'this charge'}`} title="Take out" className="flex h-7 w-7 items-center justify-center rounded-btn text-muted hover:bg-surface-2 hover:text-danger max-md:h-10 max-md:w-10" onClick={() => setRows((l) => l && l.filter((x) => x.key !== r.key))}><X size={14} /></button></>}
      </li>) }
  const part = (title: string, main: boolean) => (
    <div>
      <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{title}</h4>
      <ul className="divide-y divide-border">{rows ? rows.filter((r) => !!r.main === main).map(field) : shown.filter((r) => !!r.main === main).map(line)}</ul>
      {rows && !on && <button type="button" className="mt-2 text-xs font-semibold text-link hover:underline max-md:min-h-[40px]" onClick={() => setRows((l) => [...(l ?? []), { key: `n${Date.now()}${++extra.current}`, name: '', amount: null, text: '', currency: 'INR', per: 'container', ...(main ? { main } : {}) }])}>+ Add a charge</button>}
    </div>)

  return (
    <Card className="overflow-hidden" data-testid="reefer-locals">
      <button type="button" aria-expanded={open} data-testid="reefer-open" onClick={() => { if (!rows) setOpen(!open) }} className="flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-3.5 text-left hover:bg-surface-2">
        <span className="text-sm font-semibold text-heading">{s.title}: local charges{own > 0 && <span className="ml-2 rounded-badge bg-was px-2 py-0.5 text-[11px] font-semibold text-wa">{own} changed for this booking</span>}</span>
        <span className="flex items-center gap-2 text-[13px] text-muted"><span><b className="font-mono font-semibold text-heading" data-testid="reefer-sum">{sumWords(everyBooking(rows ? now : shown, boxes))}</b> + GST for {boxes} {boxes === 1 ? 'container' : 'containers'}, 1 BL</span><ChevronDown size={16} className={`transition-transform ${open ? 'rotate-180' : ''}`} /></span>
      </button>
      {open && (
        <div className="border-t border-border px-5 py-4">
          <div className="grid gap-x-10 gap-y-5 lg:grid-cols-2">{part('On every booking', true)}{part('Only when it applies', false)}</div>
          {rows && !on ? <label className="mt-4 block text-xs font-medium text-muted">Remarks, one per line<textarea value={remarks} rows={6} onChange={(e) => setRemarks(e.target.value)} className={`${box} mt-1 w-full font-normal`} /></label>
            : s.remarks.length > 0 && <ul className="mt-4 list-disc space-y-0.5 pl-4 text-xs text-muted">{s.remarks.map((x) => <li key={x}>{x}</li>)}</ul>}
          {bad && <p role="alert" className="mt-3 text-[13px] text-danger">{bad}</p>}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
            <span className="text-xs text-muted">{on && s.booking_version > 0 ? `This booking: ${s.booking_by ?? 'somebody'}, ${fmtDate(s.booking_at)}. ` : ''}Standard: {s.by ?? 'somebody'}, {fmtDate(s.at)}</span>
            {rows ? <span className="flex gap-2"><Button size="sm" variant="secondary" onClick={stop}>Cancel</Button><Button size="sm" data-testid="reefer-save" onClick={check}>Save</Button></span>
              : mayEdit && <Button size="sm" variant="secondary" data-testid="reefer-edit" onClick={start}>{on ? 'Change for this booking' : 'Edit standard rates'}</Button>}
          </div>
        </div>
      )}
      <Modal open={ask} onClose={() => setAsk(false)} title="Are you sure?" subtitle={on ? `Only ${on.ref} changes. The standard rates stay as they are.` : 'The standard rates change for every booking that has no rate of its own.'}
        footer={<><Button variant="secondary" onClick={() => setAsk(false)}>No, go back</Button><Button data-testid="reefer-sure" onClick={save}>Yes, save</Button></>}>
        <ul className="divide-y divide-border">{diff.map((d) => <li key={d.name + d.now} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-2 text-[13px]"><span className="text-text">{d.name}</span><span><s className="text-muted">{d.was}</s> <b className="ml-2 text-heading">{d.now}</b></span></li>)}
          {notesNew && <li className="py-2 text-[13px] text-text">The remarks were changed.</li>}</ul>
      </Modal>
    </Card>
  )
}
