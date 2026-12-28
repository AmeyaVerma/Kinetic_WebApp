import { stopAtBadDate } from '../../lib/badDate'
import { useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { toast } from '../../components/ui/Toast'
import { addDays, fmtDate, inr, todayIso, usePartners, useRows } from '../../lib/cfs/core'
import { blankRates, checkBill, otherSize, rateName, slabName, type BuyBox, type BuyRate, type BuyTariff, type CheckLine } from '../../lib/cfs/buyRates'
import { Pick } from '../../components/cfs/Pickers'
import { Card, Chip, ErrorLine, ExportBar, Input, Lab, Note, Pills, Select, Table, Td, Tr } from '../../components/cfs/ui'

const R = ({ children }: { children: string }) => <span className="block text-right">{children}</span>
export function useBuyRates() {
  const t = useRows<BuyTariff>('cfs_buy_tariffs', { order: 'start_date', limit: 500 }); const r = useRows<BuyRate>('cfs_buy_rates', { order: 'sort', asc: true, limit: 20000 })
  return { tariffs: t.rows, rates: r.rows, of: (id: string | undefined) => r.rows.filter((x) => x.tariff_id === id), loading: t.loading || r.loading, error: t.error ?? r.error, reload: () => { t.reload(); r.reload() } }
}
const unit = { container: 'per container', ton: 'per ton', day: 'per day' }

/** What MSWC and DRT charge Fedrex, with versions. A purchase invoice is checked against the version of its date. */
export function CfsBuyRates({ canEdit }: { canEdit: boolean }) {
  const b = useBuyRates(); const partners = usePartners(); const vendors = useRows<{ id: string; name: string }>('cfs_vendors', { select: 'id, name', order: 'name', asc: true, limit: 2000 })
  const [cfs, setCfs] = useState('MSWC'); const [ver, setVer] = useState(''); const [edit, setEdit] = useState(false)
  const mine = b.tariffs.filter((t) => t.partner_code === cfs).sort((x, y) => y.version - x.version)
  const t = mine.find((x) => x.id === ver) ?? mine[0]; const rates = b.of(t?.id)
  const money = (n: number | null) => (n == null ? <span className="text-mut">not set</span> : inr(n))
  return (
    <>
      <p className="mb-3 text-[13px] text-mut">What the CFS charges Fedrex. Every purchase invoice of that CFS is checked against these rates. Customers’ own rates and storage stay in Tariffs.</p>
      <ErrorLine msg={b.error} />
      <div className="mb-4 flex flex-wrap items-center gap-3"><Pills value={cfs} onChange={(k) => { setCfs(k); setVer('') }} items={partners.rows.map((p) => ({ key: p.code, label: p.code }))} />
        {mine.length > 1 && <Select aria-label="Version" className="w-[200px]" value={t?.id} onChange={(e) => setVer(e.target.value)}>{mine.map((x) => <option key={x.id} value={x.id}>Version {x.version}, from {fmtDate(x.start_date)}</option>)}</Select>}
        <span className="ml-auto flex gap-2">{t && <ExportBar name={`${cfs}-purchase-rates`} headers={['Charge', 'Unit', 'Rate 20 ft', 'Rate 40 ft']} rows={rates.map((r) => [rateName(r), unit[r.unit], r.rate20, r.rate40])} />}
          {canEdit && !b.loading && <Button size="sm" onClick={() => setEdit(true)}>{t ? 'Change rates (new version)' : `+ Rates of ${cfs}`}</Button>}</span></div>
      {!t ? !b.loading && <Note>No purchase rates for {cfs} yet. Its bills are entered without a check.</Note> : (
        <>
          <p className="mb-3 text-[13px]"><Chip tone={t.status === 'active' ? 'green' : 'gray'}>{t.status === 'active' ? `Version ${t.version}, in use` : `Version ${t.version}, old`}</Chip> <span className="text-mut">from {fmtDate(t.start_date)} · bills from {vendors.rows.find((v) => v.id === t.vendor_id)?.name ?? '…'}</span></p>
          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Charges" pad={false}><Table head={['Charge', 'Unit', <R>20 ft</R>, <R>40 ft</R>]}>{rates.filter((r) => r.kind === 'charge').map((r) => <Tr key={r.id}><Td className="whitespace-normal">{rateName(r)}</Td><Td>{unit[r.unit]}</Td><Td right>{otherSize(r, '20') ? '' : money(r.rate20)}</Td><Td right>{otherSize(r, '40') ? '' : money(r.rate40)}</Td></Tr>)}</Table></Card>
            <div className="grid content-start gap-5">
              <Card title="Ground rent per day, loaded box" pad={false}><Table head={['Slab', <R>20 ft</R>, <R>40 ft</R>]} empty="No ground rent.">{rates.filter((r) => r.kind === 'ground').map((r) => <Tr key={r.id}><Td>{slabName(r)}</Td><Td right>{money(r.rate20)}</Td><Td right>{money(r.rate40)}</Td></Tr>)}</Table>
                <p className="p-4 text-[12.5px] text-mut">{!rates.some((r) => r.kind === 'ground') ? 'No ground rent in these rates, so ground rent on a bill is not checked.' : <>Free: {t.free_days} days; reefer, ODC, open top and flat rack {t.free_days_special} days. {t.slab_from === 'after_free' ? 'Day 1 of the slabs is the first day after the free days.' : 'The slabs count from the day of CFS IN; the free days are not charged.'} Reefer, ODC, open top, flat rack and hazardous boxes pay {Number(t.special_multiplier)} times.</>}</p></Card>
              <Card title="Ground rent per day, empty after destuffing" pad={false}><Table head={['Slab', <R>20 ft</R>, <R>40 ft</R>]} empty="No rate for empty boxes.">{rates.filter((r) => r.kind === 'empty').map((r) => <Tr key={r.id}><Td>{slabName(r)}</Td><Td right>{money(r.rate20)}</Td><Td right>{money(r.rate40)}</Td></Tr>)}</Table></Card>
            </div>
          </div>
          {t.notes && <div className="mt-4"><Note>{t.notes}</Note></div>}
        </>)}
      {edit && <EditRates cfs={cfs} t={mine[0] ?? null} rates={mine[0] ? b.of(mine[0].id) : blankRates(cfs)} vendors={vendors.rows} onClose={() => setEdit(false)} onDone={() => { setEdit(false); setVer(''); b.reload() }} />}
    </>
  )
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
      <div className="mt-5"><Table head={['Charge', 'Unit', '20 ft', '40 ft']}>{rows.map((x, i) => { const name = rateName(x.r); const up = (k: 'a' | 'b', v: string) => setRows(rows.map((o, j) => (j === i ? { ...o, [k]: v } : o))); return (
        <Tr key={i}><Td className="whitespace-normal">{name}</Td><Td>{unit[x.r.unit]}</Td><Td><Input aria-label={`${name}, 20 ft`} className="w-[96px]" inputMode="decimal" value={x.a} onChange={(e) => up('a', e.target.value)} /></Td><Td><Input aria-label={`${name}, 40 ft`} className="w-[96px]" inputMode="decimal" value={x.b} onChange={(e) => up('b', e.target.value)} /></Td></Tr>) })}</Table></div>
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
