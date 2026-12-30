import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ChevronRight, X } from 'lucide-react'
import { Card } from '../ui/Card'
import { DateInput } from '../ui/DateInput'
import { DialogFocus } from '../ui/DialogFocus'
import { Modal } from '../ui/Modal'
import { toastOk } from '../ui/Toast'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { stopAtBadDate } from '../../lib/badDate'
import { useLeaveGuard } from '../../lib/leaveGuard'
import { todayIst } from '../../lib/localCharges'
import { draftOf, loadTerminalHistory, loadTerminals, newKey, readDraft, saveTerminal, ttCurs, ttDay, ttMoney, type Terminal, type TtCharge, type TtDraftBlock, type TtDraftRow, type TtPast, type TtStorage } from '../../lib/terminalTariff'
import { Act, Say } from './bits'

/**
 * NVOCC, Local charges, Terminal tariff (Siddharth, 28 Dec): a card per terminal, and inside it the charges, THC and storage we pay there, 20' and 40'.
 * Admins change it, Accounts see it (SQL 4024). A change is a new tariff from its date; the older one stays readable.
 */
export function TerminalTariff() {
  const [sp, setSp] = useSearchParams(); const code = sp.get('t')
  const [data, setData] = useState<{ can_edit: boolean; terminals: Terminal[] } | null>(null); const [bad, setBad] = useState(''); const [adding, setAdding] = useState(false)
  const load = useCallback(async () => { try { setData(await loadTerminals()); setBad('') } catch (e) { setBad((e as Error).message) } }, [])
  useEffect(() => { void load() }, [load])
  const go = (t: string | null) => setSp((o) => { const x = new URLSearchParams(o); if (t) x.set('t', t); else x.delete('t'); return x })
  if (bad) return <Say bad>{bad}</Say>
  if (!data) return <p className="py-6 text-[14px] text-text-muted" role="status">Loading…</p>
  const one = data.terminals.find((t) => t.code === code)
  if (one || adding) return <OneTerminal key={one?.id ?? 'new'} t={adding ? null : one!} all={data.terminals} canEdit={data.can_edit} go={go} onClose={() => { setAdding(false) }} onSaved={async (c) => { setAdding(false); await load(); go(c) }} />
  const places = [...new Set(data.terminals.map((t) => t.place))]
  return (
    <div className="space-y-6" data-testid="tt-cards">
      {!data.terminals.length && <Say>No terminal has a tariff yet.</Say>}
      {places.map((p) => (
        <section key={p}><h2 className="mb-2.5 text-[16px] font-semibold text-text">{p}</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{data.terminals.filter((t) => t.place === p).map((t) => <TerminalCard key={t.id} t={t} onOpen={() => go(t.code)} />)}</div></section>))}
      {data.can_edit && <Act id="tt-add" onClick={() => { go(null); setAdding(true) }}>+ Terminal</Act>}
    </div>
  )
}

function TerminalCard({ t, onOpen }: { t: Terminal; onOpen: () => void }) {
  const thc = t.charges.find((c) => c.part === 'thc' && /laden local/i.test(c.name)) ?? t.charges.find((c) => c.part === 'thc')
  const other = t.charges.filter((c) => c.part === 'charge').length
  return (
    <button type="button" onClick={onOpen} data-testid={`tt-${t.code}`} className="flex w-full items-center gap-3 rounded-card border border-border bg-surface p-4 text-left transition-colors hover:border-accent hover:bg-surface-2">
      <span className="min-w-0 flex-1"><span className="block text-[17px] font-semibold text-text">{t.code}</span><span className="block text-[13px] text-text-muted">{t.name}</span>
        {thc ? <span className="mt-3 block text-[13px] text-text-muted">THC, laden local<span className="block text-[14px] font-semibold tabular-nums text-text">20' {ttMoney(thc.cur, thc.a20)}<span className="mx-2 font-normal text-text-muted">·</span>40' {ttMoney(thc.cur, thc.a40)}</span></span>
          : <span className="mt-3 block text-[14px] text-text">Storage only</span>}
        <span className="mt-1.5 block text-[13px] text-text-muted">{[other ? `${other} charges` : '', t.storage.length && thc ? 'storage by days' : ''].filter(Boolean).join(' and ') || (t.storage.length ? 'By days' : 'Nothing typed yet')}{t.next ? `. New tariff from ${fmtDate(t.next)}` : ''}</span></span>
      <ChevronRight size={18} className="shrink-0 text-text-muted" aria-hidden />
    </button>)
}

const EMPTY = { charges: [] as TtCharge[], storage: [] as TtStorage[] }
function OneTerminal({ t, all, canEdit, go, onClose, onSaved }: { t: Terminal | null; all: Terminal[]; canEdit: boolean; go: (c: string | null) => void; onClose: () => void; onSaved: (code: string) => Promise<void> }) {
  const [edit, setEdit] = useState(!t); const [hist, setHist] = useState(false); const [d, setD] = useState(() => draftOf(t ?? EMPTY))
  const [from, setFrom] = useState(todayIst()); const [note, setNote] = useState(t?.note ?? ''); const [head, setHead] = useState({ code: t?.code ?? '', name: t?.name ?? '', place: t?.place ?? 'Nhava Sheva' })
  const [bad, setBad] = useState(''); const box = useRef<HTMLDivElement>(null)
  const asIs = useRef(''); const now = JSON.stringify([d, note, head]); if (!asIs.current) asIs.current = now
  const typed = now !== asIs.current
  const start = () => { const was = draftOf(t ?? EMPTY); setD(was); setNote(t?.note ?? ''); asIs.current = JSON.stringify([was, t?.note ?? '', head]); setBad(''); setEdit(true) }
  useLeaveGuard(edit && typed, 'Leave without saving what you typed?', 'links')
  const leave = (then: () => void) => { if (!edit || !typed || window.confirm('Leave without saving what you typed?')) then() }
  const save = async () => {
    if (stopAtBadDate(box.current)) throw new Error('not saved')
    const r = readDraft(d.rows, d.blocks)
    if ('bad' in r) { setBad(r.bad); throw new Error('not saved') }
    try { await saveTerminal({ opened: t?.id ?? null, code: head.code.trim().toUpperCase(), name: head.name.trim(), place: head.place.trim(), from, ...r, note: note.trim() || null }) } catch (e) { setBad((e as Error).message); throw e }
    toastOk(`Tariff of ${head.code.trim().toUpperCase()} saved`); await onSaved(head.code.trim().toUpperCase())
  }
  const row = (k: string, p: Partial<TtDraftRow>) => { setBad(''); setD((x) => ({ ...x, rows: x.rows.map((r) => (r.key === k ? { ...r, ...p } : r)) })) }
  const block = (k: string, f: (b: TtDraftBlock) => TtDraftBlock) => { setBad(''); setD((x) => ({ ...x, blocks: x.blocks.map((b) => (b.key === k ? f(b) : b)) })) }
  return (
    <div className="space-y-3.5" ref={box} data-testid="tt-one">
      <nav className="flex flex-wrap gap-1.5" aria-label="Terminals"><button type="button" className="lc-chip !text-link" onClick={() => leave(() => { onClose(); go(null) })}>All terminals</button>
        {all.map((x) => <button key={x.id} type="button" className="lc-chip" aria-current={x.code === t?.code ? 'true' : undefined} onClick={() => x.code !== t?.code && leave(() => { onClose(); go(x.code) })}>{x.code}</button>)}</nav>
      <Card className="p-4 md:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          {t ? <div className="min-w-0"><h2 className="text-[20px] font-semibold text-text">{t.code}</h2><p className="text-[14px] text-text-muted">{t.name}{t.place && !t.name.includes(t.place) ? `, ${t.place}` : ''}. {t.from <= todayIst() ? 'From' : 'Starts on'} {fmtDate(t.from)}{t.next ? `, a new one from ${fmtDate(t.next)}` : ''}.</p></div>
            : <div className="grid flex-1 gap-3 sm:grid-cols-3">{([['code', 'Short name', 'NSICT'], ['name', 'Name', 'Name of the terminal'], ['place', 'Port', 'Nhava Sheva']] as const).map(([k, l, ph]) => <label key={k} className="text-[14px] text-text">{l}<input className="lc-input mt-1 block w-full" value={head[k]} placeholder={ph} onChange={(e) => { setBad(''); setHead({ ...head, [k]: e.target.value }) }} /></label>)}</div>}
          {t && !edit && <div className="flex gap-2"><Act id="tt-history" onClick={() => setHist(true)}>History</Act>{canEdit && <Act main id="tt-edit" onClick={start}>Edit tariff</Act>}</div>}
        </div>
        {edit && <p className="mt-2 text-[14px] text-text-muted">Leave a box empty where the terminal has no rate. Saved as a new tariff from the date below; the one of now stays in the history.</p>}
      </Card>
      {edit ? <>
        <EditRows title="Charges" part="charge" rows={d.rows} set={row} add={() => setD((x) => ({ ...x, rows: [...x.rows, blank('charge', x.rows)] }))} out={(k) => setD((x) => ({ ...x, rows: x.rows.filter((r) => r.key !== k) }))} />
        <EditRows title="THC" part="thc" rows={d.rows} set={row} add={() => setD((x) => ({ ...x, rows: [...x.rows, blank('thc', x.rows)] }))} out={(k) => setD((x) => ({ ...x, rows: x.rows.filter((r) => r.key !== k) }))} />
        <Card className="p-4 md:p-5"><h3 className="text-[16px] font-semibold text-text">Storage, per container per day</h3><p className="text-[14px] text-text-muted">Type free for free days.</p>
          <div className="mt-3 grid gap-x-8 gap-y-6 lg:grid-cols-2">{d.blocks.map((b) => <EditBlock key={b.key} b={b} set={(f) => block(b.key, f)} out={() => setD((x) => ({ ...x, blocks: x.blocks.filter((y) => y.key !== b.key) }))} />)}</div>
          <button type="button" className="mt-4 min-h-6 text-[14px] font-semibold text-link hover:underline" onClick={() => setD((x) => ({ ...x, blocks: [...x.blocks, { key: newKey(), title: '', cur: x.blocks.at(-1)?.cur ?? 'INR', days: [{ key: newKey(), d: '', a20: '', a40: '' }] }] }))}>+ Storage block</button></Card>
        <Card className="sticky bottom-0 z-10 p-4"><label className="block text-[14px] text-text">Note<input className="lc-input mt-1 block w-full" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></label>
          {bad && <p role="alert" className="mt-2 text-[14px] text-danger">{bad}</p>}
          <div className="mt-3 flex flex-wrap items-end justify-between gap-3"><label className="text-[14px] text-text">Starts on<span className="mt-1 block"><DateInput value={from} onChange={setFrom} aria-label="Starts on" /></span></label>
            <div className="flex gap-2"><Act onClick={() => leave(() => { if (t) setEdit(false); else onClose() })}>Cancel</Act><Act main id="tt-save" onClick={save}>Save tariff</Act></div></div></Card>
      </> : t && <>
        {t.note && <Say>{t.note}</Say>}
        <Tariff charges={t.charges} storage={t.storage} />
        <p className="text-[13px] text-text-muted">Saved by {t.by ?? 'a person'}, {fmtDateTime(t.at)}</p>
      </>}
      {hist && t && <Past code={t.code} onClose={() => setHist(false)} />}
    </div>
  )
}
const blank = (part: 'charge' | 'thc', rows: TtDraftRow[]): TtDraftRow => ({ key: newKey(), name: '', part, cur: rows.filter((r) => r.part === part).at(-1)?.cur ?? 'INR', a20: '', a40: '' })

/** the three parts to read: charges and THC side by side on a wide screen, storage under them */
function Tariff({ charges, storage }: { charges: TtCharge[]; storage: TtStorage[] }) {
  const part = (title: string, l: TtCharge[]) => l.length > 0 && (
    <Card className="p-4 md:p-5"><h3 className="text-[16px] font-semibold text-text">{title}</h3><p className="text-[13px] text-text-muted">In {ttCurs(l)}, per container</p>
      <table className="lc-table tt mt-2"><thead><tr><th scope="col">Charge</th><th scope="col" className="r">20'</th><th scope="col" className="r">40'</th></tr></thead>
        <tbody>{l.map((c, i) => <tr key={i}><th scope="row">{c.name}</th>{c.one ? <td className="r" colSpan={2}>{ttMoney(c.cur, c.a20) || <None />} <span className="text-text-muted">{c.one}</span></td> : <><td className="r">{ttMoney(c.cur, c.a20) || <None />}</td><td className="r">{ttMoney(c.cur, c.a40) || <None />}</td></>}</tr>)}</tbody></table></Card>)
  return (
    <>
      {charges.length > 0 && <div className="grid items-start gap-3.5 lg:grid-cols-2">{part('Charges', charges.filter((c) => c.part === 'charge'))}{part('THC', charges.filter((c) => c.part === 'thc'))}</div>}
      {storage.length > 0 && <Card className="p-4 md:p-5"><h3 className="text-[16px] font-semibold text-text">Storage</h3><p className="text-[13px] text-text-muted">In {ttCurs(storage)}, per container per day</p>
        <div className="mt-3 gap-x-8 lg:columns-2 xl:columns-3">{storage.map((b, i) => (
          <section key={i} className="mb-6 break-inside-avoid"><h4 className="text-[14px] font-semibold text-text">{b.title}</h4>
            <table className="lc-table tt mt-1"><thead><tr><th scope="col">Days</th><th scope="col" className="r">20'</th><th scope="col" className="r">40'</th></tr></thead>
              <tbody>{b.days.map((d, j) => <tr key={j}><th scope="row">{d.d}</th><td className="r">{ttDay(b.cur, d.a20) || <None />}</td><td className="r">{ttDay(b.cur, d.a40) || <None />}</td></tr>)}</tbody></table></section>))}</div></Card>}
      {!charges.length && !storage.length && <Say>Nothing typed yet.</Say>}
    </>)
}
const None = () => <span className="text-text-muted"><span aria-hidden="true">–</span><span className="sr-only">Not typed</span></span>

const Cur = ({ v, set, name }: { v: string; set: (c: string) => void; name: string }) => <select className="lc-input" aria-label={`Currency of ${name || 'this row'}`} value={v} onChange={(e) => set(e.target.value)}><option value="INR">₹</option><option value="USD">$</option></select>
const Num = ({ v, set, name }: { v: string; set: (c: string) => void; name: string }) => <input className="lc-input lc-num" inputMode="decimal" value={v} aria-label={name} onChange={(e) => set(e.target.value)} />
const Out = ({ name, go }: { name: string; go: () => void }) => <button type="button" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-btn text-text-muted hover:bg-surface-2 hover:text-danger" aria-label={`Take out ${name || 'this row'}`} title="Take out" onClick={go}><X size={15} /></button>
function EditRows({ title, part, rows, set, add, out }: { title: string; part: 'charge' | 'thc'; rows: TtDraftRow[]; set: (k: string, p: Partial<TtDraftRow>) => void; add: () => void; out: (k: string) => void }) {
  return (
    <Card className="p-4 md:p-5"><h3 className="text-[16px] font-semibold text-text">{title}</h3>
      <ul className="mt-2 divide-y divide-border">{rows.filter((r) => r.part === part).map((r) => (
        <li key={r.key} className="flex flex-wrap items-center gap-2 py-2" data-testid="tt-row"><input className="lc-input min-w-[12rem] flex-1" aria-label="Charge" placeholder="Name of the charge" value={r.name} maxLength={120} onChange={(e) => set(r.key, { name: e.target.value })} />
          <Cur v={r.cur} set={(cur) => set(r.key, { cur })} name={r.name} /><Num v={r.a20} set={(a20) => set(r.key, { a20 })} name={r.one ? `${r.name}, ${r.one}` : `${r.name}, 20'`} />
          {r.one ? <span className="w-[100px] text-[13px] text-text-muted">{r.one}</span> : <Num v={r.a40} set={(a40) => set(r.key, { a40 })} name={`${r.name}, 40'`} />}<Out name={r.name} go={() => out(r.key)} /></li>))}</ul>
      <button type="button" className="mt-3 min-h-6 text-[14px] font-semibold text-link hover:underline" onClick={add}>+ {part === 'thc' ? 'THC' : 'Charge'}</button></Card>)
}
function EditBlock({ b, set, out }: { b: TtDraftBlock; set: (f: (b: TtDraftBlock) => TtDraftBlock) => void; out: () => void }) {
  const day = (k: string, p: Partial<TtDraftBlock['days'][number]>) => set((x) => ({ ...x, days: x.days.map((d) => (d.key === k ? { ...d, ...p } : d)) }))
  return (
    <section><div className="flex items-center gap-2"><input className="lc-input min-w-0 flex-1 font-semibold" aria-label="Heading" placeholder="Loaded import containers" value={b.title} onChange={(e) => set((x) => ({ ...x, title: e.target.value }))} /><Cur v={b.cur} set={(cur) => set((x) => ({ ...x, cur }))} name={b.title} /><Out name={b.title} go={out} /></div>
      <ul className="mt-1">{b.days.map((d) => <li key={d.key} className="flex items-center gap-2 py-1"><input className="lc-input min-w-0 flex-1" aria-label="Days" placeholder="4 - 15 days" value={d.d} onChange={(e) => day(d.key, { d: e.target.value })} /><Num v={d.a20} set={(a20) => day(d.key, { a20 })} name={`${d.d}, 20'`} /><Num v={d.a40} set={(a40) => day(d.key, { a40 })} name={`${d.d}, 40'`} /><Out name={d.d} go={() => set((x) => ({ ...x, days: x.days.filter((y) => y.key !== d.key) }))} /></li>)}</ul>
      <button type="button" className="mt-1 min-h-6 text-[13px] font-semibold text-link hover:underline" onClick={() => set((x) => ({ ...x, days: [...x.days, { key: newKey(), d: '', a20: '', a40: '' }] }))}>+ Days</button></section>)
}

function Past({ code, onClose }: { code: string; onClose: () => void }) {
  const [l, setL] = useState<TtPast[] | null>(null); const [bad, setBad] = useState(''); const [open, setOpen] = useState<string | null>(null)
  useEffect(() => { let live = true; loadTerminalHistory(code).then((x) => { if (live) setL(x) }, (e: Error) => { if (live) setBad(e.message) }); return () => { live = false } }, [code])
  return <Modal open onClose={onClose} title={`${code}, saved tariffs`} footer={<Act onClick={onClose}>Close</Act>}><DialogFocus />{bad && <Say bad>{bad}</Say>}{!l && !bad && <p className="text-[14px] text-text-muted" role="status">Loading…</p>}
    <ul className="lc-dialog divide-y divide-border">{l?.map((x) => <li key={x.id} className="py-2.5 text-[14px] text-text"><button type="button" className="min-h-6 font-semibold text-link hover:underline" aria-expanded={open === x.id} onClick={() => setOpen(open === x.id ? null : x.id)}>From {fmtDate(x.from)}</button>
      <span className="text-text-muted">, saved by {x.by ?? 'a person'}, {fmtDateTime(x.at)}{x.replaced ? ', corrected later' : ''}</span>{open === x.id && <div className="mt-3 space-y-3">{x.note && <Say>{x.note}</Say>}<Tariff charges={x.charges} storage={x.storage} /></div>}</li>)}</ul></Modal>
}
