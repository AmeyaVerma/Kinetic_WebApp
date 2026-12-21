import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Search } from 'lucide-react'
import { PageHeader } from '../../components/ui/PageHeader'
import { Tabs } from '../../components/ui/Tabs'
import { Card, CardHeader } from '../../components/ui/Card'
import { Chip, type ChipVariant } from '../../components/ui/Chip'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { CsvButton } from '../../components/ui/CsvButton'
import { AdminOnlyTag, useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { useKlMoney } from '../../lib/klMoney'
import { displayContainerNo } from '../../lib/klDomain'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { supabase } from '../../lib/supabaseClient'
import { NotSwitchedOn } from './KlState'
import {
  DND_DEFAULT_FREE_DAYS, dndRpc, dndState, dndStateLabel, loadDndBoard, loadFreeDays, loadImportSlabRule, loadTariffHistory, loadTariffs,
  rateText, slabDays, slabName, type DndRow, type DndState, type DndTariff, type DndTariffChange, type DndWaiver, loadWaivers,
} from './klDnd'
import { useUrlParam } from '../../lib/useUrlState'
import { useInTab } from '../../components/ui/inTab'
import { useBackState } from '../../lib/backState'

/**
 * K13 Free days and D&D. Detention runs on boxes, per booking. Free days come from the booking, its CRO, the customer's
 * agreement or the tariff (1005); days come from depot moves and are never typed. Staff (kl.dnd.view) see days and can ask
 * for a waiver; Admin and kl.amounts.view also see amounts and raise the D&D bills, which go on the booking's invoice.
 * Audit row 017: the Running tab shows only the running list; tariff, clock rules and the rate history live on Tariffs.
 * `embedded`: shown under a tab of a bigger page, so the page title is left out.
 */
type Tab = 'running' | 'export' | 'import' | 'waivers' | 'tariffs'
const STATE_CHIP: Record<DndState, ChipVariant> = { running: 'hold', billed: 'delivered', waiver: 'customs', free: 'booked', stopped: 'arrived' }

const money = (cur: string | null, n: number | null) => (n === null ? '' : `${cur ?? 'USD'} ${n.toLocaleString('en-IN')}`)
const side = (r: DndRow) => (r.direction === 'Export' ? 'Origin' : 'Destination')
const started = (r: DndRow) => `${r.direction === 'Export' ? 'Empty out' : 'Discharge'} ${fmtDate(r.clockStart)}`

export function DndPage({ embedded = false }: { embedded?: boolean } = {}) {
  const admin = useIsAdminView()
  const { seesAmounts } = useKlMoney()
  const [board, setBoard] = useState<{ rows: DndRow[]; missing: boolean; error: string | null } | null>(null)
  const [waivers, setWaivers] = useState<DndWaiver[]>([])
  // Ameya (19 Dec): the open tab stays in the address, so a reload keeps it (?sub= when shown inside a merged page's own ?tab=)
  const [tab, setTab] = useUrlParam<Tab>(useInTab() ? 'sub' : 'tab', 'running', (v) => ['export', 'import', 'waivers', 'tariffs'].includes(v))
  const [q, setQ] = useBackState('kl-dnd.q', '')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [msg, setMsg] = useState<{ text: string; bookings?: string[]; bad?: boolean } | null>(null)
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
    running: rows.filter((r) => !r.clockEnd || r.unbilledDays > 0).length,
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
  const pickable = (r: DndRow) => seesAmounts && r.unbilledDays > 0

  const raise = async () => {
    setBusy(true)
    const errors: string[] = []
    const done = new Set<string>()
    let boxes = 0
    for (const r of raisable) {
      const e = await dndRpc('kl_raise_detention', { p_booking: r.bookingId, p_container: r.containerId })
      if (e) errors.push(`${displayContainerNo(r.containerNo)}: ${e}`)
      else { done.add(r.bookingRef); boxes++ }
    }
    setBusy(false)
    setPicked(new Set())
    setMsg({
      text: [boxes ? `D&D bills made for ${boxes} box${boxes === 1 ? '' : 'es'}. Put them on the invoice from the booking's Invoicing tab:` : '', ...errors].filter(Boolean).join(' '),
      bookings: [...done], bad: errors.length > 0 && boxes === 0,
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
  const listTab = tab === 'running' || tab === 'export' || tab === 'import'
  const actions = listTab && board && !board.missing
    ? (seesAmounts
      ? <Button disabled={busy || raisable.length === 0} className="disabled:opacity-50" onClick={() => void raise()} why="Tick boxes with days over first">Raise D&amp;D invoice for selected{raisable.length ? ` (${raisable.length})` : ''}</Button>
      : <Button variant="secondary" disabled={rows.length === 0} className="disabled:opacity-50" why="No box has a running clock" onClick={() => setAsking('choose')}>Ask for a waiver</Button>)
    : null
  // K-F70: with no clock anywhere, say why instead of showing an empty table.
  const empty: ReactNode = rows.length === 0
    ? <><p className="font-medium text-text">No free-days clock has started yet.</p><p className="mt-1 text-fs-caption">The clocks read the box moves recorded in the ERP, and none is recorded yet; boxes the Fleet list shows with customers come from the old status typed on each box. Export boxes start on the empty pick-up from the depot, import boxes on discharge.</p></>
    : q.trim() ? 'No box matches your search.'
    : tab === 'running' ? 'No box is over its free days or waiting to be billed.'
    : tab === 'export' ? 'No export box has a clock.' : 'No import box has a clock.'

  return (
    <div className="space-y-5">
      {embedded
        ? (actions && <div className="flex flex-wrap justify-end gap-2">{actions}</div>)
        : <PageHeader title="Free days & D&D" subtitle="Free days left and days over, box by box. Days come from the box moves recorded, never typed." actions={actions} />}
      <Tabs tabs={tabs} active={tab} onChange={(k) => { setTab(k as Tab); setMsg(null) }} />

      {board?.missing && <NotSwitchedOn what="Free days & D&D" />}
      {board?.error && <p className="text-fs-body text-chip-hold-fg">Could not load the boxes: {board.error}</p>}
      {msg && (
        <div className={`rounded-card border px-4 py-3 text-fs-body ${msg.bad ? 'border-chip-hold-fg bg-chip-hold-bg text-chip-hold-fg' : 'border-border bg-surface text-text'}`} role="status">
          {msg.text}
          {msg.bookings?.map((ref) => <Link key={ref} to={`/nvocc/${encodeURIComponent(ref)}?tab=invoicing`} className="ml-2 font-medium text-accent hover:underline">{ref}</Link>)}
        </div>
      )}

      {!board?.missing && listTab && (
        <Card className="overflow-x-auto">
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
            <label className="flex min-w-[14rem] flex-1 items-center gap-2 rounded-input border border-border bg-surface px-3 py-1.5">
              <Search size={14} className="text-text-muted" aria-hidden="true" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Container, booking or customer" aria-label="Search boxes" className="w-full bg-transparent text-fs-body text-text outline-none placeholder:text-text-muted" />
            </label>
            <CsvButton filename="free-days-and-dnd" rows={csvRows} />
          </div>
          <table className="w-full min-w-[820px] text-fs-body">
            <thead className="bg-surface-head text-left text-fs-caption uppercase tracking-wide text-text-muted">
              <tr>
                {seesAmounts && <th className="w-10 px-4 py-2.5"><span className="sr-only">Select</span></th>}
                <th className="px-3 py-2.5 font-medium">Container</th>
                <th className="px-3 py-2.5 font-medium">Booking · Customer</th>
                <th className="px-3 py-2.5 font-medium">Side</th>
                <th className="px-3 py-2.5 font-medium">Clock started</th>
                <th className="px-3 py-2.5 text-right font-medium">Free days</th>
                <th className="px-3 py-2.5 text-right font-medium">Days over</th>
                {seesAmounts && <th className="px-3 py-2.5 text-right font-medium">Accrued</th>}
                <th className="px-3 py-2.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {board === null && <tr><td colSpan={9} className="px-4 py-6 text-center text-text-muted">Loading…</td></tr>}
              {board && shown.length === 0 && <tr><td colSpan={9} className="px-4 py-8 text-center text-text-muted">{empty}</td></tr>}
              {shown.map((r) => {
                const st = dndState(r)
                return (
                  <tr key={key(r)} className="border-t border-border">
                    {seesAmounts && (
                      <td className="px-4 py-2.5">
                        <input type="checkbox" aria-label={`Select ${displayContainerNo(r.containerNo)}`} checked={picked.has(key(r))} disabled={!pickable(r)} title={pickable(r) ? undefined : 'Nothing to bill on this box yet'} className="h-4 w-4 accent-primary disabled:opacity-40"
                          onChange={() => setPicked((p) => { const n = new Set(p); if (n.has(key(r))) n.delete(key(r)); else n.add(key(r)); return n })} />
                      </td>
                    )}
                    <td className="px-3 py-2.5"><Link to={`/fleet/${encodeURIComponent(r.containerNo)}`} className="font-medium text-text hover:text-accent">{displayContainerNo(r.containerNo)}</Link></td>
                    <td className="px-3 py-2.5">
                      <Link to={`/nvocc/${encodeURIComponent(r.bookingRef)}`} className="text-text hover:text-accent">{r.bookingRef}</Link>
                      <p className="text-fs-caption text-text-muted">{r.customer ?? ''}</p>
                    </td>
                    <td className="px-3 py-2.5 text-text-2">{side(r)}</td>
                    <td className="px-3 py-2.5 text-text-2">{started(r)}{r.clockEnd && <p className="text-fs-caption text-text-muted">Stopped {fmtDate(r.clockEnd)}</p>}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-text">{r.freeDays}{r.waivedDays > 0 && <p className="text-fs-caption text-text-muted">incl. {r.waivedDays} waived</p>}</td>
                    <td className={`px-3 py-2.5 text-right tabular-nums ${r.over > 0 ? 'font-semibold text-chip-hold-fg' : 'text-text'}`}>{r.over}</td>
                    {seesAmounts && <td className="px-3 py-2.5 text-right tabular-nums text-text">{money(r.currency, r.accrued)}{r.unbilled ? <p className="text-fs-caption text-text-muted">Not billed {money(r.currency, r.unbilled)}</p> : null}</td>}
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Chip variant={STATE_CHIP[st]}>{dndStateLabel(r)}</Chip>
                        {!seesAmounts && !r.waiverPending && r.over > 0 && <button className="text-fs-caption text-accent hover:underline" onClick={() => setAsking(r)}>Ask for a waiver</button>}
                        {seesAmounts && r.billedTo && <span className="text-fs-caption text-text-muted">Billed to {fmtDate(r.billedTo)}</span>}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p className="border-t border-border px-4 py-3 text-fs-caption text-text-muted">
            Export clock: from the empty pick-up to the full box gating in at the port. Import clock: from discharge to the empty box back at a depot.
          </p>
        </Card>
      )}

      {!board?.missing && tab === 'waivers' && <WaiverList waivers={waivers} admin={admin} />}
      {!board?.missing && tab === 'tariffs' && <TariffSection seesAmounts={seesAmounts} admin={admin} />}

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
              <td className="px-4 py-2.5 text-text">{w.ref}</td>
              <td className="px-3 py-2.5 text-right tabular-nums text-text">{w.days ?? ''}</td>
              <td className="px-3 py-2.5 text-text-2">{w.reason ?? w.summary}</td>
              <td className="px-3 py-2.5 text-text-2">{w.requestedBy}<p className="text-fs-caption text-text-muted">{fmtDateTime(w.requestedAt)}</p></td>
              <td className="px-3 py-2.5"><Chip variant={w.status === 'Approved' ? 'delivered' : w.status === 'Rejected' ? 'hold' : 'customs'}>{w.status === 'Pending' ? 'Waiting for Admin' : w.status}</Chip>{w.decidedBy && <p className="text-fs-caption text-text-muted">{w.decidedBy}</p>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="border-t border-border px-4 py-3 text-fs-caption text-text-muted">An approved waiver adds free days to that box. If those days were already invoiced, Accounts raises a credit note against the invoice.</p>
    </Card>
  )
}

const CLASSES = ['standard', 'special'] as const
const DIRS = ['Export', 'Import'] as const
const DIR_TITLE: Record<(typeof DIRS)[number], string> = { Export: 'Export tariff (origin)', Import: 'Import tariff (destination)' }

/**
 * Tariffs tab (K-F71 to K-F73): the clock rules in plain words, one rate table per direction, and the rate history.
 * View: Admin and Accounts (kl.amounts.view). Edit: Admin only. Empty rates read "To be filled"; nothing is invented.
 */
function TariffSection({ seesAmounts, admin }: { seesAmounts: boolean; admin: boolean }) {
  const [tariffs, setTariffs] = useState<DndTariff[] | null>(null)
  const [free, setFree] = useState<{ direction: string; equipmentClass: string; freeDays: number; slabs: number }[] | null>(null)
  const [rule, setRule] = useState<'free_days_end' | 'tariff_free_days' | null>(null)
  const [history, setHistory] = useState<{ rows: DndTariffChange[]; missing: boolean; error: string | null } | null>(null)
  const [edit, setEdit] = useState(false)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null)
  const load = useCallback(async () => {
    void loadImportSlabRule().then(setRule)
    if (seesAmounts) {
      const [t, h] = await Promise.all([loadTariffs(), loadTariffHistory()])
      setTariffs(t.tariffs); setHistory(h)
    } else setFree((await loadFreeDays()).rows)
  }, [seesAmounts])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!edit) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setEdit(false); setDraft({}) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [edit])

  const find = (dir: string, cls: string) => tariffs?.find((t) => t.direction === dir && t.equipmentClass === cls) ?? null
  const bad = Object.entries(draft).filter(([k, v]) => {
    const n = Number(v)
    return v.trim() === '' || Number.isNaN(n) || n < 0 || (k.endsWith(':free_days') && !Number.isInteger(n))
  })
  const save = async () => {
    setMsg(null)
    if (bad.length) { setMsg({ text: 'Type a number of zero or more in every changed box (free days as whole days).', bad: true }); return }
    for (const [k, v] of Object.entries(draft)) {
      const [id, col] = k.split(':')
      const { error } = col === 'free_days'
        ? await supabase.from('dnd_tariffs').update({ free_days: Number(v) }).eq('id', id)
        : await supabase.from('dnd_tariff_slabs').update({ [col]: Number(v) }).eq('id', id)
      if (error) { setMsg({ text: `Not saved: ${error.message}`, bad: true }); return }
    }
    setDraft({}); setEdit(false)
    setMsg({ text: 'Saved. New days are charged at these rates; bills already raised keep theirs.' })
    void load()
  }
  const cell = (id: string | undefined, col: string, v: number | null | undefined, label: string) => {
    if (!id) return <span className="text-text-muted">To be filled</span>
    if (!edit) return v === null || v === undefined ? <span className="text-text-muted">To be filled</span> : rateText(v)
    const k = `${id}:${col}`
    const val = draft[k] ?? (v === null || v === undefined ? '' : String(v))
    const wrong = k in draft && bad.some(([b]) => b === k)
    return <input inputMode="decimal" aria-label={label} value={val} placeholder="To be filled" onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))}
      className={`w-20 rounded-input border bg-surface px-2 py-1 text-right text-fs-body text-text ${wrong ? 'border-chip-hold-fg' : 'border-border'}`} />
  }
  const freeCell = (t: DndTariff | null, primary: boolean, label: string) => {
    if (!t) return <span className="text-text-muted">To be filled</span>
    if (edit && primary) return cell(t.id, 'free_days', t.freeDays, label)
    const k = `${t.id}:free_days`
    return <span className="tabular-nums">{draft[k] ?? t.freeDays}</span>
  }

  const ruleNote = rule === 'tariff_free_days'
    ? 'Right now imports still count the weeks from the tariff\'s own free days, so an import with 14 free days starts at the 2nd week rate. This changes to the rule above when the new defaults are switched on.'
    : null

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="How D&D is worked out" />
        <ul className="list-disc space-y-1.5 px-5 pb-5 pl-9 text-fs-body text-text-2">
          <li>Free days: {DND_DEFAULT_FREE_DAYS.Export} at origin for exports and {DND_DEFAULT_FREE_DAYS.Import} at destination for imports, the same as a new booking. A booking, its CRO or the customer's agreement can give other free days; those come first.</li>
          <li>Charges start the day after the free days end, at the 1st week rate, then move up week by week. This is the same for exports and imports.</li>
          <li>A waiver adds free days to one box. It does not restart the weeks. Staff ask with a reason; an Admin decides.</li>
          <li>Days are calendar days counted in India time, the first day included. They come from the box moves recorded, never typed.</li>
          {ruleNote && <li className="text-chip-customs-fg">{ruleNote}</li>}
        </ul>
        <p className="border-t border-border px-5 py-3 text-fs-caption text-text-muted">These rules were set on 17/12/2026 from the booking defaults and can be changed. The tariff rates are to be filled once the rate sheet is in.</p>
      </Card>

      {seesAmounts ? (
        <>
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            {DIRS.map((dir) => {
              const std = find(dir, 'standard'); const spc = find(dir, 'special')
              const n = Math.max(std?.slabs.length ?? 0, spc?.slabs.length ?? 0)
              const cur = std?.currency ?? spc?.currency ?? 'USD'
              const days = (i: number) => std?.slabs[i] ?? spc?.slabs[i]
              return (
                <Card key={dir}>
                  <CardHeader title={DIR_TITLE[dir]} tag={<AdminOnlyTag label="Admin and Accounts" />}
                    action={admin && dir === 'Export' && tariffs && tariffs.length > 0 ? (edit
                      ? <div className="flex gap-2"><Button size="sm" variant="secondary" onClick={() => { setEdit(false); setDraft({}); setMsg(null) }}>Cancel</Button><Button size="sm" disabled={!Object.keys(draft).length} why="Change a rate or free days first" className="disabled:opacity-50" onClick={() => void save()}>Save</Button></div>
                      : <Button size="sm" variant="secondary" onClick={() => { setEdit(true); setMsg(null) }}>Edit rates</Button>) : undefined} />
                  <p className="-mt-1 px-5 text-fs-caption text-text-muted">{cur} per box per day. Weeks count from the day after the free days end.</p>
                  <div className="overflow-x-auto p-5 pt-3">
                    <table className="w-full min-w-[520px] text-fs-body">
                      <thead className="bg-surface-head text-fs-caption uppercase tracking-wide text-text-muted">
                        <tr>
                          <th className="px-3 py-2 text-left font-medium">Slab</th>
                          <th className="px-3 py-2 text-left font-medium">Days over</th>
                          <th className="px-3 py-2 text-right font-medium">20'</th>
                          <th className="px-3 py-2 text-right font-medium">40'</th>
                          <th className="px-3 py-2 text-right font-medium">Special 20'</th>
                          <th className="px-3 py-2 text-right font-medium">Special 40'</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tariffs === null && <tr><td colSpan={6} className="px-3 py-4 text-center text-text-muted">Loading…</td></tr>}
                        {tariffs && n === 0 && <tr><td colSpan={6} className="px-3 py-4 text-center text-text-muted">No rates yet. To be filled once the rate sheet is in.</td></tr>}
                        {Array.from({ length: n }, (_, i) => {
                          const a = std?.slabs[i]; const b = spc?.slabs[i]; const d = days(i)
                          return (
                            <tr key={i} className="border-t border-border">
                              <td className="px-3 py-2 text-text">{slabName(i, i === n - 1 && d?.toDay === null)}</td>
                              <td className="px-3 py-2 text-text-2">{d ? slabDays(d) : ''}</td>
                              <td className="px-3 py-2 text-right tabular-nums text-text">{cell(a?.id, 'rate_20', a?.rate20, `${dir} 20 ft, ${slabName(i, false)}`)}</td>
                              <td className="px-3 py-2 text-right tabular-nums text-text">{cell(a?.id, 'rate_40', a?.rate40, `${dir} 40 ft, ${slabName(i, false)}`)}</td>
                              <td className="px-3 py-2 text-right tabular-nums text-text">{cell(b?.id, 'rate_20', b?.rate20, `${dir} special 20 ft, ${slabName(i, false)}`)}</td>
                              <td className="px-3 py-2 text-right tabular-nums text-text">{cell(b?.id, 'rate_40', b?.rate40, `${dir} special 40 ft, ${slabName(i, false)}`)}</td>
                            </tr>
                          )
                        })}
                        {tariffs && (
                          <tr className="border-t-2 border-border">
                            <td className="px-3 py-2 font-medium text-text">Free days</td>
                            <td className="px-3 py-2 text-text-2">Before the 1st week</td>
                            <td className="px-3 py-2 text-right text-text">{freeCell(std, true, `${dir} free days, standard boxes`)}</td>
                            <td className="px-3 py-2 text-right text-text">{freeCell(std, false, '')}</td>
                            <td className="px-3 py-2 text-right text-text">{freeCell(spc, true, `${dir} free days, special boxes`)}</td>
                            <td className="px-3 py-2 text-right text-text">{freeCell(spc, false, '')}</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                    {dir === 'Export' && msg && <p className={`mt-2 text-fs-caption ${msg.bad ? 'text-chip-hold-fg' : 'text-text-muted'}`} role="status">{msg.text}</p>}
                  </div>
                </Card>
              )
            })}
          </div>
          {edit && <p className="text-fs-caption text-text-muted">Editing both tables. Save is on the export table; Esc cancels.</p>}
          <HistoryCard history={history} />
        </>
      ) : (
        <Card>
          <CardHeader title="Free days" />
          <div className="overflow-x-auto px-5 pb-5">
            <table className="w-full min-w-[420px] text-fs-body">
              <thead className="bg-surface-head text-fs-caption uppercase tracking-wide text-text-muted">
                <tr><th className="px-3 py-2 text-left font-medium">Side</th><th className="px-3 py-2 text-right font-medium">Standard boxes</th><th className="px-3 py-2 text-right font-medium">Special boxes</th></tr>
              </thead>
              <tbody>
                {free === null && <tr><td colSpan={3} className="px-3 py-4 text-center text-text-muted">Loading…</td></tr>}
                {free && DIRS.map((dir) => (
                  <tr key={dir} className="border-t border-border">
                    <td className="px-3 py-2 text-text">{dir === 'Export' ? 'Export, at origin' : 'Import, at destination'}</td>
                    {CLASSES.map((cls) => <td key={cls} className="px-3 py-2 text-right tabular-nums text-text">{free.find((f) => f.direction === dir && f.equipmentClass === cls)?.freeDays ?? 'To be filled'}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 text-fs-caption text-text-muted">After the free days the box is charged by the week. Rates are shown to Admin and Accounts.</p>
          </div>
        </Card>
      )}
    </div>
  )
}

function HistoryCard({ history }: { history: { rows: DndTariffChange[]; missing: boolean; error: string | null } | null }) {
  const [all, setAll] = useState(false)
  const rows = history?.rows ?? []
  const shown = all ? rows : rows.slice(0, 15)
  return (
    <Card className="overflow-x-auto">
      <CardHeader title="Rate history" tag={<AdminOnlyTag label="Admin and Accounts" />} />
      {history === null ? <p className="px-5 pb-5 text-fs-body text-text-muted">Loading…</p>
        : history.missing ? <p className="px-5 pb-5 text-fs-body text-text-muted">The rate history is not switched on yet. Once it is, every change to free days or a rate is kept here with who made it and when.</p>
        : history.error ? <p className="px-5 pb-5 text-fs-body text-chip-hold-fg">Could not load the history: {history.error}</p>
        : rows.length === 0 ? <p className="px-5 pb-5 text-fs-body text-text-muted">No change yet. Every change to free days or a rate is kept here with who made it and when.</p>
        : (
          <>
            <table className="w-full min-w-[720px] text-fs-body">
              <thead className="bg-surface-head text-left text-fs-caption uppercase tracking-wide text-text-muted">
                <tr><th className="px-4 py-2.5 font-medium">When</th><th className="px-3 py-2.5 font-medium">Who</th><th className="px-3 py-2.5 font-medium">Tariff</th><th className="px-3 py-2.5 font-medium">What</th><th className="px-3 py-2.5 text-right font-medium">Was</th><th className="px-3 py-2.5 text-right font-medium">Now</th></tr>
              </thead>
              <tbody>
                {shown.map((h) => (
                  <tr key={h.id} className="border-t border-border">
                    <td className="whitespace-nowrap px-4 py-2.5 text-text-2">{fmtDateTime(h.at)}</td>
                    <td className="px-3 py-2.5 text-text">{h.who}</td>
                    <td className="px-3 py-2.5 text-text-2">{[h.direction, h.equipmentClass === 'special' ? 'special boxes' : h.equipmentClass === 'standard' ? 'standard boxes' : null].filter(Boolean).join(', ') || h.tariff}</td>
                    <td className="px-3 py-2.5 text-text">{h.what}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-text-2">{h.oldValue ?? ''}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-text">{h.newValue ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > 15 && <div className="border-t border-border px-4 py-2.5 text-fs-caption"><button className="font-medium text-accent" onClick={() => setAll((v) => !v)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button></div>}
          </>
        )}
    </Card>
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
            {choices.map((r) => <option key={`${r.bookingId}:${r.containerId}`} value={`${r.bookingId}:${r.containerId}`}>{displayContainerNo(r.containerNo)} · {r.bookingRef} · {r.over} days over</option>)}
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
