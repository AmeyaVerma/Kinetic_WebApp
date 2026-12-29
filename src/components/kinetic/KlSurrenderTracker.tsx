import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Search } from 'lucide-react'
import { Card } from '../ui/Card'
import { Chip, type ChipVariant } from '../ui/Chip'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { CsvButton } from '../ui/CsvButton'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { useAccess } from '../../lib/access'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { NotSwitchedOn } from '../../pages/kinetic/KlState'
import {
  loadSurrenderBoard, setSurrenderStep, surrenderView,
  type SurrenderRow, type SurrenderState, type SurrenderView,
} from '../../pages/kinetic/klRelease'
import { useBackState } from '../../lib/backState'

/**
 * Surrendered BLs (Siddharth 21 Dec, SQL 2460). Every Kinetic House BL that is surrendered: issued as a telex release
 * (Surrender), or issued as Original and all originals collected back. Each one walks: surrendered -> surrender sent to the
 * POD agent -> agent confirmed. Imports into India with no POD agent are Kinetic's own delivery, so they end at the DO.
 * Sending a surrender is a release, so it waits for payment the same way the BL does (or an Admin release with a reason).
 */
const STATE_CHIP: Record<SurrenderState, ChipVariant> = {
  'Original out': 'booked', 'Waits payment': 'hold', 'Send to agent': 'customs', 'Waiting for agent': 'transit', 'DO pending': 'customs', Done: 'delivered',
}
const VIEWS: { key: SurrenderView; label: string }[] = [
  { key: 'open', label: 'Open' }, { key: 'done', label: 'Done' }, { key: 'originals', label: 'Originals out' },
]

type Step = { row: SurrenderRow; step: 'obl_returned' | 'sent' | 'confirmed'; done: boolean }
const STEP_TITLE: Record<Step['step'], string> = {
  obl_returned: 'Originals collected back (3/3)', sent: 'Surrender sent to the POD agent', confirmed: 'POD agent confirmed',
}

export function KlSurrenderTracker() {
  const admin = useIsAdminView()
  const { can } = useAccess()
  const mayEdit = admin || can('kb.documents.use') || can('kl.do_desk.use')
  const [data, setData] = useState<{ rows: SurrenderRow[]; missing: boolean; error: string | null } | null>(null)
  const [view, setView] = useBackState<SurrenderView>('kl-surr.view', 'open')
  const [q, setQ] = useBackState('kl-surr.q', '')
  const [step, setStep] = useState<Step | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => setData(await loadSurrenderBoard()), [])
  useEffect(() => { void load() }, [load])

  const rows = useMemo(() => data?.rows ?? [], [data])
  const counts = useMemo(() => {
    const c: Record<SurrenderView, number> = { open: 0, done: 0, originals: 0 }
    for (const r of rows) c[surrenderView(r.state)]++
    return c
  }, [rows])
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return rows.filter((r) => surrenderView(r.state) === view
      && (!s || [r.blNumber ?? '', r.bookingRef, r.customer ?? '', r.podAgent ?? '', r.vessel ?? '', r.pod ?? ''].some((v) => v.toLowerCase().includes(s))))
  }, [rows, view, q])

  if (!data) return <p className="text-fs-body text-text-muted">Loading…</p>
  if (data.missing) return <NotSwitchedOn what="The surrender tracker" file="2460" />

  const act = async () => {
    if (!step) return
    setBusy(true); setMsg('')
    const err = await setSurrenderStep(step.row.blId, step.step, step.done, note)
    setBusy(false)
    if (err) { setMsg(err); return }
    setStep(null); setNote('')
    void load()
  }

  const csvRows = shown.map((r) => ({
    'HBL no': r.blNumber ?? '', Booking: r.bookingRef, Customer: r.customer ?? '', Lane: [r.pol, r.pod].filter(Boolean).join(' to '),
    Vessel: r.vessel ?? '', ETA: r.eta ? fmtDate(r.eta) : '', 'POD agent': r.podAgent ?? '', How: r.how,
    Surrendered: r.surrenderedAt ? fmtDate(r.surrenderedAt) : '', 'Sent to agent': r.sentAt ? `${fmtDate(r.sentAt)} ${r.sentBy ?? ''}`.trim() : '',
    'Agent confirmed': r.confirmedAt ? `${fmtDate(r.confirmedAt)} ${r.confirmedBy ?? ''}`.trim() : '', DO: r.doNo ?? '', Status: r.state,
  }))

  const stepButton = (r: SurrenderRow) => {
    if (!mayEdit) return null
    const btn = (s: Step['step'], label: string, done = true) => (
      <Button size="sm" variant={done ? 'primary' : 'ghost'} onClick={() => { setMsg(''); setNote(''); setStep({ row: r, step: s, done }) }}>{label}</Button>
    )
    if (r.state === 'Original out') return btn('obl_returned', 'Originals back 3/3')
    if (r.state === 'Send to agent') return btn('sent', 'Mark sent')
    if (r.state === 'Waiting for agent') return btn('confirmed', 'Agent confirmed')
    if (r.state === 'Done' && r.confirmedAt) return btn('confirmed', 'Undo', false)
    return null
  }

  return (
    <div className="space-y-4" data-testid="kl-surrender-tracker">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Which surrendered BLs">
        {VIEWS.map((v) => (
          <button key={v.key} type="button" role="tab" aria-selected={view === v.key}
            className={`rounded-btn border px-3 py-1.5 text-[12px] font-semibold ${view === v.key ? 'border-primary bg-primary text-white' : 'border-line bg-surface text-body'}`}
            onClick={() => setView(v.key)}>
            {v.label} <span className="opacity-70">{counts[v.key]}</span>
          </button>
        ))}
      </div>
      {data.error && <p className="text-fs-body text-chip-hold-fg">{data.error}</p>}

      <Card className="overflow-x-auto">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
          <label className="flex min-w-[14rem] flex-1 items-center gap-2 rounded-input border border-border bg-surface px-3 py-1.5">
            <Search size={14} className="text-text-muted" aria-hidden="true" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="HBL, booking, customer, agent or vessel" className="w-full bg-transparent text-fs-body text-text outline-none placeholder:text-text-muted" />
          </label>
          <CsvButton filename="surrendered-bls" label="Download surrendered BLs (CSV)" rows={csvRows} />
        </div>
        <table className="w-full min-w-[1040px] text-fs-body">
          <thead className="bg-surface-head text-left text-fs-caption uppercase tracking-wide text-text-muted">
            <tr>{['HBL no.', 'Customer', 'Lane · vessel', 'POD agent', 'Surrendered', 'Sent to agent', 'Agent confirmed', 'Status', ''].map((h) => <th key={h} className="px-4 py-2.5 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr><td colSpan={9} className="px-4 py-6 text-center text-text-muted">
                {view === 'open' ? 'No surrendered BL is waiting on anything.' : view === 'done' ? 'Nothing finished yet.' : 'No Original BL is out with a shipper.'}
              </td></tr>
            )}
            {shown.map((r) => (
              <tr key={r.blId} className="border-t border-border align-top">
                <td className="px-4 py-2.5">
                  <Link to={`/nvocc/${encodeURIComponent(r.bookingRef)}/bl/${r.blId}`} className="font-mono text-text hover:text-accent">{r.blNumber ?? r.bookingRef}</Link>
                  <div className="text-fs-caption text-text-muted">{r.bookingRef} · {r.how}</div>
                </td>
                <td className="px-4 py-2.5 text-text">{r.customer ?? ''}</td>
                <td className="px-4 py-2.5 text-text-2">
                  {[r.pol, r.pod].filter(Boolean).join(' to ')}
                  <div className="text-fs-caption text-text-muted">{[r.vessel, r.eta ? `ETA ${fmtDate(r.eta)}` : null].filter(Boolean).join(' · ')}</div>
                </td>
                <td className="px-4 py-2.5 text-text-2">{r.podAgent ?? (r.direction === 'Import' ? 'Kinetic delivers' : <span className="text-chip-hold-fg">Not set</span>)}</td>
                <td className="px-4 py-2.5 text-text-2">
                  {r.surrenderedAt ? fmtDate(r.surrenderedAt) : r.issuedAt ? <span className="text-text-muted">Issued {fmtDate(r.issuedAt)}</span> : ''}
                  {r.oblReturnedBy && <div className="text-fs-caption text-text-muted">{r.oblReturnedBy}</div>}
                </td>
                <td className="px-4 py-2.5 text-text-2">
                  {r.sentAt ? <>{fmtDateTime(r.sentAt)}<div className="text-fs-caption text-text-muted">{[r.sentBy, r.sentNote].filter(Boolean).join(' · ')}</div></> : ''}
                </td>
                <td className="px-4 py-2.5 text-text-2">
                  {r.confirmedAt ? <>{fmtDateTime(r.confirmedAt)}<div className="text-fs-caption text-text-muted">{[r.confirmedBy, r.confirmedNote].filter(Boolean).join(' · ')}</div></> : r.doNo ? <span>DO {r.doNo}</span> : ''}
                </td>
                <td className="px-4 py-2.5">
                  <Chip variant={STATE_CHIP[r.state]}>{r.state}</Chip>
                  {r.state === 'Waits payment' && r.problem && <div className="mt-1 max-w-[16rem] text-fs-caption text-chip-hold-fg">{r.problem}</div>}
                </td>
                <td className="px-4 py-2.5 text-right">{stepButton(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <p className="text-fs-caption text-text-muted">
        A telex release BL lands here when it is issued. An Original lands under Originals out, and moves here once all three originals are back.
        Sending the surrender waits for payment, like the BL itself.
      </p>

      <Modal open={!!step} onClose={() => setStep(null)}
        title={step ? `${step.done ? '' : 'Undo: '}${STEP_TITLE[step.step]}` : ''}
        subtitle={step ? `${step.row.blNumber ?? step.row.bookingRef} · ${step.row.customer ?? ''}${step.row.podAgent ? ` · ${step.row.podAgent}` : ''}` : undefined}
        footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setStep(null)}>Cancel</Button>
          <Button disabled={busy} onClick={() => void act()}>{step?.done ? 'Save' : 'Undo'}</Button></div>}>
        {step?.done && step.step !== 'obl_returned' && (
          <label className="block text-fs-body">
            <span className="text-fs-caption text-text-muted">Note (optional)</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} className="mt-1 w-full rounded-input border border-border bg-surface px-3 py-2 text-text"
              placeholder={step.step === 'sent' ? 'For example: emailed the agent at 4 PM' : 'For example: agent replied, ready to deliver'} />
          </label>
        )}
        {step?.done && step.step === 'obl_returned' && <p className="text-fs-body text-text-2">All three originals are back with Kinetic. The BL then counts as surrendered and moves to Open.</p>}
        {step && !step.done && <p className="text-fs-body text-text-2">This takes the agent's confirmation off. The sent date stays.</p>}
        {msg && <p className="mt-2 text-fs-body text-chip-hold-fg">{msg}</p>}
      </Modal>
    </div>
  )
}
