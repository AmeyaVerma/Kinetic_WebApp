import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { DateInput } from '../ui/DateInput'
import { supabase } from '../../lib/supabaseClient'
import { useCompanyKind } from '../../lib/company'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { toastOk } from '../ui/Toast'
import { Act, NoItem, Say, usePhone } from './bits'
import { CopyPort } from './CopyPort'
import { stopAtBadDate } from '../../lib/badDate'
import { useLeaveGuard } from '../../lib/leaveGuard'
import { farOff, GST_RATES, LARGE_FIRST_RATE } from '../../lib/typedChecks'
import { useAuthStore } from '../../store/useAuthStore'
import { amt, editingMark, loadSheet, onThatDay, PER, readAmount, sameTyped, saveRates, todayIst, type LcPort, type LcSheet, type LcType, type LcWho, type Per } from '../../lib/localCharges'

export interface LcItem { id: string; name: string; sac_hsn: string | null; gst_rate: number }
interface Row { key: string; charge_id: string | null; name: string; item: string | null; sac: string; gst: string; per: Per; currency: string; amount: string; amounts: Record<string, string>; removed: boolean; std: LcSheet['rows'][number] | null }
let n = 0
const shown0 = (rows: Row[]) => rows.filter((r) => !r.removed)
const txt = (v: number | null | undefined) => (v == null ? '' : String(v))

/** The company's sales items and the currencies switched on, for the charge and currency boxes. */
export function useLcLists() {
  const [items, setItems] = useState<LcItem[]>([]); const [types, setTypes] = useState<LcType[]>([]); const [currencies, setCurrencies] = useState<string[]>(['INR'])
  const company = useAuthStore((s) => s.activeCompanyId) // a person of both companies may read both lists of currencies and types
  useEffect(() => {
    if (!company) return
    let live = true
    void Promise.all([
      supabase.from('invoice_items').select('id, name, sac_hsn, gst_rate').eq('active', true).in('applies_to', ['Sales', 'Sales and Purchase']).order('name').limit(1000),
      supabase.from('container_types').select('id, name').eq('tenant_id', company).eq('active', true).is('pending_by', null).order('size_ft').order('name'),
      supabase.from('currencies').select('code').eq('tenant_id', company).eq('active', true).order('code'),
    ]).then(([a, b, c]) => {
      if (!live) return
      setItems((a.data as LcItem[]) ?? []); setTypes((b.data as LcType[]) ?? [])
      const cur = ((c.data as { code: string }[]) ?? []).map((x) => x.code); setCurrencies(cur.length ? ['INR', ...cur.filter((x) => x !== 'INR')] : ['INR'])
    })
    return () => { live = false }
  }, [company])
  return { items, types, currencies }
}

/**
 * Typing rates: standard for a port, or a customer's own over them. An empty box is said as such: standard = no rate, customer = follows the standard one
 * (shown in grey in the box). What is saved is a new rate from the date; the old one stays for older bookings.
 */
export function RateEdit({ s, party, start, ports, onClose, onSaved }: { s: LcSheet; party: LcWho | null; start: 'edit' | 'charge' | 'type' | 'copy'; ports: LcPort[]; onClose: () => void; onSaved: () => void }) {
  const { items, types: all, currencies } = useLcLists()
  const phone = usePhone(); const who = party?.agent ? 'agent' : 'customer'
  const needItem = useCompanyKind() === 'rks'
  const uid = useId()
  const from0 = (r: LcSheet['rows'][number], i: number): Row => {
    const mine = !party || r.own
    return { key: `r${i}`, charge_id: r.charge_id, name: r.name, item: r.item_id, sac: r.sac ?? '', gst: String(r.gst), per: r.per, currency: r.currency, removed: false, std: r,
      amount: mine ? txt(r.amount) : '', amounts: Object.fromEntries(s.types.filter((t) => !party || r.own_types.includes(t.id)).map((t) => [t.id, txt(r.amounts[t.id])])) }
  }
  const blank = (): Row => ({ key: `n${++n}`, charge_id: null, name: '', item: null, sac: '', gst: '18', per: 'container', currency: 'INR', amount: '', amounts: {}, removed: false, std: null })
  const [rows, setRows] = useState<Row[]>(() => [...s.rows.map(from0), ...(start === 'charge' || !s.rows.length ? [blank()] : [])])
  const [types, setTypes] = useState<LcType[]>(s.types)
  const [from, setFrom] = useState(todayIst())
  const [until, setUntil] = useState(party ? s.rows.map((r) => r.own_to).filter(Boolean).sort()[0] ?? '' : '')
  const [err, setErr] = useState<Record<string, string>>({})
  const [bad, setBad] = useState(''); const [other, setOther] = useState<string | null>(null); const [copy, setCopy] = useState(start === 'copy')
  const box = useRef<HTMLDivElement>(null)
  // the types the ports use most, until a rate names one
  useEffect(() => { if (!s.types.length && all.length) setTypes((t) => (t.length ? t : all.filter((x) => ['20GP', '40HC'].includes(x.name)))) }, [all, s.types.length])
  // who else has it open: asked now and every minute
  useEffect(() => {
    const ask = () => void editingMark(s.port.id, s.dir, party?.id ?? null).then(setOther, () => undefined)
    ask(); const t = setInterval(ask, 60000)
    return () => { clearInterval(t); void editingMark(s.port.id, s.dir, party?.id ?? null, true).catch(() => undefined) }
  }, [s.port.id, s.dir, party?.id])
  useEffect(() => {
    const el = box.current
    const want = start === 'type' ? el?.querySelector<HTMLElement>('[data-lc="type"]') : start === 'charge' ? [...(el?.querySelectorAll<HTMLElement>('[data-lc="name"]') ?? [])].pop() : el?.querySelector<HTMLElement>('input.lc-num')
    want?.focus()
  }, [start])
  const patch = (k: string, p: Partial<Row>) => { setRows((l) => l.map((r) => (r.key === k ? { ...r, ...p } : r))); setErr({}) }
  const itemOf = (name: string) => items.find((i) => i.name.trim().toUpperCase() === name.trim().toUpperCase())
  const dirty = useRef(false)
  // a typing mistake of a zero or more goes into invoices by itself: rates far from the old ones are listed, old and new, and saved on a second press
  const far = shown0(rows).flatMap((r) => {
    const o = r.std && from0(r.std, 0), cells: [string, string, string, number | null | undefined][] = r.per === 'container' ? types.map((t) => [t.name, r.amounts[t.id] ?? '', o?.amounts[t.id] ?? '', r.std?.std_amounts[t.id]]) : [[`per ${PER[r.per]}`, r.amount, o?.amount ?? '', r.std?.std_amount]]
    return cells.flatMap(([what, now, was, std]) => {
      const v = readAmount(now); if (typeof v !== 'number' || !v || (r.std && r.per === r.std.per && r.currency === r.std.currency && v === readAmount(was))) return []
      const old = r.std && r.per === r.std.per ? (r.currency === r.std.currency ? readAmount(was) || null : null) ?? (party && r.currency === r.std.std_currency ? std : null) : null
      const say = `${r.name.trim() || 'New charge'}, ${what}: `
      return typeof old === 'number' ? (farOff(old, v) ? [`${say}${amt(old)} to ${amt(v)} ${r.currency}`] : []) : v >= LARGE_FIRST_RATE ? [`${say}${amt(v)} ${r.currency}, a new rate`] : []
    })
  })
  const [seen, setSeen] = useState(''); const farKey = far.join('|'), asked = !!far.length && seen === farKey
  const untilTyped = useRef(false)
  const shown = rows.filter((r) => !r.removed)
  const left = useMemo(() => all.filter((t) => !types.some((x) => x.id === t.id)), [all, types])

  const save = async () => {
    if (stopAtBadDate(box.current)) throw new Error('not saved') // the words stand under the date; the button then shows no tick
    const e: Record<string, string> = {}
    const names = new Set<string>()
    // only what was changed is saved. When nothing was changed and the day is earlier than the rates themselves, the person moves all of them to that day.
    const opened = (r: Row) => (r.std ? from0(r.std, 0) : null)
    const same = (r: Row) => { const o = opened(r); return !!o && !r.removed && sameTyped(r, o) }
    const none = rows.every((r) => same(r) || (!r.charge_id && !r.name.trim()))
    const starts = (r: Row) => (party ? r.std?.own_from : s.from)
    const change = (r: Row) => !same(r) || (none && !!from && from < (starts(r) ?? '')) || (!!party && untilTyped.current && !!r.std?.own)
    let then: LcSheet | null = null
    if (from && from !== s.date && rows.some((r) => r.std && !r.removed && !none && change(r))) {
      try { then = await loadSheet(s.port.id, s.dir, party, from) } catch (x) { setBad((x as Error).message); throw x }
    }
    const out = rows.map((typed) => {
      if (!change(typed)) { if (typed.name.trim()) names.add(typed.name.trim().toUpperCase()); return null }
      const o = opened(typed), day = then && o && !typed.removed ? onThatDay(typed, o, then.rows.find((x) => x.charge_id === typed.charge_id), !!party) : typed
      if (!day) { e[`${typed.key}/${typed.per === 'container' ? types[0]?.id ?? 'name' : 'one'}`] = `On ${fmtDate(from)} ${typed.name} has another currency or another "per". Choose another start date, or type the whole row`; return null }
      const r: Row = { ...typed, ...day }
      const nm = r.name.trim(); const base = { charge_id: r.charge_id, item_id: itemOf(nm)?.id ?? r.item, name: nm, sac: r.sac.trim() || null, gst: Number(r.gst) || 0, per: r.per, currency: r.currency }
      if (r.removed) return r.charge_id ? { ...base, removed: true } : null
      const cells = r.per === 'container' ? [...new Set([...types.map((t) => t.id), ...Object.keys(r.amounts)])].map((t) => [t, readAmount(r.amounts[t] ?? '')] as const) : []
      const one = r.per === 'container' ? '' : readAmount(r.amount)
      if (!nm && !r.charge_id) { if (cells.some(([, v]) => v !== '') || one !== '') e[`${r.key}/name`] = 'Choose the charge'; return null }
      if (names.has(nm.toUpperCase())) e[`${r.key}/name`] = 'This charge is on the list twice'; names.add(nm.toUpperCase())
      if (!r.charge_id && needItem && !itemOf(nm)) e[`${r.key}/name`] = 'Pick a charge from the Invoice items list'
      if (/(ocean|sea|air) ?freight/i.test(nm)) e[`${r.key}/name`] = 'Freight is not a local charge'
      for (const [id, v] of cells) if (v === null) e[`${r.key}/${id}`] = 'Type a number'; else if (v === 0 && !party) e[`${r.key}/${id}`] = 'Leave it empty for no charge'
      if (one === null) e[`${r.key}/one`] = 'Type a number'; else if (one === 0 && !party) e[`${r.key}/one`] = 'Leave it empty for no charge'
      const empty = r.per === 'container' ? cells.every(([, v]) => v === '') : one === ''
      if (empty && !party) e[`${r.key}/${r.per === 'container' ? types[0]?.id ?? 'name' : 'one'}`] = 'Type a rate, or remove the charge'
      if (empty && party) return r.std?.own ? { ...base, removed: true } : null
      return r.per === 'container' ? { ...base, amounts: Object.fromEntries(cells.filter(([, v]) => typeof v === 'number')) as Record<string, number> } : { ...base, amount: one as number }
    }).filter((x): x is NonNullable<typeof x> => !!x)
    if (!from) e.from = 'Choose the start date'
    if (until && from && until < from) e.until = 'The end is before the start'
    setErr(e); setBad('')
    const first = Object.keys(e)[0]
    if (first) { setBad(`${Object.keys(e).length === 1 ? 'One box needs' : `${Object.keys(e).length} boxes need`} a correction. Nothing is saved yet.`); requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()); throw new Error('not saved') } // the button then shows no tick
    if (!out.length) { setBad('Nothing to save yet.'); throw new Error('not saved') }
    if (far.length && !asked) { setSeen(farKey); throw new Error('not saved') }
    try {
      const r = await saveRates({ port_id: s.port.id, direction: s.dir, party_id: party && !party.agent ? party.id : null, ...(party?.agent ? { agent_id: party.id } : {}), valid_from: from, valid_to: party ? until || null : null, stamp: s.stamp, rows: out })
      toastOk(r.saved ? `Saved from ${fmtDate(from)}. ${r.next ? `From ${fmtDate(r.next)} the later rates apply.` : 'Older rates stay for older bookings.'}` : 'Nothing was different, so nothing was saved.')
      onSaved()
    } catch (x) { setBad((x as Error).message); throw x }
  }
  const field = (id: string, el: (a: { 'aria-invalid'?: boolean; 'aria-describedby'?: string }) => React.ReactNode) => (
    <>{el(err[id] ? { 'aria-invalid': true, 'aria-describedby': `${uid}${id}` } : {})}{err[id] && <span id={`${uid}${id}`} className="mt-1 block text-[12px] font-medium text-danger">{err[id]}</span>}</>
  )
  const num = (r: Row, id: string, value: string, set: (v: string) => void, label: string, std?: number | null) => field(`${r.key}/${id}`, (a) => (
    <input {...a} className={`lc-input lc-num ${party && value.trim() ? 'lc-own' : ''}`} inputMode="decimal" autoComplete="off" value={value} aria-label={label} placeholder={party ? amt(std) || undefined : undefined} onChange={(ev) => { dirty.current = true; set(ev.target.value) }} />))
  const nameBox = (r: Row) => (r.charge_id
    ? <span className="font-semibold">{r.name}{r.sac && <span className="block text-[12px] font-normal text-text-muted">SAC {r.sac}</span>}</span>
    : field(`${r.key}/name`, (a) => (
      <><input {...a} data-lc="name" list={`${uid}items`} className="lc-input w-full min-w-[220px]" value={r.name} aria-label="Charge" placeholder={needItem ? 'Pick from the Invoice items list' : 'Name of the charge'} onChange={(ev) => { dirty.current = true; const it = itemOf(ev.target.value); patch(r.key, { name: ev.target.value, item: it?.id ?? null, sac: it?.sac_hsn ?? '', ...(it ? { gst: String(it.gst_rate) } : {}) }) }} />
        {r.name.trim() && !itemOf(r.name) && !needItem && <NoItem />}{r.sac && itemOf(r.name) && <span className="block text-[12px] text-text-muted">SAC {r.sac}</span>}</>)))
  const perBox = (r: Row) => (party && r.charge_id ? <span>{PER[r.per]}</span> : <select className="lc-input" aria-label={`Per, ${r.name || 'new charge'}`} value={r.per} onChange={(ev) => patch(r.key, { per: ev.target.value as Per })}>{(Object.keys(PER) as Per[]).map((p) => <option key={p} value={p}>{PER[p]}</option>)}</select>)
  const curBox = (r: Row) => (party && r.charge_id ? <span>{r.currency}</span> : <select className="lc-input" aria-label={`Currency, ${r.name || 'new charge'}`} value={r.currency} onChange={(ev) => patch(r.key, { currency: ev.target.value })}>{currencies.map((c) => <option key={c}>{c}</option>)}</select>)
  const gstBox = (r: Row) => (r.item || r.charge_id || itemOf(r.name) ? <span>{Number(r.gst)}%</span> : <select className="lc-input" aria-label={`GST %, ${r.name || 'new charge'}`} value={r.gst} onChange={(ev) => patch(r.key, { gst: ev.target.value })}>{GST_RATES.map((g) => <option key={g} value={g}>{g}%</option>)}</select>)
  const cut = (r: Row) => (party && r.charge_id ? null : <button type="button" aria-label={`Remove ${r.name || 'this row'}`} title={r.charge_id ? 'Remove from the date below. Older bookings keep it.' : 'Remove this row'} onClick={() => setRows((l) => (r.charge_id ? l.map((x) => (x.key === r.key ? { ...x, removed: true } : x)) : l.filter((x) => x.key !== r.key)))} className="flex h-10 w-10 items-center justify-center rounded-btn text-text-muted hover:text-danger max-md:h-11 max-md:w-11"><X size={16} /></button>)
  useLeaveGuard(() => dirty.current, 'Leave without saving the rates you typed?', 'all')
  const close = () => { if (!dirty.current || window.confirm('Leave without saving the rates you typed?')) onClose() }

  return (
    <div ref={box} className="space-y-4" data-testid="lc-edit">
      <datalist id={`${uid}items`}>{items.map((i) => <option key={i.id} value={i.name} />)}</datalist>
      {other && <Say bad>{other} is changing these rates now. Wait until it is saved, or yours will be refused.</Say>}
      {!phone && <div className="overflow-x-auto">
        <table className="lc-table">
          <thead><tr><th scope="col">Charge</th><th scope="col">Per</th>{types.map((t) => <th scope="col" key={t.id} className="r">{t.name}</th>)}<th scope="col">Currency</th><th scope="col">GST</th><th><span className="sr-only">Remove</span></th></tr></thead>
          <tbody>{shown.map((r) => (
            <tr key={r.key}><td>{nameBox(r)}</td><td>{perBox(r)}</td>
              {r.per === 'container' ? types.map((t) => <td key={t.id} className="r">{num(r, t.id, r.amounts[t.id] ?? '', (v) => patch(r.key, { amounts: { ...r.amounts, [t.id]: v } }), `${r.name || 'New charge'}, ${t.name}`, r.std?.std_amounts[t.id])}</td>)
                : <td className="r" colSpan={Math.max(types.length, 1)}>{num(r, 'one', r.amount, (v) => patch(r.key, { amount: v }), `${r.name || 'New charge'}, per ${PER[r.per]}`, r.std?.std_amount)} <span className="text-text-muted">per {PER[r.per]}</span></td>}
              <td>{curBox(r)}</td><td>{gstBox(r)}</td><td className="r">{cut(r)}</td></tr>))}</tbody>
        </table>
      </div>}
      {phone && <ul className="space-y-3">{shown.map((r) => (
        <li key={r.key} className="rounded-card border border-border p-3">
          <div className="flex items-start gap-2"><div className="min-w-0 flex-1 text-[15px]">{nameBox(r)}</div>{cut(r)}</div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-[14px]"><div><span className="block text-[13px] text-text-muted">Per</span>{perBox(r)}</div><div><span className="block text-[13px] text-text-muted">Currency</span>{curBox(r)}</div>
            {r.per === 'container' ? types.map((t) => <div key={t.id}><span className="block text-[13px] text-text-muted">{t.name}</span>{num(r, t.id, r.amounts[t.id] ?? '', (v) => patch(r.key, { amounts: { ...r.amounts, [t.id]: v } }), `${r.name || 'New charge'}, ${t.name}`, r.std?.std_amounts[t.id])}</div>)
              : <div><span className="block text-[13px] text-text-muted">Per {PER[r.per]}</span>{num(r, 'one', r.amount, (v) => patch(r.key, { amount: v }), `${r.name || 'New charge'}, per ${PER[r.per]}`, r.std?.std_amount)}</div>}</div>
        </li>))}</ul>}
      {rows.some((r) => r.removed) && <p className="text-[14px] text-text">Removed from the start date: {rows.filter((r) => r.removed).map((r) => r.name).join(', ')}. <button type="button" className="font-semibold text-link underline" onClick={() => setRows((l) => l.map((r) => ({ ...r, removed: false })))}>Put back</button></p>}
      <div className="flex flex-wrap items-end gap-2">
        <Act onClick={() => { setRows((l) => [...l, blank()]); requestAnimationFrame(() => ([...(box.current?.querySelectorAll<HTMLElement>('[data-lc="name"]') ?? [])].pop())?.focus()) }}>+ Charge</Act>
        {left.length > 0 && <select data-lc="type" className="lc-input" aria-label="Add a container type" value="" onChange={(ev) => { const t = all.find((x) => x.id === ev.target.value); if (t) setTypes((l) => [...l, t]) }}><option value="">+ Container type</option>{left.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}
        {!party && <Act onClick={() => setCopy(true)}>Copy from another port</Act>}
      </div>
      {far.length > 0 && <div role="status" data-testid="lc-far" className="rounded-btn border border-border bg-was px-3 py-2 text-[14px] text-[color:var(--note-amber)]"><b>{asked ? 'Is this right? Press save again if it is.' : 'Far from the old rate. Please check:'}</b><ul className="mt-1 list-disc pl-5">{far.map((x) => <li key={x}>{x}</li>)}</ul></div>}
      <div className="flex flex-wrap items-start gap-3 border-t border-border pt-4">
        <div className="text-[13px] text-text-muted"><span className="mb-1 block">These rates start on</span>{field('from', () => <DateInput value={from} onChange={setFrom} aria-label="These rates start on" />)}</div>
        {party && <div className="text-[13px] text-text-muted"><span className="mb-1 block">Until (empty = until changed)</span>{field('until', () => <DateInput value={until} onChange={(d) => { untilTyped.current = true; setUntil(d) }} aria-label="Until, empty means until changed" />)}</div>}
        <div className="flex gap-2 md:mt-5"><Act main id="lc-save" onClick={save}>{asked ? 'Yes, save these rates' : 'Save rates'}</Act><Act onClick={close}>Cancel</Act></div>
      </div>
      <p className="text-[13px] text-text-muted">{from && from < todayIst() ? `Bookings that sailed or arrived from ${fmtDate(from)} on use these rates too, if they are not billed yet. ` : ''}{party ? ('An empty box follows the standard rate, shown in grey. 0 means free for this ' + who + '.' + (until ? ` After ${fmtDate(until)} this ${who}'s rate of before applies again. If there was none, the standard rate, if the port has one.` : '')) : 'An empty box means no charge for that container type. Older bookings keep the older rates.'}{s.last && ` Last saved by ${s.last.by ?? 'a person'}, ${fmtDateTime(s.last.at)}.`}</p>
      {bad && <Say bad>{bad}</Say>}
      {copy && <CopyPort ports={ports} here={{ id: s.port.id, dir: s.dir }} onClose={() => setCopy(false)} onCopy={(x) => {
        dirty.current = true; setCopy(false)
        setTypes((l) => [...l, ...x.types.filter((t) => !l.some((y) => y.id === t.id))])
        setRows((l) => {
          const have = l.filter((r) => r.charge_id || r.name.trim())
          const up = have.map((r) => { const m = x.rows.find((y) => y.charge_id === r.charge_id); if (!m || r.removed || m.per !== r.per || m.currency !== r.currency) return r
            return { ...r, amount: r.amount.trim() || txt(m.amount), amounts: { ...Object.fromEntries(Object.entries(m.amounts).map(([k, v]) => [k, String(v)])), ...Object.fromEntries(Object.entries(r.amounts).filter(([, v]) => v.trim())) } } })
          return [...up, ...x.rows.filter((m) => !have.some((r) => r.charge_id === m.charge_id)).map((m) => ({ key: `c${++n}`, charge_id: m.charge_id, name: m.name, item: m.item_id, sac: m.sac ?? '', gst: String(m.gst), per: m.per, currency: m.currency, amount: txt(m.amount), amounts: Object.fromEntries(Object.entries(m.amounts).map(([k, v]) => [k, String(v)])), removed: false, std: null }))]
        })
      }} />}
    </div>
  )
}
