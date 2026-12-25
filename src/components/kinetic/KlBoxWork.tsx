import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Upload } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { useContainerRights } from '../../lib/containerRights'
import { readGateList, type GateLine, type GateState } from '../../lib/containerDates'
import {
  asGateBoxes, asGateCol, boxSteps, klBookings, klDateProblem, klLeftText, klTone, shownSteps, type BoxStep, type KlBooking, type KlBoxRow, type WorkBox,
} from '../../lib/klBoxes'
import { readKlBoxes } from '../../lib/klBoxesRead'
import type { MnrBox, Tone } from '../../lib/rksMnr'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { Button } from '../ui/Button'
import { DateInput } from '../ui/DateInput'
import { bkDate, todayIst } from '../rks-booking/ui'
import { useBoxesChanged } from './klBoxesChanged'

/**
 * Kinetic NVOCC containers of one booking, worked like the RKS MNR page (Siddharth, 26 Dec): tick containers and set one date on all of them, or paste the
 * gate list, with Undo; the customer's free days with the "checked" mark and the line's own free days beside it; and "Held by Customs" per container. The same
 * panel stands on MNR and on the booking's Container info. The dates are the booking's own (container_activity_marks); the database checks order, future dates and rights.
 */
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
const PILL: Record<Tone, string> = { red: 'bg-chip-hold-bg text-chip-hold-fg', amber: 'bg-chip-customs-bg text-chip-customs-fg', green: 'bg-chip-delivered-bg text-chip-delivered-fg', grey: 'bg-surface-head text-text-2' }
export const KlPill = ({ tone, children }: { tone: Tone; children: ReactNode }) => <span className={`inline-flex min-h-6 items-center whitespace-nowrap rounded-full px-2.5 text-[12px] font-semibold ${PILL[tone]}`}>{children}</span>
const TICK = '!h-6 !w-6 shrink-0 cursor-pointer accent-primary max-md:!h-7 max-md:!w-7'
const LINK = 'min-h-6 text-left text-[13px] font-semibold text-link hover:underline max-md:min-h-10'
/** Who gave the date: our own containers, and these dates decide detention. */
const GIVERS = ['Depot', 'Agent', 'CFS', 'Port or terminal', 'Shipping line', 'Customer', 'CHA', 'Surveyor']

/** The customer's last day, and under it the line's own when the container is on the line's clock. */
function LastDays({ r }: { r: KlBoxRow }) {
  if (r.back) return <KlPill tone="green">Back</KlPill>
  if (!r.start) return <span className="text-text-muted" title="Counted once the start date is in">—</span>
  return (
    <span className="block space-y-1">
      <span className="block">{r.last_day ? <><KlPill tone={klTone(r.left)}>{bkDate(r.last_day)}</KlPill><span className="mt-0.5 block text-[12px] text-text-muted">{klLeftText(r.left)}{r.free_checked ? '' : ', not checked'}</span></> : <KlPill tone="red">Free days not set</KlPill>}</span>
      {r.line_last_day && <span className={`block text-[12px] ${(r.line_left ?? 0) < 0 ? 'font-semibold text-danger' : 'text-text-muted'}`}>Line: {bkDate(r.line_last_day, true)}, {klLeftText(r.line_left).toLowerCase()}</span>}
    </span>
  )
}
const HOLD_TEXT = { open: 'Held by Customs', waiting: 'Customs: waits for an Admin', approved: 'Customs days taken off', refused: 'Customs days refused' } as const

/** Reads one booking's containers. `version` reloads it from outside. */
export function useKlBooking(bookingId: string | undefined) {
  const [rows, setRows] = useState<KlBoxRow[] | null>(null)
  const [error, setError] = useState('')
  const v = useBoxesChanged((s) => s.v)
  const reload = useCallback(async () => {
    if (!bookingId) return
    const r = await readKlBoxes(bookingId)
    if (r.error) setError(r.error); else { setError(''); setRows(r.rows) }
  }, [bookingId])
  useEffect(() => { void reload() }, [reload, v])
  const b = useMemo(() => (rows?.length ? klBookings(rows)[0] : null), [rows])
  return { b, loading: rows === null && !error, error, reload }
}

export function KlBoxWork({ b, extra = [], locked = false, headed = true }: { b: KlBooking; /** containers typed on the booking that are not in its allocated list */ extra?: WorkBox[]; locked?: boolean; headed?: boolean }) {
  const access = useAccess(), rights = useContainerRights(), admin = useIsAdminView()
  const canEdit = rights.dates && (admin || access.can('kb.shipment.use') || access.can('kb.overview.use')) && (!locked || admin) && (!b.head.closed || admin)
  const changed = useBoxesChanged((s) => s.bump)
  const today = todayIst()
  const boxes: WorkBox[] = useMemo(() => [...b.boxes.map((r) => ({ no: r.no as string, size: r.size, d: r.d, row: r })), ...extra.filter((x) => !b.boxes.some((r) => r.no === x.no))], [b, extra])
  const steps = useMemo(() => boxSteps(b.head.direction, b.head.legs), [b])
  const [all, setAll] = useState(false)
  const cols = useMemo(() => shownSteps(b.head.direction, b.head.legs, boxes.map((x) => x.d), all), [b, boxes, all])
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [key, setKey] = useState(b.imp ? 'empty_return' : 'gate_in')
  const step = steps.find((s) => s.key === key) ?? steps[0]
  const [day, setDay] = useState(''), [giver, setGiver] = useState('')
  const [ask, setAsk] = useState(false), [needDay, setNeedDay] = useState(false)
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null)
  const [last, setLast] = useState<{ step: BoxStep; rows: { no: string; d: string | null; old: string | null }[] } | null>(null)
  const [customs, setCustoms] = useState<string | null>(null)
  const picked = boxes.filter((x) => ticked.has(x.no))
  const filled = cols.reduce((n, c) => n + boxes.filter((x) => x.d[c.key]).length, 0)
  const has = picked.filter((x) => x.d[step.key] && x.d[step.key] !== day)
  const n = boxes.length

  const save = async (s: BoxStep, rows: { no: string; d: string | null; old: string | null }[], undoing = false): Promise<boolean> => {
    if (!rows.length) { setMsg({ t: 'Nothing to change: the date is there already.' }); return false }
    const by = new Map(boxes.map((x) => [x.no, x.d]))
    const bad = undoing ? [] : rows.flatMap((r) => { const p = r.d ? klDateProblem(by.get(r.no) ?? {}, steps, s.key, r.d, today) : null; return p ? [`${r.no}: ${p}`] : [] })
    if (bad.length) { setMsg({ t: `Not saved. ${bad.slice(0, 3).join('; ')}${bad.length > 3 ? `; and ${bad.length - 3} more` : ''}.`, bad: true }); return false }
    setBusy(true); setMsg(null); setLast(null)
    const { error } = await supabase.rpc('kl_set_box_dates', { p_booking: b.id, p_key: s.key, p_rows: rows, p_source: giver || null })
    setBusy(false)
    if (error) { setMsg({ t: `Not saved. ${error.message}`, bad: true }); return false }
    setMsg({ t: undoing ? `${s.label} put back on ${plural(rows.length, 'container')}.` : `${s.label} saved on ${plural(rows.length, 'container')}.` })
    if (!undoing) setLast({ step: s, rows: rows.map((r) => ({ no: r.no, d: r.old, old: r.d })) })
    changed(b.id)
    return true
  }
  const saveTicked = async (list: WorkBox[]) => {
    setAsk(false)
    if (await save(step, list.filter((x) => x.d[step.key] !== day).map((x) => ({ no: x.no, d: day, old: x.d[step.key] ?? null })))) { setTicked(new Set()); setDay('') }
  }
  const toggle = (no: string) => { setAsk(false); setTicked((t) => { const s = new Set(t); if (s.has(no)) s.delete(no); else s.add(no); return s }) }
  const open = boxes.filter((x) => !x.row?.back)

  return (
    <div className={canEdit ? 'grid items-start gap-4 min-[1400px]:grid-cols-[minmax(0,1fr)_20rem]' : ''}>
      <section className="min-w-0 overflow-hidden rounded-card border border-border bg-surface shadow-card" aria-label={`Containers of ${b.ref}`} data-testid="kl-box-work">
        {headed && (
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-5 pb-3 pt-4">
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-text">Container dates</h2>
              <p className="mt-0.5 text-[12.5px] text-text-muted">{[b.sizes, `${filled} of ${n * cols.length} dates in`].filter(Boolean).join(' · ')}</p>
            </div>
            {canEdit && picked.length > 0 && <p className="text-[13px] font-semibold text-accent">{picked.length} ticked</p>}
          </div>
        )}
        <FreeDays b={b} canEdit={canEdit && (admin || access.can('kb.container.use'))} onSaved={() => changed(b.id)} />

        {!n ? <p className="border-t border-border px-5 py-6 text-[13px] text-text-muted">No container is on this booking yet{b.sizes ? ` (${b.sizes})` : ''}. Add them on the booking’s Container info first.</p> : <>
          {canEdit && (
            <div className="border-t border-border bg-accent-tint/60 px-5 py-3" data-testid="kl-bulk">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-[13px] font-semibold text-text max-md:w-full">{picked.length ? `Set for the ${picked.length} ticked:` : 'Tick containers, then set one date on all of them:'}</span>
                <select aria-label="Which date" className="bk-input !h-10 !w-auto max-w-full font-semibold max-md:flex-1" value={step.key} onChange={(e) => { setKey(e.target.value); setAsk(false) }}>
                  {steps.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
                <DateInput aria-label="Date for the ticked containers" value={day} max={today} onChange={(v) => { setDay(v); setAsk(false); setNeedDay(false) }} className="w-40" />
                <select aria-label="Who gave the date" className="bk-input !h-10 !w-auto max-w-full max-md:flex-1" value={giver} onChange={(e) => setGiver(e.target.value)}>
                  <option value="">Who gave it (optional)</option>{GIVERS.map((g) => <option key={g} value={g}>{g}</option>)}
                </select>
                <Button className="ml-auto max-md:min-h-10 max-md:w-full max-md:justify-center" disabled={busy || !picked.length} onClick={() => { if (!day) setNeedDay(true); else if (has.length) setAsk(true); else void saveTicked(picked) }} data-testid="kl-bulk-save">
                  {busy ? 'Saving…' : picked.length ? `Save on ${plural(picked.length, 'container')}` : 'Save'}</Button>
              </div>
              {needDay && !day && <p className="mt-2 text-[13px] font-medium text-danger" role="alert">Type the date first.</p>}
              {ask && (
                <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[13px]" role="group" aria-label="Dates already there" onKeyDown={(e) => { if (e.key === 'Escape') setAsk(false) }}>
                  <span className="text-text" role="alert">{plural(has.length, 'container')} already {has.length === 1 ? 'has' : 'have'} another {step.label} date.</span>
                  <Button size="sm" autoFocus onClick={() => void saveTicked(picked)}>Replace</Button>
                  {has.length < picked.length && <Button size="sm" variant="secondary" onClick={() => void saveTicked(picked.filter((x) => !has.includes(x)))}>Only the {picked.length - has.length} without a date</Button>}
                  <Button size="sm" variant="ghost" onClick={() => setAsk(false)}>Cancel</Button>
                </div>
              )}
            </div>
          )}
          <div role="status" aria-live="polite">{(msg || busy) && <p className={`border-t border-border px-5 py-2.5 text-[13px] font-medium ${msg?.bad ? 'text-danger' : 'text-ok'}`}>{busy ? 'Saving…' : msg?.t}
            {!busy && last && <button type="button" className={`ml-3 ${LINK}`} onClick={() => { const l = last; void save(l.step, l.rows, true) }} data-testid="kl-undo">Undo</button>}</p>}</div>

          <div className="cd-scroll border-t border-border" tabIndex={0} role="region" aria-label={`Container dates of ${b.ref}, scrolls sideways`}>
            <table className="cd-table cd-tight" style={{ minWidth: `${15 + cols.length * 8.2 + 10}rem` }}>
              <thead><tr>
                <th scope="col" className="cd-first"><span className="flex items-center gap-3">{canEdit && <input type="checkbox" className={TICK} aria-label="Tick every container that is not back" checked={open.length > 0 && open.every((x) => ticked.has(x.no))}
                  onChange={(e) => { setAsk(false); setTicked(e.target.checked ? new Set(open.map((x) => x.no)) : new Set()) }} />}Container</span></th>
                <th scope="col">{b.imp ? 'Last free day' : 'Gate in by'}</th>
                {cols.map((c) => { const done = boxes.filter((x) => x.d[c.key]).length; return <th scope="col" key={c.key}>{c.label}<span className={`mt-0.5 block text-[12px] font-normal normal-case tracking-normal tabular-nums ${done === n ? 'text-success' : 'text-text-muted'}`}>{done} of {n}</span></th> })}
              </tr></thead>
              <tbody>{boxes.map((x) => {
                const r = x.row, h = r?.customs
                return (
                  <tr key={x.no}>
                    <th scope="row" className="cd-first !bg-surface !text-left !font-normal !normal-case !tracking-normal">
                      <div className="flex items-start gap-3">
                        {canEdit && <input type="checkbox" className={TICK} aria-label={`Tick ${x.no}`} checked={ticked.has(x.no)} onChange={() => toggle(x.no)} />}
                        <div className="min-w-0 space-y-0.5">
                          <span className="bk-mono block text-[13px] font-semibold text-text">{x.no}</span>
                          <span className="block text-[12px] text-text-muted">{[x.size, r?.seal && `Seal ${r.seal}`].filter(Boolean).join(' · ')}</span>
                          {r?.old_erp && <span className="block text-[12px] text-text-muted">Back, from the old ERP</span>}
                          {r && b.noSlip.includes(x.no) && <span className="block text-[12px] font-medium text-warning">Gate slip missing</span>}
                          {h && <span className={`block text-[12px] font-medium ${h.status === 'approved' ? 'text-text-muted' : 'text-warning'}`}>{HOLD_TEXT[h.status]}{h.status === 'approved' && h.days_off ? ` (${h.days_off})` : ''}</span>}
                          {r && !r.old_erp && r.start && (canEdit || h) && <button type="button" className="text-[12px] font-semibold text-link hover:underline min-h-6 max-md:min-h-10" aria-expanded={customs === x.no} aria-controls={`customs-${x.no}`} onClick={() => setCustoms(customs === x.no ? null : x.no)} id={`customs-btn-${x.no}`}>{h ? 'Customs hold' : 'Held by Customs?'}<span className="sr-only"> {x.no}</span></button>}
                        </div>
                      </div>
                    </th>
                    <td>{r ? <LastDays r={r} /> : null}</td>
                    {cols.map((c) => <td key={c.key}>{canEdit
                      ? <DateInput aria-label={`${c.label}, ${x.no}`} value={x.d[c.key] ?? ''} max={today} disabled={busy} className="cd-date-wrap" inputClassName="cd-date cd-quiet" placeholder="—" onChange={(v) => void save(c, [{ no: x.no, d: v || null, old: x.d[c.key] ?? null }])} />
                      : <span className={`tabular-nums ${x.d[c.key] ? 'text-text' : 'text-text-muted'}`}>{bkDate(x.d[c.key], true) || '—'}</span>}</td>)}
                  </tr>
                )
              })}</tbody>
            </table>
          </div>
          {boxes.filter((x) => customs === x.no && x.row).map((x) => <CustomsHold key={x.no} b={b} r={x.row as KlBoxRow} canEdit={canEdit} admin={admin} onClose={() => { setCustoms(null); document.getElementById(`customs-btn-${x.no}`)?.focus() }} onSaved={() => changed(b.id)} />)}

          <div className="cd-foot flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-t border-border px-5 py-3 text-[12px] text-text-muted">
            <span>{canEdit ? `The Lifecycle shows the same dates. Free days are counted from ${b.imp ? 'the discharge at the port, that day included, until the empty is back' : 'the day the empty was picked up until it is gated in'}.` : b.head.closed || locked ? 'This booking is closed. Only an Admin changes its dates.' : 'You can see the dates here. Chitra, Dhananjay or an Admin changes them.'}</span>
            <button type="button" className={LINK} aria-pressed={all} onClick={() => setAll(!all)}>{all ? 'Show fewer dates' : 'Show every date'}</button>
          </div>
        </>}
      </section>
      {canEdit && n > 0 && <GateList boxes={boxes} steps={steps} step={step} day={day} busy={busy} today={today} save={save} />}
    </div>
  )
}

/** The customer's free days with the "checked" mark, and the line's own free days to us. Two different numbers. */
function FreeDays({ b, canEdit, onSaved }: { b: KlBooking; canEdit: boolean; onSaved: () => void }) {
  const h = b.head
  const [edit, setEdit] = useState(false)
  const [cust, setCust] = useState(''), [line, setLine] = useState('')
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const start = () => { setCust(h.free_days ? String(h.free_days) : ''); setLine(h.line_free_days === null ? '' : String(h.line_free_days)); setErr(''); setEdit(true) }
  const close = () => { setEdit(false); window.setTimeout(() => btn.current?.focus(), 0) }
  const save = async () => {
    if (!/^\d{1,3}$/.test(cust.trim()) || +cust > 120) { setErr('Type the customer’s free days, from 0 to 120.'); return }
    if (line.trim() && (!/^\d{1,3}$/.test(line.trim()) || +line > 120)) { setErr('The line’s free days are from 0 to 120, or leave it blank.'); return }
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('kl_check_free_days', { p_booking: b.id, p_customer: +cust, p_line: line.trim() ? +line : null })
    setBusy(false)
    if (error) { setErr(error.message); return }
    onSaved(); close()
  }
  const num = 'bk-input !h-10 !w-24'
  return (
    <div className="border-t border-border px-5 py-3 text-[13px]" data-testid="kl-free-days">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <span className="text-text">{b.imp ? 'Customer’s free days' : 'Free days at loading'}: <b className="font-semibold">{h.free_days ? h.free_days : 'not set'}</b>{' '}
          {h.free_checked ? <span className="text-text-muted">checked{h.free_checked_by ? ` by ${h.free_checked_by}` : ' (customer’s agreement)'}</span> : <KlPill tone="amber">Not checked</KlPill>}</span>
        {b.imp && <span className="text-text">Line’s free days to us: <b className="font-semibold">{h.line_free_days ?? 'none'}</b></span>}
        {canEdit && !edit && <button ref={btn} type="button" className={LINK} onClick={start} data-testid="kl-free-edit">{h.free_checked ? 'Change' : 'Check them'}</button>}
      </div>
      {!h.free_checked && !edit && <p className="mt-1 text-[12px] text-text-muted">The New booking form fills in 5 and 14 by itself. Until somebody checks the number, no detention is billed and the customer is not told a last day.</p>}
      {edit && (
        <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void save() }} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close() } }}>
          <label className="text-[12px] font-medium text-text-2">{b.imp ? 'Free days we give the customer' : 'Free days we give the shipper'}<input autoFocus inputMode="numeric" className={`${num} mt-1 block`} value={cust} onChange={(e) => setCust(e.target.value)} aria-invalid={!!err || undefined} aria-describedby={err ? 'kl-free-err' : undefined} /></label>
          {b.imp && <label className="text-[12px] font-medium text-text-2">Free days the line gives us (blank for our own container)<input inputMode="numeric" className={`${num} mt-1 block`} value={line} onChange={(e) => setLine(e.target.value)} /></label>}
          <Button type="submit" disabled={busy} className="max-md:min-h-10">{busy ? 'Saving…' : 'These are right'}</Button>
          <Button type="button" variant="ghost" className="max-md:min-h-10" onClick={close}>Cancel</Button>
          {err && <p id="kl-free-err" role="alert" className="w-full text-[13px] font-medium text-danger">{err}</p>}
        </form>
      )}
    </div>
  )
}

/** Held by Customs: from, to and the certificate. Those days come off the detention only after an Admin says yes, at most 60. */
function CustomsHold({ b, r, canEdit, admin, onClose, onSaved }: { b: KlBooking; r: KlBoxRow; canEdit: boolean; admin: boolean; onClose: () => void; onSaved: () => void }) {
  const h = r.customs && r.customs.status !== 'refused' ? r.customs : null, refused = r.customs?.status === 'refused' ? r.customs : null
  const decided = h?.status === 'approved'
  const [from, setFrom] = useState(h?.from ?? refused?.from ?? ''), [to, setTo] = useState(h?.to ?? refused?.to ?? ''), [note, setNote] = useState(h?.note ?? refused?.note ?? '')
  const [file, setFile] = useState<File | null>(null), [why, setWhy] = useState('')
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const box = useRef<HTMLElement>(null)
  useEffect(() => { box.current?.focus() }, [])
  const today = todayIst(), id = r.customs?.id ?? null
  const run = async (f: () => PromiseLike<{ error: { message: string } | null }>) => { setBusy(true); setErr(''); const { error } = await f(); setBusy(false); if (error) { setErr(error.message); return } onSaved(); onClose() }
  const save = async () => {
    if (!from) { setErr('Give the day Customs held the container.'); return }
    let cert: { path: string; name: string } | null = null
    if (file) {
      if (!/^(application\/pdf|image\/(png|jpeg|webp))$/.test(file.type) || file.size > 10 * 1024 * 1024) { setErr('The certificate is a PDF, PNG, JPG or WebP file of up to 10 MB.'); return }
      setBusy(true)
      const path = `${b.id}/customs/${r.no}-${Date.now()}-${file.name.replace(/[^\w.\- ]+/g, '_').slice(-60)}`
      const up = await supabase.storage.from('booking-documents').upload(path, file, { contentType: file.type })
      if (up.error) { setBusy(false); setErr(up.error.message); return }
      cert = { path, name: file.name }
    }
    await run(() => supabase.rpc('kl_customs_hold_save', { p_id: id, p_booking: b.id, p_container: r.container_id, p_from: from, p_to: to || null, p_certificate: cert, p_note: note || null }))
  }
  const openFile = async () => { const { data } = await supabase.storage.from('booking-documents').createSignedUrl(r.customs?.path ?? '', 600); if (data?.signedUrl) window.open(data.signedUrl, '_blank', 'noopener'); else setErr('The file could not be opened.') }
  return (
    <section ref={box} tabIndex={-1} id={`customs-${r.no}`} aria-label={`Customs hold of ${r.no}`} className="border-t border-border bg-surface-head/40 px-5 py-4 text-[13px] outline-none" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onClose() } }} data-testid="kl-customs">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0"><h3 className="text-[14px] font-semibold text-text">Held by Customs · {r.no}</h3><p className="mt-0.5 text-[12.5px] text-text-muted">The held days are left out of the detention once an Admin has approved them, at most 60 days. The release day and the Customs certificate are needed for that.</p></div>
        <Button size="sm" variant="ghost" className="max-md:min-h-10" onClick={onClose}>Close</Button>
      </div>
      {refused && <p className="mt-2 text-danger">Refused by {refused.decided_by}: {refused.decision_note}. Correct it and send it again.</p>}
      {decided ? <p className="mt-2 text-text">{bkDate(h?.from)} to {bkDate(h?.to)}: {h?.days_off} day{h?.days_off === 1 ? '' : 's'} off, approved by {h?.decided_by}.{h?.file && <button type="button" className={`ml-2 ${LINK}`} onClick={() => void openFile()}>Open the certificate</button>}</p>
        : canEdit ? (
          <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void save() }}>
            <label className="text-[12px] font-medium text-text-2">Held from<DateInput aria-label="Held from" className="mt-1 w-40" value={from} max={today} onChange={setFrom} /></label>
            <label className="text-[12px] font-medium text-text-2">Released on (blank while still held)<DateInput aria-label="Released on" className="mt-1 w-40" value={to} max={today} onChange={setTo} /></label>
            <label className="text-[12px] font-medium text-text-2">Customs certificate{r.customs?.file ? `: ${r.customs.file}` : ''}
              <span className="relative mt-1 flex h-10 cursor-pointer items-center gap-2 rounded-md border border-border bg-surface px-3 text-[13px] text-text focus-within:ring-2 focus-within:ring-accent"><Upload size={14} aria-hidden="true" />{file ? file.name.slice(0, 28) : r.customs?.file ? 'Replace the file' : 'Choose a file'}
                <input type="file" className="absolute inset-0 cursor-pointer opacity-0" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></span></label>
            <label className="min-w-[12rem] flex-1 text-[12px] font-medium text-text-2">Note<input className="bk-input mt-1 !h-10" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></label>
            <Button type="submit" variant={h?.status === 'waiting' ? 'secondary' : 'primary'} className="max-md:min-h-10" disabled={busy}>{busy ? 'Saving…' : h?.status === 'waiting' ? 'Save changes' : to && (file || r.customs?.file) ? 'Send to an Admin' : 'Save'}</Button>
          </form>
        ) : r.customs && <p className="mt-2 text-text">Held since {bkDate(r.customs.from)}{r.customs.to ? `, released ${bkDate(r.customs.to)}` : ''}.</p>}
      {(admin && r.customs && (h?.status === 'waiting' || decided) || canEdit && h?.status === 'open') && (
        <div className="mt-3 flex flex-wrap items-end gap-3 border-t border-border pt-3">
          {h?.status === 'waiting' && r.customs?.file && <button type="button" className={LINK} onClick={() => void openFile()}>Open the certificate</button>}
          <label className="min-w-[12rem] flex-1 text-[12px] font-medium text-text-2">{h?.status === 'waiting' ? 'Reason, when you refuse' : 'Reason for taking it off'}<input className="bk-input mt-1 !h-10" value={why} onChange={(e) => setWhy(e.target.value)} /></label>
          {h?.status === 'waiting' ? <>
            <Button disabled={busy} className="max-md:min-h-10" onClick={() => void run(() => supabase.rpc('kl_customs_hold_decide', { p_id: id, p_yes: true, p_note: why || null }))} data-testid="kl-customs-yes">Approve, take the days off</Button>
            <Button variant="secondary" className="max-md:min-h-10" disabled={busy} onClick={() => void run(() => supabase.rpc('kl_customs_hold_decide', { p_id: id, p_yes: false, p_note: why }))}>Refuse</Button>
          </> : <Button variant="secondary" className="max-md:min-h-10" disabled={busy} onClick={() => void run(() => supabase.rpc('kl_customs_hold_remove', { p_id: id, p_reason: why }))}>Take the hold off</Button>}
        </div>
      )}
      {err && <p role="alert" className="mt-3 text-[13px] font-medium text-danger">{err}</p>}
    </section>
  )
}

const STATE: Record<GateState, { tone: Tone; label: string }> = { ready: { tone: 'green', label: 'Ready' }, same: { tone: 'grey', label: 'No change' }, replace: { tone: 'amber', label: '' }, meant: { tone: 'amber', label: '' }, fix: { tone: 'red', label: 'Fix' } }

/** Paste the list as the depot or CFS sends it: a container number and a date on each line. */
function GateList({ boxes, steps, step, day, busy, today, save }: { boxes: WorkBox[]; steps: BoxStep[]; step: BoxStep; day: string; busy: boolean; today: string; save: (s: BoxStep, rows: { no: string; d: string | null; old: string | null }[]) => Promise<boolean> }) {
  const [text, setText] = useState('')
  const area = useRef<HTMLTextAreaElement>(null)
  const [yes, setYes] = useState<Record<string, string>>({})
  useEffect(() => setYes({}), [step.key, day])
  const lines = useMemo(() => readGateList(text, asGateBoxes(boxes), steps.map(asGateCol), asGateCol(step), today, day || null, yes,
    (x: MnrBox, _c, c, d) => klDateProblem(x as unknown as Record<string, string>, steps, c.field, d, today)), [text, boxes, steps, step, today, day, yes])
  const ready = lines.filter((l) => l.state === 'ready')
  const byDay = [...new Set(ready.map((l) => l.date as string))].sort()
  const run = async () => {
    const was = new Map(boxes.map((x) => [x.no, x.d[step.key] ?? null]))
    if (await save(step, ready.map((l) => ({ no: l.id as string, d: l.date, old: was.get(l.id as string) ?? null })))) {
      const left = new Set(lines.filter((l) => l.state !== 'ready' && l.state !== 'same').map((l) => l.i))
      setText(text.split(/\r?\n/).filter((_, i) => left.has(i)).join('\n')); setYes({})
      area.current?.focus() // the Save button goes with the list
    }
  }
  const row = (l: GateLine) => (
    <li key={`${l.i}-${l.no}`} className="flex items-center justify-between gap-3 border-t border-border px-5 py-2.5">
      <span className="min-w-0"><b className="bk-mono block break-all text-[13px] font-semibold text-text">{l.no}</b><span className="block text-[12.5px] text-text-muted">{l.why}</span></span>
      {l.state === 'meant' ? <Button size="sm" variant="secondary" className="shrink-0 whitespace-nowrap max-md:min-h-10" onClick={() => setYes({ ...yes, [l.no]: l.meant as string })}>Use it<span className="sr-only"> for {l.no}</span></Button>
        : l.state === 'replace' ? <Button size="sm" variant="secondary" className="shrink-0 whitespace-nowrap max-md:min-h-10" onClick={() => setYes({ ...yes, [`replace:${yes[l.no] ?? l.no}`]: '1' })}>Replace<span className="sr-only"> on {l.no}</span></Button>
        : <KlPill tone={STATE[l.state].tone}>{STATE[l.state].label}</KlPill>}
    </li>
  )
  return (
    <section className="min-w-0 overflow-hidden rounded-card border border-border bg-surface shadow-card" aria-label="Paste the gate list" data-testid="kl-gate-list">
      <div className="px-5 pb-4 pt-4">
        <h2 className="text-[15px] font-semibold text-text">Or paste the gate list</h2>
        <p className="mt-0.5 text-[12.5px] text-text-muted">A container number and a date on each line. Saved as <b className="font-semibold text-text">{step.label}</b>, chosen with the ticked containers.</p>
        <textarea ref={area} aria-label="Gate list" rows={5} className="bk-mono mt-3 block w-full resize-y rounded-md border border-border bg-surface px-3 py-2.5 text-[16px] leading-relaxed text-text outline-none focus:border-accent focus:ring-2 focus:ring-accent md:text-[13px]"
          placeholder={'KLKU1234560  26-12-2026\nKLKU7654321  26-12-2026'} value={text} onChange={(e) => { setText(e.target.value); setYes({}) }} />
      </div>
      <div aria-live="polite">{lines.length > 0 && <ul>
        {ready.length > 0 && <li className="flex items-center justify-between gap-3 border-t border-border px-5 py-2.5"><span className="min-w-0"><b className="block text-[13px] font-semibold text-text">{plural(ready.length, 'container')} matched</b>
          <span className="block text-[12.5px] text-text-muted">{step.label} {byDay.map((d) => bkDate(d, true)).join(', ')}</span></span><KlPill tone="green">Ready</KlPill></li>}
        {lines.filter((l) => l.state !== 'ready').map(row)}
      </ul>}</div>
      {text.trim() && <div className="flex flex-wrap items-center gap-3 border-t border-border px-5 py-3.5">
        <Button disabled={busy || !ready.length} className="max-md:min-h-10" onClick={() => void run()} data-testid="kl-gate-save">{busy ? 'Saving…' : `Save ${ready.length}`}</Button>
        <span className="text-[12.5px] text-text-muted">{lines.some((l) => l.state === 'fix') ? 'Nothing is saved for a line marked Fix' : lines.length ? '' : 'No container number found yet'}</span>
      </div>}
    </section>
  )
}
