import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Search } from 'lucide-react'
import { PageHeader } from '../../components/ui/PageHeader'
import { Tabs } from '../../components/ui/Tabs'
import { Card, CardHeader } from '../../components/ui/Card'
import { Chip, type ChipVariant } from '../../components/ui/Chip'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { CsvButton } from '../../components/ui/CsvButton'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { useKlMoney } from '../../lib/klMoney'
import { displayContainerNo } from '../../lib/klDomain'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { supabase } from '../../lib/supabaseClient'
import { NotSwitchedOn } from './KlState'
import {
  dndRpc, dndState, dndStateLabel, loadDndBoard, loadFreeDays, loadTariffs, loadWaivers,
  type DndRow, type DndState, type DndTariff, type DndWaiver,
} from './klDnd'

/**
 * K13 Free days and D&D. Detention runs on boxes, per booking, from the CRO, the booking's free days or the tariff (1005).
 * Days come from depot moves and are never typed. Staff (kl.dnd.view) see days and can ask for a waiver; Admin and
 * kl.amounts.view also see amounts and can raise detention, which then goes on a KLINV from the booking's Invoicing tab.
 */
type Tab = 'running' | 'export' | 'import' | 'waivers' | 'tariffs'
const STATE_CHIP: Record<DndState, ChipVariant> = { running: 'hold', billed: 'delivered', waiver: 'customs', free: 'booked', stopped: 'arrived' }

const money = (cur: string | null, n: number | null) => (n === null ? '' : `${cur ?? 'USD'} ${n.toLocaleString('en-IN')}`)
const side = (r: DndRow) => (r.direction === 'Export' ? 'Origin' : 'Destination')
const started = (r: DndRow) => `${r.direction === 'Export' ? 'Empty out' : 'Discharge'} ${fmtDate(r.clockStart)}`

export function DndPage() {
  const admin = useIsAdminView()
  const { seesAmounts } = useKlMoney()
  const [board, setBoard] = useState<{ rows: DndRow[]; missing: boolean; error: string | null } | null>(null)
  const [waivers, setWaivers] = useState<DndWaiver[]>([])
  const [tab, setTab] = useState<Tab>('running')
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [msg, setMsg] = useState<{ text: string; bookings?: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState<DndRow | 'choose' | null>(null)

  const load = useCallback(async () => {
    const [b, w] = await Promise.all([loadDndBoard(), loadWaivers()])
    setBoard(b)
    setWaivers(w)
  }, [])
  useEffect(() => { void load() }, [load])

  const key = (r: DndRow) => `${r.bookingId}:${r.containerId}`
  const rows = useMemo(() => board?.rows ?? [], [board])
  const counts = useMemo(() => ({
    running: rows.filter((r) => !r.clockEnd).length,
    export: rows.filter((r) => r.direction === 'Export').length,
    import: rows.filter((r) => r.direction === 'Import').length,
    waivers: waivers.filter((w) => w.status === 'Pending').length,
  }), [rows, waivers])
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase().replace(/\s/g, '')
    return rows.filter((r) => {
      if (tab === 'running' && r.clockEnd && r.unbilledDays <= 0) return false
      if (tab === 'export' && r.direction !== 'Export') return false
      if (tab === 'import' && r.direction !== 'Import') return false
      if (!s) return true
      return [r.containerNo, r.bookingRef, r.customer ?? ''].some((v) => v.toLowerCase().replace(/\s/g, '').includes(s))
    })
  }, [rows, tab, q])
  const raisable = shown.filter((r) => picked.has(key(r)) && r.unbilledDays > 0)

  const raise = async () => {
    setBusy(true)
    const errors: string[] = []
    const done = new Set<string>()
    for (const r of raisable) {
      const e = await dndRpc('kl_raise_detention', { p_booking: r.bookingId, p_container: r.containerId })
      if (e) errors.push(`${displayContainerNo(r.containerNo)}: ${e}`)
      else done.add(r.bookingRef)
    }
    setBusy(false)
    setPicked(new Set())
    setMsg({
      text: [done.size ? `Detention raised. Put it on a KLINV from the booking's Invoicing tab.` : '', ...errors].filter(Boolean).join(' '),
      bookings: [...done],
    })
    void load()
  }

  const csvRows = shown.map((r) => ({
    Container: r.containerNo, Booking: r.bookingRef, Customer: r.customer ?? '', Side: side(r), 'Clock started': fmtDate(r.clockStart),
    'Clock stopped': fmtDate(r.clockEnd), 'Free days': r.freeDays, 'Waived days': r.waivedDays, 'Days over': r.over, 'Billed to': fmtDate(r.billedTo),
    ...(seesAmounts ? { Accrued: r.accrued ?? '', Unbilled: r.unbilled ?? '', Currency: r.currency ?? '' } : {}),
    Status: dndStateLabel(r),
  }))

  const tabs = [
    { key: 'running', label: 'Running', badge: counts.running },
    { key: 'export', label: 'Export origin', badge: counts.export },
    { key: 'import', label: 'Import destination', badge: counts.import },
    { key: 'waivers', label: 'Waivers', badge: counts.waivers },
    { key: 'tariffs', label: 'Tariffs' },
  ]

  return (
    <div className="space-y-5">
      <PageHeader
        title="Free days and D&D"
        subtitle="Detention runs on boxes, per booking, from the CRO or agreement tariff"
        actions={seesAmounts
          ? <Button disabled={busy || raisable.length === 0} className="disabled:opacity-50" onClick={() => void raise()} title={raisable.length === 0 ? 'Tick boxes with days over to raise them' : undefined}>Raise selected{raisable.length ? ` (${raisable.length})` : ''}</Button>
          : <Button variant="secondary" disabled={!board || board.missing} className="disabled:opacity-50" onClick={() => setAsking('choose')}>Ask for waiver</Button>}
      />
      <Tabs tabs={tabs} active={tab} onChange={(k) => setTab(k as Tab)} />

      {board?.missing && <NotSwitchedOn what="Free days and D&D" file="1005" />}
      {board?.error && <p className="text-fs-body text-chip-hold-fg">{board.error}</p>}
      {msg && (
        <div className="rounded-card border border-border bg-surface px-4 py-3 text-fs-body text-text">
          {msg.text}
          {msg.bookings?.map((ref) => <Link key={ref} to={`/nvocc/${encodeURIComponent(ref)}?tab=invoicing`} className="ml-2 font-mono text-accent hover:underline">{ref}</Link>)}
        </div>
      )}

      {!board?.missing && (tab === 'running' || tab === 'export' || tab === 'import') && (
        <Card className="overflow-x-auto">
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
            <label className="flex min-w-[min(14rem,100%)] flex-1 items-center gap-2 rounded-input border border-border bg-surface px-3 py-1.5">
              <Search size={14} className="text-text-muted" aria-hidden="true" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Container, booking or customer" className="w-full bg-transparent text-fs-body text-text outline-none placeholder:text-text-muted" />
            </label>
            <CsvButton filename="free-days-and-dnd" rows={csvRows} />
          </div>
          <table className="w-full min-w-[820px] text-fs-body">
            <thead className="bg-surface-head text-left text-fs-caption uppercase tracking-wide text-text-muted">
              <tr>
                <th className="w-10 px-4 py-2.5" />
                <th className="px-3 py-2.5 font-medium">Container</th>
                <th className="px-3 py-2.5 font-medium">Booking · Customer</th>
                <th className="px-3 py-2.5 font-medium">Side</th>
                <th className="px-3 py-2.5 font-medium">Clock started</th>
                <th className="px-3 py-2.5 text-right font-medium">Free</th>
                <th className="px-3 py-2.5 text-right font-medium">Over</th>
                {seesAmounts && <th className="px-3 py-2.5 text-right font-medium">Accrued</th>}
                <th className="px-3 py-2.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {board === null && <tr><td colSpan={9} className="px-4 py-6 text-center text-text-muted">Loading…</td></tr>}
              {board && shown.length === 0 && <tr><td colSpan={9} className="px-4 py-6 text-center text-text-muted">No box has a running clock here.</td></tr>}
              {shown.map((r) => {
                const st = dndState(r)
                return (
                  <tr key={key(r)} className="border-t border-border">
                    <td className="px-4 py-2.5">
                      <input type="checkbox" aria-label={`Select ${r.containerNo}`} checked={picked.has(key(r))} className="h-4 w-4 accent-primary"
                        onChange={() => setPicked((p) => { const n = new Set(p); if (n.has(key(r))) n.delete(key(r)); else n.add(key(r)); return n })} />
                    </td>
                    <td className="px-3 py-2.5 font-mono"><Link to={`/fleet/${encodeURIComponent(r.containerNo)}`} className="text-text hover:text-accent">{displayContainerNo(r.containerNo)}</Link></td>
                    <td className="px-3 py-2.5">
                      <Link to={`/nvocc/${encodeURIComponent(r.bookingRef)}`} className="font-mono text-text hover:text-accent">{r.bookingRef}</Link>
                      <p className="text-fs-caption text-text-muted">{r.customer ?? ''}</p>
                    </td>
                    <td className="px-3 py-2.5 text-text-2">{side(r)}</td>
                    <td className="px-3 py-2.5 text-text-2">{started(r)}{r.clockEnd && <p className="text-fs-caption text-text-muted">Stopped {fmtDate(r.clockEnd)}</p>}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-text" title={r.waivedDays ? `Includes ${r.waivedDays} waived` : undefined}>{r.freeDays}{r.waivedDays > 0 && <span className="text-fs-caption text-text-muted"> (+{r.waivedDays})</span>}</td>
                    <td className={`px-3 py-2.5 text-right tabular-nums ${r.over > 0 ? 'font-semibold text-chip-hold-fg' : 'text-text'}`}>{r.over}</td>
                    {seesAmounts && <td className="px-3 py-2.5 text-right tabular-nums text-text" title={r.unbilled ? `Not billed yet: ${money(r.currency, r.unbilled)}` : undefined}>{money(r.currency, r.accrued)}</td>}
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Chip variant={STATE_CHIP[st]}>{dndStateLabel(r)}</Chip>
                        {!seesAmounts && !r.waiverPending && r.over > 0 && <button className="text-fs-caption text-accent hover:underline" onClick={() => setAsking(r)}>Ask waiver</button>}
                        {seesAmounts && r.billedTo && <span className="text-fs-caption text-text-muted">to {fmtDate(r.billedTo)}</span>}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p className="border-t border-border px-4 py-3 text-fs-caption text-text-muted">
            Export clock stops when the box gates in full at the port; import clock stops on gate in empty at a Kinetic depot. Days come from Depot moves, never typed.
          </p>
        </Card>
      )}

      {!board?.missing && tab === 'waivers' && <WaiverList waivers={waivers} admin={admin} />}
      {!board?.missing && (tab === 'running' || tab === 'tariffs') && <TariffCards seesAmounts={seesAmounts} admin={admin} editable={tab === 'tariffs'} />}

      <WaiverModal target={asking} rows={rows} onClose={() => setAsking(null)} onDone={(t) => { setAsking(null); setMsg({ text: t }); void load() }} />
    </div>
  )
}

function WaiverList({ waivers, admin }: { waivers: DndWaiver[]; admin: boolean }) {
  return (
    <Card className="overflow-x-auto">
      <CardHeader title="Waiver requests" action={admin ? <Link to="/approvals" className="text-fs-body text-accent hover:underline">Decide in Approvals</Link> : undefined} />
      <table className="w-full min-w-[640px] text-fs-body">
        <thead className="bg-surface-head text-left text-fs-caption uppercase tracking-wide text-text-muted">
          <tr><th className="px-4 py-2.5 font-medium">Box and booking</th><th className="px-3 py-2.5 text-right font-medium">Days</th><th className="px-3 py-2.5 font-medium">Reason</th><th className="px-3 py-2.5 font-medium">Asked by</th><th className="px-3 py-2.5 font-medium">Status</th></tr>
        </thead>
        <tbody>
          {waivers.length === 0 && <tr><td colSpan={5} className="px-4 py-6 text-center text-text-muted">No waiver has been asked for.</td></tr>}
          {waivers.map((w) => (
            <tr key={w.id} className="border-t border-border">
              <td className="px-4 py-2.5 font-mono text-text">{w.ref}</td>
              <td className="px-3 py-2.5 text-right tabular-nums text-text">{w.days ?? ''}</td>
              <td className="px-3 py-2.5 text-text-2">{w.reason ?? w.summary}</td>
              <td className="px-3 py-2.5 text-text-2">{w.requestedBy}<p className="text-fs-caption text-text-muted">{fmtDateTime(w.requestedAt)}</p></td>
              <td className="px-3 py-2.5"><Chip variant={w.status === 'Approved' ? 'delivered' : w.status === 'Rejected' ? 'hold' : 'customs'}>{w.status === 'Pending' ? 'Waiting for Admin' : w.status}</Chip>{w.decidedBy && <p className="text-fs-caption text-text-muted">{w.decidedBy}</p>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="border-t border-border px-4 py-3 text-fs-caption text-text-muted">An approved waiver adds free days to that box. If its days were already invoiced, Accounts raises a KLCN against the KLINV.</p>
    </Card>
  )
}

const SLAB_NAME = (i: number, last: boolean) => (last ? `${['1st', '2nd', '3rd', '4th', '5th', '6th'][i] ?? `${i + 1}th`} week on` : `${['1st', '2nd', '3rd', '4th', '5th', '6th'][i] ?? `${i + 1}th`} week`)

function TariffCards({ seesAmounts, admin, editable }: { seesAmounts: boolean; admin: boolean; editable: boolean }) {
  const [tariffs, setTariffs] = useState<DndTariff[] | null>(null)
  const [free, setFree] = useState<{ direction: string; equipmentClass: string; freeDays: number; slabs: number }[] | null>(null)
  const [edit, setEdit] = useState(false)
  const [draft, setDraft] = useState<Record<string, number>>({})
  const [msg, setMsg] = useState('')
  const load = useCallback(async () => {
    if (seesAmounts) setTariffs((await loadTariffs()).tariffs)
    else setFree((await loadFreeDays()).rows)
  }, [seesAmounts])
  useEffect(() => { void load() }, [load])

  // The table shows the Export tariffs (the CRO default); Import uses the same slabs counted from discharge.
  const exp = (cls: string) => tariffs?.find((t) => t.direction === 'Export' && t.equipmentClass === cls) ?? null
  const std = exp('standard'); const spc = exp('special')
  const rowsN = Math.max(std?.slabs.length ?? 0, spc?.slabs.length ?? 0)

  const save = async () => {
    setMsg('')
    for (const [k, v] of Object.entries(draft)) {
      const [id, col] = k.split(':')
      const { error } = col === 'free_days'
        ? await supabase.from('dnd_tariffs').update({ free_days: v }).eq('id', id)
        : await supabase.from('dnd_tariff_slabs').update({ [col]: v }).eq('id', id)
      if (error) { setMsg(error.message); return }
    }
    setDraft({}); setEdit(false); setMsg('Saved. New days are charged at these rates; bills already raised keep theirs.')
    void load()
  }
  const cell = (id: string | undefined, col: string, v: number | undefined) => {
    if (!id || v === undefined) return '—'
    if (!edit) return v.toLocaleString('en-IN')
    return <input type="number" min={0} value={draft[`${id}:${col}`] ?? v} onChange={(e) => setDraft((d) => ({ ...d, [`${id}:${col}`]: Number(e.target.value) }))} className="w-20 rounded-input border border-border bg-surface px-2 py-1 text-right text-fs-body text-text" />
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[2fr_1fr]">
      <Card>
        <CardHeader title="Standard CRO tariff" tag={seesAmounts ? 'Admin and Accounts' : undefined}
          action={seesAmounts && admin && editable ? (edit
            ? <div className="flex gap-2"><Button size="sm" variant="secondary" onClick={() => { setEdit(false); setDraft({}) }}>Cancel</Button><Button size="sm" disabled={!Object.keys(draft).length} className="disabled:opacity-50" onClick={() => void save()}>Save</Button></div>
            : <Button size="sm" variant="secondary" onClick={() => setEdit(true)}>Edit rates</Button>) : undefined} />
        <p className="px-5 text-fs-caption text-text-muted">{seesAmounts ? `${std?.currency ?? 'USD'} per box per day. Import slabs count from discharge.` : 'Days and slabs only for this role'}</p>
        <div className="overflow-x-auto p-5 pt-3">
          {seesAmounts ? (
            <table className="w-full min-w-[480px] text-fs-body">
              <thead className="bg-surface-head text-fs-caption uppercase tracking-wide text-text-muted">
                <tr><th className="px-3 py-2 text-left font-medium">Slab</th><th className="px-3 py-2 text-right font-medium">20'</th><th className="px-3 py-2 text-right font-medium">40'</th><th className="px-3 py-2 text-right font-medium">Special 20'</th><th className="px-3 py-2 text-right font-medium">Special 40'</th></tr>
              </thead>
              <tbody>
                {tariffs === null && <tr><td colSpan={5} className="px-3 py-4 text-center text-text-muted">Loading…</td></tr>}
                {tariffs && rowsN === 0 && <tr><td colSpan={5} className="px-3 py-4 text-center text-text-muted">No tariff yet.</td></tr>}
                {Array.from({ length: rowsN }, (_, i) => {
                  const a = std?.slabs[i]; const b = spc?.slabs[i]
                  return (
                    <tr key={i} className="border-t border-border">
                      <td className="px-3 py-2 text-text">{SLAB_NAME(i, i === rowsN - 1)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-text">{cell(a?.id, 'rate_20', a?.rate20)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-text">{cell(a?.id, 'rate_40', a?.rate40)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-text">{cell(b?.id, 'rate_20', b?.rate20)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-text">{cell(b?.id, 'rate_40', b?.rate40)}</td>
                    </tr>
                  )
                })}
                {tariffs && rowsN > 0 && (
                  <tr className="border-t border-border">
                    <td className="px-3 py-2 text-text-2">Free days (standard boxes · special boxes)</td>
                    <td colSpan={2} className="px-3 py-2 text-center tabular-nums text-text" title="Standard boxes, 20' and 40'">{cell(std?.id, 'free_days', std?.freeDays)}</td>
                    <td colSpan={2} className="px-3 py-2 text-center tabular-nums text-text" title="Special boxes, 20' and 40'">{cell(spc?.id, 'free_days', spc?.freeDays)}</td>
                  </tr>
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-fs-body">
              <thead className="bg-surface-head text-fs-caption uppercase tracking-wide text-text-muted">
                <tr><th className="px-3 py-2 text-left font-medium">Slab</th><th className="px-3 py-2 text-right font-medium">Standard free days</th><th className="px-3 py-2 text-right font-medium">Special free days</th></tr>
              </thead>
              <tbody>
                <tr className="border-t border-border">
                  <td className="px-3 py-2 text-text">Free time</td>
                  <td className="px-3 py-2 text-right tabular-nums text-text">{free?.find((f) => f.direction === 'Export' && f.equipmentClass === 'standard')?.freeDays ?? '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-text">{free?.find((f) => f.direction === 'Export' && f.equipmentClass === 'special')?.freeDays ?? '—'}</td>
                </tr>
                <tr className="border-t border-border"><td colSpan={3} className="px-3 py-2 text-text">Then charged in {free?.[0]?.slabs ?? 5} weekly slabs</td></tr>
              </tbody>
            </table>
          )}
          {msg && <p className="mt-2 text-fs-caption text-text-muted">{msg}</p>}
        </div>
      </Card>
      <Card>
        <CardHeader title="Import clock" />
        <div className="space-y-4 px-5 pb-5 text-fs-body text-text-2">
          <p className="text-fs-caption text-text-muted">How import slabs are counted</p>
          <p>From discharge. On 7 standard free days the 1st week is days 8 to 14. Extra free days don't restart it: with 14 free days, billing starts at the 2nd week rate.</p>
          <p>{seesAmounts ? 'Waivers: staff ask with a reason, Admin approves. A waiver on days already invoiced needs a KLCN against the KLINV.' : 'You can ask for a waiver with a reason. Admin decides.'}</p>
        </div>
      </Card>
    </div>
  )
}

function WaiverModal({ target, rows, onClose, onDone }: { target: DndRow | 'choose' | null; rows: DndRow[]; onClose: () => void; onDone: (msg: string) => void }) {
  const [boxKey, setBoxKey] = useState('')
  const [days, setDays] = useState(1)
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const choices = useMemo(() => rows.filter((r) => !r.waiverPending), [rows])
  useEffect(() => {
    if (!target) return
    setErr(''); setReason('')
    const r = target === 'choose' ? choices[0] : target
    setBoxKey(r ? `${r.bookingId}:${r.containerId}` : '')
    setDays(Math.max(1, r?.over ?? 1))
  }, [target, choices])
  const row = rows.find((r) => `${r.bookingId}:${r.containerId}` === boxKey) ?? null
  const send = async () => {
    if (!row) return
    setBusy(true)
    const e = await dndRpc('kl_request_dnd_waiver', { p_booking: row.bookingId, p_container: row.containerId, p_days: days, p_reason: reason })
    setBusy(false)
    if (e) setErr(e)
    else onDone(`Waiver for ${displayContainerNo(row.containerNo)} sent to an Admin.`)
  }
  return (
    <Modal open={!!target} onClose={onClose} title="Ask for a waiver" subtitle="An Admin decides. The request carries days and your reason only."
      footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={busy || !row || days < 1 || !reason.trim()} className="disabled:opacity-50" onClick={() => void send()}>Send to Admin</Button></div>}>
      <div className="space-y-3 text-fs-body">
        <label className="block">
          <span className="text-fs-caption text-text-muted">Box</span>
          <select value={boxKey} onChange={(e) => setBoxKey(e.target.value)} className="mt-1 w-full rounded-input border border-border bg-surface px-3 py-2 text-text">
            {choices.length === 0 && <option value="">No box with a running clock</option>}
            {choices.map((r) => <option key={`${r.bookingId}:${r.containerId}`} value={`${r.bookingId}:${r.containerId}`}>{displayContainerNo(r.containerNo)} · {r.bookingRef} · {r.over} over</option>)}
          </select>
        </label>
        <label className="block">
          <span className="text-fs-caption text-text-muted">Days to waive</span>
          <input type="number" min={1} value={days} onChange={(e) => setDays(Math.max(1, Number(e.target.value) || 1))} className="mt-1 w-32 rounded-input border border-border bg-surface px-3 py-2 text-text" />
        </label>
        <label className="block">
          <span className="text-fs-caption text-text-muted">Reason (required)</span>
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} className="mt-1 w-full rounded-input border border-border bg-surface px-3 py-2 text-text" placeholder="For example: port congestion, customer's agreed free time" />
        </label>
        {err && <p className="text-chip-hold-fg">{err}</p>}
      </div>
    </Modal>
  )
}
