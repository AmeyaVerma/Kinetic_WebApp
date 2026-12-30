import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react'
import { Modal } from '../../ui/Modal'
import { Button } from '../../ui/Button'
import { DateInput } from '../../ui/DateInput'
import { toastError, toastOk } from '../../ui/Toast'
import { useDialogKeys } from '../../ui/useDialogKeys'
import { mayClose } from '../../../lib/leaveGuard'
import { depositTds, officeHistory, removeOffice, saveBill, saveRenewal, uploadBill, type OfficeEvent, type Saved } from '../../../lib/officeApi'
import { dateDoubt, dmy, historyLines, inr2, inrFull, monthWord, readAmount, workOut, type OfficeBill, type OfficeMonth, type OfficeRenewal } from '../../../lib/officeExpenses'

/** The pop-ups of Office expenses. Every box has its label, what is wrong stands under it in words, and the keyboard alone is enough. */
const FILES = '.pdf,.jpg,.jpeg,.png,.docx,.xlsx'
const ts = (iso: string) => `${dmy(new Date(Date.parse(iso) + 5.5 * 3600_000).toISOString())}, ${new Date(Date.parse(iso) + 5.5 * 3600_000).toISOString().slice(11, 16)}`

function Row({ label, hint, err, children }: { label: string; hint?: ReactNode; err?: string; children: (p: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true }) => ReactNode }) {
  const id = useId(), note = `${id}n`
  return <div className="min-w-0"><label htmlFor={id} className="oex-lab">{label}</label>{children({ id, ...(err || hint ? { 'aria-describedby': note } : {}), ...(err ? { 'aria-invalid': true as const } : {}) })}
    {err ? <p id={note} role="alert" className="oex-err">{err}</p> : hint ? <p id={note} className="mt-1 text-[12.5px] oex-mut">{hint}</p> : null}</div>
}
/** A date box that says in words when what was typed is not a date. */
function Day({ label, value, onChange, hint, err }: { label: string; value: string; onChange: (v: string) => void; hint?: ReactNode; err?: string }) {
  const [bad, setBad] = useState(false), box = useRef<HTMLDivElement>(null)
  return <div ref={box} onBlur={() => setTimeout(() => setBad(!!box.current?.querySelector('input[aria-invalid="true"]')), 30)} onInput={() => setBad(false)}>
    <Row label={label} hint={hint} err={bad ? 'Type the date as DD/MM/YYYY, for example 08/12/2026.' : err}>{({ id }) => <DateInput id={id} value={value} onChange={onChange} inputClassName="oex-box" />}</Row></div>
}
const Text = ({ label, value, onChange, hint, err, first, numeric, placeholder }: { label: string; value: string; onChange: (v: string) => void; hint?: ReactNode; err?: string; first?: boolean; numeric?: boolean; placeholder?: string }) =>
  <Row label={label} hint={hint} err={err}>{(p) => <input {...p} type="text" className="oex-box" autoComplete="off" inputMode={numeric ? 'decimal' : undefined} value={value} placeholder={placeholder} data-first={first || undefined} onChange={(e) => onChange(e.target.value)} />}</Row>
const Tick = ({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) => <label className="flex min-h-10 items-center gap-2.5 text-[13.5px] text-text"><input type="checkbox" className="h-[18px] w-[18px]" checked={on} onChange={(e) => onChange(e.target.checked)} />{label}</label>

function FileRow({ now, file, setFile, onView }: { now: { path?: string | null; name?: string | null }; file: File | null; setFile: (f: File | null) => void; onView: (path: string) => void }) {
  return <Row label="Bill file" hint={now.path ? <>On file: <button type="button" className="oex-link" onClick={() => onView(now.path!)}>{now.name || 'View the bill'}</button>{file && '. The new one takes its place.'}</> : 'PDF, picture, Word or Excel, up to 15 MB.'}>
    {(p) => <input {...p} type="file" accept={FILES} className="block w-full text-[13px] text-text file:mr-3 file:min-h-10 file:rounded-btn file:border file:border-border file:bg-surface file:px-3 file:text-[13px] file:font-semibold file:text-text" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />}</Row>
}

/** Everything that happened to the record. Read only when it is opened. */
function History({ id }: { id: string }) {
  const [l, setL] = useState<OfficeEvent[] | null | undefined>(undefined)
  return <details onToggle={(e) => { if (e.currentTarget.open && l === undefined) void officeHistory(id).then(setL) }}><summary className="oex-sum">Changes</summary>
    {l === undefined ? <p className="pb-2 text-[13px] oex-mut">Reading</p> : l === null ? <p className="pb-2 text-[13px] oex-err">The changes could not be read.</p>
      : <ul className="space-y-2.5 pb-2 text-[13px] text-text">{l.map((h, i) => { const x = historyLines(h.action, h.changes); return <li key={i}><b className="font-semibold">{x.title}</b> <span className="oex-mut">{h.by ? `${h.by}, ` : ''}{ts(h.at)}</span>{x.lines.map((t) => <span key={t} className="block">{t}</span>)}</li> })}</ul>}</details>
}

/** The reason is asked inside the same pop-up. */
function Reason({ title, text, busy, onGo, onBack }: { title: string; text: string; busy: boolean; onGo: (why: string) => void; onBack: () => void }) {
  const [why, setWhy] = useState(''), [err, setErr] = useState(''), box = useRef<HTMLDivElement>(null)
  useEffect(() => box.current?.querySelector('input')?.focus(), [])
  const go = () => (why.trim().length < 3 ? setErr('Type the reason.') : onGo(why.trim()))
  return <div ref={box} className="oex-ask space-y-3" role="group" aria-label={title} onKeyDown={(e) => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); go() } }}>
    <div><b className="font-semibold">{title}</b><p>{text}</p></div>
    <Text label="Reason" value={why} onChange={(v) => { setWhy(v); setErr('') }} err={err} />
    <div className="flex flex-wrap gap-2"><Button size="sm" className="min-h-10" disabled={busy} onClick={go}>{title}</Button><Button size="sm" variant="secondary" className="min-h-10" onClick={onBack}>Back</Button></div>
  </div>
}

/** Shared frame: title, form, the "same bill twice" question, Save and Cancel. */
function Frame({ open, title, subtitle, onClose, children, submit, saveWord = 'Save', form, changed = false, warn, onSure, err, busy, extra }: { open: boolean; title: string; subtitle?: string; onClose: () => void; children: ReactNode; submit: () => void; saveWord?: string; form: RefObject<HTMLFormElement | null>; changed?: boolean; warn: string; onSure: () => void; err: string; busy: boolean; extra?: ReactNode }) {
  const id = useId()
  useDialogKeys(form, open)
  return <Modal open={open} onClose={onClose} changed={changed} title={title} subtitle={subtitle} footer={<><Button variant="secondary" className="min-h-10" onClick={() => { if (mayClose(changed)) onClose() }}>Cancel</Button><Button type="submit" form={id} className="min-h-10" disabled={busy} why="Saving">{busy ? 'Saving' : saveWord}</Button></>}>
    <form id={id} ref={form} noValidate className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); submit() }}>
      {children}
      {warn && <div role="alert" className="oex-ask"><p>{warn}</p><button type="button" className="oex-link mt-1" onClick={onSure}>Yes, save it too</button></div>}
      {err && <p role="alert" className="oex-err">{err}</p>}
      {extra}
    </form>
  </Modal>
}
/** a date box still holding something that is not a date */
const badDate = (f: RefObject<HTMLFormElement | null>) => { const el = f.current?.querySelector<HTMLElement>('input[inputmode="numeric"][aria-invalid="true"]'); el?.focus(); return !!el }
const txt = (v: number | null | undefined) => (v === null || v === undefined || Number(v) === 0 ? '' : String(Number(v)))

export function BillDialog({ open, bill, ym, today, onClose, onDone, onView }: { open: boolean; bill: OfficeBill | null; ym: string; today: string; onClose: () => void; onDone: () => Promise<void>; onView: (path: string) => void }) {
  const fresh = !bill?.id, form = useRef<HTMLFormElement>(null), asIs = useRef('')
  const blank = { name: '', bill_date: '', due_date: '', paid_on: '', base: '', gst: '', tds: '', claim: true, amount: '', note: '', repeat: true }
  const [v, setV] = useState(blank), [own, setOwn] = useState(false), [file, setFile] = useState<File | null>(null), [errs, setErrs] = useState<Record<string, string>>({}), [err, setErr] = useState(''), [warn, setWarn] = useState(''), [busy, setBusy] = useState(false), [gone, setGone] = useState<'bill' | 'skip' | 'stop' | null>(null)
  useEffect(() => {
    if (!open) return
    const start = bill ? { name: bill.name, bill_date: bill.bill_date ?? '', due_date: bill.due_date ?? '', paid_on: bill.paid_on ?? '', base: txt(bill.base), gst: txt(bill.gst_pct), tds: txt(bill.tds_pct), claim: bill.gst_claimable ?? true, amount: bill.id ? String(Number(bill.amount)) : '', note: bill.note ?? '', repeat: bill.monthly } : blank
    asIs.current = JSON.stringify(start); setV(start)
    const w = bill?.id ? workOut({ base: bill.base ?? null, gst: bill.gst_pct ?? null, tds: bill.tds_pct ?? null, amount: null }) : null
    setOwn(!!bill?.id && w?.pay !== Number(bill.amount)); setFile(null); setErrs({}); setErr(''); setWarn(''); setBusy(false); setGone(null)
  }, [open, bill]) // eslint-disable-line react-hooks/exhaustive-deps
  const changed = open && !!asIs.current && !busy && (!!file || JSON.stringify(v) !== asIs.current)
  const set = (k: keyof typeof v) => (x: string | boolean) => { setV((o) => ({ ...o, [k]: x })); setErrs((o) => ({ ...o, [k]: '' })); setWarn(''); setErr('') }
  const n = { base: readAmount(v.base), gst: readAmount(v.gst), tds: readAmount(v.tds), amount: readAmount(v.amount) }, ok = (x: number | null) => (Number.isNaN(x) ? null : x)
  // the paid amount follows the amount before GST until the person types it
  const w = workOut({ base: ok(n.base), gst: ok(n.gst), tds: ok(n.tds), amount: own ? ok(n.amount) : null }), paid = own ? v.amount : w.pay === null ? '' : String(w.pay)
  const off = own && ok(n.base) !== null && ok(n.amount) !== null && w.pay !== null && Math.abs(w.pay - n.amount!) > 1
  const doubt = dateDoubt({ bill_date: v.bill_date, due_date: v.due_date, paid_on: v.paid_on }, today)

  const submit = async (sure = false) => {
    const e: Record<string, string> = {}, num = (k: 'base' | 'gst' | 'tds' | 'amount', max?: number) => { if (Number.isNaN(n[k])) e[k] = 'Type a number.'; else if (max && (n[k] ?? 0) > max) e[k] = `Not more than ${max}%.` }
    if (v.name.trim().length < 2) e.name = 'Type what the expense is, for example Office rent.'
    num('base'); num('gst', 40); num('tds', 30); if (own) num('amount')
    if (!e.amount && !e.base && !(own ? n.amount : w.pay)) e.amount = 'Type the amount paid.'
    setErrs(e)
    if (Object.values(e).some(Boolean)) { requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()); return }
    if (badDate(form)) return
    setBusy(true); setErr(''); setWarn('')
    const r: Saved = await saveBill({ id: bill?.id ?? null, item_id: bill?.item_id ?? null, month: `${ym}-01`, name: v.name, repeat: v.repeat, bill_date: v.bill_date || null, due_date: v.due_date || null, paid_on: v.paid_on || null, base: n.base, gst_pct: n.gst, tds_pct: n.tds, gst_claimable: v.claim, amount: own ? n.amount : null, note: v.note || null, was: bill?.updated_at ?? null, sure })
    if (!r.id) { setBusy(false); if (r.warn) setWarn(r.warn); else setErr(r.error ?? 'It was not saved. Try again.'); return }
    const bad = file ? await uploadBill('bill', r.id, file) : null
    setBusy(false); await onDone(); onClose(); if (bad) toastError(`Saved, but the file did not go up: ${bad}`); else toastOk(`${v.name.trim()} saved`)
  }
  const remove = async (kind: 'bill' | 'skip' | 'stop', why: string) => {
    setBusy(true); const bad = await removeOffice(kind, kind === 'bill' ? bill!.id! : bill!.item_id!, why, ym); setBusy(false)
    if (bad) { setErr(bad); setGone(null); return }
    await onDone(); onClose(); toastOk(kind === 'stop' ? `${bill!.name} will not come back` : `${bill!.name} removed`)
  }
  return <Frame open={open} form={form} onClose={onClose} changed={changed} title={bill ? bill.name : 'Add expense'} subtitle={monthWord(ym)} submit={() => void submit()} warn={warn} onSure={() => void submit(true)} err={err} busy={busy} extra={bill && <div className="border-t border-border pt-1">
    {bill.id && <History id={bill.id} />}
    {gone ? <Reason busy={busy} onBack={() => setGone(null)} onGo={(why) => void remove(gone, why)} title={gone === 'bill' ? 'Remove this bill' : gone === 'skip' ? 'No bill this month' : 'Stop it coming back'} text={gone === 'stop' ? 'It stays in the months already typed and does not come back after them.' : 'It leaves the list and the totals. It can be brought back.'} />
      : <div className="flex flex-wrap gap-x-5">{bill.id ? <button type="button" className="oex-link min-h-10" onClick={() => setGone('bill')}>Remove this bill</button> : <button type="button" className="oex-link min-h-10" onClick={() => setGone('skip')}>No bill this month</button>}{bill.monthly && <button type="button" className="oex-link min-h-10" onClick={() => setGone('stop')}>Stop it coming back</button>}</div>}
  </div>}>
    <Text label="Expense" value={v.name} onChange={set('name')} err={errs.name} first={!bill} placeholder="Office rent" />
    <div className="grid gap-4 sm:grid-cols-3"><Day label="Bill date" value={v.bill_date} onChange={set('bill_date')} /><Day label="Due date" value={v.due_date} onChange={set('due_date')} /><Day label="Payment date" value={v.paid_on} onChange={set('paid_on')} hint="Empty if not paid" /></div>
    {/* the line keeps its place: when it appeared, Save moved away under the mouse and the first press was lost */}
    <p role="status" className={`oex-ask ${doubt ? '' : 'invisible'}`}>{doubt ? `${doubt}. Check the dates; it can still be saved.` : '\u00a0'}</p>
    <Text label={v.paid_on ? 'Amount paid (₹)' : 'Amount to pay (₹)'} numeric first={fresh && !!bill} value={paid} onChange={(x) => { setOwn(x.trim() !== ''); set('amount')(x) }} err={errs.amount}
      hint={off ? <span className="oex-err">GST and TDS make it {inrFull(w.pay!)}. Your amount will be kept.</span> : w.base !== null && (n.gst || n.tds) ? `${inr2(w.base)} + GST ${inr2(w.gst)} - TDS ${inr2(w.tds)}` : 'This alone is enough. GST and TDS are below.'} />
    <details open={!!(bill?.gst_pct || bill?.tds_pct || bill?.base) || undefined}><summary className="oex-sum">GST and TDS</summary>
      <div className="grid gap-4 pb-1 pt-1 sm:grid-cols-3"><Text label="Before GST (₹)" numeric value={v.base} onChange={(x) => { set('base')(x); if (ok(readAmount(x)) !== null) setOwn(false) }} err={errs.base} /><Text label="GST %" numeric value={v.gst} onChange={set('gst')} err={errs.gst} placeholder="18" /><Text label="TDS %" numeric value={v.tds} onChange={set('tds')} err={errs.tds} placeholder="10" /></div>
      {!!n.gst && <Tick label="We claim this GST back" on={v.claim} onChange={set('claim')} />}
      <p className="text-[12.5px] oex-mut">TDS is worked out on the amount before GST and is to be deposited by the 7th of the next month (30 April for March).</p></details>
    <FileRow now={{ path: bill?.file_path, name: bill?.file_name }} file={file} setFile={setFile} onView={onView} />
    <Text label="Note" value={v.note} onChange={set('note')} />
    {!bill?.monthly && <Tick label="Comes back every month" on={v.repeat} onChange={set('repeat')} />}
  </Frame>
}

export function RenewalDialog({ open, row, renew, today, ym, onClose, onDone, onView }: { open: boolean; row: OfficeRenewal | null; renew: boolean; today: string; ym: string; onClose: () => void; onDone: () => Promise<void>; onView: (path: string) => void }) {
  const form = useRef<HTMLFormElement>(null), asIs = useRef(''), yearOn = (iso: string) => `${Number(iso.slice(0, 4)) + 1}${iso.slice(4)}`
  const [v, setV] = useState({ name: '', last: '', by: '', amount: '', gst: '', claim: true, note: '' }), [file, setFile] = useState<File | null>(null), [errs, setErrs] = useState<Record<string, string>>({}), [err, setErr] = useState(''), [warn, setWarn] = useState(''), [busy, setBusy] = useState(false), [gone, setGone] = useState(false)
  useEffect(() => {
    if (!open) return
    const start = !row ? { name: '', last: '', by: '', amount: '', gst: '', claim: true, note: '' } : { name: row.name, last: renew ? today : row.last_renewed ?? '', by: renew ? yearOn(row.renew_by) : row.renew_by, amount: txt(row.amount), gst: txt(row.gst_pct), claim: row.gst_claimable, note: row.note ?? '' }
    asIs.current = JSON.stringify(start); setV(start)
    setFile(null); setErrs({}); setErr(''); setWarn(''); setBusy(false); setGone(false)
  }, [open, row, renew, today])
  const changed = open && !!asIs.current && !busy && (!!file || JSON.stringify(v) !== asIs.current)
  const set = (k: keyof typeof v) => (x: string | boolean) => { setV((o) => ({ ...o, [k]: x })); setErrs((o) => ({ ...o, [k]: '' })); setWarn(''); setErr('') }
  const amt = readAmount(v.amount), gst = readAmount(v.gst)
  const submit = async (sure = false) => {
    const e: Record<string, string> = {}
    if (v.name.trim().length < 2) e.name = 'Type what is renewed, for example Zoho Books.'
    if (!v.by) e.by = 'Type the date to renew by.'
    if (renew && !v.last) e.last = 'Type the date it was renewed.'
    if (Number.isNaN(amt)) e.amount = 'Type a number.'
    if (Number.isNaN(gst) || (gst ?? 0) > 40) e.gst = 'Type a number up to 40.'
    setErrs(e)
    if (badDate(form)) return
    if (Object.values(e).some(Boolean)) { requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"], [role="alert"]')?.focus()); return }
    setBusy(true); setErr(''); setWarn('')
    const r = await saveRenewal({ id: row?.id ?? null, renew, name: v.name, last_renewed: v.last || null, renew_by: v.by, amount: amt, gst_pct: gst, gst_claimable: v.claim, note: v.note || null, was: row?.updated_at ?? null, sure })
    if (!r.id) { setBusy(false); if (r.warn) setWarn(r.warn); else setErr(r.error ?? 'It was not saved. Try again.'); return }
    const bad = file ? await uploadBill('renewal', r.id, file) : null
    setBusy(false); await onDone(); onClose(); if (bad) toastError(`Saved, but the file did not go up: ${bad}`); else toastOk(renew ? `${v.name.trim()} renewed` : `${v.name.trim()} saved`)
  }
  return <Frame open={open} form={form} onClose={onClose} changed={changed} title={!row ? 'Add renewal' : renew ? `Renewed: ${row.name}` : row.name} subtitle={renew && row ? 'The old record is kept.' : 'Yearly renewal'} submit={() => void submit()} warn={warn} onSure={() => void submit(true)} err={err} busy={busy} extra={row && !renew && <div className="border-t border-border pt-1">
    {row.before.length > 0 && <details><summary className="oex-sum">Earlier renewals ({row.before.length})</summary><ul className="space-y-1.5 pb-2 text-[13px] text-text">{row.before.map((b) => <li key={b.id}>{b.last_renewed ? `Renewed ${dmy(b.last_renewed)}, ` : ''}till {dmy(b.renew_by)}{b.amount ? `, ${inrFull(Number(b.amount))}` : ''} {b.file_path && <button type="button" className="oex-link" onClick={() => onView(b.file_path!)}>View</button>}</li>)}</ul></details>}
    <History id={row.id} />
    {gone ? <Reason title="Remove this renewal" text="It leaves the list and rings no more. It can be brought back." busy={busy} onBack={() => setGone(false)} onGo={(why) => void (async () => { setBusy(true); const bad = await removeOffice('renewal', row.id, why, ym); setBusy(false); if (bad) { setErr(bad); setGone(false); return } await onDone(); onClose(); toastOk(`${row.name} removed`) })()} />
      : <button type="button" className="oex-link min-h-10" onClick={() => setGone(true)}>Remove this renewal</button>}
  </div>}>
    <Text label="Renewal" value={v.name} onChange={set('name')} err={errs.name} first={!row} placeholder="Zoho Books" />
    <div className="grid gap-4 sm:grid-cols-2"><Day label={renew ? 'Renewed on' : 'Last renewed'} value={v.last} onChange={set('last')} err={errs.last} /><Day label={renew ? 'Next renew by' : 'Renew by'} value={v.by} onChange={set('by')} err={errs.by} /></div>
    <div className="grid gap-4 sm:grid-cols-2"><Text label="Amount paid (₹)" numeric first={renew} value={v.amount} onChange={set('amount')} err={errs.amount} hint="Can be typed later" /><Text label="GST % inside it" numeric value={v.gst} onChange={set('gst')} err={errs.gst} placeholder="18" /></div>
    {!!gst && <Tick label="We claim this GST back" on={v.claim} onChange={set('claim')} />}
    <FileRow now={renew ? {} : { path: row?.file_path, name: row?.file_name }} file={file} setFile={setFile} onView={onView} />
    <Text label="Note" value={v.note} onChange={set('note')} />
  </Frame>
}

/** TDS waiting to be deposited, a month at a time. */
export function TdsDialog({ open, d, onClose, onDone }: { open: boolean; d: OfficeMonth; onClose: () => void; onDone: () => Promise<void> }) {
  const box = useRef<HTMLDivElement>(null), [on, setOn] = useState(''), [ref, setRef] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setOn(d.today); setRef(''); setErr('') } }, [open, d.today])
  useDialogKeys(box, open)
  const go = async (month: string, date: string | null) => { setBusy(true); const bad = await depositTds(month, date, ref); setBusy(false); if (bad) { setErr(bad); return } setErr(''); setRef(''); toastOk(date ? `TDS of ${monthWord(month)} deposited` : 'Back in the list'); await onDone() }
  return <Modal open={open} onClose={onClose} title="TDS to deposit" subtitle="By the 7th of the next month, 30 April for March" footer={<Button variant="secondary" className="min-h-10" onClick={onClose}>Close</Button>}>
    <div ref={box} className="space-y-4 text-[13px] text-text">
      {!d.tds.length && <p className="oex-mut">No TDS is waiting.</p>}
      {d.tds.length > 0 && d.can_use && <div className="grid gap-4 sm:grid-cols-2"><Day label="Deposited on" value={on} onChange={setOn} /><Text label="Challan number" value={ref} onChange={setRef} hint="Can be left empty" /></div>}
      {err && <p role="alert" className="oex-err">{err}</p>}
      {d.tds.length > 0 && <ul className="divide-y divide-border">{d.tds.map((t) => <li key={t.month} className="flex flex-wrap items-center justify-between gap-3 py-3"><span><b className="block text-[14px] font-semibold">{monthWord(t.month)}: {inrFull(Number(t.inr))}</b><span className={t.due < d.today ? 'oex-err' : 'oex-mut'}>{t.due < d.today ? 'Late, was due' : 'By'} {dmy(t.due)}. {t.bills.join(', ')}</span></span>
        {d.can_use && <Button size="sm" className="min-h-10" disabled={busy || !on} aria-label={`TDS of ${monthWord(t.month)} deposited`} onClick={() => go(t.month, on)}>Deposited</Button>}</li>)}</ul>}
      {d.tds_done.length > 0 && <details><summary className="oex-sum">Deposited</summary><ul className="divide-y divide-border">{d.tds_done.map((t) => <li key={t.month} className="flex flex-wrap items-center justify-between gap-3 py-2"><span>{monthWord(t.month)}: {inrFull(Number(t.inr))}<span className="block oex-mut">On {dmy(t.on)}{t.ref ? `, challan ${t.ref}` : ''}</span></span>{d.can_use && <button type="button" className="oex-link" disabled={busy} aria-label={`TDS of ${monthWord(t.month)} not deposited after all`} onClick={() => void go(t.month, null)}>Undo</button>}</li>)}</ul></details>}
    </div>
  </Modal>
}
