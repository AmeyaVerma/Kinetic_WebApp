import { lazy, Suspense, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Plus, X } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { toast } from '../ui/Toast'
import { gstinOffline } from '../../lib/gstinAutofill'
import { useCfsTenant, useRows } from '../../lib/cfs/core'
import { ErrorLine, Input, Lab, Select } from './ui'
import { capsName } from '../../lib/partyName'

/**
 * Fedrex pickers, RKS style (20 Dec, Siddharth: "why is the menu like this, fix it" and "make sure the drop down menu is the same format as rks,
 * and add new is there for all menus which are connected to the master").
 * The browser's own black suggestion list (datalist) and the plain browser list on master fields are gone. Every master-backed field is now the
 * RKS search list, in the Fedrex theme (light and dark):
 *  - names that start with the typed letters come first, then a word that starts with them, then any name that contains them; the letters are marked;
 *  - arrow keys, Enter, Esc and Tab work; × or Backspace in the empty box clears a field that may be blank;
 *  - "+ Add new “typed”" sits at the bottom of the list (and "+ Add new" by the label) wherever the field reads from a master;
 *  - the list floats above the page (so a table or a pop-up never cuts it off) and the "not in the master" note shows only once it is closed.
 * MasterPick keeps a typed name that matches no master (old job orders) and flags it; Pick holds an id, like a select.
 */
export interface Opt { id: string; name: string; sub?: string | null }

function rank(name: string, q: string): number {
  const t = name.toLowerCase()
  if (!q) return 1
  if (t === q) return 0
  if (t.startsWith(q)) return 1
  if (t.split(/[\s\-/(),.&]+/).some((w) => w.startsWith(q))) return 2
  if (t.includes(q)) return 3
  return 9
}
const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
function Marked({ name, q }: { name: string; q: string }) {
  if (!q) return <>{name}</>
  const t = name.toLowerCase()
  let at = t.startsWith(q) ? 0 : -1
  if (at < 0) { const m = t.match(new RegExp(`(^|[\\s\\-/(),.&])${esc(q)}`)); if (m && m.index !== undefined) at = m.index + m[1].length }
  if (at < 0) at = t.indexOf(q)
  if (at < 0) return <>{name}</>
  return <>{name.slice(0, at)}<b className="font-semibold text-acc">{name.slice(at, at + q.length)}</b>{name.slice(at + q.length)}</>
}
function filterOpts(opts: Opt[], term: string, max = 80) {
  return opts.map((o) => ({ o, r: rank(o.name, term) })).filter((x) => x.r < 9).sort((a, b) => a.r - b.r || a.o.name.localeCompare(b.o.name)).slice(0, max).map((x) => x.o)
}

/** Where the floating list goes: under the box, or above it when the page has no room below. */
function useFloat(open: boolean, anchor: RefObject<HTMLElement | null>) {
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number; max: number } | null>(null)
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const el = anchor.current; if (!el) return
      const r = el.getBoundingClientRect()
      const below = window.innerHeight - r.bottom - 8
      const width = Math.max(r.width, 256)
      const left = Math.min(r.left, window.innerWidth - width - 8)
      if (below < 220 && r.top > below) setPos({ left, width, bottom: window.innerHeight - r.top + 4, max: Math.min(288, r.top - 12) })
      else setPos({ left, width, top: r.bottom + 4, max: Math.min(288, below) })
    }
    place()
    window.addEventListener('scroll', place, true); window.addEventListener('resize', place)
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place) }
  }, [open, anchor])
  return pos
}

interface ListProps { id: string; open: boolean; anchor: RefObject<HTMLElement | null>; items: Opt[]; term: string; act: number; setAct: (i: number) => void; chosen?: string; onChoose: (o: Opt) => void
  none?: string | null; onNone?: () => void; addText?: string | null; onAdd?: () => void; empty: string; foot?: string | null }
/** The list itself, drawn like the RKS master picker's. Row 0 is the blank row when there is one, the add row is last. */
function DropList({ id, open, anchor, items, term, act, setAct, chosen, onChoose, none, onNone, addText, onAdd, empty, foot }: ListProps) {
  const pos = useFloat(open, anchor)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { ref.current?.querySelector<HTMLElement>(`[data-i="${act}"]`)?.scrollIntoView({ block: 'nearest' }) }, [act, open])
  if (!open || !pos) return null
  const off = none ? 1 : 0
  return createPortal(
    <div ref={ref} id={id} role="listbox" onMouseDown={(e) => e.preventDefault()} style={{ position: 'fixed', left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.max }}
      className="z-[200] overflow-y-auto rounded-btn border border-line bg-card shadow-lg">
      {none && <button type="button" data-i={0} onMouseEnter={() => setAct(0)} onClick={onNone} className={`block w-full border-b border-line px-3 py-2 text-left text-[12px] italic text-mut ${act === 0 ? 'bg-hov text-ink' : ''}`}>{none}</button>}
      {items.length === 0 && <p className="px-3 py-2.5 text-[12px] text-mut">{empty}</p>}
      {items.map((o, i) => (
        <button key={o.id} type="button" role="option" aria-selected={o.id === chosen} data-i={i + off} onMouseEnter={() => setAct(i + off)} onClick={() => onChoose(o)}
          className={`block w-full px-3 py-2 text-left text-[12px] text-ink ${act === i + off ? 'bg-hov' : ''} ${o.id === chosen ? 'font-semibold' : ''}`}>
          <Marked name={o.name} q={term} />{o.sub ? <span className="text-mut"> ({o.sub})</span> : null}
        </button>
      ))}
      {addText && <button type="button" data-i={items.length + off} onMouseEnter={() => setAct(items.length + off)} onClick={onAdd}
        className={`flex w-full items-center gap-1.5 border-t border-line px-3 py-2 text-left text-[12px] font-medium text-acc ${act === items.length + off ? 'bg-hov' : ''}`}><Plus size={12} aria-hidden="true" /> {addText}</button>}
      {foot && <p className="border-t border-line px-3 py-2 text-[11px] text-mut">{foot}</p>}
    </div>, document.body)
}

/** Arrow keys, Enter, Esc and Tab for both pickers. */
function useKeys(n: number, open: boolean, setOpen: (o: boolean) => void, act: number, setAct: (f: (a: number) => number) => void, run: (i: number) => void) {
  return (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) setOpen(true); else setAct((a) => Math.min(a + 1, n - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAct((a) => Math.max(a - 1, 0)) }
    else if (e.key === 'Enter' && open && n > 0) { e.preventDefault(); run(act) }
    else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false) }
    else if (e.key === 'Tab') setOpen(false)
  }
}

const Chevron = ({ open, show, onToggle, label }: { open: boolean; show: boolean; onToggle: () => void; label: string }) => !show ? null : (
  <button type="button" tabIndex={-1} aria-label={`Show the ${label} list`} onMouseDown={(e) => { e.preventDefault(); onToggle() }} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-mut hover:text-ink">
    <ChevronDown size={15} className={`transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
  </button>
)
const ClearBtn = ({ show, onClear, label }: { show: boolean; onClear: () => void; label: string }) => !show ? null : (
  <button type="button" tabIndex={-1} aria-label={`Clear ${label}`} title="Clear (back to blank)" onMouseDown={(e) => { e.preventDefault(); onClear() }} className="absolute right-7 top-1/2 -translate-y-1/2 rounded p-0.5 text-mut hover:bg-hov hover:text-ink"><X size={14} aria-hidden="true" /></button>
)

/** A master field that holds the NAME (job order: customer, CHA, line, vessel, voyage, consignee, shipper; purchase bill: vendor). */
export function MasterPick({ label, value, opts, disabled, wide, onPick, onAdd, hint, noun, addNote }: { label: string; value: string; opts: Opt[]; disabled?: boolean; wide?: boolean; onPick: (id: string, name: string) => void
  /** "+ Add new": opens that master's add form, with what was typed. */ onAdd?: (typed: string) => void; hint?: string | null; noun?: string
  /** Shown in the list instead of the add row, when the field reads from a master but cannot be added to here. */ addNote?: string }) {
  const lid = `mp-${useId().replace(/:/g, '')}`
  const what = noun ?? label.toLowerCase()
  const [open, setOpen] = useState(false)
  const [act, setAct] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const q = value.trim().toLowerCase()
  const hit = opts.find((o) => o.name.toLowerCase() === q)
  const term = hit ? '' : q
  const items = useMemo(() => filterOpts(opts, term), [opts, term])
  const canAdd = !!onAdd && !!q && !hit && !items.some((o) => rank(o.name, q) <= 1)
  useEffect(() => { setAct(0) }, [term])
  const pick = (o: Opt) => { onPick(o.id, o.name); setOpen(false) }
  const add = () => { setOpen(false); onAdd?.(value.trim()) }
  const keys = useKeys(items.length + (canAdd ? 1 : 0), open, setOpen, act, setAct, (i) => (i < items.length ? pick(items[i]) : add()))
  return (
    <div className={wide ? 'sm:col-span-2' : ''}>
      <div className="mb-1 flex items-center justify-between"><label htmlFor={lid} className="text-[12px] font-medium text-mut">{label}</label>{onAdd && !disabled && <button type="button" className="text-[12px] font-semibold text-acc hover:underline" onClick={() => onAdd(hit ? '' : value.trim())}>+ Add new</button>}</div>
      <div ref={box} className="relative">
        <Input id={lid} role="combobox" aria-expanded={open} aria-controls={`${lid}-list`} aria-autocomplete="list" autoComplete="off" disabled={disabled} value={value} placeholder={`Search ${what}...`} className={value && !disabled ? 'pr-14' : 'pr-8'}
          onChange={(e) => { const v = e.target.value; const m = opts.find((o) => o.name.toLowerCase() === v.trim().toLowerCase()); onPick(m?.id ?? '', m?.name ?? v); setOpen(true) }}
          onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={keys} />
        <ClearBtn show={!!value && !disabled} onClear={() => onPick('', '')} label={what} />
        <Chevron open={open} show={!disabled} onToggle={() => setOpen(!open)} label={what} />
      </div>
      <DropList id={`${lid}-list`} open={open && !disabled} anchor={box} items={items} term={term} act={act} setAct={setAct} chosen={hit?.id} onChoose={pick}
        addText={canAdd ? `Add new “${value.trim()}” to the ${what} master` : null} onAdd={add}
        empty={opts.length === 0 ? `No ${what} in the master yet.${onAdd ? ' Type a name to add one.' : ''}` : `No ${what} matches “${value.trim()}”.`}
        foot={!onAdd && q && !hit ? (addNote ?? null) : null} />
      {!open && value.trim() && !hit && <p className="mt-1 text-[12px] text-wa">Not in the master list. Pick one from the list{onAdd ? ' or use + Add new' : ''}.</p>}
      {hint && hit && <p className="mt-1 text-[12px] text-mut">{hint}</p>}
    </div>
  )
}

/** A picker that holds an id, like a select, drawn the RKS way. Put it inside a Lab. `none` is the blank row ("All", "Not linked", "Choose…"). */
export function Pick({ value, opts, onChange, none, placeholder, disabled, className, noun, onAdd, addNote, ariaLabel }: { value: string; opts: Opt[]; onChange: (id: string) => void; none?: string; placeholder?: string; disabled?: boolean; className?: string; noun: string
  onAdd?: (typed: string) => void; addNote?: string; ariaLabel?: string }) {
  const lid = `pk-${useId().replace(/:/g, '')}`
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [act, setAct] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const cur = opts.find((o) => o.id === value)
  const term = query.trim().toLowerCase()
  const items = useMemo(() => filterOpts(opts, term, 150), [opts, term])
  const showNone = none !== undefined && !term
  const canAdd = !!onAdd && !!term && !items.some((o) => rank(o.name, term) <= 1)
  useEffect(() => { setAct(0) }, [term, open])
  const close = () => { setOpen(false); setQuery('') }
  const choose = (id: string) => { onChange(id); close() }
  const add = () => { const t = query.trim(); close(); onAdd?.(t) }
  const off = showNone ? 1 : 0
  const keys = useKeys(off + items.length + (canAdd ? 1 : 0), open, setOpen, act, setAct, (i) => (showNone && i === 0 ? choose('') : i - off < items.length ? choose(items[i - off].id) : add()))
  const label = cur ? `${cur.name}${cur.sub ? ` (${cur.sub})` : ''}` : value ? value : ''
  return (
    <div className={className}>
      <div ref={box} className="relative">
        <Input id={lid} role="combobox" aria-label={ariaLabel ?? noun} aria-expanded={open} aria-controls={`${lid}-list`} aria-autocomplete="list" autoComplete="off" disabled={disabled}
          value={open ? query : label} placeholder={open && label ? label : placeholder ?? (none ?? `Search ${noun}...`)} className={label && none !== undefined && !disabled ? 'pr-14' : 'pr-8'}
          onChange={(e) => { setQuery(e.target.value); setOpen(true) }}
          onFocus={() => { setQuery(''); setOpen(true) }} onClick={() => setOpen(true)} onBlur={close}
          onKeyDown={(e) => { if (e.key === 'Backspace' && !query && value && none !== undefined) { e.preventDefault(); onChange(''); return } keys(e) }} />
        <ClearBtn show={!!label && none !== undefined && !disabled} onClear={() => onChange('')} label={noun} />
        <Chevron open={open} show={!disabled} onToggle={() => (open ? close() : setOpen(true))} label={noun} />
      </div>
      <DropList id={`${lid}-list`} open={open && !disabled} anchor={box} items={items} term={term} act={act} setAct={setAct} chosen={value} onChoose={(o) => choose(o.id)}
        none={showNone ? none : null} onNone={() => choose('')}
        addText={canAdd ? `Add new “${query.trim()}” to the ${noun} master` : null} onAdd={add}
        empty={opts.length === 0 ? `No ${noun} in the master yet.${onAdd ? ' Type a name to add one.' : ''}` : `No ${noun} matches “${query.trim()}”.`}
        foot={!onAdd && term && !items.length ? (addNote ?? null) : null} />
    </div>
  )
}

/** One of the short lists of Masters > Lists as picker rows that hold the name. */
export function useLookupOpts(kind: string) {
  const r = useRows<{ id: string; kind: string; name: string; active: boolean }>('cfs_lookups', { build: (q) => q.eq('kind', kind).eq('active', true), order: 'sort', asc: true, deps: [kind], limit: 1000 })
  return { ...r, opts: r.rows.map((x): Opt => ({ id: x.name, name: x.name })) }
}

export function usePartyOpts(kind: 'cha' | 'shipper' | 'consignee') {
  const r = useRows<{ id: string; name: string; address: string | null; kind: string; active: boolean }>('cfs_parties', { order: 'name', asc: true, limit: 3000 })
  return { ...r, opts: r.rows.filter((x) => x.kind === kind && x.active).map((x): Opt => ({ id: x.id, name: x.name, sub: x.address })) }
}

export function AddPartyModal({ kind, label, initial = '', onClose, onDone }: { kind: 'cha' | 'shipper' | 'consignee'; label: string; initial?: string; onClose: () => void; onDone: (id: string, name: string) => void }) {
  const tenant = useCfsTenant()
  const [f, setF] = useState({ name: initial, address: '', gstin: '' })
  const [err, setErr] = useState<string | null>(null)
  const save = async () => {
    if (!f.name.trim()) { setErr('Type the name.'); return }
    const { data, error } = await supabase.from('cfs_parties').insert({ tenant_id: tenant, kind, name: capsName(f.name), address: f.address.trim() || null, gstin: f.gstin.trim() || null }).select('id, name').single()
    if (error) { setErr(error.message.includes('duplicate') ? 'That name is already in the list.' : error.message); return }
    toast(`${label} added`); onDone(data.id as string, data.name as string)
  }
  return (
    <Modal open onClose={onClose} title={`Add ${label}`} subtitle="Saved to the Fedrex masters. Everyone picks it from the list from now on." footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4"><Lab label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Lab><Lab label="Address"><Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Lab><Lab label="GSTIN (optional)"><Input value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })} /></Lab></div>
    </Modal>
  )
}

export function AddNameModal({ table, label, initial = '', onClose, onDone }: { table: 'cfs_lines' | 'cfs_vessels'; label: string; initial?: string; onClose: () => void; onDone: (id: string, name: string) => void }) {
  const tenant = useCfsTenant()
  const [name, setName] = useState(initial)
  const [err, setErr] = useState<string | null>(null)
  const save = async () => {
    if (!name.trim()) { setErr('Type the name.'); return }
    const { data, error } = await supabase.from(table).insert({ tenant_id: tenant, name: name.trim() }).select('id, name').single()
    if (error) { setErr(error.message.includes('duplicate') ? 'That name is already in the list.' : error.message); return }
    toast(`${label} added`); onDone(data.id as string, data.name as string)
  }
  return (
    <Modal open onClose={onClose} title={`Add ${label}`} footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></div>}>
      <ErrorLine msg={err} /><Lab label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Lab>
    </Modal>
  )
}

export interface Voyage { id: string; vessel_id: string; voyage: string; eta: string | null; etb?: string | null; terminal?: string | null; igm_no: string | null; igm_date: string | null }
/** Change 5 (21 Dec): vessel and voyage read as one ("EVER LADEN 077W"); a voyage saved as "-" had none typed. */
export const vvLabel = (vessel: string | null | undefined, voyage: string | null | undefined) => [vessel ?? '', voyage && voyage !== '-' ? voyage : ''].filter(Boolean).join(' ')

/** Add a vessel-voyage to the master from any picker: pick a vessel or type a new one, the voyage, and its ETA, ETB and IGM. */
export function AddVesselVoyageModal({ initial = '', onClose, onDone }: { initial?: string; onClose: () => void; onDone: (v: Voyage, vesselName: string) => void }) {
  const tenant = useCfsTenant()
  const vessels = useRows<{ id: string; name: string; active: boolean }>('cfs_vessels', { order: 'name', asc: true, limit: 3000 })
  const guess = initial.trim().match(/^(.*\S)\s+(\S*\d\S*)$/)
  const [f, setF] = useState({ vessel: guess ? guess[1] : initial.trim(), voyage: guess ? guess[2] : '', eta: '', etb: '', terminal: '', igm_no: '', igm_date: '' })
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setErr(null)
    const vn = f.vessel.trim().toUpperCase()
    if (!vn) { setErr('Type the vessel name.'); return }
    if (!f.voyage.trim()) { setErr('Type the voyage.'); return }
    setBusy(true)
    let vid = vessels.rows.find((v) => v.name.trim().toUpperCase() === vn)?.id
    if (!vid) {
      const a = await supabase.from('cfs_vessels').insert({ tenant_id: tenant, name: vn }).select('id').single()
      if (a.error) { setErr(noRight(a.error.message)); setBusy(false); return }
      vid = a.data.id as string
    }
    const { data, error } = await supabase.from('cfs_voyages').insert({ tenant_id: tenant, vessel_id: vid, voyage: f.voyage.trim().toUpperCase(), eta: f.eta || null, etb: f.etb || null, terminal: f.terminal || null, igm_no: f.igm_no.trim() || null, igm_date: f.igm_date || null }).select('*').single()
    setBusy(false)
    if (error) { setErr(error.message.includes('duplicate') ? 'That vessel and voyage is already in the master. Pick it from the list.' : noRight(error.message)); return }
    toast('Vessel and voyage added to the master'); onDone(data as Voyage, vn)
  }
  return (
    <Modal open onClose={onClose} title="Add vessel and voyage" subtitle="Saved to the vessel master. Its ETA, ETB, terminal and IGM show on every job order that uses it." footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => save()} disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Lab label="Vessel" wide>{f.vessel && !vessels.rows.some((v) => v.name.trim().toUpperCase() === f.vessel.trim().toUpperCase())
          ? <div className="flex items-center gap-2"><Input value={f.vessel} onChange={(e) => setF({ ...f, vessel: e.target.value })} /><button type="button" className="shrink-0 text-[12.5px] text-mut hover:underline" onClick={() => setF({ ...f, vessel: '' })}>Pick from list</button></div>
          : <Pick noun="vessel" placeholder="Pick a vessel, or type a new one…" value={vessels.rows.find((v) => v.name.trim().toUpperCase() === f.vessel.trim().toUpperCase())?.id ?? ''} onChange={(id) => setF({ ...f, vessel: vessels.rows.find((v) => v.id === id)?.name ?? '' })} opts={vessels.rows.filter((v) => v.active).map((v) => ({ id: v.id, name: v.name }))} onAdd={(t) => setF({ ...f, vessel: t.trim().toUpperCase() || ' ' })} />}
          {f.vessel.trim() && !vessels.rows.some((v) => v.name.trim().toUpperCase() === f.vessel.trim().toUpperCase()) && <p className="mt-1 text-[12px] text-mut">New vessel: it is added to the master with this voyage.</p>}</Lab>
        <Lab label="Voyage"><Input value={f.voyage} onChange={(e) => setF({ ...f, voyage: e.target.value })} /></Lab>
        <Lab label="ETA"><Input type="date" value={f.eta} onChange={(e) => setF({ ...f, eta: e.target.value })} /></Lab>
        <Lab label="ETB"><Input type="date" value={f.etb} onChange={(e) => setF({ ...f, etb: e.target.value })} /></Lab>
        <TerminalPick value={f.terminal} onChange={(v) => setF((p) => ({ ...p, terminal: v }))} />
        <Lab label="IGM number"><Input value={f.igm_no} onChange={(e) => setF({ ...f, igm_no: e.target.value })} /></Lab>
        <Lab label="IGM date"><Input type="date" value={f.igm_date} onChange={(e) => setF({ ...f, igm_date: e.target.value })} /></Lab>
      </div>
    </Modal>
  )
}
/** The Nhava Sheva terminal of a vessel and voyage (Sandesh, Dec 2026): kept once on the voyage, shown on every job order on it. */
export function TerminalPick({ value, disabled, onChange }: { value: string; disabled?: boolean; onChange: (v: string) => void }) {
  const ports = useLookupOpts('port'); const [add, setAdd] = useState<string | null>(null)
  return <Lab label="Terminal, Nhava Sheva"><Pick noun="terminal" none="Not known yet" disabled={disabled} value={value} onChange={onChange} opts={[...ports.opts, ...(value && !ports.opts.some((o) => o.id === value) ? [{ id: value, name: value }] : [])]} onAdd={(t) => setAdd(t)} />
    {add !== null && <AddLookupModal kind="port" initial={add} onClose={() => setAdd(null)} onDone={(n) => { onChange(n); ports.reload(); setAdd(null) }} />}</Lab>
}
export function AddVoyageModal({ vesselId, vesselName, initial = '', onClose, onDone }: { vesselId: string; vesselName: string; initial?: string; onClose: () => void; onDone: (v: Voyage) => void }) {
  const tenant = useCfsTenant()
  const [f, setF] = useState({ voyage: initial, eta: '', igm_no: '', igm_date: '' })
  const [err, setErr] = useState<string | null>(null)
  const save = async () => {
    if (!f.voyage.trim()) { setErr('Type the voyage.'); return }
    const { data, error } = await supabase.from('cfs_voyages').insert({ tenant_id: tenant, vessel_id: vesselId, voyage: f.voyage.trim(), eta: f.eta || null, igm_no: f.igm_no.trim() || null, igm_date: f.igm_date || null }).select('*').single()
    if (error) { setErr(error.message.includes('duplicate') ? 'That voyage already exists for this vessel.' : error.message); return }
    toast('Voyage added'); onDone(data as Voyage)
  }
  return (
    <Modal open onClose={onClose} title={`Add voyage for ${vesselName}`} subtitle="ETA, IGM number and IGM date are filled into the job order when this voyage is picked." footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4"><Lab label="Voyage"><Input value={f.voyage} onChange={(e) => setF({ ...f, voyage: e.target.value })} /></Lab><Lab label="ETA"><Input type="date" value={f.eta} onChange={(e) => setF({ ...f, eta: e.target.value })} /></Lab><Lab label="IGM number"><Input value={f.igm_no} onChange={(e) => setF({ ...f, igm_no: e.target.value })} /></Lab><Lab label="IGM date"><Input type="date" value={f.igm_date} onChange={(e) => setF({ ...f, igm_date: e.target.value })} /></Lab></div>
    </Modal>
  )
}

const noRight = (m: string) => (/row-level security|permission denied/i.test(m) ? 'You have not been given permission to add to this master. Ask an Admin.' : m)

/**
 * Add a customer (cfs_customers) or a vendor (cfs_vendors) from a picker. These masters come from Zoho; one added here is marked
 * "Added in ERP" (its Zoho ID starts ERP-) so it can be matched to the Zoho entry once Fedrex's Zoho is connected.
 */
const PartyForm = lazy(() => import('../../pages/cfs/CfsMasterEdit').then((m) => ({ default: m.MasterEditModal })))
/** The master's own form (RKS way: the same form wherever a party is added), with the check for one that is already there. */
export function AddZohoPartyModal({ table, initial = '', gstin = '', onClose, onDone }: { table: 'cfs_customers' | 'cfs_vendors'; initial?: string; /** read from a paper */ gstin?: string; onClose: () => void; onDone: (id: string, name: string) => void }) {
  const r = useRows<Record<string, string | number | boolean | null>>(table, { select: 'id, name, gstin', limit: 5000 })
  const from = gstin ? gstinOffline(gstin) : null
  return <Suspense fallback={null}><PartyForm table={table} row={{ name: initial, ...(gstin ? { gstin, pan: from?.pan ?? null, state: from?.state ?? null } : {}) }} canEdit all={r.rows} onClose={onClose} onDone={(id, name) => { if (id) onDone(id, name ?? initial); else onClose() }} /></Suspense>
}

const LOOKUP_NOUN: Record<string, string> = { size: 'container size', cargo: 'cargo type', ctype: 'container type', delivery: 'delivery type', line: 'shipping line', cha: 'CHA', depot: 'empty depot', port: 'port or terminal' }
/** Add to one of the short lists in Masters > Lists (container sizes, cargo types ...). */
export function AddLookupModal({ kind, initial = '', onClose, onDone }: { kind: 'size' | 'cargo' | 'ctype' | 'delivery' | 'depot' | 'port'; initial?: string; onClose: () => void; onDone: (name: string) => void }) {
  const tenant = useCfsTenant()
  const [name, setName] = useState(initial)
  const [err, setErr] = useState<string | null>(null)
  const save = async () => {
    if (!name.trim()) { setErr('Type the name.'); return }
    const { error } = await supabase.from('cfs_lookups').insert({ tenant_id: tenant, kind, name: name.trim(), sort: 500 })
    if (error) { setErr(error.message.includes('duplicate') ? 'That name is already in the list.' : noRight(error.message)); return }
    toast('Added to the list'); onDone(name.trim())
  }
  return (
    <Modal open onClose={onClose} title={`Add ${LOOKUP_NOUN[kind]}`} subtitle="Saved to Masters > Lists. Everyone picks it from the list from now on." footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></div>}>
      <ErrorLine msg={err} /><Lab label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Lab>
    </Modal>
  )
}

/** Add a charge to the charge master (the same rule as Masters > Charges). onDone gets the new charge. */
export function AddChargeModal({ initial = '', onClose, onDone }: { initial?: string; onClose: () => void; onDone: (c: { id: string; code: string; name: string; sac: string; gst_rate: number }) => void }) {
  const tenant = useCfsTenant()
  const [f, setF] = useState({ name: initial, sac: '996711', gst: '18' })
  const [err, setErr] = useState<string | null>(null)
  const save = async () => {
    if (!f.name.trim()) { setErr('Type the charge name.'); return }
    const code = 'x_' + f.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40)
    const { data, error } = await supabase.from('cfs_charges').insert({ tenant_id: tenant, code, name: f.name.trim().toUpperCase(), sac: f.sac.trim() || '996711', gst_rate: Number(f.gst), sort: 300 }).select('id, code, name, sac, gst_rate').single()
    if (error) { setErr(error.message.includes('duplicate') ? 'That charge already exists.' : noRight(error.message)); return }
    toast('Charge added'); onDone(data as { id: string; code: string; name: string; sac: string; gst_rate: number })
  }
  return (
    <Modal open onClose={onClose} title="Add charge" subtitle="Saved to the charge master, for tariffs, invoices and purchase bills." footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4 sm:grid-cols-3"><Lab label="Charge name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Lab><Lab label="SAC"><Input value={f.sac} onChange={(e) => setF({ ...f, sac: e.target.value })} /></Lab><Lab label="GST %"><Select value={f.gst} onChange={(e) => setF({ ...f, gst: e.target.value })}><option value="18">18%</option><option value="5">5%</option></Select></Lab></div>
    </Modal>
  )
}
