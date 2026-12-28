import { stopAtBadDate } from '../../lib/badDate'
import { useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { toast } from '../../components/ui/Toast'
import { addDays, fmtDate, inr, todayIso, useRows } from '../../lib/cfs/core'
import { STORAGE_TIMES, slabText, type Slab } from '../../lib/cfs/charges'
import { chargeCells, chargeRows, slabProblem, type ChargeCells } from '../../lib/cfs/tariffForm'
import { AddChargeModal, Pick } from '../../components/cfs/Pickers'
import { ErrorLine, Input, Lab, Note, Select, Table, Td, Tr } from '../../components/cfs/ui'
import type { Charge, TAddon, TLine, Tariff } from './CfsTariffs'

const n = (s: string) => (s.trim() === '' ? null : Number(s.replace(/,/g, '')))
const bad = (s: string) => s.trim() !== '' && !(Number(s.replace(/,/g, '')) >= 0)
const str = (v: number | null | undefined) => (v == null ? '' : String(v))
interface HRow { cargo_type: string; delivery: string; jo_type: string; item_name: string; free_days: number | null; cells: Record<string, string>; had: string[] }
interface SRow { to: string; r20: string; r40: string }

/** The storage of a tariff in words, for the line above its rates. */
export function storageWords(t: Tariff, slabs: Slab[]) {
  const mine = slabs.filter((s) => s.tariff_id === t.id)
  return mine.length ? `storage in ${mine.length} day slab${mine.length === 1 ? '' : 's'}, counted ${t.storage_from === 'day_one' ? 'from the day of CFS IN' : 'after the free days'}` : `storage per day ${t.storage_rate != null ? inr(t.storage_rate) : 'typed on the invoice'}`
}
export function SlabTable({ t, slabs }: { t: Tariff; slabs: Slab[] }) {
  const mine = slabs.filter((s) => s.tariff_id === t.id).sort((a, b) => a.day_from - b.day_from)
  if (!mine.length) return null
  return <Table head={['Storage per day', '20 ft', '40 ft']}>{mine.map((s) => <Tr key={s.day_from}><Td>{slabText(s, t.storage_from !== 'day_one').toLowerCase().replace(/^d/, 'D')}</Td><Td right>{s.rate20 == null ? <span className="text-mut">not set</span> : inr(s.rate20)}</Td><Td right>{s.rate40 == null ? <span className="text-mut">not set</span> : inr(s.rate40)}</Td></Tr>)}</Table>
}

/**
 * Sandesh, 27 Dec 2026: "edit option on tariffs, to add or change rates, in new versions also". One form for both: "Edit rates" corrects the running version (invoices already saved keep their
 * rates), "New version" keeps the old rates for older dates and starts the new ones on a day. The database saves it whole or not at all (cfs_save_tariff).
 */
export function TariffForm({ t, asNew, lines, addons, slabs, onClose, onDone }: { t: Tariff; asNew: boolean; lines: TLine[]; addons: TAddon[]; slabs: Slab[]; onClose: () => void; onDone: () => void }) {
  const defs = useRows<Charge>('cfs_charges', { order: 'sort', asc: true })
  const [start, setStart] = useState(() => { const d = todayIso(); return asNew && t.start_date && t.start_date >= d ? addDays(t.start_date, 1) : d }); const [free, setFree] = useState(str(t.free_days)); const [stor, setStor] = useState(str(t.storage_rate))
  const mine = slabs.filter((s) => s.tariff_id === t.id).sort((a, b) => a.day_from - b.day_from)
  const [by, setBy] = useState<'flat' | 'slabs'>(mine.length || t.standard_for ? 'slabs' : 'flat'); const [from, setFrom] = useState<'after_free' | 'day_one'>(t.storage_from ?? 'after_free')
  const [sl, setSl] = useState<SRow[]>(mine.length ? mine.map((s) => ({ to: str(s.day_to), r20: str(s.rate20), r40: str(s.rate40) })) : [{ to: '7', r20: '', r40: '' }, { to: '', r20: '', r40: '' }])
  const sizes = useMemo(() => [...new Set(['20', '40', ...lines.map((l) => l.size)])], [lines])
  const [hand, setHand] = useState<HRow[]>(() => {
    const m = new Map<string, HRow>()
    lines.forEach((l) => { const k = `${l.cargo_type}|${l.delivery}|${l.jo_type}`; const h = m.get(k) ?? { cargo_type: l.cargo_type, delivery: l.delivery, jo_type: l.jo_type, item_name: l.item_name, free_days: l.free_days, cells: {}, had: [] }; h.cells[l.size] = str(l.rate); h.had.push(l.size); m.set(k, h) })
    return [...m.values()].sort((a, b) => (b.delivery + a.jo_type).localeCompare(a.delivery + b.jo_type))
  })
  const [ch, setCh] = useState<ChargeCells[]>(() => chargeCells(addons)); const fixed = addons.filter((a) => a.multiplier && !STORAGE_TIMES.some((x) => x.code === a.code))
  const std = !!t.standard_for; const [times, setTimes] = useState<Record<string, string>>(() => Object.fromEntries(STORAGE_TIMES.map((x) => [x.code, str(addons.find((a) => a.code === x.code)?.multiplier)])))
  const [pick, setPick] = useState(''); const [pickH, setPickH] = useState(''); const [addChg, setAddChg] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  const first = lines[0]
  const missingH = ['Factory destuff', 'Dock destuff'].flatMap((d) => ['DPD', 'Non-DPD', 'Enbloc', 'Any'].map((j) => ({ d, j }))).filter((x) => !hand.some((h) => h.delivery === x.d && h.jo_type === x.j && h.cargo_type === 'General'))
  const addCharge = (d: { code: string; name: string }) => setCh((p) => (p.some((c) => c.code === d.code) ? p : [...p, { code: d.code, label: d.name, unit: 'per container', one: false, r20: '', r40: '', was: 'none' }]))
  const slabRows = by === 'slabs' ? sl.map((s, i) => ({ day_from: i === 0 ? 1 : (n(sl[i - 1].to) ?? 0) + 1, day_to: n(s.to), rate20: n(s.r20), rate40: n(s.r40) })) : []

  const save = async () => {
    if (stopAtBadDate()) return
    const all = [free, stor, ...hand.flatMap((h) => Object.values(h.cells)), ...ch.flatMap((c) => [c.r20, c.r40]), ...sl.flatMap((s) => [s.to, s.r20, s.r40])]
    if (all.some(bad)) { setErr('A rate is not a number.'); return }
    if (free.trim() && !Number.isInteger(Number(free))) { setErr('Free days must be a whole number.'); return }
    if (Object.values(times).some((v) => v.trim() && !(Number(v) >= 1))) { setErr('A storage multiple must be 1 or more, or blank.'); return }
    const sp = slabProblem(slabRows); if (sp) { setErr(sp); return }
    setBusy(true); setErr(null)
    const { error } = await supabase.rpc('cfs_save_tariff', {
      p_from: t.id, p_new: asNew, p_head: { start_date: start, free_days: free.trim() || null, storage_rate: by === 'flat' ? n(stor) : null, storage_from: from, edited_at: t.edited_at ?? null },
      p_lines: hand.flatMap((h) => sizes.filter((s) => h.had.includes(s) || (h.cells[s] ?? '').trim()).map((s) => ({ cargo_type: h.cargo_type, delivery: h.delivery, jo_type: h.jo_type, size: s, item_name: h.item_name, rate: n(h.cells[s] ?? ''), free_days: h.free_days }))),
      p_addons: [...chargeRows(ch), ...fixed.map((a) => ({ code: a.code, label: a.label, size: a.size, unit: a.unit, rate: a.rate, multiplier: a.multiplier })),
        ...STORAGE_TIMES.filter((x) => times[x.code].trim()).map((x) => { const had = addons.find((a) => a.code === x.code); return { code: x.code, label: had?.label ?? x.label, size: had?.size ?? null, unit: had?.unit ?? null, rate: null, multiplier: Number(times[x.code]) } })], p_slabs: slabRows,
    })
    setBusy(false)
    if (error) { setErr(error.message); return }
    toast(asNew ? `Version ${t.version + 1} saved` : 'Rates saved'); onDone()
  }
  const cell = 'min-w-[70px] sm:min-w-[96px]'
  const th = 'px-2 py-2 text-left text-[11.5px] font-semibold uppercase text-mut'
  return (
    <Modal open wide onClose={onClose} title={asNew ? `New version for ${t.customer_name}` : `Edit rates of ${t.customer_name}`} subtitle={asNew ? `${t.partner_code} CFS. Version ${t.version} stays for invoices dated before the start.` : `${t.partner_code} CFS, version ${t.version} from ${fmtDate(t.start_date)}. Invoices already saved keep their rates; new ones take these.`}
      footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : asNew ? 'Save new version' : 'Save rates'}</Button></div>}>
      <ErrorLine msg={err} />
      <div className="mb-5 grid gap-4 sm:grid-cols-3">{asNew && <Lab label="Starts on"><Input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Lab>}
        <Lab label="Free days"><Input inputMode="numeric" list="fx-free-days" value={free} onChange={(e) => setFree(e.target.value)} /><datalist id="fx-free-days">{[0, 7, 10, 12, 14].map((d) => <option key={d} value={d} />)}</datalist></Lab>
        <Lab label="Storage after that"><Select value={by} onChange={(e) => setBy(e.target.value as 'flat' | 'slabs')}>{!std && <option value="flat">One rate per day</option>}<option value="slabs">Rates by day slab</option></Select></Lab>
        {by === 'flat' ? <Lab label="Storage rate per day"><Input inputMode="decimal" placeholder="typed on the invoice" value={stor} onChange={(e) => setStor(e.target.value)} /></Lab>
          : <Lab label="Day 1 of the slabs is"><Select value={from} onChange={(e) => setFrom(e.target.value as 'after_free' | 'day_one')}><option value="after_free">the first day after the free days</option><option value="day_one">the day of CFS IN</option></Select></Lab>}</div>
      {by === 'slabs' && <div className="mb-6 overflow-x-auto"><b className="mb-1 block text-[13px]">Storage per day</b>
        <table className="w-full min-w-[330px] sm:min-w-[460px] text-[13.5px]"><thead><tr><th className={th}>From day</th><th className={th}>To day</th><th className={th}>20 ft</th><th className={th}>40 ft</th><th /></tr></thead>
          <tbody>{sl.map((s, i) => { const up = (k: keyof SRow, v: string) => setSl(sl.map((x, j) => (j === i ? { ...x, [k]: v } : x))); const last = i === sl.length - 1
            return <tr key={i}><td className="px-2 py-1">{slabRows[i]?.day_from}</td><td className="px-2 py-1">{last ? <span className="text-mut">onwards</span> : <Input aria-label={`Slab ${i + 1} to day`} className="w-[58px] sm:w-[90px]" inputMode="numeric" value={s.to} onChange={(e) => up('to', e.target.value)} />}</td><td className="px-2 py-1"><Input aria-label={`Slab ${i + 1} 20 ft`} className={cell} inputMode="decimal" value={s.r20} onChange={(e) => up('r20', e.target.value)} /></td><td className="px-2 py-1"><Input aria-label={`Slab ${i + 1} 40 ft`} className={cell} inputMode="decimal" value={s.r40} onChange={(e) => up('r40', e.target.value)} /></td>
              <td className="px-2">{sl.length > 1 && !last && <button type="button" className="text-[12px] text-mut hover:underline" onClick={() => setSl(sl.filter((_, j) => j !== i))}>Remove</button>}</td></tr> })}</tbody></table>
        <Button size="sm" variant="secondary" onClick={() => { const at = slabRows[sl.length - 1]?.day_from ?? 1; setSl([...sl.slice(0, -1), { to: String(at + 6), r20: '', r40: '' }, sl[sl.length - 1]]) }}>+ Slab</Button></div>}
      <div className="mb-6"><b className="mb-1 block text-[13px]">Storage multiples</b>
        <div className="grid gap-4 sm:grid-cols-3">{STORAGE_TIMES.map((x) => <Lab key={x.code} label={`${x.label}, times`}><Input inputMode="decimal" placeholder="none" value={times[x.code]} onChange={(e) => setTimes((p) => ({ ...p, [x.code]: e.target.value }))} /></Lab>)}</div>
        <Note>Times the 20 ft rate, for a 40 ft container too. With 3, a 40 ft ODC pays 3 times the 20 ft rate.</Note></div>
      {!std && <><div className="mb-6 overflow-x-auto"><b className="mb-1 block text-[13px]">Handling</b>
        <table className="w-full min-w-[330px] sm:min-w-[460px] text-[13.5px]"><thead><tr><th className={th}>Delivery</th><th className={th}>Type</th>{sizes.map((s) => <th key={s} className={th}>{s} ft</th>)}</tr></thead>
          <tbody>{hand.map((h, i) => <tr key={`${h.cargo_type}|${h.delivery}|${h.jo_type}`}><td className="px-2 py-1">{h.delivery}{h.cargo_type !== 'General' ? ` · ${h.cargo_type}` : ''}</td><td className="px-2 py-1">{h.jo_type}</td>{sizes.map((s) => <td key={s} className="px-2 py-1"><Input aria-label={`${h.delivery} ${h.jo_type} ${s} ft`} className={cell} inputMode="decimal" value={h.cells[s] ?? ''} onChange={(e) => setHand(hand.map((x, j) => (j === i ? { ...x, cells: { ...x.cells, [s]: e.target.value } } : x)))} /></td>)}</tr>)}</tbody></table>
        {missingH.length > 0 && <div className="mt-2 flex max-w-[420px] gap-2"><Select aria-label="Add a handling line" value={pickH} onChange={(e) => setPickH(e.target.value)}><option value="">+ Add a handling line…</option>{missingH.map((x) => <option key={x.d + x.j} value={`${x.d}|${x.j}`}>{x.d} · {x.j}</option>)}</Select><Button size="sm" variant="secondary" disabled={!pickH} onClick={() => { const [d, j] = pickH.split('|'); setHand([...hand, { cargo_type: 'General', delivery: d, jo_type: j, item_name: first?.item_name ?? 'Import handling and transportation', free_days: null, cells: {}, had: [] }]); setPickH('') }}>Add</Button></div>}</div>
      <div className="overflow-x-auto"><b className="mb-1 block text-[13px]">Other charges</b>
        <table className="w-full min-w-[330px] sm:min-w-[460px] text-[13.5px]"><thead><tr><th className={th}>Charge</th><th className={th}>20 ft</th><th className={th}>40 ft</th><th /></tr></thead>
          <tbody>{ch.map((c, i) => { const up = (p: Partial<ChargeCells>) => setCh(ch.map((x, j) => (j === i ? { ...x, ...p } : x)))
            return <tr key={c.code}><td className="px-2 py-1">{c.label}</td>{c.one ? <td colSpan={2} className="px-2 py-1"><Input aria-label={c.label} className={cell} inputMode="decimal" value={c.r20} onChange={(e) => up({ r20: e.target.value, r40: e.target.value })} /></td>
              : <><td className="px-2 py-1"><Input aria-label={`${c.label} 20 ft`} className={cell} inputMode="decimal" value={c.r20} onChange={(e) => up({ r20: e.target.value })} /></td><td className="px-2 py-1"><Input aria-label={`${c.label} 40 ft`} className={cell} inputMode="decimal" value={c.r40} onChange={(e) => up({ r40: e.target.value })} /></td></>}
              <td className="px-2"><button type="button" className="text-[12px] text-mut hover:underline" onClick={() => setCh(ch.filter((_, j) => j !== i))}>Remove</button></td></tr> })}</tbody></table>
        {!ch.length && <p className="text-[13px] text-mut">No other charges yet.</p>}
        <div className="mt-2 flex gap-2"><Pick className="w-full max-w-[360px]" noun="charge" placeholder="+ Add charge from the charge master…" value={pick} onChange={setPick} opts={defs.rows.filter((d) => d.active && d.applies_to !== 'purchase' && d.code !== 'handling' && !ch.some((c) => c.code === d.code)).map((d) => ({ id: d.code, name: d.name }))} onAdd={(x) => setAddChg(x)} />
          <Button variant="secondary" size="sm" disabled={!pick} onClick={() => { const d = defs.rows.find((x) => x.code === pick); if (d) addCharge(d); setPick('') }}>Add</Button></div>
        <Note>A blank rate is asked for on the invoice, or comes from the standard rate in the charge master.</Note></div></>}
      {addChg !== null && <AddChargeModal initial={addChg} onClose={() => setAddChg(null)} onDone={(d) => { addCharge(d); defs.reload(); setAddChg(null) }} />}
    </Modal>
  )
}
