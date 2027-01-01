import { useViewCount } from '../../components/list/SaveView'
import { RowOpen } from '../../components/ui/RowOpen'
import { useFeature } from '../../lib/features'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { MasterPicker } from '../../components/masters/MasterPicker'
import { Link } from 'react-router-dom'
import { PageHeader } from '../../components/ui/PageHeader'
import { Tabs } from '../../components/ui/Tabs'
import { Card, CardHeader } from '../../components/ui/Card'
import { Chip, type ChipVariant } from '../../components/ui/Chip'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { CsvButton } from '../../components/ui/CsvButton'
import { DateInput } from '../../components/ui/DateInput'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { useAccess } from '../../lib/access'
import { useKlMoney } from '../../lib/klMoney'
import { displayContainerNo } from '../../lib/klDomain'
import { fmtDate, fmtDateTime, istDay } from '../../lib/dates'
import { NotSwitchedOn } from './KlState'
import { klRpc } from './klRelease'
import {
  STAGE_LABEL, hoursProblem, linesPayload, loadDepots, loadMnrBoard, loadMnrLines, loadRepairableBoxes,
  type ChargeTo, type LineDraft, type MnrJob, type MnrLine, type MnrStage, loadRemovedRepairs, type RemovedRepair,
} from './klMnr'
import { todayIst } from '../../lib/kpi'
import { stopAtBadDate } from '../../lib/badDate'
import { useUrlParam } from '../../lib/useUrlState'
import { useInTab } from '../../components/ui/inTab'
import { useChangeClass } from '../../components/ui/motionKit'
import { loadJobEirs, GATE_LABEL, type GateEir } from './klGateEir'
import { FileStrip } from './GateEirCard'

/**
 * K12 Maintenance and repair (Kinetic, 1008). The depot's estimate comes in; M&R types the repair lines (no amounts) and
 * sends it to Admin; Admin and Accounts enter the line amounts; Admin approves, asks the depot to revise, or rejects.
 * Repair passed puts the box back to available; lines the user caused go on a KLDN (or KLINV) of the booking that
 * returned the box, and paying it closes the job. Amounts show only to Admin and the kl.amounts.view tick.
 */
type TabKey = 'open' | 'waiting_approval' | 'in_repair' | 'to_recover' | 'closed'
const TABS: { key: TabKey; label: string }[] = [
  { key: 'open', label: 'Open' }, { key: 'waiting_approval', label: 'Waiting for Admin' }, { key: 'in_repair', label: 'In repair' },
  { key: 'to_recover', label: 'To recover' }, { key: 'closed', label: 'Closed' },
]
const inTab = (j: MnrJob, t: TabKey) => t === 'open' ? !['closed', 'rejected'].includes(j.stage)
  : t === 'closed' ? ['closed', 'rejected'].includes(j.stage) : j.stage === t
const STAGE_CHIP: Record<MnrStage, ChipVariant> = {
  estimate_received: 'booked', waiting_approval: 'hold', in_repair: 'transit', to_recover: 'customs', closed: 'delivered', rejected: 'arrived',
}
/** RKS animation 47: a repair's stage chip pops when the stage changes (nothing for Kinetic or under reduce motion). */
function StageChip({ stage }: { stage: MnrStage }) {
  const pop = useChangeClass(stage)
  return <span className={`inline-block ${pop}`}><Chip variant={STAGE_CHIP[stage]}>{STAGE_LABEL[stage]}</Chip></span>
}
const CHARGE_LABEL: Record<ChargeTo, string> = { customer: 'customer', agent: 'agent', kinetic: 'wear and tear' }
const chargeText = (j: MnrJob) => j.chargeTo === 'kinetic' ? 'Kinetic (wear and tear)' : `${j.chargeToName ?? 'Not set'} (${CHARGE_LABEL[j.chargeTo]})`
// sweep 34: $ for USD, ₹ for INR or no currency, and the currency's own code for anything else (EUR, AED…)
const money = (n: number | null, cur: string | null) => n === null ? '' : `${cur === 'USD' ? '$' : !cur || cur === 'INR' ? '₹' : cur} ${n.toLocaleString('en-IN')}`
const WHO: Record<MnrLine['responsibility'], string> = { user: 'User', owner: 'Kinetic', third_party: 'Third party' }

export function MnrPage() {
  const admin = useIsAdminView()
  const { can } = useAccess()
  const { seesAmounts } = useKlMoney()
  const mayWork = admin || can('mnr.jobs.use') || can('mnr.fleet.use')
  const [board, setBoard] = useState<{ jobs: MnrJob[]; missing: boolean; error: string | null } | null>(null)
  // Ameya (19 Dec): the open tab stays in the address, so a reload keeps it (?sub= when shown inside a merged page's own ?tab=)
  const [tab, setTab] = useUrlParam<TabKey>(useInTab() ? 'sub' : 'tab', 'open', (v) => ['waiting_approval', 'in_repair', 'to_recover', 'closed'].includes(v))
  const [sel, setSel] = useState<string | null>(null)
  const [opening, setOpening] = useState(false)
  const [msg, setMsg] = useState('')

  const [removed, setRemoved] = useState<RemovedRepair[]>([]) // 4075
  const load = useCallback(async () => { setBoard(await loadMnrBoard()); setRemoved(await loadRemovedRepairs()) }, [])
  useEffect(() => { void load() }, [load])

  const jobs = useMemo(() => board?.jobs ?? [], [board])
  const counts = useMemo(() => Object.fromEntries(TABS.map((t) => [t.key, jobs.filter((j) => inTab(j, t.key)).length])), [jobs])
  const shown = useMemo(() => jobs.filter((j) => inTab(j, tab)), [jobs, tab])
  useViewCount(board ? shown.length : null)
  const job = shown.find((j) => j.id === sel) ?? shown[0] ?? null

  const csvRows = shown.map((j) => ({
    Job: j.jobNo, Container: j.containerNo, Depot: j.depot ?? '', Damage: j.damage, 'Charge to': chargeText(j), Booking: j.bookingRef ?? '',
    ...(seesAmounts ? { Estimate: j.total ?? '', 'User lines': j.userTotal ?? '', Currency: j.currency ?? '' } : {}),
    Status: STAGE_LABEL[j.stage], Version: j.version, Opened: fmtDate(j.createdAt), 'Recovery invoice': j.recoveryInvoice ?? '',
  }))
  const cols = ['Job', 'Container', 'Depot', 'Damage', 'Charge to', ...(seesAmounts ? ['Estimate'] : []), 'Status']

  return (
    <div className="space-y-5">
      <PageHeader title="Maintenance and repair" subtitle="Estimates from depots · Admin approves · damage is charged to whoever caused it"
        actions={<div className="flex flex-wrap gap-2">
          <CsvButton filename="m-and-r" rows={csvRows} label="Download M&R (CSV)" />
          <Link to="/mnr/container-report" className="rounded-btn border border-border px-3 py-1.5 text-fs-body font-medium text-text hover:bg-surface-head">Container position report</Link>
          {mayWork && !board?.missing && <Button onClick={() => setOpening(true)}>New estimate</Button>}
        </div>} />
      <Tabs tabs={TABS.map((t) => ({ key: t.key, label: t.label, badge: counts[t.key] ?? 0 }))} active={tab} onChange={(k) => { setTab(k as TabKey); setSel(null) }} />
      {board?.missing && <NotSwitchedOn what="M&R estimates" file="1008" />}
      {board?.error && <p className="text-fs-body text-chip-hold-fg">{board.error}</p>}
      {msg && <div className="rounded-card border border-border bg-surface px-4 py-3 text-fs-body text-text">{msg}</div>}

      {!board?.missing && (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-fs-body">
            <thead className="bg-surface-head text-left text-fs-caption uppercase tracking-wide text-text-muted">
              <tr>{cols.map((h) => <th key={h} className={`px-4 py-2.5 font-medium ${h === 'Estimate' ? 'text-right' : ''}`}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {board === null && <tr><td colSpan={cols.length} className="px-4 py-6 text-center text-text-muted">Loading…</td></tr>}
              {board && shown.length === 0 && <tr><td colSpan={cols.length} className="px-4 py-6 text-center text-text-muted">No M&amp;R job here.</td></tr>}
              {shown.map((j) => (
                <tr key={j.id} onClick={() => setSel(j.id)} className={`cursor-pointer border-t border-border hover:bg-surface-head ${job?.id === j.id ? 'bg-surface-head' : ''}`}>
                  <td className="px-4 py-2.5 font-mono text-text"><RowOpen onOpen={() => setSel(j.id)}>{j.jobNo}</RowOpen></td>
                  <td className="px-4 py-2.5 font-mono text-text">{displayContainerNo(j.containerNo)}</td>
                  <td className="px-4 py-2.5 text-text">{j.depot ?? ''}</td>
                  <td className="px-4 py-2.5 text-text">{j.damage}</td>
                  <td className="px-4 py-2.5 text-text">{chargeText(j)}</td>
                  {seesAmounts && <td className="px-4 py-2.5 text-right font-mono tabular-nums text-text">{money(j.total, j.currency)}</td>}
                  <td className="px-4 py-2.5"><StageChip stage={j.stage} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {tab === 'closed' && removed.length > 0 && (
        <Card className="overflow-x-auto" data-testid="mnr-removed">
          <CardHeader title={`Removed (${removed.length})`} />
          <table className="w-full min-w-[640px] text-fs-body"><tbody>
            {removed.map((r) => (
              <tr key={r.id} className="border-t border-border">
                <td className="px-4 py-2.5 font-mono text-text">{r.job}</td><td className="px-4 py-2.5 font-mono text-text">{displayContainerNo(r.box)}</td>
                <td className="px-4 py-2.5 text-text-2">{r.damage}</td><td className="px-4 py-2.5 text-text">{r.reason}</td>
                <td className="px-4 py-2.5 text-text-muted">{[r.by, fmtDate(r.at)].filter(Boolean).join(' · ')}</td>
              </tr>))}
          </tbody></table>
        </Card>
      )}

      {!board?.missing && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.6fr_1fr]">
          {job ? <JobCard key={job.id} job={job} admin={admin} mayWork={mayWork} seesAmounts={seesAmounts} onDone={(t) => { if (t) setMsg(t); void load() }} /> : <div />}
          <HowItMoves />
        </div>
      )}

      {opening && <OpenModal onClose={() => setOpening(false)} onDone={(t, id) => { setOpening(false); setMsg(t); setTab('open'); if (id) setSel(id); void load() }} />}
    </div>
  )
}

function JobCard({ job, admin, mayWork, seesAmounts, onDone }: { job: MnrJob; admin: boolean; mayWork: boolean; seesAmounts: boolean; onDone: (msg?: string) => void }) {
  const [lines, setLines] = useState<MnrLine[] | null>(null)
  const [editing, setEditing] = useState(false)
  const [ask, setAsk] = useState<'revise' | 'reject' | 'close' | 'repaired' | 'remove' | null>(null)
  const [text, setText] = useState('')
  const [day, setDay] = useState(istDay(new Date()))
  const [err, setErr] = useState('')
  const nvTypes = useFeature('nv_bill_types') // SQL 3673
  const [busy, setBusy] = useState(false)
  const loadLines = useCallback(async () => setLines(await loadMnrLines(job.id)), [job.id])
  useEffect(() => { void loadLines() }, [loadLines, job.version, job.stage])

  const pricing = seesAmounts && ['estimate_received', 'waiting_approval'].includes(job.stage)
  const run = async (fn: string, args: Record<string, unknown>, done: string) => {
    setBusy(true); setErr('')
    const r = await klRpc(fn, args)
    setBusy(false)
    if (r.error) { setErr(r.error); return false }
    setAsk(null); setText(''); onDone(done)
    return true
  }
  const setCost = async (line: MnrLine, value: string) => {
    const n = value.trim() === '' ? null : Number(value)
    if (n !== null && (Number.isNaN(n) || n < 0)) { setErr('Type an amount of zero or more.'); return }
    if (n === line.amount) return
    const r = await klRpc('kl_mnr_set_cost', { p_line: line.id, p_amount: n, p_currency: line.currency ?? 'INR' })
    if (r.error) setErr(r.error); else { setErr(''); void loadLines(); onDone() }
  }
  const total = (lines ?? []).reduce((a, l) => a + (l.amount ?? 0), 0)
  const missingAmounts = (lines ?? []).some((l) => l.amount === null)
  const userLines = (lines ?? []).filter((l) => l.responsibility === 'user')
  const userTotal = userLines.reduce((a, l) => a + (l.amount ?? 0), 0)
  const cur = (lines ?? []).find((l) => l.currency)?.currency ?? 'INR'

  return (
    <Card>
      <CardHeader title={`${job.jobNo} · ${displayContainerNo(job.containerNo)}`} tag={<StageChip stage={job.stage} />} />
      <div className="px-5 pb-5 text-fs-body">
        <p className="-mt-2 mb-3 text-fs-caption text-text-muted">
          {[job.depot ? `Estimate from ${job.depot}` : 'Estimate', job.estimateRef ? `no. ${job.estimateRef}` : null, job.eirNo ? `${job.eirNo} photos with the depot` : null,
            job.gateInAt ? `gate in empty ${fmtDateTime(job.gateInAt)}` : null, `version ${job.version}`].filter(Boolean).join(' · ')}
          {job.bookingRef && <> · returned on <Link to={`/nvocc/${encodeURIComponent(job.bookingRef)}`} className="text-accent hover:underline">{job.bookingRef}</Link></>}
        </p>
        <JobEirs jobId={job.id} containerNo={job.containerNo} />
        {job.reviseNote && job.stage === 'estimate_received' && <p className="mb-3 rounded-card bg-surface-head px-3 py-2 text-text-2">Admin asked the depot to revise: {job.reviseNote}</p>}

        {editing ? (
          <LinesEditor initial={(lines ?? []).map((l) => ({ repair: l.repair, code: l.code ?? '', hours: String(l.hours), responsibility: l.responsibility }))}
            onCancel={() => setEditing(false)}
            onSave={async (d) => { if (await run('kl_mnr_set_lines', { p_estimate: job.id, p_lines: linesPayload(d) }, `${job.jobNo}: lines saved.`)) setEditing(false) }} />
        ) : (
          <div className="overflow-x-auto rounded-card border border-border">
            <table className="w-full min-w-[480px]">
              <thead className="bg-surface-head text-left text-fs-caption uppercase tracking-wide text-text-muted">
                <tr><th className="px-4 py-2 font-medium">Repair</th><th className="px-3 py-2 font-medium">Code</th><th className="px-3 py-2 text-right font-medium">Hours</th>
                  <th className="px-3 py-2 font-medium">Who pays</th>{seesAmounts && <th className="px-4 py-2 text-right font-medium">Amount</th>}</tr>
              </thead>
              <tbody>
                {lines === null && <tr><td colSpan={5} className="px-4 py-4 text-center text-text-muted">Loading…</td></tr>}
                {lines && lines.length === 0 && <tr><td colSpan={5} className="px-4 py-4 text-center text-text-muted">No repair lines yet.</td></tr>}
                {(lines ?? []).map((l) => (
                  <tr key={l.id} className="border-t border-border">
                    <td className="px-4 py-2 text-text">{l.repair}</td>
                    <td className="px-3 py-2 font-mono text-text-2">{l.code ?? ''}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-text">{l.hours.toFixed(1)}</td>
                    <td className="px-3 py-2 text-text-2">{WHO[l.responsibility]}</td>
                    {seesAmounts && <td className="px-4 py-2 text-right">
                      {pricing ? (
                        <input defaultValue={l.amount ?? ''} inputMode="decimal" aria-label={`Amount for ${l.repair}`} onBlur={(e) => void setCost(l, e.target.value)}
                          className="w-28 rounded-input border border-border bg-surface px-2 py-1 text-right font-mono text-text" placeholder="Amount" />
                      ) : <span className="font-mono tabular-nums text-text">{money(l.amount, l.currency)}</span>}
                    </td>}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="border-t border-border px-4 py-2.5 text-fs-caption text-text-muted">
              {seesAmounts
                ? `Total ${money(total, cur)}${missingAmounts ? ' · some lines have no amount yet' : ''}${job.chargeTo !== 'kinetic' && userLines.length > 0 ? ` · recover ${money(userTotal, cur)} from ${job.chargeToName ?? 'the user'} on a KLDN debit note` : ' · Kinetic\'s cost'}`
                : 'Amounts are shown to Admin and Accounts only'}
            </p>
          </div>
        )}

        {job.stage === 'to_recover' && (
          <p className="mt-3 rounded-card bg-surface-head px-3 py-2 text-text-2">
            {job.recoveryInvoice ? `On ${job.recoveryInvoice}. The job closes when it is paid.` : nvTypes ? 'Waiting for the Repair recovery invoice on the booking that returned the box.' : 'Waiting for the debit note on the booking that returned the box.'}
            {seesAmounts && job.bookingRef && !job.recoveryInvoice && <> <Link to={`/nvocc/${encodeURIComponent(job.bookingRef)}?tab=invoicing`} className="text-accent hover:underline">Open the booking's invoices</Link></>}
          </p>
        )}
        {['closed', 'rejected'].includes(job.stage) && <p className="mt-3 text-fs-caption text-text-muted">{STAGE_LABEL[job.stage]} {fmtDate(job.closedAt)}{job.closeNote ? ` · ${job.closeNote}` : ''}{job.recoveryInvoice ? ` · ${job.recoveryInvoice}` : ''}</p>}
        {job.repairedAt && <p className="mt-1 text-fs-caption text-text-muted">Repair passed {fmtDate(job.repairedAt)}</p>}
        {err && <p className="mt-3 text-chip-hold-fg">{err}</p>}

        {!editing && (
          <div className="mt-4 flex flex-wrap gap-2">
            {job.stage === 'estimate_received' && mayWork && <>
              <Button disabled={busy || (lines ?? []).length === 0} className="disabled:opacity-50" onClick={() => void run('kl_mnr_send_for_approval', { p_estimate: job.id }, `${job.jobNo} sent to Admin.`)}>Send to Admin for approval</Button>
              <Button variant="secondary" onClick={() => setEditing(true)}>{(lines ?? []).length ? 'Change lines' : 'Add repair lines'}</Button>
            </>}
            {job.stage === 'waiting_approval' && admin && <>
              <Button disabled={busy || missingAmounts} title={missingAmounts ? 'Enter every line amount first' : undefined} className="disabled:opacity-50"
                onClick={() => void run('kl_mnr_decide', { p_estimate: job.id, p_decision: 'approve' }, `${job.jobNo} approved. The repair can start.`)}>Approve estimate</Button>
              <Button variant="secondary" onClick={() => setAsk('revise')}>Ask depot to revise</Button>
              <Button variant="secondary" className="text-chip-hold-fg" onClick={() => setAsk('reject')}>Reject</Button>
            </>}
            {job.stage === 'waiting_approval' && !admin && <p className="text-fs-caption text-text-muted">With Admin for approval.</p>}
            {job.stage === 'in_repair' && mayWork && <Button onClick={() => setAsk('repaired')}>Repair passed</Button>}
            {job.stage === 'to_recover' && admin && <Button variant="secondary" onClick={() => setAsk('close')}>Close by hand</Button>}
            {!job.recoveryInvoice && (admin || (mayWork && !['to_recover', 'closed', 'rejected'].includes(job.stage))) && <Button variant="secondary" className="text-chip-hold-fg" onClick={() => setAsk('remove')}>Remove this repair</Button>}
          </div>
        )}
      </div>

      <Modal open={ask !== null} onClose={() => setAsk(null)}
        title={ask === 'revise' ? 'Ask the depot to revise' : ask === 'reject' ? `Reject ${job.jobNo}` : ask === 'close' ? `Close ${job.jobNo}` : ask === 'remove' ? `Remove ${job.jobNo}?` : 'Repair passed'}
        subtitle={ask === 'revise' ? 'The job goes back to M&R for the depot\'s new version.' : ask === 'close' ? 'For a debit recovered outside the ERP or written off.' : ask === 'repaired' ? 'The box goes back to available.' : ask === 'remove' ? 'For a repair entered by mistake. It stays readable under Closed, with your name and the reason.' : undefined}
        footer={<div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setAsk(null)}>Back</Button>
          <Button disabled={busy || (ask !== 'repaired' && !text.trim())} className="disabled:opacity-50" onClick={() => {
            if (ask === 'revise') void run('kl_mnr_decide', { p_estimate: job.id, p_decision: 'revise', p_reason: text }, `${job.jobNo} sent back for the depot to revise.`)
            else if (ask === 'reject') void run('kl_mnr_decide', { p_estimate: job.id, p_decision: 'reject', p_reason: text }, `${job.jobNo} rejected.`)
            else if (ask === 'close') void run('kl_mnr_close', { p_estimate: job.id, p_note: text }, `${job.jobNo} closed.`)
            else if (ask === 'remove') void run('kl_mnr_remove', { p_estimate: job.id, p_reason: text }, `${job.jobNo} removed.`)
            else void run('kl_mnr_mark_repaired', { p_estimate: job.id, p_survey_note: text, p_at: new Date(`${day}T12:00:00`).toISOString() }, `${job.jobNo}: repair passed, box available.`)
          }}>{ask === 'revise' ? 'Send back' : ask === 'reject' ? 'Reject' : ask === 'close' ? 'Close job' : ask === 'remove' ? 'Remove' : 'Repair passed'}</Button>
        </div>}>
        {ask === 'repaired' && <label className="mb-3 block text-fs-caption text-text-muted">Survey date<DateInput value={day} onChange={setDay} className="mt-1" aria-label="Survey date" /></label>}
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} className="w-full rounded-input border border-border bg-surface px-3 py-2 text-fs-body text-text"
          placeholder={ask === 'repaired' ? 'Survey note (optional)' : 'Reason (required)'} />
        {err && <p className="mt-2 text-fs-body text-chip-hold-fg">{err}</p>}
      </Modal>
    </Card>
  )
}

/** 21 Dec (SQL 2511): the gate-in EIR this job was opened from, with its photos and scan, so Admin sees the damage while approving. */
function JobEirs({ jobId, containerNo }: { jobId: string; containerNo: string }) {
  const [eirs, setEirs] = useState<GateEir[] | null>(null)
  useEffect(() => { let alive = true; void loadJobEirs(jobId).then((r) => { if (alive) setEirs(r) }); return () => { alive = false } }, [jobId])
  if (eirs === null) return null
  if (!eirs.length) return (
    <p className="mb-3 text-fs-caption text-text-muted">No gate photos linked. Add the gate-in EIR on the <Link to={`/fleet/${encodeURIComponent(containerNo)}`} className="text-accent hover:underline">box page</Link>.</p>
  )
  return (
    <div className="mb-3 rounded-card border border-border px-3 py-2">
      {eirs.map((e) => (
        <div key={e.id} className="py-1">
          <p className="text-fs-caption text-text-muted">{GATE_LABEL[e.direction]} {fmtDateTime(e.gateAt)}{e.eirNo ? ` · EIR ${e.eirNo}` : ''}{e.remark ? ` · ${e.remark}` : ''}{e.cancelledAt ? ' · cancelled' : ''}</p>
          <FileStrip photos={e.photos} eir={e.eirFile} />
        </div>
      ))}
    </div>
  )
}

function LinesEditor({ initial, onSave, onCancel }: { initial: LineDraft[]; onSave: (d: LineDraft[]) => void; onCancel: () => void }) {
  const blank: LineDraft = { repair: '', code: '', hours: '', responsibility: 'user' }
  const [rows, setRows] = useState<LineDraft[]>(initial.length ? initial : [blank])
  const set = (i: number, p: Partial<LineDraft>) => setRows((r) => r.map((x, k) => (k === i ? { ...x, ...p } : x)))
  const input = 'rounded-input border border-border bg-surface px-2 py-1.5 text-fs-body text-text'
  const wrong = hoursProblem(rows)
  return (
    <div className="space-y-2">
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_7rem_5rem_8rem_auto]">
          <input className={`${input} col-span-2 sm:col-span-1`} placeholder="Repair, e.g. Straighten side panel 0.6 m" value={r.repair} onChange={(e) => set(i, { repair: e.target.value })} />
          <input className={input} placeholder="Code" value={r.code} onChange={(e) => set(i, { code: e.target.value })} />
          <input className={input} placeholder="Hours" inputMode="decimal" value={r.hours} onChange={(e) => set(i, { hours: e.target.value })} />
          <select className={input} value={r.responsibility} onChange={(e) => set(i, { responsibility: e.target.value as LineDraft['responsibility'] })} aria-label="Who pays">
            <option value="user">User pays</option><option value="owner">Kinetic pays</option><option value="third_party">Third party</option>
          </select>
          <button className="text-fs-caption text-text-muted hover:text-chip-hold-fg" onClick={() => setRows((x) => x.filter((_, k) => k !== i))} disabled={rows.length === 1}>Remove</button>
        </div>
      ))}
      {wrong && <p role="status" className="text-fs-caption text-warning">{wrong}</p>}
      <div className="flex flex-wrap gap-2 pt-1">
        <Button size="sm" variant="secondary" onClick={() => setRows((x) => [...x, blank])}>Add line</Button>
        <Button size="sm" disabled={!rows.some((r) => r.repair.trim()) || !!wrong} why={wrong ?? undefined} className="disabled:opacity-50" onClick={() => onSave(rows)}>Save lines</Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  )
}

function OpenModal({ onClose, onDone }: { onClose: () => void; onDone: (msg: string, job?: string) => void }) {
  const [boxes, setBoxes] = useState<{ id: string; containerNo: string; status: string; depotId: string | null }[]>([])
  const [depots, setDepots] = useState<{ id: string; name: string }[]>([])
  const [box, setBox] = useState('')
  const [depot, setDepot] = useState('')
  const [damage, setDamage] = useState('')
  const [estRef, setEstRef] = useState('')
  const [eir, setEir] = useState('')
  const [gateIn, setGateIn] = useState(istDay(new Date()))
  const [chargeTo, setChargeTo] = useState<ChargeTo>('customer')
  const [chargeName, setChargeName] = useState('')
  const [lines, setLines] = useState<LineDraft[]>([{ repair: '', code: '', hours: '', responsibility: 'user' }])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { void loadRepairableBoxes().then(setBoxes); void loadDepots().then(setDepots) }, [])
  const setLine = (i: number, p: Partial<LineDraft>) => setLines((r) => r.map((x, k) => (k === i ? { ...x, ...p } : x)))
  const input = 'w-full rounded-input border border-border bg-surface px-3 py-2 text-fs-body text-text'
  const label = 'block text-fs-caption text-text-muted'

  const save = async () => {
    const wrong = hoursProblem(lines) ?? (gateIn > todayIst() ? 'The gate-in date is after today.' : null) ?? (stopAtBadDate() ? 'Correct the gate-in date first.' : null)
    if (wrong) { setErr(wrong); return }
    setBusy(true); setErr('')
    const o = await klRpc('kl_mnr_open', {
      p_container: box, p_damage: damage, p_depot: depot || null, p_estimate_ref: estRef || null, p_eir: eir || null,
      p_gate_in: gateIn ? new Date(`${gateIn}T12:00:00`).toISOString() : null, p_charge_to: chargeTo, p_charge_name: chargeName || null,
    })
    if (o.error) { setBusy(false); setErr(o.error); return }
    const payload = linesPayload(lines)
    if (payload.length) {
      const l = await klRpc('kl_mnr_set_lines', { p_estimate: o.data as string, p_lines: payload })
      if (l.error) { setBusy(false); onDone(`The job is open, but its repair lines were not saved: ${l.error} Add them on the job below.`, o.data as string); return }
    }
    setBusy(false)
    onDone('M&R job opened. Check the lines, then send it to Admin.', o.data as string)
  }

  return (
    <Modal open onClose={onClose} wide title="New M&R estimate" subtitle="The depot's estimate for a box back at the depot. Amounts are entered by Admin or Accounts."
      footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button disabled={busy || !box || !damage.trim()} className="disabled:opacity-50" onClick={() => void save()}>Open job</Button></div>}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className={label}>Container
          <select className={`${input} mt-1`} value={box} onChange={(e) => { setBox(e.target.value); const b = boxes.find((x) => x.id === e.target.value); if (b?.depotId) setDepot(b.depotId) }}>
            <option value="">{boxes.length ? 'Pick a box back at a depot' : 'No box is back at a depot'}</option>
            {boxes.map((b) => <option key={b.id} value={b.id}>{displayContainerNo(b.containerNo)} · {b.status === 'damaged' ? 'damaged' : 'returned empty'}</option>)}
          </select>
        </label>
        <label className={label}>Depot
          <div className="mt-1"><MasterPicker master="empty_yard" value={depots.find((d) => d.id === depot)?.name ?? ''} placeholder="Search or add a depot"
            onPick={(p) => { const id = p.id; if (!id) return; if (!depots.some((d) => d.id === id)) setDepots((ds) => [...ds, { id, name: p.name }]); setDepot(id) }} onClear={() => setDepot('')} /></div>
        </label>
        <label className={`${label} sm:col-span-2`}>Damage<input className={`${input} mt-1`} value={damage} onChange={(e) => setDamage(e.target.value)} placeholder="Side panel dent, door seal" /></label>
        <label className={label}>Depot's estimate no.<input className={`${input} mt-1`} value={estRef} onChange={(e) => setEstRef(e.target.value)} /></label>
        <label className={label}>EIR no.<input className={`${input} mt-1`} value={eir} onChange={(e) => setEir(e.target.value)} /></label>
        <label className={label}>Gate in empty<DateInput value={gateIn} onChange={setGateIn} max={todayIst()} className="mt-1" aria-label="Gate in empty" /></label>
        <label className={label}>Charge to
          <select className={`${input} mt-1`} value={chargeTo} onChange={(e) => setChargeTo(e.target.value as ChargeTo)}>
            <option value="customer">Customer of the last booking</option><option value="agent">Agent</option><option value="kinetic">Kinetic (wear and tear)</option>
          </select>
        </label>
        {chargeTo !== 'kinetic' && <label className={`${label} sm:col-span-2`}>Name to charge (left empty: the customer of the booking that returned the box)
          <input className={`${input} mt-1`} value={chargeName} onChange={(e) => setChargeName(e.target.value)} /></label>}
      </div>
      <p className="mb-2 mt-4 text-fs-caption font-semibold uppercase tracking-wide text-text-muted">Repair lines</p>
      <div className="space-y-2">
        {lines.map((r, i) => (
          <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_7rem_5rem_8rem]">
            <input className={`${input} col-span-2 sm:col-span-1`} placeholder="Repair" value={r.repair} onChange={(e) => setLine(i, { repair: e.target.value })} />
            <input className={input} placeholder="Code" value={r.code} onChange={(e) => setLine(i, { code: e.target.value })} />
            <input className={input} placeholder="Hours" inputMode="decimal" value={r.hours} onChange={(e) => setLine(i, { hours: e.target.value })} />
            <select className={input} value={r.responsibility} onChange={(e) => setLine(i, { responsibility: e.target.value as LineDraft['responsibility'] })} aria-label="Who pays">
              <option value="user">User pays</option><option value="owner">Kinetic pays</option><option value="third_party">Third party</option>
            </select>
          </div>
        ))}
        <Button size="sm" variant="secondary" onClick={() => setLines((x) => [...x, { repair: '', code: '', hours: '', responsibility: 'user' }])}>Add line</Button>
      </div>
      {hoursProblem(lines) && <p role="status" className="mt-2 text-fs-caption text-warning">{hoursProblem(lines)}</p>}
      {err && err !== hoursProblem(lines) && <p role="alert" className="mt-3 text-fs-body text-chip-hold-fg">{err}</p>}
    </Modal>
  )
}

function HowItMoves() {
  const steps: [string, string][] = [
    ['Estimate received', 'Depot sends it with EIR photos'],
    ['Waiting for Admin', 'Admin approves, asks for a revision or rejects'],
    ['In repair', 'Box stays blocked for allocation'],
    ['Repair passed', 'Depot gate-in survey says sound; box back to available'],
    ['To recover', 'KLDN to the customer or agent, or Kinetic\'s cost'],
    ['Closed', 'Recovered amount read back from Zoho'],
  ]
  return (
    <Card>
      <CardHeader title="How a job moves" />
      <ol className="space-y-3 px-5 pb-5">
        {steps.map(([t, s], i) => (
          <li key={t} className="flex gap-3">
            <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${i === 0 ? 'bg-primary' : 'bg-border'}`} />
            <div><p className="text-fs-body font-medium text-text">{t}</p><p className="text-fs-caption text-text-muted">{s}</p></div>
          </li>
        ))}
      </ol>
    </Card>
  )
}
