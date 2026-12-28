import { stopAtBadDate } from '../../lib/badDate'
import { useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { toast } from '../../components/ui/Toast'
import { addDays, fmtDT, fmtDate, inr, todayIso, usePartners, useRows } from '../../lib/cfs/core'
import { blankRates, checkBill, rateName, sizeOf, slabName, type BuyBox, type BuyRate, type BuyTariff, type CheckLine } from '../../lib/cfs/buyRates'
import { GoCard, Part, Rate, RateRows } from '../../components/cfs/Sheet'
import { useUrlParam } from '../../lib/useUrlState'
import { SheetHead } from './TariffSheet'
import { Pick } from '../../components/cfs/Pickers'
import { Card, Chip, ErrorLine, ExportBar, Input, Lab, Note, Pills, Select, Table, Td, Tr } from '../../components/cfs/ui'

const R = ({ children }: { children: string }) => <span className="block text-right">{children}</span>
export function useBuyRates() {
  const t = useRows<BuyTariff>('cfs_buy_tariffs', { order: 'start_date', limit: 500 }); const r = useRows<BuyRate>('cfs_buy_rates', { order: 'sort', asc: true, limit: 20000 })
  return { tariffs: t.rows, rates: r.rows, of: (id: string | undefined) => r.rows.filter((x) => x.tariff_id === id), loading: t.loading || r.loading, error: t.error ?? r.error, reload: () => { t.reload(); r.reload() } }
}
const unit = { container: 'per container', ton: 'per ton', day: 'per day' }

const GROUPS = [{ key: 'charge', title: 'Charges' }, { key: 'rail', title: 'Rail freight' }, { key: 'ground', title: 'Ground rent, loaded' }, { key: 'empty', title: 'Ground rent, empty after destuffing' }] as const
const isRail = (r: BuyRate) => /^buy_rail_/.test(r.charge_code ?? '')
const groupKey = (r: BuyRate) => (r.kind === 'charge' ? (isRail(r) ? 'rail' : 'charge') : r.kind)

/** One version of a CFS's rates to read, as the Terminal tariff: charges, rail freight by weight, ground rent by days. */
function BuySheet({ t, rates }: { t: BuyTariff; rates: BuyRate[] }) {
  const of = (k: string) => rates.filter((r) => groupKey(r) === k); const rail = of('rail')
  const slab = (r: BuyRate) => rateName({ ...r, label: `${sizeOf(r) ?? ''}'`, jo_type: null }); const legs = [['buy_rail_in', 'JNPT to D Node'], ['buy_rail_out', 'D Node to JNPT']] as const
  const days = (l: BuyRate[]) => <RateRows head={['Days', "20'", "40'"]} rows={l.map((r) => ({ key: String(r.day_from), name: slabName(r).replace(/^d/, 'D'), cells: [<Rate key="a" n={r.rate20} />, <Rate key="b" n={r.rate40} />] }))} />
  return (
    <div className="grid items-start gap-3.5 xl:grid-cols-2" data-testid="buy-sheet">
      <Part title="Charges" sub="Per container, unless it says per ton"><RateRows head={['Charge', "20'", "40'"]} rows={of('charge').map((r, i) => ({ key: String(i), name: rateName(r), small: r.unit === 'ton' ? 'Per ton' : null, cells: [<Rate key="a" n={r.rate20} />, <Rate key="b" n={r.rate40} />] }))} /></Part>
      <div className="grid gap-3.5">
        {rail.length > 0 && <Part title="Rail freight" sub="Per container, by the weight on the container"><RateRows head={['Container', ...legs.map((l) => l[1])]} rows={[...new Set(rail.map(slab))].map((k) => ({ key: k, name: k, cells: legs.map(([code]) => { const r = rail.find((x) => x.charge_code === code && slab(x) === k); return <Rate key={code} n={r ? r.rate20 ?? r.rate40 : null} /> }) }))} /></Part>}
        <Part title="Ground rent, loaded" sub={of('ground').length ? 'Per container per day' : undefined}>{of('ground').length ? <>{days(of('ground'))}
          <p className="mt-3 text-[13px] text-mut">Free: {t.free_days} days; reefer, ODC, open top and flat rack {t.free_days_special} days. {t.slab_from === 'after_free' ? 'Day 1 is the first day after the free days.' : 'Days count from CFS IN; the free days are not charged.'} Reefer, ODC, open top, flat rack and hazardous pay {Number(t.special_multiplier)} times.</p></> : <p className="text-[14px] text-ink">None in these rates, so ground rent on a bill is not checked.</p>}</Part>
        {of('empty').length > 0 && <Part title="Ground rent, empty after destuffing" sub="Per container per day">{days(of('empty'))}</Part>}
      </div>
    </div>)
}

/** What MSWC and DRT charge Fedrex: a card per CFS, and inside it its rates, with versions. A purchase invoice is checked against the version of its date. */
export function CfsBuyRates({ canEdit }: { canEdit: boolean }) {
  const b = useBuyRates(); const partners = usePartners(); const vendors = useRows<{ id: string; name: string }>('cfs_vendors', { select: 'id, name', order: 'name', asc: true, limit: 2000 })
  const [open, setOpen] = useUrlParam<string>('open', '', () => true); const [edit, setEdit] = useState(false); const [hist, setHist] = useState(false)
  const cfs = partners.rows.some((p) => p.code === open) ? open : ''
  const of = (code: string) => b.tariffs.filter((t) => t.partner_code === code).sort((x, y) => y.version - x.version)
  const mine = of(cfs); const t = mine[0]; const rates = b.of(t?.id); const vendor = (x: BuyTariff) => vendors.rows.find((v) => v.id === x.vendor_id)?.name
  if (!cfs) return (
    <>
      <ErrorLine msg={b.error} />
      <div className="grid gap-4 md:grid-cols-2">{partners.rows.map((p) => { const x = of(p.code)[0]; const r = b.of(x?.id); const h = r.find((y) => y.charge_code === 'handling'); return (
        <GoCard key={p.code} id={`buy-${p.code}`} title={p.code} text={p.name} onClick={() => setOpen(p.code)}
          extra={b.loading ? null : !x ? <span className="mt-2.5 block text-[14px] text-ink">No rates yet. Its bills are entered without a check.</span> : <><span className="mt-2.5 block text-[13px] text-mut">Handling{h?.jo_type ? `, ${h.jo_type}` : ''}<span className="block text-[14.5px] font-semibold tabular-nums text-ink">20' <Rate n={h?.rate20} /><span className="mx-2 font-normal text-mut">·</span>40' <Rate n={h?.rate40} /></span></span><span className="mt-1.5 block text-[13px] text-mut">{r.filter((y) => y.kind === 'charge').length} charges{r.some((y) => y.kind === 'ground') ? ' and ground rent by days' : ''}. From {fmtDate(x.start_date)}</span></>} />) })}</div>
    </>)
  return (
    <>
      <ErrorLine msg={b.error} />
      <Pills value={cfs} onChange={(k) => setOpen(k === 'all' ? '' : k)} items={[{ key: 'all', label: 'All CFS' }, ...partners.rows.map((p) => ({ key: p.code, label: p.code }))]} />
      <Card className="min-w-0">
        <SheetHead title={cfs} sub={t ? `Version ${t.version}, from ${fmtDate(t.start_date)}. Bills from ${vendor(t) ?? '…'}.` : partners.rows.find((p) => p.code === cfs)?.name ?? ''}>
          {t && <><ExportBar name={`${cfs}-purchase-rates`} headers={['Charge', 'Unit', 'Rate 20 ft', 'Rate 40 ft']} rows={rates.map((r) => [rateName(r), unit[r.unit], r.rate20, r.rate40])} /><Button size="sm" variant="secondary" onClick={() => setHist(true)}>History</Button></>}
          {canEdit && !b.loading && <Button size="sm" onClick={() => setEdit(true)}>{t ? 'New version' : `+ Rates of ${cfs}`}</Button>}</SheetHead>
        {t?.notes && <Note>{t.notes}</Note>}
        {t ? <BuySheet t={t} rates={rates} /> : !b.loading && <p className="text-[14px] text-ink">No purchase rates for {cfs} yet. Its bills are entered without a check.</p>}
        {t && <p className="mt-3 text-[13px] text-mut">Saved by {t.created_by_name ?? 'a person'}{t.created_at ? `, ${fmtDT(t.created_at)}` : ''}</p>}
      </Card>
      {hist && <BuyHistory cfs={cfs} all={mine} of={b.of} onClose={() => setHist(false)} />}
      {edit && <EditRates cfs={cfs} t={t ?? null} rates={t ? rates : blankRates(cfs)} vendors={vendors.rows} onClose={() => setEdit(false)} onDone={() => { setEdit(false); b.reload() }} />}
    </>
  )
}
function BuyHistory({ cfs, all, of, onClose }: { cfs: string; all: BuyTariff[]; of: (id: string) => BuyRate[]; onClose: () => void }) {
  const [open, setOpen] = useState<string | null>(null)
  return <Modal open wide onClose={onClose} title={`${cfs}, saved rates`} subtitle="A bill is checked against the version of its date." footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
    <ul className="divide-y divide-line">{all.map((t) => <li key={t.id} className="py-2.5 text-[14px] text-ink"><button type="button" className="min-h-6 font-semibold text-acc hover:underline" aria-expanded={open === t.id} onClick={() => setOpen(open === t.id ? null : t.id)}>Version {t.version}, from {fmtDate(t.start_date)}</button> {t.status === 'active' && <Chip tone="green">In use</Chip>}
      <span className="block text-[13px] text-mut">Saved by {t.created_by_name ?? 'a person'}{t.created_at ? `, ${fmtDT(t.created_at)}` : ''}</span>{open === t.id && <div className="mt-3">{t.notes && <Note>{t.notes}</Note>}<BuySheet t={t} rates={of(t.id)} /></div>}</li>)}</ul></Modal>
}

function EditRates({ cfs, t, rates, vendors, onClose, onDone }: { cfs: string; t: BuyTariff | null; rates: BuyRate[]; vendors: { id: string; name: string }[]; onClose: () => void; onDone: () => void }) {
  const s = (n: number | null | undefined) => (n == null ? '' : String(n))
  const [h, setH] = useState({ start: t && t.start_date >= todayIso() ? addDays(t.start_date, 1) : todayIso(), vendor: t?.vendor_id ?? '', free: s(t?.free_days ?? 0), freeS: s(t?.free_days_special ?? 0), times: s(t?.special_multiplier ?? 1), from: t?.slab_from ?? 'after_free', notes: t?.notes ?? '' })
  const [rows, setRows] = useState(() => rates.map((r) => ({ r, a: s(r.rate20), b: s(r.rate40) }))); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  const bad = (x: string) => x.trim() !== '' && !(Number(x) >= 0)
  const save = async () => {
    if (stopAtBadDate()) return
    if (!h.vendor) { setErr('Pick the vendor who sends the bills of this CFS.'); return }
    if ([...rows.flatMap((x) => [x.a, x.b]), h.free, h.freeS, h.times].some(bad)) { setErr('A rate or a number of days is not a number.'); return }
    if (rows.every((x) => !x.a.trim() && !x.b.trim())) { setErr('Type at least one rate.'); return }
    setBusy(true)
    const n = (x: string) => (x.trim() === '' ? null : Number(x))
    const { error } = await supabase.rpc('cfs_save_buy_tariff', { p_head: { partner_code: cfs, from_version: t?.version ?? null, vendor_id: h.vendor, start_date: h.start, free_days: n(h.free) ?? 0, free_days_special: n(h.freeS) ?? 0, special_multiplier: n(h.times) ?? 1, slab_from: h.from, notes: h.notes }, p_rates: rows.map(({ r, a, b }) => ({ kind: r.kind, charge_code: r.charge_code, label: r.label, unit: r.unit, day_from: r.day_from, day_to: r.day_to, rate20: n(a), rate40: n(b), jo_type: r.jo_type ?? null, ton_from: r.ton_from ?? null, ton_to: r.ton_to ?? null })) })
    setBusy(false)
    if (error) setErr(error.message); else { toast(`${cfs} rates saved`); onDone() }
  }
  return (
    <Modal open wide onClose={onClose} title={t ? `New version of the ${cfs} rates` : `Rates of ${cfs}`} subtitle="Bills dated before the start keep the old rates." footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Lab label="Starts on"><Input type="date" value={h.start} onChange={(e) => setH({ ...h, start: e.target.value })} /></Lab>
        <Lab label="Vendor who bills" wide><Pick noun="vendor" placeholder="Pick the vendor…" value={h.vendor} onChange={(vendor) => setH({ ...h, vendor })} opts={vendors.map((v) => ({ id: v.id, name: v.name }))} /></Lab>
        <Lab label="Free days"><Input inputMode="numeric" value={h.free} onChange={(e) => setH({ ...h, free: e.target.value })} /></Lab>
        <Lab label="Free days, reefer, ODC, OT, FR"><Input inputMode="numeric" value={h.freeS} onChange={(e) => setH({ ...h, freeS: e.target.value })} /></Lab>
        <Lab label="Ground rent times, special and HAZ"><Input inputMode="decimal" value={h.times} onChange={(e) => setH({ ...h, times: e.target.value })} /></Lab>
        <Lab label="Day slabs count from" wide><Select value={h.from} onChange={(e) => setH({ ...h, from: e.target.value as 'after_free' })}><option value="after_free">The first day after the free days</option><option value="day_one">The day of CFS IN (free days not charged)</option></Select></Lab>
      </div>
      {GROUPS.filter((g) => rows.some((x) => groupKey(x.r) === g.key)).map((g) => <div key={g.key} className="mt-5"><b className="mb-1.5 block text-[14px]">{g.title}</b><Table head={[g.key === 'ground' || g.key === 'empty' ? 'Days' : 'Charge', 'Unit', '20 ft', '40 ft']}>{rows.map((x, i) => { if (groupKey(x.r) !== g.key) return null; const name = rateName(x.r); const up = (k: 'a' | 'b', v: string) => setRows(rows.map((o, j) => (j === i ? { ...o, [k]: v } : o))); return (
        <Tr key={i}><Td className="whitespace-normal">{x.r.kind === 'charge' ? name : slabName(x.r).replace(/^d/, 'D')}</Td><Td>{unit[x.r.unit]}</Td><Td>{sizeOf(x.r) !== '40' && <Input aria-label={`${name}, 20 ft`} className="w-[96px]" inputMode="decimal" value={x.a} onChange={(e) => up('a', e.target.value)} />}</Td><Td>{sizeOf(x.r) !== '20' && <Input aria-label={`${name}, 40 ft`} className="w-[96px]" inputMode="decimal" value={x.b} onChange={(e) => up('b', e.target.value)} />}</Td></Tr>) })}</Table></div>)}
      <div className="mt-4"><Lab label="Note"><Input value={h.notes} onChange={(e) => setH({ ...h, notes: e.target.value })} /></Lab></div>
    </Modal>
  )
}

/** The bill beside the CFS's rates: what is billed, what it should be, and what is too much. */
export function BillCheck({ t, rates, lines, boxes, date }: { t: BuyTariff; rates: BuyRate[]; lines: CheckLine[]; boxes: BuyBox[] | null; date: string }) {
  const rows = checkBill(t, rates, lines, boxes, date); if (!rows.length) return null
  const over = rows.reduce((s, r) => s + r.over, 0); const open = rows.filter((r) => r.tariff == null).length
  return (
    <div className="mt-5">
      <div className="mb-2 flex flex-wrap items-center gap-2"><b className="text-[13px]">Checked against the {t.partner_code} rates</b><Chip tone={over > 0 ? 'red' : open ? 'amber' : 'green'}>{over > 0 ? `₹ ${inr(over)} above the rates` : open ? `${open} not checked` : 'As per the rates'}</Chip><span className="text-[12.5px] text-mut">Version {t.version} from {fmtDate(t.start_date)}, before GST</span></div>
      <Table head={['Charge', <R>Billed</R>, <R>By the rates</R>, <R>Too much</R>, '']}>{rows.map((r, i) => <Tr key={i}><Td className="whitespace-normal">{r.label}</Td><Td right>{inr(r.billed)}</Td><Td right>{r.tariff == null ? '' : inr(r.tariff)}</Td><Td right>{r.over > 0 ? <span className="font-semibold text-er">{inr(r.over)}</span> : ''}</Td><Td className="max-w-[320px] whitespace-normal text-mut">{r.note}</Td></Tr>)}</Table>
    </div>
  )
}
