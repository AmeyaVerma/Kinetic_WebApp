import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useCompanyKind } from '../../lib/company'
import { monthTitle } from '../../lib/soa'
import { amt, dmy, type NoteBl, type RebateInvoice } from '../../lib/rksSoa'
import { openRebateInvoicePdf } from '../../lib/rksSoaFiles'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { todayIst } from '../finance/shared'

/**
 * A debit note to an agent, without a tax invoice (Siddharth, 29 Dec; SQL 4043). It is one line on that agent's SOA of the chosen month, so it is set off
 * against what we owe the agent. The database decides everything: who may, the number, the statement it goes on. Admins only, as the SOA.
 */
export type AgentNoteKind = 'freight' | 'nvocc'
interface AgentNote extends RebateInvoice { kind: AgentNoteKind; agent_id: string; month: string; status: 'Raised' | 'Cancelled'; cancel_reason: string | null; cancelled_by_name: string | null; created_at: string; /** SQL 4051 */ edited_at: string | null; edited_by_name: string | null }
interface Check { missing: string[]; currency: string; soa_id: string | null }

const COLS = 'id, kind, agent_id, month, invoice_no, invoice_date, bill_to_name, bill_to_address, bill_to_country, lut_number, currency, amount, fx_rate, amount_inr, amount_in_words, lines, bls, issuer, status, created_by_name, created_at, cancel_reason, cancelled_by_name, edited_at, edited_by_name'
const field = 'w-full rounded-input border border-line bg-surface px-3 py-2 text-[16px] text-heading md:text-sm'
const label = 'block text-[13px] text-muted'
const quiet = 'text-[13px] font-semibold text-link hover:underline max-md:min-h-[40px]'
const soaPath = (kind: AgentNoteKind, agentId: string, month: string, soaId?: string | null) => (kind === 'nvocc' ? (soaId ? `/soa/nvocc/${soaId}` : '/soa/nvocc') : `/soa/${agentId}/${month.slice(0, 7)}`)
const newId = () => crypto.randomUUID?.() ?? '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16))

/** Reads the note again and opens its PDF. Returns what went wrong, or null. */
export async function openAgentNotePdf(id: string): Promise<string | null> {
  const { data, error } = await supabase.from('agent_debit_notes').select(COLS).eq('id', id).maybeSingle()
  if (error || !data) return error?.message ?? 'That debit note was not found.'
  const n = data as unknown as AgentNote, month = monthTitle(n.month.slice(0, 7))
  try { await openRebateInvoicePdf(n, month, true) } catch (e) { return e instanceof Error ? e.message : 'The PDF could not be made.' }
  return null
}

/** Open PDF, Edit and Cancel for a debit note that stands on an SOA. */
export function AgentNoteButtons({ id, no, canCancel, canEdit = canCancel, onChanged, onError }: { id: string; no?: string; canCancel: boolean; canEdit?: boolean; /** with what to say */ onChanged: (said: string) => void; onError: (text: string) => void }) {
  const [ask, setAsk] = useState(false), [edit, setEdit] = useState(false)
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3">
      <button type="button" className={quiet} onClick={async () => { const e = await openAgentNotePdf(id); if (e) onError(e) }}>Open PDF<span className="sr-only"> of {no ?? 'the debit note'}</span></button>
      {canEdit && <button type="button" className={quiet} onClick={() => setEdit(true)}>Edit<span className="sr-only"> {no ?? 'the debit note'}</span></button>}
      {canCancel && <button type="button" className={quiet} onClick={() => setAsk(true)}>Cancel it<span className="sr-only">: {no ?? 'the debit note'}</span></button>}
      {ask && <CancelNote id={id} no={no} onClose={() => setAsk(false)} onDone={() => { setAsk(false); onChanged('The debit note is cancelled.') }} />}
      {edit && <AgentDebitNoteDialog editId={id} onClose={(saved) => { setEdit(false); if (saved) onChanged('The debit note is changed.') }} />}
    </span>
  )
}

function CancelNote({ id, no, onClose, onDone }: { id: string; no?: string; onClose: () => void; onDone: () => void }) {
  const [why, setWhy] = useState(''), [err, setErr] = useState('')
  return (
    <Modal open onClose={onClose} title={`Cancel ${no ?? 'this debit note'}?`} subtitle="It comes off the SOA. Its number is kept as cancelled. If the agent has it already, tell the agent."
      footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Keep it</Button><Button disabled={!why.trim()} why="Type the reason" onClick={async () => { const { error } = await supabase.rpc('agent_debit_note_cancel', { p_id: id, p_reason: why }); if (error) setErr(error.message); else onDone() }}>Cancel the debit note</Button></div>}>
      <label className={label}>Reason<input autoFocus className={`${field} mt-1`} value={why} onChange={(e) => setWhy(e.target.value)} /></label>
      {err && <p role="alert" className="mt-3 text-[13px] text-danger">{err}</p>}
    </Modal>
  )
}

/** Invoicing > + New > Agent debit note. With editId it corrects that note: number, date, agent and SOA month stay (SQL 4051). */
export function AgentDebitNoteDialog({ onClose, editId }: { onClose: (saved?: boolean) => void; editId?: string }) {
  const kinetic = useCompanyKind() === 'kinetic'
  const [kind, setKind] = useState<AgentNoteKind>(kinetic ? 'nvocc' : 'freight')
  const [agents, setAgents] = useState<{ id: string; name: string }[] | null>(null)
  const [agent, setAgent] = useState(''), [month, setMonth] = useState(todayIst().slice(0, 7))
  const [lines, setLines] = useState<Line[]>([blank()])
  const [bls, setBls] = useState<PickBl[] | null>(null), [picked, setPicked] = useState<string[]>([])
  const [check, setCheck] = useState<Check | null>(null)
  const [made, setMade] = useState<{ id: string; invoice_no: string; amount: number; currency: string; soa_id: string } | null>(null)
  const [notes, setNotes] = useState<AgentNote[]>([]), [was, setWas] = useState<AgentNote | null>(null)
  const [err, setErr] = useState(''), [id, setId] = useState(newId), [reread, setReread] = useState(0)

  useEffect(() => {
    void supabase.from('agents').select('id, name, is_test').order('name').then(({ data, error }) => { setAgents(((data ?? []) as { id: string; name: string; is_test: boolean | null }[]).filter((a) => !a.is_test)); if (error) setErr(error.message) })
  }, [])
  const loadNotes = useCallback(async () => {
    const { data } = await supabase.from('agent_debit_notes').select(COLS).order('created_at', { ascending: false }).limit(20)
    setNotes((data ?? []) as unknown as AgentNote[])
  }, [])
  useEffect(() => { if (!editId) void loadNotes() }, [loadNotes, editId])
  useEffect(() => {
    if (!editId) return
    void supabase.from('agent_debit_notes').select(COLS).eq('id', editId).maybeSingle().then(({ data, error }) => {
      const n = data as unknown as AgentNote | null
      if (error || !n) { setErr(error?.message ?? 'That debit note was not found.'); return }
      setWas(n); setKind(n.kind); setAgent(n.agent_id); setMonth(n.month.slice(0, 7))
    })
  }, [editId])
  useEffect(() => {
    setCheck(null)
    if (!agent || !/^\d{4}-\d{2}$/.test(month)) return
    let live = true
    void supabase.rpc('agent_debit_note_check', { p_kind: kind, p_agent: agent, p_month: `${month}-01` }).then(({ data, error }) => { if (!live) return; if (error) setErr(error.message); else { setErr(''); setCheck(data as Check) } })
    return () => { live = false }
  }, [agent, month, kind, notes])

  // only this agent's own shipments, by HBL: the database gives no others, and takes no others. One that is on a debit note already is not offered again
  useEffect(() => {
    setBls(null); setPicked([]); setLines((x) => x.map((l) => ({ ...l, bl: '' })))
    if (!agent) return
    let live = true
    void supabase.rpc('agent_debit_note_bls', { p_kind: kind, p_agent: agent }).then(({ data, error }) => { if (!live) return; if (error) setErr(error.message); setBls((data ?? []) as PickBl[]) })
    return () => { live = false }
  }, [agent, kind, reread])
  const mine = was?.invoice_no, free = bls?.filter((b) => !b.on_note || b.on_note === mine) ?? null, used = bls?.filter((b) => b.on_note && b.on_note !== mine) ?? []
  // correcting one: its own shipments are ticked and its lines are filled in, once
  const [start, setStart] = useState(''), filledIn = !!start
  if (was && bls && !filledIn) {
    const own = bls.filter((b) => b.on_note === was.invoice_no), many = own.length > 1
    const ids = own.map((b) => b.id), rows = was.lines.map((l) => ({ what: l.what, amount: String(l.amount), bl: (many && l.ref && own.find((b) => b.ref === l.ref && b.hbl === (l.bl ?? null))?.id) || '' }))
    setStart(said(ids, rows)); setPicked(ids); setLines(rows)
  }
  const gone = filledIn ? (was?.bls ?? []).filter((x) => !bls?.some((b) => b.on_note === mine && b.ref === x.ref)).map((x) => x.hbl ?? x.ref) : []
  const chosen = picked.map((x) => free?.find((b) => b.id === x)).filter((b): b is PickBl => !!b)
  const pick = (next: string[]) => { setPicked(next); if (next.length) setLines((x) => x.map((l) => (l.bl && !next.includes(l.bl) ? { ...l, bl: '' } : l))) }

  const cur = check?.currency ?? 'USD'
  const total = Math.round(lines.reduce((n, l) => n + (Number(l.amount) || 0), 0) * 100) / 100
  const filled = lines.filter((l) => l.what.trim() || l.amount.trim())
  const same = !!start && start === said(picked, lines)
  const short = editId && !was ? 'Reading the debit note' : !agent ? 'Choose the agent' : !check ? 'Checking the SOA' : check.missing.length ? 'See what is missing first' : !bls ? 'Reading the shipments' : bls.length && !free?.length ? 'Every shipment is on a debit note already' : bls.length && !chosen.length ? 'Tick the shipments it is for' : !filled.length ? 'Type what it is for and the amount'
    : filled.some((l) => !l.what.trim()) ? 'Type what every line is for' : filled.some((l) => !(Number(l.amount) > 0)) ? 'Type an amount on every line' : same && !gone.length ? 'Nothing is changed yet' : ''
  const set = (i: number, p: Partial<Line>) => setLines((x) => x.map((l, j) => (j === i ? { ...l, ...p } : l)))
  const make = async () => {
    setErr('')
    const rows = filled.map((l) => ({ what: l.what.trim(), amount: Number(l.amount), bl: l.bl || null }))
    const { data, error } = was ? await supabase.rpc('agent_debit_note_edit', { p_id: was.id, p_seen: was.edited_at, p_bls: picked, p_lines: rows })
      : await supabase.rpc('agent_debit_note_make', { p: { id, kind, agent_id: agent, month: `${month}-01`, bls: picked, lines: rows } })
    if (error) { setErr(error.message); return }
    setMade({ amount: total, currency: cur, ...(data as { id: string; invoice_no: string; soa_id: string }) })
    if (!was) void loadNotes()
  }
  const name = agents?.find((a) => a.id === agent)?.name ?? 'the agent'

  const close = () => onClose(!!made)
  return (
    <Modal open wide onClose={close} title={editId ? `Edit ${was?.invoice_no ?? 'the debit note'}` : 'Debit note to an agent'} subtitle={editId ? 'Its number and date stay, and the SOA changes with it. If the agent has it already, send the new one.' : "No tax invoice needed. It goes on the agent's SOA and is set off there."}
      footer={made ? <div key="made" className="flex flex-wrap justify-end gap-2">{editId ? <Button variant="secondary" onClick={close}>Done</Button> : <Button variant="secondary" onClick={() => { setMade(null); setLines([blank()]); setPicked([]); setId(newId()); setReread((n) => n + 1) }}>Make another</Button>}<Button onClick={async () => { const e = await openAgentNotePdf(made.id); if (e) setErr(e) }}>Open PDF</Button></div>
        : <div key="form" className="flex justify-end gap-2"><Button variant="secondary" onClick={close}>Back</Button><Button data-testid="agent-note-make" disabled={!!short} why={short} onClick={() => make()}>{editId ? 'Save' : 'Make debit note'}</Button></div>}>
      {made ? (
        <div className="space-y-2 text-sm text-body" data-testid="agent-note-made" role="status">
          <p><b className="font-semibold text-heading">{made.invoice_no}</b> is {editId ? 'changed' : 'made'} for {name}: {made.currency} {amt(made.amount)}.</p>
          <p>It is on the SOA of {monthTitle(month)}. <Link className="font-semibold text-link hover:underline" to={soaPath(kind, agent, month, made.soa_id)}>Open the SOA</Link></p>
        </div>
      ) : (
        <div className="space-y-4" data-testid="agent-note-form">
          {kinetic && !editId && (
            <div role="radiogroup" aria-label="Which SOA" className="inline-flex overflow-hidden rounded-btn border border-line">
              {(['nvocc', 'freight'] as const).map((k) => <button key={k} type="button" role="radio" aria-checked={kind === k} className={`px-4 py-2 text-[13px] font-semibold max-md:min-h-[40px] ${kind === k ? 'bg-acc text-white' : 'bg-surface text-body hover:bg-hov'}`} onClick={() => { setKind(k) }}>{k === 'nvocc' ? 'NVOCC' : 'Freight forwarding'}</button>)}
            </div>
          )}
          {editId ? <p className="text-sm text-body"><b className="font-semibold text-heading">{name}</b> · SOA of {monthTitle(month)}{was ? ` · made ${dmy(was.invoice_date)}` : ''}{was?.edited_at ? ` · changed by ${was.edited_by_name ?? 'somebody'}` : ''}<span className="mt-0.5 block text-[12px] text-muted">For another agent or month, cancel this one and make a new one.</span></p> : <div className="grid gap-4 sm:grid-cols-2">
            <label className={label}>Agent<select className={`${field} mt-1`} value={agent} onChange={(e) => setAgent(e.target.value)}><option value="">Choose the agent</option>{(agents ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
            <label className={label}>Set off in the SOA of<input type="month" className={`${field} mt-1`} value={month} max={todayIst().slice(0, 7)} onChange={(e) => setMonth(e.target.value)} /></label>
          </div>}
          {gone.length > 0 && <p className="text-[13px] font-semibold text-warn">{gone.join(', ')} is no longer a shipment of {name} and comes off when you save.</p>}
          {agent && <HblPicker key={`${agent}-${kind}`} list={free} used={used} chosen={chosen} onChange={pick} agent={name} />}
          {!!check?.missing.length && (
            <div className="rounded-card border border-warning/40 bg-chip-customs-bg px-4 py-3 text-[13px] text-chip-customs-fg" data-testid="agent-note-missing">
              <p className="font-semibold">{editId ? 'It cannot be changed now:' : 'Missing before it can be made:'}</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">{check.missing.map((m) => <li key={m}>{m}{/country/i.test(m) ? <> <Link className="font-semibold underline" to={`/agents/${agent}`}>Agent's page</Link></> : /LUT|agent papers/i.test(m) ? <> <Link className="font-semibold underline" to="/settings?tab=company">Company settings</Link></> : null}</li>)}</ul>
            </div>
          )}
          <fieldset className="space-y-2">
            <legend className="mb-1 text-[13px] text-muted">What it is for</legend>
            {lines.map((l, i) => (
              <div key={i} className={`flex items-center gap-2 ${chosen.length > 1 ? 'flex-wrap md:!flex-nowrap' : '!flex-nowrap'}`}>
                <input aria-label={`Line ${i + 1}: what it is for`} className={`${field} ${chosen.length > 1 ? 'max-md:basis-full' : ''}`} placeholder={i ? '' : 'Detention collected by the agent'} maxLength={200} value={l.what} onChange={(e) => set(i, { what: e.target.value })} />
                {chosen.length > 1 && <select aria-label={`Line ${i + 1}: for which shipment`} className={`${field} md:!w-44 md:shrink-0 max-md:!w-0 max-md:flex-1`} value={l.bl} onChange={(e) => set(i, { bl: e.target.value })}><option value="">All shipments</option>{chosen.map((b) => <option key={b.id} value={b.id}>{b.hbl ?? `${b.ref} (HBL pending)`}</option>)}</select>}
                <input aria-label={`Line ${i + 1}: amount in ${cur}`} inputMode="decimal" placeholder="0.00" className={`${field} !w-32 shrink-0 text-right tabular-nums`} value={l.amount} onChange={(e) => set(i, { amount: e.target.value.replace(/[^0-9.]/g, '') })} />
                {lines.length > 1 && <button type="button" aria-label={`Remove line ${i + 1}`} className="shrink-0 px-1 text-lg text-muted hover:text-danger" onClick={() => setLines((x) => x.filter((_, j) => j !== i))}>×</button>}
              </div>
            ))}
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              {lines.length < 30 ? <button type="button" className={quiet} onClick={() => setLines((x) => [...x, blank()])}>+ Add a line</button> : <span />}
              <p className="text-sm text-body">Total <b className="text-lg font-bold tabular-nums text-heading" data-testid="agent-note-total">{cur} {amt(total)}</b></p>
            </div>
          </fieldset>
        </div>
      )}
      {err && <p role="alert" className="mt-3 text-[13px] text-danger">{err}</p>}
      {notes.length > 0 && !made && (
        <details className="mt-5 border-t border-line pt-3"><summary className="cursor-pointer text-[13px] font-semibold text-heading">Made earlier ({notes.length === 20 ? 'last 20' : notes.length})</summary>
          <ul className="mt-2 divide-y divide-line">{notes.map((n) => (
            <li key={n.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-[13px]">
              <span className={n.status === 'Cancelled' ? 'text-muted line-through' : 'text-body'}><b className="font-semibold text-heading">{n.invoice_no}</b> · {dmy(n.invoice_date)} · {n.bill_to_name} · {n.currency} {amt(n.amount)} · {monthTitle(n.month.slice(0, 7))}{n.edited_at ? ', edited' : ''}</span>
              {n.status === 'Cancelled' ? <span className="text-muted">Cancelled: {n.cancel_reason}</span> : <AgentNoteButtons id={n.id} no={n.invoice_no} canCancel onChanged={() => { void loadNotes(); setReread((n) => n + 1) }} onError={setErr} />}
            </li>))}</ul>
        </details>
      )}
    </Modal>
  )
}

interface Line { what: string; amount: string; /** the shipment this line is for, when several are chosen */ bl: string }
/** what is ticked and typed, to see whether anything was changed */
const said = (ids: string[], rows: Line[]) => JSON.stringify([[...ids].sort(), rows.filter((l) => l.what.trim() || l.amount.trim()).map((l) => [l.what.trim(), Number(l.amount), l.bl])])
const blank = (): Line => ({ what: '', amount: '', bl: '' })
interface PickBl extends NoteBl { booking_id: string; not_split: boolean; /** the debit note it is on already (SQL 4050) */ on_note?: string | null }
const nos = (b: PickBl) => b.boxes.map((x) => x.no).filter(Boolean).join(', ')

/** The shipments of the chosen agent by HBL number: search by HBL, booking, line booking, container or port, tick as many as needed. */
function HblPicker({ list, used, chosen, onChange, agent }: { list: PickBl[] | null; used: PickBl[]; chosen: PickBl[]; onChange: (ids: string[]) => void; agent: string }) {
  const [q, setQ] = useState('')
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), ids = chosen.map((b) => b.id)
  const hits = (list ?? []).filter((b) => words.every((w) => [b.hbl ?? 'pending', b.ref, b.line_no, b.pol, b.pod, nos(b)].join(' ').toLowerCase().includes(w)))
  if (!list) return <p className="text-[13px] text-muted">Reading the shipments of {agent}…</p>
  const on = [...new Set(used.map((b) => b.on_note))].sort().join(', ')
  const left = used.length > 0 && <p className="mt-1 text-xs text-muted" data-testid="agent-note-used">{used.length} not shown, already on {on}. Cancel that note to use {used.length === 1 ? 'it' : 'them'} again.</p>
  if (!list.length && used.length) return <div className="rounded-card border border-line px-4 py-3 text-[13px] text-body"><p>Every shipment of {agent} is on a debit note already.</p>{left}</div>
  if (!list.length) return <p className="rounded-card border border-line px-4 py-3 text-[13px] text-body" data-testid="agent-note-no-hbl">{agent} is not on any booking yet, so there is no HBL to choose.</p>
  return (
    <div data-testid="agent-note-hbls">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2"><span className="text-[13px] text-muted">HBL numbers of {agent}</span><span className="text-[13px] font-semibold text-heading">{chosen.length ? `${chosen.length} chosen, ${chosen.reduce((n, b) => n + b.n, 0)} containers` : `${list.length} to choose from. Tick at least one`}</span></div>
      <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the HBL numbers" placeholder="Search HBL, booking, line booking, container or port" className={field} />
      <div className="mt-2 overflow-hidden rounded-card border border-line">
        <ul className="max-h-56 divide-y divide-line overflow-y-auto">
          {hits.map((b) => (
            <li key={b.id}><label className="flex cursor-pointer items-start gap-3 px-3 py-2 text-[13px] hover:bg-hov">
              <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]" checked={ids.includes(b.id)} onChange={(e) => onChange(e.target.checked ? [...ids, b.id] : ids.filter((x) => x !== b.id))} aria-label={b.hbl ?? `${b.ref}, HBL pending`} />
              <span className="min-w-0 flex-1"><b className="font-semibold text-heading">{b.hbl ?? 'HBL pending'}</b> <span className="text-muted">{b.ref}{b.line_no ? ` · Line ${b.line_no}` : ''}{b.pol || b.pod ? ` · ${[b.pol, b.pod].filter(Boolean).join(' to ')}` : ''}</span>
                {ids.includes(b.id) && <span className="mt-0.5 block break-words text-xs text-body">{b.not_split ? 'The containers are not divided between the BLs of this booking yet, so none will be printed for this BL.' : nos(b) || 'Containers pending'}</span>}</span>
              <span className="shrink-0 font-medium text-body">{b.mix ?? ''}</span>
            </label></li>))}
          {!hits.length && <li className="px-3 py-3 text-[13px] text-muted">No shipment of {agent} matches.</li>}
        </ul>
      </div>
      {left}
    </div>
  )
}
