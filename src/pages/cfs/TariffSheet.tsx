import { useState, type ReactNode } from 'react'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { fmtDT, fmtDate } from '../../lib/cfs/core'
import { STORAGE_TIMES, slabText, type Slab } from '../../lib/cfs/charges'
import { Chip, Note } from '../../components/cfs/ui'
import { None, Part, Rate, RateRows } from '../../components/cfs/Sheet'
import type { TAddon, TLine, Tariff } from './CfsTariffs'

export const kindName = (k: string | null | undefined) => (k === 'Enbloc' ? 'En-Block' : k ?? '')
const dayName = (s: Slab, afterFree: boolean) => slabText(s, afterFree).toLowerCase().replace(/^d/, 'D')

/** Handling as one row per delivery and kind of job order, the sizes side by side. */
export function handlingRows(lines: TLine[]) {
  const sizes = [...new Set(['20', '40', ...lines.map((l) => l.size)])]; const m = new Map<string, { name: string; free: number | null; by: Record<string, number | null> }>()
  for (const l of lines) { const k = `${l.delivery}|${l.jo_type}|${l.cargo_type}`; const r = m.get(k) ?? { name: [l.delivery, l.jo_type === 'Any' ? 'any job order' : kindName(l.jo_type), l.cargo_type === 'General' ? '' : l.cargo_type].filter(Boolean).join(', '), free: l.free_days, by: {} }; r.by[l.size] = l.rate; m.set(k, r) }
  return { sizes, rows: [...m].sort((a, b) => (a[1].name.startsWith('Factory') ? 0 : 1) - (b[1].name.startsWith('Factory') ? 0 : 1) || a[1].name.localeCompare(b[1].name)).map(([key, r]) => ({ key, ...r })) }
}
/** Other charges as one row per charge: a rate per size, or one for every size. */
export function chargeRowsOf(addons: TAddon[]) {
  const m = new Map<string, { code: string; label: string; unit: string | null; one: number | null; sized: boolean; r20: number | null; r40: number | null }>()
  for (const a of addons) { if (a.multiplier) continue; const r = m.get(a.code) ?? { code: a.code, label: a.label, unit: a.unit, one: null, sized: false, r20: null, r40: null }; if (a.size === '20') { r.r20 = a.rate; r.sized = true } else if (a.size === '40') { r.r40 = a.rate; r.sized = true } else r.one = a.rate; m.set(a.code, r) }
  return [...m.values()]
}

/** One tariff to read: handling and other charges on the left, storage on the right. The same sheet in the tariff list, the history and the customer master. */
export function TariffSheet({ t, lines, addons, slabs }: { t: Tariff; lines: TLine[]; addons: TAddon[]; slabs: Slab[] }) {
  const h = handlingRows(lines.filter((l) => l.tariff_id === t.id)); const mine = addons.filter((a) => a.tariff_id === t.id)
  const sl = slabs.filter((s) => s.tariff_id === t.id).sort((a, b) => a.day_from - b.day_from); const stored = sl.length > 0 || t.storage_rate != null
  const ch = chargeRowsOf(mine).filter((c) => !(c.code === 'storage_per_day' && !c.sized && (c.one == null || c.one === t.storage_rate))) // storage has its own part
  const times = mine.filter((a) => a.multiplier); const freeBy = h.rows.some((r) => r.free != null && r.free !== t.free_days)
  return (
    <div className="grid items-start gap-3.5 xl:grid-cols-2" data-testid="tariff-sheet">
      <div className="grid gap-3.5">
        {t.standard_for ? <Part title="Who it is for"><p className="text-[14px] text-ink">Every {kindName(t.standard_for)} job order at {t.partner_code} whose customer has no storage rate of their own. Handling and the other charges come from the customer’s tariff.</p></Part>
          : <Part title="Handling" sub="Per container">{h.rows.length ? <RateRows head={['Delivery and job type', ...h.sizes.map((s) => `${s}'`), ...(freeBy ? ['Free days'] : [])]} rows={h.rows.map((r) => ({ key: r.key, name: r.name, cells: [...h.sizes.map((s) => <Rate key={s} n={r.by[s]} />), ...(freeBy ? [r.free ?? t.free_days ?? <None key="f" />] : [])] }))} /> : <p className="text-[14px] text-mut">No handling rates yet.</p>}</Part>}
        {!t.standard_for && <Part title="Other charges">{ch.length ? <RateRows head={['Charge', "20'", "40'"]} rows={ch.map((c) => ({ key: c.code, name: c.label, small: c.unit && c.unit !== 'percent' ? c.unit.replace(/^p/, 'P').replace(/^a/, 'A') + (!c.sized && /\bTEU\b/i.test(c.unit) ? ', a 40 ft counts twice' : '') : null, both: !c.sized, any: c.one != null && c.code !== 'size45_pct', cells: c.sized ? [<Rate key="a" n={c.r20} />, <Rate key="b" n={c.r40} />] : [c.one == null ? <None key="a" /> : c.code === 'size45_pct' ? `${c.one}%` : <Rate key="a" n={c.one} />] }))} /> : <p className="text-[14px] text-mut">None yet. A charge without a rate here takes the standard rate, or is typed on the invoice.</p>}</Part>}
      </div>
      <Part title="Storage" sub={stored ? `Per container per day. ${t.free_days ?? 'No'} free days. ${sl.length ? (t.storage_from === 'day_one' ? 'Days count from CFS IN.' : 'Days count after the free days.') : ''}` : `${t.free_days ?? 'No'} free days`}>
        {stored ? <RateRows head={['Days', "20'", "40'"]} rows={sl.length ? sl.map((s) => ({ key: String(s.day_from), name: dayName(s, false), cells: [<Rate key="a" n={s.rate20} />, <Rate key="b" n={s.rate40} />] })) : [{ key: 'flat', name: 'Every day after the free days', both: true, any: true, cells: [<Rate key="a" n={t.storage_rate} />] }]} />
          : <p className="text-[14px] text-ink">No storage rate here. It comes from the storage table for the kind of job order, or is typed on the invoice.</p>}
        {times.length > 0 && <div className="mt-4"><RateRows head={['Special containers', "Times the 20' rate"]} rows={times.map((a) => ({ key: a.id, name: STORAGE_TIMES.find((x) => x.code === a.code)?.what ?? a.label, cells: [`${a.multiplier} x`] }))} /></div>}
      </Part>
    </div>)
}

/** Name, dates and buttons above a sheet. */
export function SheetHead({ title, sub, children, pills }: { title: string; sub: ReactNode; children?: ReactNode; pills?: ReactNode }) {
  return <div className="mb-3.5 flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h2 className="text-[20px] font-semibold text-ink">{title} {pills}</h2><p className="text-[14px] text-mut">{sub}</p></div><div className="flex flex-wrap gap-2">{children}</div></div>
}
export const savedBy = (t: Tariff) => (t.edited_at ? `Saved by ${t.edited_by_name ?? 'a person'}, ${fmtDT(t.edited_at)}` : t.source ?? '')

/** Every version of one customer's tariff at one CFS; a press opens its rates. */
export function TariffHistory({ all, lines, addons, slabs, onClose }: { all: Tariff[]; lines: TLine[]; addons: TAddon[]; slabs: Slab[]; onClose: () => void }) {
  const [open, setOpen] = useState<string | null>(null)
  return <Modal open wide onClose={onClose} title={`${all[0]?.customer_name}, saved tariffs`} subtitle="An invoice already saved keeps the rates it was made with." footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
    <ul className="divide-y divide-line">{all.map((t) => <li key={t.id} className="py-2.5 text-[14px] text-ink"><button type="button" className="min-h-6 font-semibold text-acc hover:underline" aria-expanded={open === t.id} onClick={() => setOpen(open === t.id ? null : t.id)}>Version {t.version}, from {fmtDate(t.start_date)}</button> {t.status === 'active' && <Chip tone="green">In use</Chip>}
      <span className="block text-[13px] text-mut">{savedBy(t)}</span>{open === t.id && <div className="mt-3">{t.notes && <Note tone="amber">{t.notes}</Note>}<TariffSheet t={t} lines={lines} addons={addons} slabs={slabs} /></div>}</li>)}</ul></Modal>
}
/** The rows of a tariff for Excel. */
export function sheetExport(t: Tariff, lines: TLine[], addons: TAddon[], slabs: Slab[]): (string | number | null)[][] {
  const h = handlingRows(lines.filter((l) => l.tariff_id === t.id)); const v = (n: number | null | undefined) => n ?? null
  return [...h.rows.map((r) => ['Handling', r.name, v(r.by['20']), v(r.by['40'])]), ...chargeRowsOf(addons.filter((a) => a.tariff_id === t.id)).map((c) => ['Other charges', c.label, v(c.sized ? c.r20 : c.one), v(c.sized ? c.r40 : c.one)]),
    ...slabs.filter((s) => s.tariff_id === t.id).sort((a, b) => a.day_from - b.day_from).map((s) => ['Storage per day', dayName(s, t.storage_from !== 'day_one'), v(s.rate20), v(s.rate40)]), ...(t.storage_rate != null ? [['Storage per day', 'Every day after the free days', v(t.storage_rate), v(t.storage_rate)]] : []),
    ...addons.filter((a) => a.tariff_id === t.id && a.multiplier).map((a) => ['Storage multiples', a.label, a.multiplier, a.multiplier])]
}
