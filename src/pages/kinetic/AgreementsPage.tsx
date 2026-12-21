import { useCallback, useEffect, useMemo, useState } from 'react'
import { MasterPicker } from '../../components/masters/MasterPicker'
import { PageHeader } from '../../components/ui/PageHeader'
import { Tabs } from '../../components/ui/Tabs'
import { Card, CardHeader } from '../../components/ui/Card'
import { Chip, type ChipVariant } from '../../components/ui/Chip'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { DateInput } from '../../components/ui/DateInput'
import { AdminOnlyTag, useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { fmtDate } from '../../lib/dates'
import { NotSwitchedOn } from './KlState'
import { klRpc } from './klRelease'
import {
  daysLeft, draftFrom, loadAgents, loadAgreements, saveAgreement,
  type AgentLite, type Agreement, type AgreementDraft, type AgreementStatus,
} from './klAgency'
import { useUrlParam } from '../../lib/useUrlState'
import { useInTab } from '../../components/ui/inTab'

/**
 * K16 Agency agreements (Kinetic, 1009). Admin only: what each NVOCC agent charges, shares and earns at their port.
 * A draft can be changed; making it active ends the running one the day before. A change to an active agreement is a new
 * version (a draft copy from a date); bookings before that date keep the old one. Staff never reach this page (Admin-only
 * menu item, and the tables return nothing to them).
 */
type TabKey = 'active' | 'ending' | 'expired'
const STATUS_CHIP: Record<AgreementStatus, ChipVariant> = { active: 'delivered', draft: 'booked', expired: 'arrived', terminated: 'hold' }
const STATUS_LABEL: Record<AgreementStatus, string> = { active: 'Active', draft: 'Draft', expired: 'Expired', terminated: 'Ended early' }
const inTab = (a: Agreement, t: TabKey) => {
  const d = daysLeft(a)
  if (t === 'expired') return a.status === 'expired' || a.status === 'terminated'
  if (t === 'ending') return a.status === 'active' && d != null && d <= 30
  return a.status === 'active' || a.status === 'draft'
}
const basisText = (a: Agreement) => !a.commissionBasis ? 'Not set' : a.commissionBasis === 'pct_ocean_freight' ? `${a.commissionValue}% of ocean freight`
  : a.commissionBasis === 'per_box' ? `Fixed ${a.currency} ${a.commissionValue} per box` : `Fixed ${a.currency} ${a.commissionValue} per BL`
const rateText = (cur: string, v: number | null, t: string | null) => t ? t : v == null ? '—' : `${cur} ${v.toLocaleString('en-IN')}`

/**
 * With `agentId` (Siddharth 18 Dec, Q7: "Agreement tab on each agent page, separate page goes") the same page shows only that
 * agent's agreements, without its own page heading, as the Agreement tab of the agent's page. New agreements are then for that agent.
 */
export function AgreementsPage({ agentId }: { agentId?: string } = {}) {
  const admin = useIsAdminView()
  const scoped = !!agentId
  const [agents, setAgents] = useState<AgentLite[]>([])
  const [rows, setRows] = useState<Agreement[] | null>(null)
  const [missing, setMissing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Ameya (19 Dec): the open tab stays in the address, so a reload keeps it (?sub= when shown inside a merged page's own ?tab=)
  const [tab, setTab] = useUrlParam<TabKey>(useInTab() ? 'sub' : 'tab', 'active', (v) => v === 'ending' || v === 'expired')
  const [sel, setSel] = useState<string | null>(null)
  const [edit, setEdit] = useState<AgreementDraft | null>(null)
  const [ending, setEnding] = useState<Agreement | null>(null)
  const [versionOf, setVersionOf] = useState<Agreement | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  const reload = useCallback(async () => {
    const ag = await loadAgents()
    setAgents(ag)
    const r = await loadAgreements(ag)
    setMissing(r.missing); setError(r.missing ? null : r.error); setRows(agentId ? r.rows.filter((a) => a.agentId === agentId) : r.rows)
  }, [agentId])
  useEffect(() => { if (admin) void reload() }, [admin, reload])

  const counts = useMemo(() => ({
    active: (rows ?? []).filter((a) => inTab(a, 'active')).length,
    ending: (rows ?? []).filter((a) => inTab(a, 'ending')).length,
    expired: (rows ?? []).filter((a) => inTab(a, 'expired')).length,
  }), [rows])
  const list = useMemo(() => (rows ?? []).filter((a) => inTab(a, tab)), [rows, tab])
  const current = list.find((a) => a.id === sel) ?? list[0] ?? null

  if (!admin) {
    if (scoped) return null
    return <div className="space-y-4"><PageHeader title="Agency agreements" subtitle="What each NVOCC agent charges, shares and earns at their port" />
      <Card><p className="px-5 py-6 text-fs-body text-text-muted">Agency agreements are for Admins only.</p></Card></div>
  }

  const act = async (fn: string, args: Record<string, unknown>, done: string) => {
    setMsg(null)
    const r = await klRpc(fn, args)
    if (r.error) { setMsg(r.error); return false }
    setMsg(done); await reload(); return true
  }

  return (
    <div className="space-y-4" data-testid="kl-agreements">
      {scoped ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-fs-caption text-text-muted">What this agent charges, shares and earns at their port. Admin only.</p>
          {!missing && <Button size="sm" onClick={() => setEdit({ ...draftFrom(), agentId: agentId ?? '' })}>New agreement</Button>}
        </div>
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-2">
          <PageHeader title="Agency agreements" subtitle="What each NVOCC agent charges, shares and earns at their port" />
          {!missing && <Button onClick={() => setEdit(draftFrom())}>New agreement</Button>}
        </div>
      )}
      {missing ? <NotSwitchedOn what="Agency agreements" file="1009" /> : (
        <>
          <Tabs tabs={[{ key: 'active', label: 'Active', badge: counts.active }, { key: 'ending', label: 'Ending in 30 days', badge: counts.ending }, { key: 'expired', label: 'Expired', badge: counts.expired }]}
            active={tab} onChange={(k) => { setTab(k as TabKey); setSel(null) }} />
          {error && <p className="text-fs-body text-chip-hold-fg">{error}</p>}
          {msg && <p className="text-fs-body text-text-2" role="status">{msg}</p>}
          {rows === null ? <p className="text-fs-body text-text-muted">Loading…</p> : (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              <Card>
                {list.length === 0 && <p className="px-5 py-6 text-fs-body text-text-muted">{scoped && tab === 'active' ? 'No agreement for this agent yet. Use New agreement to add one.' : 'No agreements here.'}</p>}
                <ul>
                  {list.map((a) => {
                    const d = daysLeft(a)
                    return (
                      <li key={a.id}>
                        <button onClick={() => setSel(a.id)} className={`flex w-full items-start justify-between gap-3 border-b border-border px-5 py-4 text-left ${current?.id === a.id ? 'bg-accent-tint' : 'hover:bg-surface-head'}`}>
                          <span>
                            <span className="block text-fs-body font-semibold text-text">{scoped ? a.port : a.agentName}</span>
                            <span className="block text-fs-caption text-text-muted">{scoped ? `${a.ref} · from ${fmtDate(a.validFrom)}` : `${a.port} · ${a.ref}`}</span>
                          </span>
                          {a.status === 'active' && d != null && d <= 30 ? <Chip variant="customs">{d < 0 ? 'Ended' : `Ends in ${d} days`}</Chip>
                            : <Chip variant={STATUS_CHIP[a.status]}>{STATUS_LABEL[a.status]}</Chip>}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </Card>
              {current && (
                <Card>
                  <CardHeader title={`${current.ref} · ${current.agentName}`} tag={<AdminOnlyTag />} />
                  <div className="space-y-5 px-5 pb-5">
                    <p className="text-fs-caption text-text-muted">
                      NVOCC agent at {current.port} · valid {fmtDate(current.validFrom)} to {current.validTo ? fmtDate(current.validTo) : 'no end date'}
                      {current.signedCopyName ? ` · signed copy: ${current.signedCopyName}` : ' · no signed copy noted'}
                      {current.endedNote ? ` · ${current.endedNote}` : ''}
                    </p>
                    <section>
                      <h3 className="mb-2 text-fs-body font-semibold text-text">Local charges at {current.port}</h3>
                      <div className="overflow-x-auto rounded-card border border-border">
                        <table className="w-full text-fs-body">
                          <thead><tr className="bg-surface-head text-left text-fs-caption uppercase text-text-muted">
                            <th className="px-3 py-2">Charge</th><th className="px-3 py-2 text-right">20'</th><th className="px-3 py-2 text-right">40'</th><th className="px-3 py-2">Collected by</th><th className="px-3 py-2 text-right">Kinetic share</th>
                          </tr></thead>
                          <tbody>
                            {current.charges.map((c, i) => (
                              <tr key={i} className="border-t border-border">
                                <td className="px-3 py-2 text-text">{c.chargeName}</td>
                                <td className="px-3 py-2 text-right font-mono text-text">{rateText(c.currency, c.rate20, c.rateText)}</td>
                                <td className="px-3 py-2 text-right font-mono text-text">{rateText(c.currency, c.rate40, c.rateText)}</td>
                                <td className="px-3 py-2 text-text-2">{c.collectedBy === 'agent' ? 'Agent' : 'Kinetic'}</td>
                                <td className="px-3 py-2 text-right font-mono text-text">{c.kineticSharePct}%</td>
                              </tr>
                            ))}
                            {current.charges.length === 0 && <tr><td colSpan={5} className="px-3 py-4 text-center text-text-muted">No local charges on this agreement.</td></tr>}
                          </tbody>
                        </table>
                      </div>
                    </section>
                    <section>
                      <h3 className="mb-2 text-fs-body font-semibold text-text">Free days at {current.port}</h3>
                      <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-y-1 text-fs-body">
                        <dt className="text-text-muted">20' and 40' dry</dt><dd className="text-text">{current.freeDaysDry == null ? 'Not set' : `${current.freeDaysDry} days from discharge`}</dd>
                        <dt className="text-text-muted">Reefer, flat rack, open top</dt><dd className="text-text">{current.freeDaysSpecial == null ? 'Not set' : `${current.freeDaysSpecial} days`}</dd>
                        <dt className="text-text-muted">Kinetic share of destination detention</dt><dd className="text-text">{current.dndKineticSharePct == null ? 'Not set' : `${current.dndKineticSharePct}%`}</dd>
                      </dl>
                    </section>
                    <section className="border-t border-border pt-4">
                      <h3 className="mb-2 text-fs-body font-semibold text-text">Agency commission · set per agreement</h3>
                      <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-y-1 text-fs-body">
                        <dt className="text-text-muted">{current.commissionScope === 'all_port_bookings' ? `On every booking at ${current.port}` : `On bookings ${current.agentName} brings in`}</dt>
                        <dd className="text-text">{basisText(current)}</dd>
                        <dt className="text-text-muted">On Kinetic's own bookings</dt>
                        <dd className="text-text">{current.ownHandlingPerBox == null ? 'Not set' : `Fixed ${current.currency} ${current.ownHandlingPerBox} per box handled`}</dd>
                        <dt className="text-text-muted">Paid through</dt><dd className="text-text">Monthly SOA (Agent settlement){current.paymentTermsDays != null ? `, ${current.paymentTermsDays} days` : ''}</dd>
                      </dl>
                    </section>
                    {current.note && <p className="text-fs-body text-text-2">{current.note}</p>}
                    <p className="rounded-card bg-accent-tint px-4 py-3 text-fs-body text-accent">
                      Rates come into bookings from here: a booking to {current.port} reads free days, local charge share and commission from the agreement valid on its ETD. A change makes a new agreement version; old bookings keep the old one.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {current.storedStatus === 'draft' && <>
                        <Button size="sm" onClick={() => setEdit(draftFrom(current))}>Change draft</Button>
                        <Button size="sm" variant="secondary" onClick={() => void act('kl_agreement_activate', { p_id: current.id }, `${current.ref} is now active.`)}>Make active</Button>
                        <Button size="sm" variant="ghost" onClick={() => { if (window.confirm(`Throw away draft ${current.ref}?`)) void act('kl_agreement_end', { p_id: current.id, p_on: null, p_reason: null }, 'Draft thrown away.') }}>Throw away draft</Button>
                      </>}
                      {current.status === 'active' && <>
                        <Button size="sm" variant="secondary" onClick={() => setVersionOf(current)}>New version</Button>
                        <Button size="sm" variant="ghost" onClick={() => setEnding(current)}>End early</Button>
                      </>}
                    </div>
                  </div>
                </Card>
              )}
            </div>
          )}
        </>
      )}
      {edit && <AgreementEditor draft={edit} agents={agents} lockAgent={scoped} onClose={() => setEdit(null)} onSaved={async (m) => { setEdit(null); setMsg(m); await reload() }} />}
      {ending && <EndModal a={ending} onClose={() => setEnding(null)} onDone={async (on, why) => { if (await act('kl_agreement_end', { p_id: ending.id, p_on: on, p_reason: why }, `${ending.ref} ended.`)) setEnding(null) }} />}
      {versionOf && <VersionModal a={versionOf} onClose={() => setVersionOf(null)} onDone={async (from) => { if (await act('kl_agreement_new_version', { p_id: versionOf.id, p_from: from }, 'New version saved as a draft. Check it and make it active.')) { setVersionOf(null); setTab('active') } }} />}
    </div>
  )
}

const inputCls = 'w-full rounded-input border border-border bg-surface px-3 py-1.5 text-fs-body text-text'
const label = 'block text-fs-caption text-text-muted'

function AgreementEditor({ draft, agents, lockAgent = false, onClose, onSaved }: { draft: AgreementDraft; agents: AgentLite[]; lockAgent?: boolean; onClose: () => void; onSaved: (msg: string) => void | Promise<void> }) {
  const [pickedAgent, setPickedAgent] = useState<{ id: string; name: string } | null>(null) // an agent just added from the picker
  const [d, setD] = useState<AgreementDraft>(draft)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const agent = agents.find((a) => a.id === d.agentId)
  const set = <K extends keyof AgreementDraft>(k: K, v: AgreementDraft[K]) => setD((x) => ({ ...x, [k]: v }))
  const setCharge = (i: number, k: keyof AgreementDraft['charges'][number], v: string) =>
    setD((x) => ({ ...x, charges: x.charges.map((c, j) => j === i ? { ...c, [k]: v } : c) }))
  const save = async () => {
    setBusy(true); setErr(null)
    const r = await saveAgreement(d)
    setBusy(false)
    if (r.error) { setErr(r.missing ? 'Agency agreements are not switched on yet.' : r.error); return }
    await onSaved(d.id ? 'Draft saved.' : 'Agreement saved as a draft. Make it active when it is signed.')
  }
  return (
    <Modal open onClose={onClose} wide title={d.id ? 'Change draft agreement' : 'New agency agreement'} subtitle="Saved as a draft. Nothing reaches bookings until it is made active."
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save draft'}</Button></div>}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          {/* Siddharth, 21 Dec (match RKS): the agent picker, close matches first, "Add to master" when the agent is not there */}
          <div className={label}>Agent
            <MasterPicker master="agent" value={agents.find((a) => a.id === d.agentId)?.name ?? (pickedAgent?.id === d.agentId ? pickedAgent.name : '')} disabled={lockAgent} placeholder="Search or add an agent"
              onPick={(p) => { if (p.id) { setPickedAgent({ id: p.id, name: p.name }); set('agentId', p.id) } }} onClear={() => set('agentId', '')} />
          </div>
          <label className={label}>Port
            <input className={inputCls} list="kl-agr-ports" value={d.port} onChange={(e) => set('port', e.target.value)} placeholder="Jebel Ali" />
            <datalist id="kl-agr-ports">{(agent?.ports ?? []).map((p) => <option key={p} value={p} />)}</datalist>
          </label>
          <label className={label}>Valid from<DateInput className={inputCls} value={d.validFrom} onChange={(v) => set('validFrom', v)} aria-label="Valid from" /></label>
          <label className={label}>Valid to (empty: no end date)<DateInput className={inputCls} value={d.validTo} onChange={(v) => set('validTo', v)} aria-label="Valid to" /></label>
          <label className={label}>Statement currency<input className={inputCls} value={d.currency} maxLength={3} onChange={(e) => set('currency', e.target.value.toUpperCase())} /></label>
          <label className={label}>Payment terms (days)<input className={inputCls} inputMode="numeric" value={d.paymentTermsDays} onChange={(e) => set('paymentTermsDays', e.target.value)} /></label>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-fs-body font-semibold text-text">Local charges at the port</legend>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-fs-body">
              <thead><tr className="text-left text-fs-caption text-text-muted"><th className="pr-2">Charge</th><th className="pr-2">20'</th><th className="pr-2">40'</th><th className="pr-2">Or text</th><th className="pr-2">Cur.</th><th className="pr-2">Collected by</th><th className="pr-2">Kinetic share %</th><th /></tr></thead>
              <tbody>
                {d.charges.map((c, i) => (
                  <tr key={i}>
                    <td className="py-1 pr-2"><input className={inputCls} value={c.chargeName} onChange={(e) => setCharge(i, 'chargeName', e.target.value)} placeholder="DO fee" /></td>
                    <td className="py-1 pr-2"><input className={inputCls} inputMode="decimal" value={c.rate20} onChange={(e) => setCharge(i, 'rate20', e.target.value)} /></td>
                    <td className="py-1 pr-2"><input className={inputCls} inputMode="decimal" value={c.rate40} onChange={(e) => setCharge(i, 'rate40', e.target.value)} /></td>
                    <td className="py-1 pr-2"><input className={inputCls} value={c.rateText} onChange={(e) => setCharge(i, 'rateText', e.target.value)} placeholder="CRO tariff" /></td>
                    <td className="py-1 pr-2"><input className={`${inputCls} w-16`} maxLength={3} value={c.currency} onChange={(e) => setCharge(i, 'currency', e.target.value.toUpperCase())} /></td>
                    <td className="py-1 pr-2"><select className={inputCls} value={c.collectedBy} onChange={(e) => setCharge(i, 'collectedBy', e.target.value)}><option value="agent">Agent</option><option value="kinetic">Kinetic</option></select></td>
                    <td className="py-1 pr-2"><input className={`${inputCls} w-20`} inputMode="decimal" value={c.kineticSharePct} onChange={(e) => setCharge(i, 'kineticSharePct', e.target.value)} /></td>
                    <td className="py-1"><button className="text-fs-caption text-text-muted hover:text-chip-hold-fg" onClick={() => setD((x) => ({ ...x, charges: x.charges.filter((_, j) => j !== i) }))} aria-label="Remove charge">Remove</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button size="sm" variant="secondary" onClick={() => setD((x) => ({ ...x, charges: [...x.charges, { chargeName: '', rate20: '', rate40: '', rateText: '', currency: x.currency || 'USD', collectedBy: 'agent', kineticSharePct: '0' }] }))}>Add a charge</Button>
        </fieldset>

        <div className="grid gap-3 sm:grid-cols-3">
          <label className={label}>Free days, 20' and 40' dry<input className={inputCls} inputMode="numeric" value={d.freeDaysDry} onChange={(e) => set('freeDaysDry', e.target.value)} /></label>
          <label className={label}>Free days, reefer / flat rack / open top<input className={inputCls} inputMode="numeric" value={d.freeDaysSpecial} onChange={(e) => set('freeDaysSpecial', e.target.value)} /></label>
          <label className={label}>Kinetic share of destination detention %<input className={inputCls} inputMode="decimal" value={d.dndKineticSharePct} onChange={(e) => set('dndKineticSharePct', e.target.value)} /></label>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className={label}>Commission basis
            <select className={inputCls} value={d.commissionBasis} onChange={(e) => set('commissionBasis', e.target.value as AgreementDraft['commissionBasis'])}>
              <option value="">No commission</option><option value="pct_ocean_freight">% of ocean freight</option><option value="per_box">Fixed per box</option><option value="per_bl">Fixed per BL</option>
            </select>
          </label>
          <label className={label}>{d.commissionBasis === 'pct_ocean_freight' ? 'Commission %' : `Commission (${d.currency})`}
            <input className={inputCls} inputMode="decimal" disabled={!d.commissionBasis} value={d.commissionValue} onChange={(e) => set('commissionValue', e.target.value)} />
          </label>
          <label className={label}>Commission on
            <select className={inputCls} value={d.commissionScope} onChange={(e) => set('commissionScope', e.target.value as AgreementDraft['commissionScope'])}>
              <option value="canvassed_only">Bookings the agent brings in</option><option value="all_port_bookings">Every booking at the port</option>
            </select>
          </label>
          <label className={label}>Handling on Kinetic's own bookings ({d.currency} per box)<input className={inputCls} inputMode="decimal" value={d.ownHandlingPerBox} onChange={(e) => set('ownHandlingPerBox', e.target.value)} /></label>
          <label className={label}>Signed copy (file name; upload comes later)<input className={inputCls} value={d.signedCopyName} onChange={(e) => set('signedCopyName', e.target.value)} /></label>
          <label className={label}>Note<input className={inputCls} value={d.note} onChange={(e) => set('note', e.target.value)} /></label>
        </div>
        {err && <p className="text-fs-body text-chip-hold-fg" role="alert">{err}</p>}
      </div>
    </Modal>
  )
}

function EndModal({ a, onClose, onDone }: { a: Agreement; onClose: () => void; onDone: (on: string, why: string) => void | Promise<void> }) {
  const [on, setOn] = useState(new Date().toISOString().slice(0, 10))
  const [why, setWhy] = useState('')
  return (
    <Modal open onClose={onClose} title={`End ${a.ref} early`} subtitle="Bookings after this date find no agreement and land on the statement in red, for you to price."
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={!why.trim()} onClick={() => void onDone(on, why)}>End agreement</Button></div>}>
      <div className="space-y-3">
        <label className={label}>Last day<DateInput className={inputCls} value={on} onChange={setOn} aria-label="Last day" /></label>
        <label className={label}>Reason<input className={inputCls} value={why} onChange={(e) => setWhy(e.target.value)} /></label>
      </div>
    </Modal>
  )
}

function VersionModal({ a, onClose, onDone }: { a: Agreement; onClose: () => void; onDone: (from: string) => void | Promise<void> }) {
  const [from, setFrom] = useState(new Date().toISOString().slice(0, 10))
  return (
    <Modal open onClose={onClose} title={`New version of ${a.ref}`} subtitle="A draft copy from this date. When you make it active, the current one ends the day before."
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={() => void onDone(from)}>Make the draft</Button></div>}>
      <label className={label}>Starts on<DateInput className={inputCls} value={from} onChange={setFrom} aria-label="Starts on" /></label>
    </Modal>
  )
}
