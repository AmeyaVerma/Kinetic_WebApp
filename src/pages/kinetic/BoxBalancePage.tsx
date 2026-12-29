import { RowOpen } from '../../components/ui/RowOpen'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader } from '../../components/ui/PageHeader'
import { Tabs } from '../../components/ui/Tabs'
import { Card, CardHeader } from '../../components/ui/Card'
import { Chip, type ChipVariant } from '../../components/ui/Chip'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { DateInput } from '../../components/ui/DateInput'
import { CsvButton } from '../../components/ui/CsvButton'
import { AdminOnlyTag, useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { fmtDate } from '../../lib/dates'
import { displayContainerNo } from '../../lib/klDomain'
import { NotSwitchedOn } from './KlState'
import { klRpc } from './klRelease'
import { inr, money, sizeWord, suggest, type BalanceRow, type EmptyMove, type Lease, joinSizes } from './klBalance'
import { lastMoveGroup, loadFleet } from './klFleet'
import { useUrlParam } from '../../lib/useUrlState'
import { useInTab } from '../../components/ui/inTab'
import { BoxForecast } from './BoxForecast'

/**
 * K11 Box balance and leasing (Kinetic, SQL 1011). Admin only.
 * Plan: by port, boxes available today + due back in 14 days - booked to go out; a suggestion moves spare boxes to a
 * short port. An empty move is recorded as depot moves on each box (no booking, no number). Leases in and out with
 * their per diem. Staff never reach this page: lease rates and the cost of a move are Admin-only money.
 */
export async function loadBalance(days = 14) {
  const [b, m, l] = await Promise.all([klRpc('kl_box_balance', { p_days: days }), klRpc('kl_empty_moves_list', {}), klRpc('kl_leases_list', {})])
  return {
    missing: b.missing || m.missing || l.missing,
    error: b.error ?? m.error ?? l.error,
    rows: (b.data as BalanceRow[] | null) ?? [],
    moves: (m.data as EmptyMove[] | null) ?? [],
    leases: (l.data as Lease[] | null) ?? [],
  }
}

const INPUT = 'w-full rounded-input border border-border bg-surface px-3 py-2 text-fs-body text-text focus:border-accent focus:outline-none'
const TH = 'px-4 py-2.5 text-left text-fs-caption font-medium uppercase tracking-wide text-text-muted'
const TD = 'px-4 py-2.5 text-fs-body text-text'
const MOVE_CHIP: Record<EmptyMove['status'], ChipVariant> = { planned: 'booked', sailed: 'transit', arrived: 'delivered', cancelled: 'hold' }
const MOVE_WORD: Record<EmptyMove['status'], string> = { planned: 'Planned', sailed: 'Sailing', arrived: 'Arrived', cancelled: 'Cancelled' }
const dayText = (iso: string | null) => iso ? fmtDate(iso) : ''
const nowIso = () => new Date().toISOString().slice(0, 10)
const atNoon = (d: string) => new Date(`${d}T12:00:00`).toISOString()

function F({ label, required, children, hint }: { label: string; required?: boolean; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="text-fs-caption font-medium text-text-2">{label}{required && ' *'}</span>
      <div className="mt-1">{children}</div>
      {hint && <span className="mt-1 block text-fs-caption text-text-muted">{hint}</span>}
    </label>
  )
}

export function BoxBalancePage() {
  const admin = useIsAdminView()
  const [rows, setRows] = useState<BalanceRow[] | null>(null)
  const [moves, setMoves] = useState<EmptyMove[]>([])
  const [leases, setLeases] = useState<Lease[]>([])
  const [missing, setMissing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Ameya (19 Dec): the open tab stays in the address, so a reload keeps it (?sub= when shown inside a merged page's own ?tab=)
  const [tab, setTab] = useUrlParam<'plan' | 'forecast' | 'leases'>(useInTab() ? 'sub' : 'tab', 'plan', (v) => v === 'leases' || v === 'forecast')
  const [size, setSize] = useState('all')
  const [selMove, setSelMove] = useState<string | null>(null)
  const [selLease, setSelLease] = useState<string | null>(null)
  const [modal, setModal] = useState<null | 'move' | 'lease' | 'edit_lease' | 'sail' | 'arrive' | 'cancel' | 'add_box' | 'remove_box' | 'end_lease'>(null)
  const [moveFrom, setMoveFrom] = useState({ from: '', to: '' })
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null)

  // sweep item 17: while no box move is recorded the database plan has no rows; the plan then counts the available boxes per port
  // from the box list itself (the same reading as Fleet and Home), and says that due back and booked out wait for box moves
  const [fromFleet, setFromFleet] = useState(false)
  const reload = useCallback(async () => {
    const r = await loadBalance(14)
    setMissing(r.missing); setError(r.missing ? null : r.error)
    let plan = r.rows
    let fleetRead = false
    if (!r.missing && !r.error && plan.length === 0) {
      const f = await loadFleet()
      const m = new Map<string, BalanceRow>()
      for (const b of f.boxes) {
        const g = lastMoveGroup(b)
        if (!b.port || g === 'Out of fleet') continue
        const k = `${b.port}|${b.sizeGroup}`
        const row = m.get(k) ?? { port: b.port, size_group: b.sizeGroup, available: 0, due_back: 0, booked_out: 0, balance: 0 }
        if (g === 'Available') { row.available += 1; row.balance += 1 }
        m.set(k, row)
      }
      plan = [...m.values()]
      fleetRead = plan.length > 0
    }
    setFromFleet(fleetRead)
    setRows(joinSizes(plan)); setMoves(r.moves); setLeases(r.leases)
  }, [])
  useEffect(() => { if (admin) void reload() }, [admin, reload])

  const sizes = useMemo(() => [...new Set((rows ?? []).map((r) => r.size_group))].sort(), [rows])
  const tips = useMemo(() => suggest(rows ?? []), [rows])
  const byPort = useMemo(() => {
    const m = new Map<string, BalanceRow & { tips: string[] }>()
    for (const r of (rows ?? []).filter((x) => size === 'all' || x.size_group === size)) {
      const t = (tips.get(r.port) ?? []).filter((s) => size === 'all' || s.includes(`× ${sizeWord(r.size_group)} `))
      const o = m.get(r.port)
      if (o) { o.available += r.available; o.due_back += r.due_back; o.booked_out += r.booked_out; o.balance += r.balance }
      else m.set(r.port, { ...r, size_group: size, tips: [] })
      const cur = m.get(r.port)!
      cur.tips = [...new Set([...cur.tips, ...t])]
    }
    return [...m.values()].sort((a, b) => a.balance - b.balance || a.port.localeCompare(b.port))
  }, [rows, size, tips])
  const ports = useMemo(() => [...new Set((rows ?? []).map((r) => r.port))].sort(), [rows])
  const actionCount = byPort.filter((p) => p.tips.length > 0).length
  const activeLeases = leases.filter((l) => l.status === 'active')
  const move = moves.find((m) => m.id === selMove) ?? moves.find((m) => m.status === 'planned' || m.status === 'sailed') ?? moves[0] ?? null
  const lease = leases.find((l) => l.id === selLease) ?? activeLeases[0] ?? leases[0] ?? null

  if (!admin) {
    return <div className="space-y-4"><PageHeader title="Box balance and leasing" subtitle="Where boxes are short in the next 14 days, and boxes leased in or out" />
      <Card><p className="px-5 py-6 text-fs-body text-text-muted">Box balance and leasing are for Admins only.</p></Card></div>
  }
  if (missing) return <div className="space-y-4"><Link to="/fleet" className="text-fs-body text-accent hover:underline">‹ Fleet</Link><PageHeader title="Box balance and leasing" /><NotSwitchedOn what="Box balance and leasing" file="1011_kl_box_balance_leasing.sql" /></div>

  const act = async (fn: string, args: Record<string, unknown>, done: string) => {
    setMsg(null)
    const r = await klRpc(fn, args)
    if (r.error) { setMsg({ text: r.error, ok: false }); return false }
    setMsg({ text: done, ok: true }); setModal(null); await reload(); return true
  }
  const csvPlan = byPort.map((p) => ({ Port: p.port, Size: size === 'all' ? 'All' : size, 'Available today': p.available, 'Due back in 14 days': p.due_back, 'Booked to go out': p.booked_out, Balance: p.balance, Suggestion: p.tips.join('; ') || 'Hold' }))
  const csvLeases = leases.map((l) => ({ Lease: l.ref, Direction: l.direction === 'in' ? 'Leased in' : 'Leased out', With: l.counterparty, Size: l.size_group ?? '', 'Boxes agreed': l.boxes_agreed ?? '', 'Boxes now': l.boxes_now, 'Per day': l.per_diem ?? '', Currency: l.currency, Start: dayText(l.start_date), Ends: dayText(l.end_date), Status: l.status, 'Cost to date': l.cost_to_date ?? '' }))

  return (
    <div className="space-y-4" data-testid="kl-box-balance">
      <Link to="/fleet" className="text-fs-body text-accent hover:underline">‹ Fleet</Link>
      <PageHeader title="Box balance and leasing" subtitle="Where boxes are short in the next 14 days, and boxes leased in or out"
        actions={<div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setModal('lease')}>New lease</Button>
          <Button onClick={() => { setMoveFrom({ from: '', to: '' }); setModal('move') }}>Record empty move</Button>
        </div>} />
      <Tabs tabs={[{ key: 'plan', label: 'Plan', badge: actionCount || undefined }, { key: 'forecast', label: 'Forecast 7 and 14 days' }, { key: 'leases', label: 'Leases', badge: activeLeases.length || undefined }]} active={tab} onChange={(k) => setTab(k as 'plan' | 'forecast' | 'leases')} />
      {error && <p className="text-fs-body text-chip-hold-fg">{error}</p>}
      {msg && <p role="status" className={`text-fs-body ${msg.ok ? 'text-chip-delivered-fg' : 'text-chip-hold-fg'}`}>{msg.text}</p>}

      {tab === 'forecast' ? <BoxForecast /> : tab === 'plan' ? (
        <>
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Box size">
                {['all', ...sizes].map((s) => (
                  <button key={s} onClick={() => setSize(s)} aria-pressed={size === s}
                    className={`rounded-btn border px-2.5 py-1 text-fs-caption font-medium ${size === s ? 'border-accent bg-accent-tint text-accent' : 'border-border text-text-2 hover:bg-surface-head'}`}>{s === 'all' ? 'All sizes' : sizeWord(s)}</button>
                ))}
              </div>
              <CsvButton filename="box-balance" rows={csvPlan} />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px]">
                <thead><tr className="border-y border-border bg-surface-head"><th className={TH}>Port</th><th className={`${TH} text-right`}>Available today</th><th className={`${TH} text-right`}>Due back in 14 days</th><th className={`${TH} text-right`}>Booked to go out</th><th className={`${TH} text-right`}>Balance</th><th className={TH}>Suggestion</th></tr></thead>
                <tbody>
                  {rows === null && <tr><td colSpan={6} className="px-5 py-8 text-center text-fs-body text-text-muted">Loading…</td></tr>}
                  {byPort.map((p) => (
                    <tr key={p.port} className="border-b border-border last:border-0">
                      <td className={TD}>{p.port}</td>
                      <td className={`${TD} text-right font-mono`}>{p.available}</td>
                      <td className={`${TD} text-right font-mono`}>{p.due_back}</td>
                      <td className={`${TD} text-right font-mono`}>{p.booked_out}</td>
                      <td className={`${TD} text-right font-mono font-semibold ${p.balance < 0 ? 'text-chip-hold-fg' : 'text-chip-delivered-fg'}`}>{p.balance > 0 ? `+${p.balance}` : p.balance}</td>
                      <td className={TD}>
                        {p.tips.length ? p.tips.map((t) => {
                          const send = /^Send \d+ .* to (.+)$/.exec(t)
                          return <div key={t} className="flex flex-wrap items-center gap-2">{t}
                            {send && <button className="text-fs-caption font-medium text-accent hover:underline" onClick={() => { setMoveFrom({ from: p.port, to: send[1] }); setModal('move') }}>Record move</button>}</div>
                        }) : <span className="text-text-muted">Hold</span>}
                      </td>
                    </tr>
                  ))}
                  {rows !== null && byPort.length === 0 && <tr><td colSpan={6} className="px-5 py-8 text-center text-fs-body text-text-muted">No boxes or bookings to plan for.</td></tr>}
                </tbody>
              </table>
            </div>
            {fromFleet && <p className="border-t border-border px-4 py-2.5 text-fs-caption text-text-2">No box moves are recorded yet, so this plan counts the boxes available per port from the box list. Due back and booked out fill in once box moves are recorded.</p>}
            <p className="border-t border-border px-4 py-2.5 text-fs-caption text-text-muted">Balance = available + due back − booked out. Due back counts empties waiting survey, import boxes at or past the port, empty moves arriving and leases ending in the 14 days. Counts only on this table.</p>
          </Card>

          <div className="grid gap-4 xl:grid-cols-2">
            <MoveCard move={move} moves={moves} onPick={setSelMove} onSail={() => setModal('sail')} onArrive={() => setModal('arrive')} onCancel={() => setModal('cancel')} />
            <LeaseSummary leases={leases} onOpen={(id) => { setSelLease(id); setTab('leases') }} />
          </div>
        </>
      ) : (
        <div className="grid gap-4 xl:grid-cols-[1fr_420px]">
          <Card className="overflow-hidden">
            <div className="flex items-center justify-between gap-2 px-4 py-3"><h3 className="text-fs-section font-semibold text-text">Leases</h3><CsvButton filename="leases" rows={csvLeases} /></div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px]">
                <thead><tr className="border-y border-border bg-surface-head"><th className={TH}>Lease</th><th className={TH}>With</th><th className={`${TH} text-right`}>Boxes</th><th className={`${TH} text-right`}>Per day</th><th className={TH}>Ends</th><th className={`${TH} text-right`}>Cost to date</th></tr></thead>
                <tbody>
                  {leases.map((l) => (
                    <tr key={l.id} onClick={() => setSelLease(l.id)} className={`cursor-pointer border-b border-border last:border-0 hover:bg-accent-tint ${lease?.id === l.id ? 'bg-accent-tint' : ''}`}>
                      <td className={TD}><span className="font-mono"><RowOpen onOpen={() => setSelLease(l.id)}>{l.ref}</RowOpen></span><span className="block text-fs-caption text-text-muted">{l.status === 'ended' ? (l.direction === 'in' ? 'Off-hired' : 'Returned') : l.direction === 'in' ? 'Leased in' : 'Leased out'}</span></td>
                      <td className={TD}>{l.counterparty}</td>
                      <td className={`${TD} text-right font-mono`}>{l.boxes_now}{l.boxes_agreed ? ` / ${l.boxes_agreed}` : ''}</td>
                      <td className={`${TD} text-right font-mono`}>{l.status === 'active' ? money(l.currency, l.per_diem) : ''}</td>
                      <td className={TD}>{l.status === 'ended' ? 'Ended' : dayText(l.end_date) || 'Open'}</td>
                      <td className={`${TD} text-right font-mono`}>{money(l.currency, l.cost_to_date)}</td>
                    </tr>
                  ))}
                  {leases.length === 0 && <tr><td colSpan={6} className="px-5 py-8 text-center text-fs-body text-text-muted">No leases yet.</td></tr>}
                </tbody>
              </table>
            </div>
            <p className="border-t border-border px-4 py-2.5 text-fs-caption text-text-muted">Lease rates are Admin only. Staff do not see this page. Cost to date = days on hire per box × per day (leased in: Kinetic pays; leased out: Kinetic earns).</p>
          </Card>
          {lease && <LeaseDetail l={lease} onEdit={() => setModal('edit_lease')} onAdd={() => setModal('add_box')} onRemove={() => setModal('remove_box')} onEnd={() => setModal('end_lease')} />}
        </div>
      )}

      <MoveModal open={modal === 'move'} ports={ports} initial={moveFrom} onClose={() => setModal(null)}
        onSave={(a) => act('kl_empty_move_create', a, 'Empty move recorded. Mark it sailed when the boxes leave.')} />
      <LeaseModal open={modal === 'lease' || modal === 'edit_lease'} lease={modal === 'edit_lease' ? lease : null} ports={ports} onClose={() => setModal(null)}
        onSave={(a) => act('kl_lease_save', a, modal === 'edit_lease' ? 'Lease saved.' : 'Lease added. Add its boxes on the Leases tab.')} />
      <DateModal open={modal === 'sail'} title="Boxes sailed" label="Sailed on" depot={false} onClose={() => setModal(null)}
        onSave={(d) => act('kl_empty_move_sail', { p_move: move?.id, p_sailed_at: atNoon(d) }, 'Recorded: each box is now on the vessel.')} />
      <DateModal open={modal === 'arrive'} title="Boxes arrived" label="Arrived on" depot onClose={() => setModal(null)}
        onSave={(d, depot) => act('kl_empty_move_arrive', { p_move: move?.id, p_arrived_at: atNoon(d), p_depot_name: depot || null }, `Recorded: the boxes are available at ${move?.to_port ?? 'the port'}.`)} />
      <ReasonModal open={modal === 'cancel'} title="Cancel this empty move" onClose={() => setModal(null)}
        onSave={(r) => act('kl_empty_move_cancel', { p_move: move?.id, p_reason: r }, 'Move cancelled.')} />
      <ReasonModal open={modal === 'end_lease'} title={`End lease ${lease?.ref ?? ''}`} optional onClose={() => setModal(null)}
        onSave={(r) => act('kl_lease_end', { p_lease: lease?.id, p_reason: r || null }, 'Lease ended.')} />
      <BoxModal open={modal === 'add_box'} lease={lease} adding onClose={() => setModal(null)}
        onSave={(a) => act('kl_lease_add_box', { p_lease: lease?.id, ...a }, lease?.direction === 'in' ? 'Box on hire.' : 'Box leased out.')} />
      <BoxModal open={modal === 'remove_box'} lease={lease} adding={false} onClose={() => setModal(null)}
        onSave={(a) => act('kl_lease_remove_box', { p_lease: lease?.id, p_container_no: a.p_container_no, p_at: a.p_at, p_depot_name: a.p_depot_name }, lease?.direction === 'in' ? 'Box off-hired.' : 'Box back from lease.')} />
    </div>
  )
}

function MoveCard({ move, moves, onPick, onSail, onArrive, onCancel }: { move: EmptyMove | null; moves: EmptyMove[]; onPick: (id: string) => void; onSail: () => void; onArrive: () => void; onCancel: () => void }) {
  if (!move) return <Card><CardHeader title="Empty moves" tag={<AdminOnlyTag />} /><p className="px-5 pb-5 text-fs-body text-text-muted">No empty move yet. Record one when spare boxes go to a short port.</p></Card>
  const slot = move.slot_cost_per_box != null ? move.slot_cost_per_box * move.boxes * ((move.slot_currency ?? 'INR') === 'INR' ? 1 : (move.fx_rate ?? 0)) : null
  return (
    <Card className="space-y-3 pb-4">
      <CardHeader title={`Empty move · ${move.from_port} → ${move.to_port}`} tag={<AdminOnlyTag />}
        action={moves.length > 1 ? <select className="rounded-input border border-border bg-surface px-2 py-1 text-fs-caption text-text" value={move.id} onChange={(e) => onPick(e.target.value)} aria-label="Choose a move">
          {moves.map((m) => <option key={m.id} value={m.id}>{m.from_port} → {m.to_port} · {MOVE_WORD[m.status]} · {dayText(m.sailed_at ?? m.planned_sail_on ?? m.created_at)}</option>)}
        </select> : undefined} />
      <p className="-mt-2 px-5 text-fs-caption text-text-muted">Recorded as a box move on each box. No booking, no number.</p>
      <dl className="grid grid-cols-[110px_1fr] gap-y-2 px-5 text-fs-body">
        <dt className="text-text-muted">Status</dt><dd><Chip variant={MOVE_CHIP[move.status]}>{MOVE_WORD[move.status]}</Chip></dd>
        <dt className="text-text-muted">Moves</dt><dd className="font-mono text-text">{move.sailed_at ? `Out ${dayText(move.sailed_at)}` : move.planned_sail_on ? `Planned ${dayText(move.planned_sail_on)}` : 'Not sailed'}{move.arrived_at ? ` · in ${dayText(move.arrived_at)}` : move.eta ? ` · ETA ${dayText(move.eta)}` : ''}</dd>
        <dt className="text-text-muted">Boxes</dt><dd className="text-text">{move.boxes} × {move.size_group ? move.size_group.split(', ').map(sizeWord).join(', ') : '?'}<span className="block font-mono text-fs-caption text-text-muted">{(move.box_nos ?? []).map(displayContainerNo).join(' · ')}</span></dd>
        <dt className="text-text-muted">Carrier</dt><dd className="text-text">{[move.carrier, move.vessel, move.voyage].filter(Boolean).join(' ') || '—'}</dd>
      </dl>
      <div className="mx-5 space-y-1.5 border-t border-border pt-3 text-fs-body">
        <div className="flex justify-between"><span className="text-text-2">Slot cost {move.slot_cost_per_box != null ? `${move.boxes} × ${money(move.slot_currency, move.slot_cost_per_box)}` : ''}</span><span className="font-mono text-text">{slot == null ? '—' : inr(slot)}</span></div>
        <div className="flex justify-between"><span className="text-text-2">Depot and haulage</span><span className="font-mono text-text">{move.local_cost_inr == null ? '—' : inr(move.local_cost_inr)}</span></div>
        <div className="flex justify-between border-t border-border pt-1.5 font-semibold"><span className="text-text">Cost of the move</span><span className="font-mono text-text">{inr(move.cost_inr)}</span></div>
      </div>
      {(move.status === 'planned' || move.status === 'sailed') && (
        <div className="flex flex-wrap justify-end gap-2 px-5">
          {move.status === 'planned' && <Button variant="secondary" onClick={onCancel}>Cancel move</Button>}
          {move.status === 'planned' ? <Button onClick={onSail}>Boxes sailed</Button> : <Button onClick={onArrive}>Boxes arrived</Button>}
        </div>
      )}
    </Card>
  )
}

function LeaseSummary({ leases, onOpen }: { leases: Lease[]; onOpen: (id: string) => void }) {
  const list = [...leases].sort((a, b) => (a.status === b.status ? 0 : a.status === 'active' ? -1 : 1)).slice(0, 6)
  return (
    <Card className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px]">
          <thead><tr className="border-b border-border bg-surface-head"><th className={TH}>Lease</th><th className={TH}>With</th><th className={`${TH} text-right`}>Boxes</th><th className={`${TH} text-right`}>Per day</th><th className={TH}>Ends</th></tr></thead>
          <tbody>
            {list.map((l) => (
              <tr key={l.id} className="cursor-pointer border-b border-border last:border-0 hover:bg-accent-tint" onClick={() => onOpen(l.id)}>
                <td className={TD}><span className="font-mono"><RowOpen onOpen={() => onOpen(l.id)}>{l.ref}</RowOpen></span><span className="block text-fs-caption text-text-muted">{l.status === 'ended' ? (l.direction === 'in' ? 'Off-hired' : 'Returned') : l.direction === 'in' ? 'Leased in' : 'Leased out'}</span></td>
                <td className={TD}>{l.counterparty}</td>
                <td className={`${TD} text-right font-mono`}>{l.status === 'ended' ? (l.boxes_agreed ?? '') : l.boxes_now}</td>
                <td className={`${TD} text-right font-mono`}>{l.status === 'active' ? money(l.currency, l.per_diem) : ''}</td>
                <td className={TD}>{l.status === 'ended' ? 'Ended' : dayText(l.end_date) || 'Open'}</td>
              </tr>
            ))}
            {list.length === 0 && <tr><td colSpan={5} className="px-5 py-8 text-center text-fs-body text-text-muted">No leases yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="border-t border-border px-4 py-2.5 text-fs-caption text-text-muted">Lease rates are Admin only. Staff do not see this page.</p>
    </Card>
  )
}

function LeaseDetail({ l, onEdit, onAdd, onRemove, onEnd }: { l: Lease; onEdit: () => void; onAdd: () => void; onRemove: () => void; onEnd: () => void }) {
  const full = l.boxes_agreed != null && l.boxes_now >= l.boxes_agreed
  return (
    <Card className="space-y-3 pb-4">
      <CardHeader title={`${l.ref} · ${l.direction === 'in' ? 'Leased in' : 'Leased out'}`} tag={<AdminOnlyTag />} />
      <dl className="grid grid-cols-[120px_1fr] gap-y-2 px-5 text-fs-body">
        <dt className="text-text-muted">With</dt><dd className="text-text">{l.counterparty}</dd>
        <dt className="text-text-muted">Boxes</dt><dd className="text-text">{l.boxes_now} on now{l.boxes_agreed ? ` of ${l.boxes_agreed}` : ''}{l.size_group ? ` · ${sizeWord(l.size_group)}` : ''}</dd>
        <dt className="text-text-muted">Per day</dt><dd className="font-mono text-text">{money(l.currency, l.per_diem) || '—'}</dd>
        <dt className="text-text-muted">Dates</dt><dd className="text-text">{dayText(l.start_date)} to {dayText(l.end_date) || 'open'}</dd>
        <dt className="text-text-muted">Port</dt><dd className="text-text">{l.port ?? '—'}</dd>
        <dt className="text-text-muted">Cost to date</dt><dd className="font-mono text-text">{money(l.currency, l.cost_to_date)}</dd>
        {l.note && <><dt className="text-text-muted">Note</dt><dd className="text-text-2">{l.note}</dd></>}
      </dl>
      {!!l.box_nos?.length && <p className="px-5 font-mono text-fs-caption text-text-2">{l.box_nos.map(displayContainerNo).join(' · ')}</p>}
      {l.status === 'active' ? (
        <div className="flex flex-wrap justify-end gap-2 px-5">
          <Button variant="secondary" onClick={onEdit}>Edit</Button>
          <Button variant="secondary" disabled={!l.boxes_now} why={l.boxes_now ? undefined : 'No box on this lease'} onClick={onRemove}>{l.direction === 'in' ? 'Off-hire a box' : 'Box back'}</Button>
          <Button variant="secondary" disabled={!!l.boxes_now} why={l.boxes_now ? 'Take every box off first' : undefined} onClick={onEnd}>End lease</Button>
          <Button disabled={full} why={full ? 'Every agreed box is on the lease' : undefined} onClick={onAdd}>{l.direction === 'in' ? 'On-hire a box' : 'Lease out a box'}</Button>
        </div>
      ) : <p className="px-5 text-fs-caption text-text-muted">Ended {dayText(l.ended_at)}.</p>}
    </Card>
  )
}

function MoveModal({ open, ports, initial, onClose, onSave }: { open: boolean; ports: string[]; initial: { from: string; to: string }; onClose: () => void; onSave: (a: Record<string, unknown>) => Promise<boolean> }) {
  const blank = { from: initial.from, to: initial.to, boxes: '', carrier: '', vessel: '', voyage: '', sail: '', eta: '', slot: '', cur: 'USD', fx: '', local: '', note: '' }
  const [f, setF] = useState(blank)
  const [err, setErr] = useState('')
  useEffect(() => { if (open) { setF({ ...blank, from: initial.from, to: initial.to }); setErr('') } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }))
  const nos = f.boxes.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean)
  const save = async () => {
    if (!f.from.trim() || !f.to.trim() || !nos.length) { setErr('Fill in the two ports and the boxes.'); return }
    if (f.slot && f.cur !== 'INR' && !f.fx) { setErr('Type the exchange rate for the slot cost.'); return }
    setErr('')
    await onSave({ p_from: f.from.trim(), p_to: f.to.trim(), p_container_nos: nos, p_carrier: f.carrier || null, p_vessel: f.vessel || null, p_voyage: f.voyage || null,
      p_sail_on: f.sail || null, p_eta: f.eta || null, p_slot_cost: f.slot ? Number(f.slot) : null, p_slot_currency: f.slot ? f.cur : null,
      p_fx_rate: f.slot && f.cur !== 'INR' ? Number(f.fx) : null, p_local_cost_inr: f.local ? Number(f.local) : null, p_note: f.note || null })
  }
  return (
    <Modal open={open} onClose={onClose} title="Record empty move" subtitle="Each box gets a box move; no booking is made" wide
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save move</Button></>}>
      <datalist id="kl-ports">{ports.map((p) => <option key={p} value={p} />)}</datalist>
      <div className="grid gap-3 sm:grid-cols-2">
        <F label="From port" required><input className={INPUT} list="kl-ports" value={f.from} onChange={(e) => set('from', e.target.value)} /></F>
        <F label="To port" required><input className={INPUT} list="kl-ports" value={f.to} onChange={(e) => set('to', e.target.value)} /></F>
      </div>
      <div className="mt-3"><F label="Boxes" required hint={`${nos.length} box${nos.length === 1 ? '' : 'es'}. One per line or separated by commas; each must be available at the from port.`}>
        <textarea className={`${INPUT} font-mono`} rows={3} value={f.boxes} onChange={(e) => set('boxes', e.target.value)} placeholder="KLNU2001365" /></F></div>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <F label="Carrier"><input className={INPUT} value={f.carrier} onChange={(e) => set('carrier', e.target.value)} /></F>
        <F label="Vessel"><input className={INPUT} value={f.vessel} onChange={(e) => set('vessel', e.target.value)} /></F>
        <F label="Voyage"><input className={INPUT} value={f.voyage} onChange={(e) => set('voyage', e.target.value)} /></F>
        <F label="Sails on"><DateInput value={f.sail} onChange={(v) => set('sail', v)} aria-label="Sails on" /></F>
        <F label="ETA"><DateInput value={f.eta} onChange={(v) => set('eta', v)} aria-label="ETA" /></F>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-4">
        <F label="Slot cost per box"><input className={INPUT} inputMode="decimal" value={f.slot} onChange={(e) => set('slot', e.target.value.replace(/[^\d.]/g, ''))} /></F>
        <F label="Currency"><select className={INPUT} value={f.cur} onChange={(e) => set('cur', e.target.value)}>{['USD', 'INR', 'AED', 'EUR'].map((c) => <option key={c}>{c}</option>)}</select></F>
        {f.cur !== 'INR' && <F label="Exchange rate to ₹"><input className={INPUT} inputMode="decimal" value={f.fx} onChange={(e) => set('fx', e.target.value.replace(/[^\d.]/g, ''))} /></F>}
        <F label="Depot and haulage (₹)"><input className={INPUT} inputMode="decimal" value={f.local} onChange={(e) => set('local', e.target.value.replace(/[^\d.]/g, ''))} /></F>
      </div>
      <div className="mt-3"><F label="Note"><input className={INPUT} value={f.note} onChange={(e) => set('note', e.target.value)} /></F></div>
      {err && <p className="mt-2 text-fs-caption text-chip-hold-fg">{err}</p>}
    </Modal>
  )
}

function LeaseModal({ open, lease, ports, onClose, onSave }: { open: boolean; lease: Lease | null; ports: string[]; onClose: () => void; onSave: (a: Record<string, unknown>) => Promise<boolean> }) {
  const init = () => lease
    ? { dir: lease.direction, who: lease.counterparty, size: lease.size_group ?? '', boxes: lease.boxes_agreed?.toString() ?? '', rate: lease.per_diem?.toString() ?? '', cur: lease.currency, start: lease.start_date, end: lease.end_date ?? '', port: lease.port ?? '', note: lease.note ?? '' }
    : { dir: 'in' as 'in' | 'out', who: '', size: '20GP', boxes: '', rate: '', cur: 'USD', start: nowIso(), end: '', port: '', note: '' }
  const [f, setF] = useState(init)
  const [err, setErr] = useState('')
  useEffect(() => { if (open) { setF(init()); setErr('') } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }))
  const save = async () => {
    if (!f.who.trim() || !f.start) { setErr('Fill in who the lease is with and the start date.'); return }
    setErr('')
    await onSave({ p_id: lease?.id ?? null, p_direction: f.dir, p_counterparty: f.who.trim(), p_size_group: f.size || null, p_boxes: f.boxes ? Number(f.boxes) : null,
      p_per_diem: f.rate ? Number(f.rate) : null, p_currency: f.cur, p_start: f.start, p_end: f.end || null, p_port: f.port || null, p_note: f.note || null })
  }
  return (
    <Modal open={open} onClose={onClose} title={lease ? `Edit ${lease.ref}` : 'New lease'} subtitle="Lease rates are Admin only"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save lease</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <F label="Lease" required><select className={INPUT} value={f.dir} disabled={!!lease} onChange={(e) => set('dir', e.target.value)}><option value="in">Leased in (Kinetic hires boxes)</option><option value="out">Leased out (Kinetic hires out boxes)</option></select></F>
        <F label="With" required><input className={INPUT} value={f.who} onChange={(e) => set('who', e.target.value)} placeholder={f.dir === 'in' ? 'Lessor' : 'Lessee'} /></F>
        <F label="Size and type"><select className={INPUT} value={f.size} onChange={(e) => set('size', e.target.value)}><option value="">Any</option>{['20GP', '40GP', '40HC', '20RF', '40RF', '20OT', '40OT', '20FR', '40FR'].map((s) => <option key={s} value={s}>{sizeWord(s)} {s.slice(2)}</option>)}</select></F>
        <F label="Boxes agreed"><input className={INPUT} inputMode="numeric" value={f.boxes} onChange={(e) => set('boxes', e.target.value.replace(/\D/g, ''))} /></F>
        <F label="Per day per box"><input className={INPUT} inputMode="decimal" value={f.rate} onChange={(e) => set('rate', e.target.value.replace(/[^\d.]/g, ''))} /></F>
        <F label="Currency"><select className={INPUT} value={f.cur} onChange={(e) => set('cur', e.target.value)}>{['USD', 'INR', 'EUR', 'AED'].map((c) => <option key={c}>{c}</option>)}</select></F>
        <F label="Starts" required><DateInput value={f.start} onChange={(v) => set('start', v)} aria-label="Starts" /></F>
        <F label="Ends"><DateInput value={f.end} onChange={(v) => set('end', v)} aria-label="Ends" /></F>
        <F label={f.dir === 'in' ? 'On-hire port' : 'Return port'}><input className={INPUT} list="kl-lease-ports" value={f.port} onChange={(e) => set('port', e.target.value)} /><datalist id="kl-lease-ports">{ports.map((p) => <option key={p} value={p} />)}</datalist></F>
        <F label="Note"><input className={INPUT} value={f.note} onChange={(e) => set('note', e.target.value)} /></F>
      </div>
      {err && <p className="mt-2 text-fs-caption text-chip-hold-fg">{err}</p>}
    </Modal>
  )
}

function BoxModal({ open, lease, adding, onClose, onSave }: { open: boolean; lease: Lease | null; adding: boolean; onClose: () => void; onSave: (a: { p_container_no: string; p_at: string; p_size: string | null; p_type: string | null; p_depot_name: string | null }) => Promise<boolean> }) {
  const [f, setF] = useState({ no: '', at: nowIso(), size: '20', type: 'GP', depot: '' })
  const [err, setErr] = useState('')
  useEffect(() => { if (open) { setF({ no: '', at: nowIso(), size: lease?.size_group?.slice(0, 2) || '20', type: lease?.size_group?.slice(2) || 'GP', depot: '' }); setErr('') } }, [open, lease])
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }))
  if (!lease) return null
  const isIn = lease.direction === 'in'
  const title = adding ? (isIn ? 'On-hire a box' : 'Lease out a box') : (isIn ? 'Off-hire a box' : 'Box back from lease')
  const save = async () => {
    if (!f.no.trim() || !f.at) { setErr('Type the box number and the date.'); return }
    setErr('')
    await onSave({ p_container_no: f.no.trim(), p_at: atNoon(f.at), p_size: adding && isIn ? `${f.size} FT` : null, p_type: adding && isIn ? f.type : null, p_depot_name: f.depot.trim() || null })
  }
  return (
    <Modal open={open} onClose={onClose} title={title} subtitle={`${lease.ref} · ${lease.counterparty}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <F label="Box" required hint={adding && isIn ? 'A new number joins the fleet here (ISO check digit is checked).' : undefined}>
          {adding ? <input className={`${INPUT} font-mono`} value={f.no} onChange={(e) => set('no', e.target.value)} />
            : <select className={`${INPUT} font-mono`} value={f.no} onChange={(e) => set('no', e.target.value)}><option value="">Choose</option>{(lease.box_nos ?? []).map((n) => <option key={n} value={n}>{displayContainerNo(n)}</option>)}</select>}
        </F>
        <F label="Date" required><DateInput value={f.at} onChange={(v) => set('at', v)} aria-label="Date" /></F>
        {adding && isIn && <>
          <F label="Size"><select className={INPUT} value={f.size} onChange={(e) => set('size', e.target.value)}><option value="20">20'</option><option value="40">40'</option><option value="45">45'</option></select></F>
          <F label="Type"><select className={INPUT} value={f.type} onChange={(e) => set('type', e.target.value)}>{['GP', 'HC', 'RF', 'OT', 'FR'].map((t) => <option key={t}>{t}</option>)}</select></F>
        </>}
        {((adding && isIn) || (!adding && !isIn)) && <F label="Depot"><input className={INPUT} value={f.depot} onChange={(e) => set('depot', e.target.value)} /></F>}
      </div>
      {!adding && !isIn && <p className="mt-2 text-fs-caption text-text-muted">The box comes back as an empty waiting for survey.</p>}
      {err && <p className="mt-2 text-fs-caption text-chip-hold-fg">{err}</p>}
    </Modal>
  )
}

function DateModal({ open, title, label, depot, onClose, onSave }: { open: boolean; title: string; label: string; depot: boolean; onClose: () => void; onSave: (d: string, depot: string) => Promise<boolean> }) {
  const [d, setD] = useState(nowIso())
  const [dep, setDep] = useState('')
  useEffect(() => { if (open) { setD(nowIso()); setDep('') } }, [open])
  return (
    <Modal open={open} onClose={onClose} title={title}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!d} onClick={() => void onSave(d, dep)}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <F label={label} required><DateInput value={d} onChange={setD} aria-label={label} /></F>
        {depot && <F label="Depot"><input className={INPUT} value={dep} onChange={(e) => setDep(e.target.value)} /></F>}
      </div>
    </Modal>
  )
}

function ReasonModal({ open, title, optional, onClose, onSave }: { open: boolean; title: string; optional?: boolean; onClose: () => void; onSave: (r: string) => Promise<boolean> }) {
  const [r, setR] = useState('')
  useEffect(() => { if (open) setR('') }, [open])
  return (
    <Modal open={open} onClose={onClose} title={title}
      footer={<><Button variant="secondary" onClick={onClose}>Back</Button><Button disabled={!optional && !r.trim()} onClick={() => void onSave(r.trim())}>Confirm</Button></>}>
      <F label="Reason" required={!optional}><input className={INPUT} value={r} onChange={(e) => setR(e.target.value)} /></F>
    </Modal>
  )
}
