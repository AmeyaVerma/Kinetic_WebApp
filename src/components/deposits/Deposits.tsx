import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowUpRight, ShieldCheck } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { openInTab } from '../../lib/openFile'
import { uploadProblem } from '../../lib/uploadRules'
import { useUrlParam } from '../../lib/useUrlState'
import { bookingHref, canUse, daysSince, daysWord, DEP_VIEWS, heldSum, isDue, isHeld, stateOf, viewOf, type Deposit, type DepView } from '../../lib/deposits'
import { useAuthStore } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { amountIn, inputCls, todayIst, useIsAdmin } from '../finance/shared'
import { FinTable, RuleNote, type FinCol } from '../finance/section/ui'
import { askText } from '../ui/askText'
import { Button } from '../ui/Button'
import { fmtDay } from '../ui/format'
import { Modal } from '../ui/Modal'
import { toastError, toastOk } from '../ui/Toast'

const MODES = ['Bank transfer', 'Cheque', 'UPI', 'Cash', 'Other']
const TONE = { ok: 'text-success', warn: 'text-warning', off: 'text-text-muted' } as const
const lab = 'block text-[12px] font-medium text-text-2'
const link = 'font-medium text-link hover:underline'
const rs = (n: number) => amountIn('INR', Number(n))

/** undefined while loading, null when it is not for this person (or 4073 is not run) */
export function useDeposits(on: { party?: string; ff?: string; booking?: string } = {}, enabled = true) {
  const [rows, setRows] = useState<Deposit[] | null | undefined>(undefined)
  const [n, setN] = useState(0)
  const { party = null, ff = null, booking = null } = on
  useEffect(() => {
    if (!enabled) return
    let live = true
    void Promise.resolve(supabase.rpc('security_deposits_list', { p_party: party, p_ff: ff, p_booking: booking })).then(({ data, error }) => { if (live) setRows(error ? null : (data as Deposit[] | null)) }, () => { if (live) setRows(null) })
    return () => { live = false }
  }, [party, ff, booking, enabled, n])
  return { rows, again: useCallback(() => setN((x) => x + 1), []) }
}
/** The rights of 4073 (the database checks them again): record and use; give back. */
export function useDepositRights() {
  const { can } = useAccess(), admin = useIsAdmin()
  const add = admin || can('acc.receipts.use')
  return { add, back: add || can('acc.payables.pay.use') }
}

export interface DepBooking { ff_id: string | null; booking_id: string | null; booking: string; direction: string | null; party_id: string | null; party: string | null }

/** Bookings by number, BL or customer; with a customer and nothing typed, that customer's. */
export function BookingSearch({ party, onPick }: { party?: string; onPick: (b: DepBooking) => void }) {
  const [q, setQ] = useState(''), [hits, setHits] = useState<DepBooking[] | null>(null)
  useEffect(() => {
    if (!party && q.trim().length < 3) { setHits(null); return }
    let live = true
    const t = window.setTimeout(() => { void supabase.rpc('security_deposit_bookings', { p_q: q, p_party: party ?? null }).then(({ data }) => { if (live) setHits((data as DepBooking[] | null) ?? []) }) }, q ? 250 : 0)
    return () => { live = false; window.clearTimeout(t) }
  }, [q, party])
  return (
    <div>
      <input type="search" className={`${inputCls} w-full`} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the booking" placeholder="Booking no., BL no. or customer" data-testid="deposit-booking-search" />
      {hits && (hits.length ? (
        <ul className="mt-2 max-h-56 divide-y divide-border overflow-y-auto rounded-btn border border-border">
          {hits.map((b) => <li key={b.ff_id ?? b.booking_id}><button type="button" onClick={() => onPick(b)} className="flex w-full items-baseline justify-between gap-3 px-3 py-2 text-left hover:bg-surface-head">
            <span className="font-semibold text-text">{b.booking}</span><span className="truncate text-[12px] text-text-muted">{[b.party, b.direction].filter(Boolean).join(' · ')}</span></button></li>)}
        </ul>
      ) : <p className="mt-2 text-[12px] text-text-muted">No booking found.</p>)}
    </div>
  )
}

/** The customer of the deposit: the booking's own, or another one picked by name. */
export function DepositParty({ value, name, onPick }: { value: string | null; name: string | null; onPick: (id: string, name: string) => void }) {
  const parties = useDataStore((s) => s.parties), fetchParties = useDataStore((s) => s.fetchParties)
  const [edit, setEdit] = useState(!value), [q, setQ] = useState('')
  useEffect(() => { if (edit && !parties.length) void fetchParties() }, [edit, parties.length, fetchParties])
  const hits = q.trim().length < 2 ? [] : parties.filter((p) => `${p.displayName} ${p.legalName} ${p.code}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8)
  if (!edit) return <p className="flex flex-wrap items-baseline gap-x-3 text-[13px]"><b className="text-text">{name}</b><button type="button" className={`text-[12px] ${link}`} onClick={() => setEdit(true)}>Another customer paid it</button></p>
  return (
    <div>
      <input type="search" className={`${inputCls} w-full`} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Customer who paid the deposit" placeholder="Customer who paid it" />
      {hits.length > 0 && <ul className="mt-2 divide-y divide-border rounded-btn border border-border">{hits.map((p) => <li key={p.id}><button type="button" className="w-full px-3 py-2 text-left text-[13px] hover:bg-surface-head" onClick={() => { onPick(p.id, p.displayName || p.legalName); setEdit(false); setQ('') }}>{p.displayName || p.legalName}</button></li>)}</ul>}
    </div>
  )
}

async function putAdvice(file: File): Promise<{ path?: string; error?: string }> {
  const bad = uploadProblem(file)
  if (bad) return { error: bad }
  const path = `${useAuthStore.getState().activeCompanyId}/receipts/deposits/${Date.now()}-${file.name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80)}`
  const { error } = await supabase.storage.from('ff-doc-files').upload(path, file, { upsert: false })
  return error ? { error: error.message } : { path }
}
const openAdvice = async (path: string) => { if (!(await openInTab(async () => (await supabase.storage.from('ff-doc-files').createSignedUrl(path, 300)).data?.signedUrl ?? null))) toastError('The payment advice could not be opened.') }

function MoneyFields({ f, up, out, file, setFile }: { f: Money; up: (p: Partial<Money>) => void; out?: boolean; file: File | null; setFile: (f: File | null) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className={lab}>{out ? 'Amount given back (₹)' : 'Amount received (₹)'}<input inputMode="decimal" className={`${inputCls} mt-1 w-full font-mono`} value={f.amount} onChange={(e) => up({ amount: e.target.value.replace(/[^0-9.]/g, '') })} data-testid="deposit-amount" /></label>
      <label className={lab}>{out ? 'Given back on' : 'Received on'}<input type="date" max={todayIst()} className={`${inputCls} mt-1 w-full`} value={f.on} onChange={(e) => up({ on: e.target.value })} /></label>
      <label className={lab}>How<select className={`${inputCls} mt-1 w-full`} value={f.mode} onChange={(e) => up({ mode: e.target.value })}>{MODES.map((m) => <option key={m}>{m}</option>)}</select></label>
      <label className={lab}>{f.mode === 'Cash' ? 'Receipt number' : 'UTR or cheque number'}<input className={`${inputCls} mt-1 w-full font-mono`} maxLength={80} value={f.ref} onChange={(e) => up({ ref: e.target.value.toUpperCase() })} data-testid="deposit-utr" /></label>
      <label className={`${lab} sm:col-span-2`}>Payment advice{out ? ' (optional)' : ''}<input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="mt-1 block w-full rounded-btn border border-dashed border-border p-2.5 text-xs" />{file && <span className="mt-1 block text-success">{file.name}</span>}</label>
      <label className={`${lab} sm:col-span-2`}>Note (optional)<input className={`${inputCls} mt-1 w-full`} maxLength={300} value={f.note} onChange={(e) => up({ note: e.target.value })} /></label>
    </div>
  )
}
interface Money { amount: string; on: string; mode: string; ref: string; note: string }
const blank = (amount = ''): Money => ({ amount, on: todayIst(), mode: 'Bank transfer', ref: '', note: '' })

/** A deposit typed from the payment advice. From the bank feed it is recorded on the bank line itself (Finance, Bank). */
export function DepositForm({ booking, party, onClose, onDone }: { booking?: DepBooking; party?: { id: string; name: string }; onClose: () => void; onDone: () => void }) {
  const [b, setB] = useState<DepBooking | null>(booking ?? null)
  const [who, setWho] = useState<{ id: string | null; name: string | null }>({ id: party?.id ?? booking?.party_id ?? null, name: party?.name ?? booking?.party ?? null })
  const [f, setF] = useState(blank()), [file, setFile] = useState<File | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const save = async () => {
    const need = [b ? '' : 'the booking', who.id ? '' : 'the customer', Number(f.amount) > 0 ? '' : 'the amount', f.on ? '' : 'the date', f.ref.trim() ? '' : 'the UTR or cheque number', file ? '' : 'the payment advice'].filter(Boolean)
    if (need.length) { setErr(`Still needed: ${need.join(', ')}.`); return }
    setErr(''); setBusy(true)
    const up = await putAdvice(file!)
    if (up.error) { setBusy(false); setErr(up.error); return }
    const { data, error } = await supabase.rpc('security_deposit_add', { p_ff: b!.ff_id, p_booking: b!.booking_id, p_party: who.id, p_on: f.on, p_amount: Number(f.amount), p_mode: f.mode, p_reference: f.ref, p_txn: null, p_proof_path: up.path, p_proof_name: file!.name, p_note: f.note })
    setBusy(false)
    if (error) { setErr(error.message); return }
    toastOk(`Security deposit ${(data as { no: string }).no} recorded on ${b!.booking}.`); onDone()
  }
  return (
    <Modal open wide onClose={onClose} title="Record a security deposit" subtitle="Kept for this booking. It is not a payment until it is used on an invoice."
      footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={save} data-testid="deposit-save">{busy ? 'Saving…' : 'Save deposit'}</Button></div>}>
      <div className="space-y-4">
        {err && <p role="alert" className="rounded-btn bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] px-3 py-2 text-[12.5px] text-danger">{err}</p>}
        <div><p className={`mb-1 ${lab}`}>Booking</p>{b ? <p className="flex items-baseline gap-3 text-[13px]"><b className="text-text">{b.booking}</b>{!booking && <button type="button" className={`text-[12px] ${link}`} onClick={() => setB(null)}>Change</button>}</p>
          : <BookingSearch party={party?.id} onPick={(x) => { setB(x); if (!party) setWho({ id: x.party_id, name: x.party }) }} />}</div>
        {b && <div><p className={`mb-1 ${lab}`}>Customer</p><DepositParty key={b.booking} value={who.id} name={who.name} onPick={(id, name) => setWho({ id, name })} /></div>}
        <MoneyFields f={f} up={(p) => setF((x) => ({ ...x, ...p }))} file={file} setFile={setFile} />
      </div>
    </Modal>
  )
}

interface OpenInv { id: string; no: string; kind: string; date: string; booking: string | null; own: boolean; currency: string; balance: number; rate: number }

/** One deposit: what became of it, use it on an invoice, give it back, void. */
export function DepositDialog({ d, onClose, onChanged }: { d: Deposit; onClose: () => void; onChanged: () => void }) {
  const may = useDepositRights()
  const [mode, setMode] = useState<'' | 'use' | 'back'>(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const [invs, setInvs] = useState<OpenInv[] | null>(null), [pick, setPick] = useState(''), [amt, setAmt] = useState('')
  const [f, setF] = useState(blank(String(d.left))), [file, setFile] = useState<File | null>(null)
  const choose = (v: OpenInv | undefined) => { setPick(v?.id ?? ''); setAmt(v ? String(canUse(d.left, v)) : '') }
  useEffect(() => {
    if (mode !== 'use') return
    let live = true
    void supabase.rpc('security_deposit_invoices', { p_deposit: d.id }).then(({ data, error }) => { if (!live) return; if (error) { setErr(error.message); return } const l = (data as OpenInv[] | null) ?? []; setInvs(l); choose(l[0]) })
    return () => { live = false }
  }, [mode, d.id, d.left]) // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (fn: string, args: Record<string, unknown>, said: string) => {
    setErr(''); setBusy(true)
    const { error } = await supabase.rpc(fn, args)
    setBusy(false)
    if (error) { setErr(error.message); return }
    toastOk(said); setMode(''); onChanged()
  }
  const inv = invs?.find((x) => x.id === pick)
  const use = () => (inv ? run('security_deposit_apply', { p_deposit: d.id, p_invoice: inv.id, p_amount: Number(amt) }, `${amountIn(inv.currency, Number(amt))} of ${d.no} used on ${inv.no}.`) : setErr('Pick the invoice.'))
  const back = async () => {
    if (!(Number(f.amount) > 0) || !f.on || !f.ref.trim()) { setErr('Still needed: the amount, the date and the UTR or cheque number.'); return }
    const up = file ? await putAdvice(file) : {}
    if (up.error) { setErr(up.error); return }
    await run('security_deposit_return', { p_deposit: d.id, p_on: f.on, p_amount: Number(f.amount), p_mode: f.mode, p_reference: f.ref, p_txn: null, p_proof_path: up.path ?? null, p_proof_name: file?.name ?? null, p_note: f.note }, `${rs(Number(f.amount))} of ${d.no} given back.`)
  }
  const undo = async (move: string | null, what: string) => {
    const why = await askText(`Void ${what}`, { label: 'Reason', okLabel: 'Void' })
    if (why?.trim()) await run('security_deposit_void', { p_deposit: d.id, p_move: move, p_reason: why.trim() }, `${what} voided.`)
  }
  const s = stateOf(d), untouched = Number(d.left) >= Number(d.amount) - 0.005
  return (
    <Modal open wide onClose={onClose} title={`Security deposit ${d.no}`} subtitle={`${d.party} · ${d.booking}`}
      footer={mode ? <div className="flex gap-2"><Button variant="secondary" onClick={() => { setMode(''); setErr('') }}>Back</Button><Button disabled={busy || (mode === 'use' && !inv)} onClick={() => (mode === 'use' ? use() : back())} data-testid="deposit-go">{busy ? 'Saving…' : mode === 'use' ? 'Use on this invoice' : 'Save, given back'}</Button></div>
        : isHeld(d) ? <div className="flex flex-wrap gap-2">{may.add && <Button onClick={() => setMode('use')} data-testid="deposit-use">Use on an invoice</Button>}{may.back && <Button variant="secondary" onClick={() => setMode('back')} data-testid="deposit-back">Give back</Button>}</div> : undefined}>
      <div className="space-y-4 text-[13px]">
        {err && <p role="alert" className="rounded-btn bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] px-3 py-2 text-[12.5px] text-danger">{err}</p>}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {([['Received', rs(d.amount), fmtDay(d.on)], ['With us now', rs(d.left), s.text], ['Last empty back', d.empty_on ? fmtDay(d.empty_on) : 'Not yet', d.empty_on ? daysWord(daysSince(d.empty_on, todayIst())) : ''], [d.bank ? 'Bank line' : d.mode, d.reference, d.by ? `by ${d.by}` : '']] as const).map(([k, v, sub]) => (
            <div key={k} className="min-w-0 rounded-btn border border-border px-3 py-2"><p className="text-[11.5px] text-text-muted">{k}</p><p className="break-words font-semibold tabular-nums text-text">{v}</p><p className="text-[11.5px] text-text-muted">{sub}</p></div>))}
        </div>
        {(d.note || d.proof || d.voided_at) && <p className="text-[12.5px] text-text-2">{d.voided_at && <b className="text-danger">Voided: {d.void_reason}. </b>}{d.note} {d.proof && <button type="button" className={link} onClick={() => void openAdvice(d.proof!)}>Payment advice</button>}</p>}
        {!mode && (d.moves.length > 0 ? <ul className="divide-y divide-border rounded-btn border border-border">
          {d.moves.map((m) => <li key={m.id} className={`flex flex-wrap items-baseline justify-between gap-x-3 px-3 py-2 ${m.off ? 'text-text-muted line-through' : ''}`}>
            <span>{m.kind === 'invoice' ? `Used on ${m.reference ?? 'an invoice'}` : `Given back, ${m.mode} ${m.reference}`} <span className="text-[12px] text-text-muted">· {fmtDay(m.on)}{m.by ? ` · ${m.by}` : ''}</span></span>
            <span className="flex items-baseline gap-3 tabular-nums"><b>{rs(m.amount)}</b>{!m.off && may.add && <button type="button" className="text-[12px] text-danger hover:underline" onClick={() => void undo(m.id, m.kind === 'invoice' ? 'the use on the invoice' : 'the return')}>Void</button>}</span></li>)}
        </ul> : !d.voided_at && <p className="text-text-muted">Not used and not given back yet.</p>)}
        {!mode && may.add && !d.voided_at && untouched && <button type="button" className="text-[12px] text-danger hover:underline" onClick={() => void undo(null, d.no)}>Recorded by mistake? Void it</button>}
        {mode === 'use' && (invs === null ? <p className="text-text-muted">Reading the open invoices…</p> : !invs.length ? <p className="text-text-muted">This customer has no open invoice.</p> : <>
          <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-btn border border-border">{invs.map((v) => <li key={v.id}><label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-surface-head">
            <input type="radio" name="deposit-invoice" className="accent-acc" checked={pick === v.id} onChange={() => choose(v)} /><span className="min-w-0 flex-1"><b className="text-text">{v.no}</b> <span className="text-[12px] text-text-muted">{v.kind} · {v.booking ?? 'no booking'}{v.own ? ' · this booking' : ''} · {fmtDay(v.date)}</span></span><span className="tabular-nums">{amountIn(v.currency, Number(v.balance))} open</span></label></li>)}</ul>
          <label className={lab}>Amount to use{inv ? ` (${inv.currency})` : ''}<input inputMode="decimal" className={`${inputCls} mt-1 w-44 font-mono`} value={amt} onChange={(e) => setAmt(e.target.value.replace(/[^0-9.]/g, ''))} /></label>
          <RuleNote>This records a payment on the invoice, with the deposit as its proof.</RuleNote></>)}
        {mode === 'back' && <><MoneyFields out f={f} up={(p) => setF((x) => ({ ...x, ...p }))} file={file} setFile={setFile} /><RuleNote>This records money already sent. It sends nothing.</RuleNote></>}
      </div>
    </Modal>
  )
}

function Row({ d, onOpen, showParty, showBooking }: { d: Deposit; onOpen: () => void; showParty?: boolean; showBooking?: boolean }) {
  const s = stateOf(d)
  return (
    <li><button type="button" onClick={onOpen} data-testid="deposit-row" className="flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5 text-left hover:bg-surface-head">
      <span className="min-w-0"><b className={d.voided_at ? 'text-text-muted line-through' : 'text-text'}>{d.no}</b>{showBooking && <span className="ml-2 text-text">{d.booking}</span>}{showParty && <span className="ml-2 text-text-2">{d.party}</span>}
        <span className="block text-[12px] text-text-muted">Received {fmtDay(d.on)} · {d.reference}{d.empty_on ? ` · empties back ${fmtDay(d.empty_on)}` : ''}</span></span>
      <span className="text-right tabular-nums"><b className="text-text">{rs(d.left)}</b><span className="text-[12px] text-text-muted"> of {rs(d.amount)}</span><span className={`block text-[12px] font-medium ${TONE[s.tone]}`}>{s.text}</span></span>
    </button></li>
  )
}

/** The deposits of one customer (profile) or one booking (Invoicing). */
export function DepositsBox({ party, booking, needed }: { party?: { id: string; name: string }; booking?: DepBooking; /** Kinetic import: no DO without it */ needed?: boolean }) {
  const { rows, again } = useDeposits({ party: party?.id, ff: booking?.ff_id ?? undefined, booking: booking?.booking_id ?? undefined })
  const may = useDepositRights()
  const [open, setOpen] = useState(''), [adding, setAdding] = useState(false)
  if (!rows) return null
  const cur = rows.find((d) => d.id === open), held = heldSum(rows)
  return (
    <section className="rounded-card border border-border bg-surface text-[13px]" data-testid="deposits-box">
      <header className={`flex flex-wrap items-center justify-between gap-2 px-4 py-3 ${rows.length ? 'border-b border-border' : ''}`}>
        <div><h3 className="text-[14px] font-semibold text-text">Security deposit</h3>
          <p className={`text-[12px] ${needed && !held && !rows.some((d) => d.do_out) ? 'text-warning' : 'text-text-muted'}`}>{held ? `${rs(held)} with us` : needed && !rows.some((d) => d.do_out) ? 'Not received yet. The DO waits for it.' : rows.length ? 'Nothing with us now' : 'None received'}</p></div>
        {may.add && <Button size="sm" variant="secondary" onClick={() => setAdding(true)} data-testid="deposit-add">Record deposit</Button>}
      </header>
      {rows.length > 0 && <ul className="divide-y divide-border">{rows.map((d) => <Row key={d.id} d={d} showBooking={!!party} showParty={!!booking} onOpen={() => setOpen(d.id)} />)}</ul>}
      {cur && <DepositDialog d={cur} onClose={() => setOpen('')} onChanged={again} />}
      {adding && <DepositForm booking={booking} party={party} onClose={() => setAdding(false)} onDone={() => { setAdding(false); again() }} />}
    </section>
  )
}

/** Finance: what is with us, and first of all what is still with us after the empty return. */
export function DepositsCard() {
  const nav = useNavigate(), { rows, again } = useDeposits(), may = useDepositRights()
  const [view, setView] = useUrlParam<'' | DepView>('dep', '', (v) => DEP_VIEWS.some((x) => x.key === v))
  const [open, setOpen] = useState(''), [adding, setAdding] = useState(false)
  const list = useMemo(() => (rows && view ? viewOf(rows, view) : []), [rows, view])
  if (rows === null) return null
  const held = rows?.filter(isHeld) ?? [], due = rows?.filter(isDue) ?? [], today = todayIst(), cur = rows?.find((d) => d.id === open)
  const cols: FinCol<Deposit>[] = [
    { key: 'no', label: 'Deposit', value: (d) => d.no },
    { key: 'party', label: 'Customer', value: (d) => d.party },
    { key: 'booking', label: 'Booking', value: (d) => d.booking, own: true, render: (d) => <Link className={link} to={bookingHref(d)} onClick={(e) => e.stopPropagation()}>{d.booking}</Link> },
    { key: 'on', label: 'Received', value: (d) => d.on, render: (d) => fmtDay(d.on) },
    { key: 'amount', label: 'Amount', num: true, value: (d) => Number(d.amount), render: (d) => rs(d.amount) },
    { key: 'left', label: 'With us', num: true, value: (d) => Number(d.left), render: (d) => <b>{rs(d.left)}</b> },
    { key: 'empty', label: 'Empties back', value: (d) => d.empty_on ?? '', render: (d) => (d.empty_on ? `${fmtDay(d.empty_on)}, ${daysWord(daysSince(d.empty_on, today))}` : 'Not yet') },
    { key: 'ref', label: 'UTR', value: (d) => d.reference },
    { key: 'state', label: 'Status', value: (d) => stateOf(d).text, render: (d) => <span className={TONE[stateOf(d).tone]}>{stateOf(d).text}</span> },
  ]
  const pill = (on: boolean) => `rounded-full border px-3 py-1 text-[12px] font-medium ${on ? 'border-accent bg-accent text-accent-ink' : 'border-border text-text-2 hover:text-text'}`
  return (
    <>
      <button type="button" onClick={() => setView(due.length ? 'after' : 'with')} data-testid="deposits-card" style={{ borderColor: `color-mix(in srgb, ${due.length ? 'var(--warning)' : 'var(--border)'} 55%, transparent)` }}
        className="group flex w-full items-center gap-3 rounded-[14px] border bg-surface px-5 py-4 text-left transition-colors hover:bg-surface-head focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
        <span style={{ color: due.length ? 'var(--warning)' : 'var(--success)' }}><ShieldCheck size={16} /></span>
        <span className="min-w-0 flex-1"><span className="block text-[14px] font-semibold text-text">Security deposits with us</span>
          <span className="block text-[12px] text-text-muted">{!rows ? 'Reading…' : due.length ? `${due.length} still with us after the empties came back, ${rs(heldSum(due))}` : held.length ? `${held.length} deposit${held.length === 1 ? '' : 's'}, none past its empty return` : 'None with us'}</span></span>
        {held.length > 0 && <span className="flex items-center gap-2 text-[22px] font-bold tabular-nums text-text">{amountIn('INR', heldSum(held), 0)}<ArrowUpRight size={15} className="text-text-muted transition group-hover:text-accent" /></span>}
      </button>
      <Modal wide open={!!view} onClose={() => setView('')} title="Security deposits" subtitle="Money customers left with us for a booking. Not counted as a payment until it is used on an invoice.">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Which ones">
            {DEP_VIEWS.map((v) => <button key={v.key} type="button" aria-pressed={view === v.key} onClick={() => setView(v.key)} className={pill(view === v.key)}>{v.label} {rows ? viewOf(rows, v.key).length : ''}</button>)}
            {may.add && <Button size="sm" className="sm:ml-auto" onClick={() => setAdding(true)}>Record deposit</Button>}
          </div>
          <FinTable key={view} title={DEP_VIEWS.find((v) => v.key === view)?.label ?? 'Security deposits'} rows={list} cols={cols} initialSort={view === 'after' ? { col: 'empty', desc: false } : { col: 'on', desc: true }} empty={view === 'after' ? 'No deposit is waiting after an empty return.' : 'None yet.'} onRow={(d) => setOpen(d.id)} />
          <RuleNote>Press a line to use the deposit on an invoice or give it back. When the money is in the bank feed, <button type="button" className={link} onClick={() => nav('/finance/bank')}>record it on the bank line</button> instead.</RuleNote>
        </div>
      </Modal>
      {cur && <DepositDialog d={cur} onClose={() => setOpen('')} onChanged={again} />}
      {adding && <DepositForm onClose={() => setAdding(false)} onDone={() => { setAdding(false); again() }} />}
    </>
  )
}

/** A line of the bank feed: money in becomes a deposit of a booking, money out gives one back. */
export function DepositFromBank({ txn, isIn, left, onDone, onError }: { txn: string; isIn: boolean; left: number; onDone: (said: string) => void; onError: (t: string) => void }) {
  const { rows } = useDeposits({}, !isIn)
  const [b, setB] = useState<DepBooking | null>(null), [who, setWho] = useState<{ id: string | null; name: string | null }>({ id: null, name: null }), [dep, setDep] = useState<Deposit | null>(null)
  const [amt, setAmt] = useState(''), [note, setNote] = useState(''), [q, setQ] = useState(''), [busy, setBusy] = useState(false)
  const go = async () => {
    if (!(Number(amt) > 0)) { onError('Enter an amount above zero.'); return }
    if (isIn && !who.id) { onError('Pick the customer who paid the deposit.'); return }
    setBusy(true)
    const { data, error } = isIn
      ? await supabase.rpc('security_deposit_add', { p_ff: b!.ff_id, p_booking: b!.booking_id, p_party: who.id, p_on: null, p_amount: Number(amt), p_mode: null, p_reference: null, p_txn: txn, p_proof_path: null, p_proof_name: null, p_note: note })
      : await supabase.rpc('security_deposit_return', { p_deposit: dep!.id, p_on: null, p_amount: Number(amt), p_mode: null, p_reference: null, p_txn: txn, p_proof_path: null, p_proof_name: null, p_note: note })
    setBusy(false)
    if (error) { onError(error.message); return }
    onDone(isIn ? `${rs(Number(amt))} kept as security deposit ${(data as { no: string }).no} for ${b!.booking}.` : `${rs(Number(amt))} of ${dep!.no} given back.`)
  }
  const chosen = isIn ? b : dep
  if (!chosen) {
    if (isIn) return <BookingSearch onPick={(x) => { setB(x); setWho({ id: x.party_id, name: x.party }); setAmt(String(left)) }} />
    const hits = (rows ?? []).filter((d) => isHeld(d) && `${d.no} ${d.party} ${d.booking} ${d.reference}`.toLowerCase().includes(q.trim().toLowerCase()))
    return (
      <div>
        <input type="search" className={`${inputCls} w-full`} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the deposit" placeholder="Deposit no., customer or booking" />
        {hits.length ? <ul className="mt-2 max-h-64 divide-y divide-border overflow-y-auto rounded-btn border border-border">{hits.map((d) => <Row key={d.id} d={d} showParty showBooking onOpen={() => { setDep(d); setAmt(String(Math.min(left, Number(d.left)))) }} />)}</ul>
          : rows !== undefined && <p className="mt-2 text-[12px] text-text-muted">No deposit is with us{q ? ' for this search' : ''}.</p>}
      </div>
    )
  }
  return (
    <div className="space-y-3 rounded-btn border border-accent px-3 py-3" data-testid="deposit-from-bank">
      <p className="font-semibold text-text">{isIn ? `Security deposit for ${b!.booking}` : `Give back ${dep!.no}, ${dep!.booking}`}</p>
      {isIn ? <DepositParty key={b!.booking} value={who.id} name={who.name} onPick={(id, name) => setWho({ id, name })} /> : <p className="text-[12.5px] text-text-2">{dep!.party} · {rs(dep!.left)} with us</p>}
      <div className="flex flex-wrap items-center gap-2">
        <input inputMode="decimal" aria-label="Amount" className={`${inputCls} w-36 text-right font-mono`} value={amt} onChange={(e) => setAmt(e.target.value.replace(/[^0-9.]/g, ''))} />
        <input aria-label="Note" placeholder="Note (optional)" maxLength={300} className={`${inputCls} min-w-[10rem] flex-1`} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <div className="flex gap-2"><Button size="sm" disabled={busy} onClick={go} data-testid="deposit-bank-save">{busy ? 'Saving…' : isIn ? 'Keep as deposit' : 'Save, given back'}</Button><Button size="sm" variant="ghost" onClick={() => { setB(null); setDep(null) }}>Back</Button></div>
      <p className="text-[11px] text-text-muted">{isIn ? 'Not a payment and not income. It can be used on an invoice later or given back.' : 'The bank line is the proof that it was given back.'}</p>
    </div>
  )
}
