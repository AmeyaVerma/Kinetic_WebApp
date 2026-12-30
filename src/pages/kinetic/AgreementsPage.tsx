import { useCallback, useEffect, useMemo, useState } from 'react'
import { PageHeader } from '../../components/ui/PageHeader'
import { Tabs } from '../../components/ui/Tabs'
import { Card, CardHeader } from '../../components/ui/Card'
import { Chip, type ChipVariant } from '../../components/ui/Chip'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { DateInput } from '../../components/ui/DateInput'
import { AdminOnlyTag, useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { fmtDate } from '../../lib/dates'
import { UploadButton } from '../../components/ui/UploadButton'
import { DialogFocus } from '../../components/kinetic/DialogFocus'
import { AgreementEditor, field, fieldLabel } from '../../components/agents/AgreementEditor'
import { AgentDueNote } from '../../components/kinetic/AgentDueNote'
import { useAuthStore } from '../../store/useAuthStore'
import { NotSwitchedOn } from './KlState'
import { todayIst } from './klHomeData'
import { klRpc } from './klRelease'
import { Hint } from '../../components/ui/Hint'
import {
  attachSigned, daysLeft, draftFrom, loadAgents, loadAgreements, openStored,
  type AgentLite, type Agreement, type AgreementCharge, type AgreementDraft, type AgreementStatus,
} from './klAgency'
import { useUrlParam } from '../../lib/useUrlState'
import { useInTab } from '../../components/ui/inTab'

/**
 * K16 Agency agreements (Kinetic, 1009; charges for export and import with three shares: 3540). Admin only: what each NVOCC agent charges, shares and
 * earns at their port, with the signed file. The monthly SOA is worked out from it.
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
const basisText = (a: Agreement) => !a.commissionBasis ? 'None' : a.commissionBasis === 'pct_ocean_freight' ? `${a.commissionValue}% of ocean freight`
  : a.commissionBasis === 'per_box' ? `Fixed ${a.currency} ${a.commissionValue} per container` : `Fixed ${a.currency} ${a.commissionValue} per BL`
const rate = (cur: string, v: number | null) => (v == null ? '' : `${cur} ${v.toLocaleString('en-US')}`)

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
  const [tab, setTab] = useUrlParam<TabKey>(useInTab() || !!agentId ? 'sub' : 'tab', 'active', (v) => v === 'ending' || v === 'expired')
  const [sel, setSel] = useState<string | null>(null)
  const [edit, setEdit] = useState<AgreementDraft | null>(null)
  const [ending, setEnding] = useState<Agreement | null>(null)
  const [versionOf, setVersionOf] = useState<Agreement | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [all, setAll] = useState<Agreement[]>([]) // every agent's, to copy charges from
  const [sure, setSure] = useState<string | null>(null) // a draft without its signed copy: asked once before it is made active
  const [uploading, setUploading] = useState(false)
  const company = useAuthStore((s) => s.activeCompanyId)

  const reload = useCallback(async () => {
    const ag = await loadAgents()
    setAgents(ag)
    const r = await loadAgreements(ag)
    setMissing(r.missing); setError(r.missing ? null : r.error); setAll(r.rows); setRows(agentId ? r.rows.filter((a) => a.agentId === agentId) : r.rows)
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
      <Card><p className="px-5 py-6 text-fs-body text-text-2">Agency agreements are for Admins only.</p></Card></div>
  }

  const act = async (fn: string, args: Record<string, unknown>, done: string) => {
    setMsg(null)
    const r = await klRpc(fn, args)
    if (r.error) { setMsg(r.error); return false }
    setMsg(done); await reload(); return true
  }

  const upload = async (a: Agreement, f: File) => {
    setUploading(true); setMsg(null)
    const bad = await attachSigned(a.id, company ?? '', f)
    setUploading(false); setMsg(bad ?? 'The signed agreement is uploaded.')
    if (!bad) await reload()
  }

  return (
    <div className="space-y-4" data-testid="kl-agreements">
      <AgentDueNote agentId={agentId} />
      {scoped ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-fs-caption text-text-2">What this agent charges, shares and earns at their port. Admin only.</p>
          {!missing && <Button size="sm" className="max-md:min-h-[40px]" onClick={() => setEdit({ ...draftFrom(), agentId: agentId ?? '' })}>New agreement</Button>}
        </div>
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-2">
          <PageHeader title="Agency agreements" subtitle="What each NVOCC agent charges, shares and earns at their port" />
          {!missing && <Button onClick={() => setEdit(draftFrom())}>New agreement</Button>}
        </div>
      )}
      {missing ? <NotSwitchedOn what="Agency agreements" file="1009" /> : (
        <>
          <Tabs tabs={[{ key: 'active', label: 'Active and drafts', badge: counts.active }, { key: 'ending', label: 'Ending in 30 days', badge: counts.ending }, { key: 'expired', label: 'Expired', badge: counts.expired }]}
            active={tab} onChange={(k) => { setTab(k as TabKey); setSel(null) }} />
          {error && <p className="text-fs-body text-danger" role="alert">{error}</p>}
          {msg && <p className="text-fs-body text-text-2" role="status">{msg}</p>}
          {rows === null ? <p className="text-fs-body text-text-2">Loading…</p> : (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              <Card>
                {list.length === 0 && <p className="px-5 py-6 text-fs-body text-text-2">{scoped && tab === 'active' ? 'No agreement for this agent yet. Use New agreement to add one.' : 'No agreements here.'}</p>}
                <ul>
                  {list.map((a) => {
                    const d = daysLeft(a)
                    return (
                      <li key={a.id}>
                        <button type="button" aria-pressed={current?.id === a.id} onClick={() => setSel(a.id)} className={`flex w-full items-start justify-between gap-3 border-b border-border px-5 py-4 text-left ${current?.id === a.id ? 'bg-accent-tint' : 'hover:bg-surface-head'}`}>
                          <span>
                            <span className="block text-fs-body font-semibold text-text">{scoped ? a.port : a.agentName}</span>
                            <span className="block text-fs-caption text-text-2">{scoped ? `${a.ref} · from ${fmtDate(a.validFrom)}` : `${a.port} · ${a.ref}`}</span>
                            {a.status === 'active' && !a.signedFiles.length && <Hint text="No signed copy yet" />}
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
                    <p className="text-fs-body text-text-2">
                      Agent at {current.port} · valid {fmtDate(current.validFrom)} to {current.validTo ? fmtDate(current.validTo) : 'no end date'}
                      {current.endedNote ? ` · ${current.endedNote}` : ''}
                    </p>
                    <section aria-label="Signed agreement" className="flex flex-wrap items-center gap-3 rounded-card border border-border px-4 py-3">
                      <div className="min-w-0 flex-1 max-md:basis-full text-fs-body">
                        {current.signedFiles.length === 0 ? <p className="text-text-2">No signed agreement uploaded yet.</p>
                          : [...current.signedFiles].reverse().map((f, i) => (
                            <p key={f.path} className="flex flex-wrap items-baseline gap-x-2"><button type="button" className="break-all py-1 text-left font-medium text-link hover:underline max-md:min-h-[40px]" onClick={() => void openStored(f.path).then((e) => { if (e) setMsg(e) })}>{f.name}</button>
                              <span className="text-fs-caption text-text-2">{i === 0 ? '' : 'earlier file · '}{f.by ?? 'an Admin'}, {fmtDate(f.at)}</span></p>))}
                      </div>
                      <UploadButton variant="secondary" busy={uploading} onFile={(f) => void upload(current, f)} testId="agr-file">{current.signedFiles.length ? 'Upload a newer one' : 'Upload the signed agreement'}</UploadButton>
                    </section>
                    <ChargeTable title="Export charges" rows={current.charges.filter((c) => c.direction === 'Export')} />
                    <ChargeTable title="Import charges" rows={current.charges.filter((c) => c.direction === 'Import')} />
                    <section className="border-t border-border pt-4">
                      <h3 className="mb-2 text-fs-body font-semibold text-text">Commission, detention and terms</h3>
                      <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-x-3 gap-y-1.5 text-fs-body">
                        <dt className="text-text-2">{current.commissionScope === 'all_port_bookings' ? `Commission, every booking at ${current.port}` : 'Commission, bookings the agent brings in'}</dt><dd className="text-text">{basisText(current)}</dd>
                        <dt className="text-text-2">Handling on our own bookings</dt><dd className="text-text">{current.ownHandlingPerBox == null ? 'None' : `${current.currency} ${current.ownHandlingPerBox} per container`}</dd>
                        <dt className="text-text-2">Detention the agent collects</dt><dd className="text-text">{current.dndKineticSharePct == null ? 'Not set' : `${current.dndKineticSharePct}% ours, ${100 - current.dndKineticSharePct}% the agent's`}</dd>
                        <dt className="text-text-2">Free days</dt><dd className="text-text">{[current.freeDaysDry == null ? '' : `${current.freeDaysDry} dry`, current.freeDaysSpecial == null ? '' : `${current.freeDaysSpecial} reefer and special`].filter(Boolean).join(', ') || 'Not set'}</dd>
                        <dt className="text-text-2">Monthly SOA</dt><dd className="text-text">In {current.currency}{current.paymentTermsDays != null ? `, to settle in ${current.paymentTermsDays} days` : ''}</dd>
                      </dl>
                    </section>
                    {current.note && <p className="text-fs-body text-text-2">{current.note}</p>}
                    <p className="text-fs-caption text-text-2">The monthly SOA takes the agreement valid on the booking date. A change is a new version from a date, so older months keep the old one.</p>
                    <div className="flex flex-wrap gap-2">
                      {current.storedStatus === 'draft' && <>
                        <Button size="sm" className="max-md:min-h-[40px]" onClick={() => setEdit(draftFrom(current))}>Change draft</Button>
                        <Button size="sm" className="max-md:min-h-[40px]" variant="secondary" onClick={() => { if (!current.signedFiles.length && sure !== current.id) { setSure(current.id); return } setSure(null); void act('kl_agreement_activate', { p_id: current.id }, `${current.ref} is now active.${current.signedFiles.length ? '' : ' The signed copy is still missing.'}`) }}>{sure === current.id && !current.signedFiles.length ? 'Yes, make it active without the copy' : 'Make active'}</Button>
                        <Button size="sm" className="max-md:min-h-[40px]" variant="ghost" onClick={() => { if (window.confirm(`Throw away draft ${current.ref}?`)) void act('kl_agreement_end', { p_id: current.id, p_on: null, p_reason: null }, 'Draft thrown away.') }}>Throw away draft</Button>
                      </>}
                      {current.status === 'active' && <>
                        <Button size="sm" className="max-md:min-h-[40px]" variant="secondary" onClick={() => setVersionOf(current)}>New version</Button>
                        <Button size="sm" className="max-md:min-h-[40px]" variant="ghost" onClick={() => setEnding(current)}>End early</Button>
                      </>}
                    </div>
                    {sure === current.id && current.storedStatus === 'draft' && !current.signedFiles.length && <Hint text="No signed copy is uploaded yet. The agreement is used for the agent's SOA as soon as it is active. Upload the copy above, or go on without it." />}
                  </div>
                </Card>
              )}
            </div>
          )}
        </>
      )}
      {edit && <AgreementEditor draft={edit} agents={agents} others={all.filter((a) => a.id !== edit.id && a.charges.length > 0)} lockAgent={scoped} onClose={() => setEdit(null)} onSaved={async (m, id) => { setEdit(null); setMsg(m); setTab('active'); setSel(id); await reload() }} />}
      {ending && <EndModal a={ending} onClose={() => setEnding(null)} onDone={async (on, why) => { if (await act('kl_agreement_end', { p_id: ending.id, p_on: on, p_reason: why }, `${ending.ref} ended.`)) setEnding(null) }} />}
      {versionOf && <VersionModal a={versionOf} onClose={() => setVersionOf(null)} onDone={async (from) => { if (await act('kl_agreement_new_version', { p_id: versionOf.id, p_from: from }, 'New version saved as a draft. Check it and make it active.')) { setVersionOf(null); setTab('active') } }} />}
    </div>
  )
}

/** Charges of one direction with who collects them and the three shares. On a phone each charge is a small card. */
function ChargeTable({ title, rows }: { title: string; rows: AgreementCharge[] }) {
  return (
    <section aria-label={title}>
      <h3 className="mb-2 text-fs-body font-semibold text-text">{title}</h3>
      {rows.length === 0 ? <p className="rounded-card border border-dashed border-border px-4 py-3 text-fs-body text-text-2">None on this agreement.</p> : <>
        <div className="hidden overflow-x-auto rounded-card border border-border md:block">
          <table className="w-full text-fs-body">
            <thead><tr className="bg-surface-head text-left text-fs-caption text-text-2"><th scope="col" className="px-3 py-2">Charge</th><th scope="col" className="px-3 py-2 text-right">20'</th><th scope="col" className="px-3 py-2 text-right">40'</th><th scope="col" className="px-3 py-2 text-right">Per BL</th><th scope="col" className="px-3 py-2">Collected by</th><th scope="col" className="px-3 py-2 text-right">Us</th><th scope="col" className="px-3 py-2 text-right">Agent</th><th scope="col" className="px-3 py-2 text-right">Port</th></tr></thead>
            <tbody>{rows.map((c) => (
              <tr key={c.chargeName} className="border-t border-border">
                <th scope="row" className="px-3 py-2 text-left font-medium text-text">{c.chargeName}{c.rateText && <span className="block text-fs-caption font-normal text-text-2">{c.rateText}</span>}</th>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-text">{rate(c.currency, c.rate20)}</td><td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-text">{rate(c.currency, c.rate40)}</td><td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-text">{rate(c.currency, c.rateBl)}</td>
                <td className="px-3 py-2 text-text-2">{c.collectedBy === 'agent' ? 'Agent' : 'Us'}</td>
                <td className="px-3 py-2 text-right font-semibold tabular-nums text-text">{c.us}%</td><td className="px-3 py-2 text-right tabular-nums text-text">{c.agent}%</td><td className="px-3 py-2 text-right tabular-nums text-text">{c.port}%</td>
              </tr>))}</tbody>
          </table>
        </div>
        <ul className="space-y-2 md:hidden">{rows.map((c) => (
          <li key={c.chargeName} className="rounded-card border border-border px-3 py-2.5 text-fs-body text-text">
            <p className="font-semibold">{c.chargeName}</p>
            <p className="text-text-2">{[c.rate20 != null && `20' ${rate(c.currency, c.rate20)}`, c.rate40 != null && `40' ${rate(c.currency, c.rate40)}`, c.rateBl != null && `${rate(c.currency, c.rateBl)} per BL`, c.rateText].filter(Boolean).join(' · ')}</p>
            <p className="text-fs-caption text-text-2">Collected by {c.collectedBy === 'agent' ? 'the agent' : 'us'} · us {c.us}% · agent {c.agent}% · port {c.port}%</p>
          </li>))}</ul>
      </>}
    </section>
  )
}

function EndModal({ a, onClose, onDone }: { a: Agreement; onClose: () => void; onDone: (on: string, why: string) => void | Promise<void> }) {
  const [on, setOn] = useState(todayIst())
  const [why, setWhy] = useState('')
  return (
    <Modal open onClose={onClose} title={`End ${a.ref} early`} subtitle="Bookings after this date find no agreement and land on the statement in red, for you to price."
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={!why.trim()} onClick={() => void onDone(on, why)}>End agreement</Button></div>}>
      <DialogFocus />
      <div className="space-y-3">
        <label className={fieldLabel}>Last day<DateInput value={on} onChange={setOn} aria-label="Last day" /></label>
        <label className={fieldLabel}>Reason<input className={field} value={why} onChange={(e) => setWhy(e.target.value)} /></label>
      </div>
    </Modal>
  )
}

function VersionModal({ a, onClose, onDone }: { a: Agreement; onClose: () => void; onDone: (from: string) => void | Promise<void> }) {
  const [from, setFrom] = useState(todayIst())
  return (
    <Modal open onClose={onClose} title={`New version of ${a.ref}`} subtitle="A draft copy from this date. When you make it active, the current one ends the day before."
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={() => void onDone(from)}>Make the draft</Button></div>}>
      <DialogFocus />
      <label className={fieldLabel}>Starts on<DateInput value={from} onChange={setFrom} aria-label="Starts on" /></label>
    </Modal>
  )
}
