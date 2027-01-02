import { useBackState } from '../../lib/backState'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { BackLink } from '../../components/ui/BackLink'
import { supabase } from '../../lib/supabaseClient'
import { PageHeader } from '../../components/ui/PageHeader'
import { Card, CardHeader } from '../../components/ui/Card'
import { Chip, type ChipVariant } from '../../components/ui/Chip'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { Loading } from '../../components/ui/Loading'
import { DateInput } from '../../components/ui/DateInput'
import { AdminOnlyTag, useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { DialogFocus } from '../../components/kinetic/DialogFocus'
import { AgentSoaInbox } from './AgentSoaInbox'
import { useAgentPortalOn } from '../../lib/klAgentPortal'
import { AgentDueNote } from '../../components/kinetic/AgentDueNote'
import { AgentNoteButtons } from '../../components/soa/AgentDebitNote'
import { AgentNoteCard } from '../../components/kinetic/AgentNoteCard'
import { field, fieldBox, fieldLabel } from '../../components/agents/AgreementEditor'
import { stopAtBadDate } from '../../lib/badDate'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { openSoaPdf, saveSoaExcel } from '../../lib/rksSoaFiles'
import { todayIst } from './klHomeData'
import { NotSwitchedOn } from './KlState'
import { klRpc } from './klRelease'
import { CopyButtons } from '../soa/RksSoaPage'
import { useFeature } from '../../lib/features'
import { loadAgents, loadAgentsOverview, loadAgreements, loadOurCopy, loadSettlements, loadSoaSheet, type AgentLite, type SettlementRow } from './klAgency'
import { STATUS_WORD, amt, boxText, dmy, missingRates, monthName, ourSoaFiles, owes, rowsOf, soaFiles, sums, type KlSoaLine, type KlSoaRow, type KlSoaSheet, type SoaStatus } from './klSoa'

/**
 * K17 agent SOA (Kinetic). Admins only. One statement per agent and month of booking date, worked out from the agreement (SQL 3541): freight and local charges
 * the agent collected, his share, the port's and ours, with a summary sheet and a detailed sheet like the RKS SOA. What is not settled is carried into the next
 * month, and a statement closes only when its balance is settled. Red lines (no agreement, no rate) are never counted at zero.
 */
const CHIP: Record<SoaStatus, ChipVariant> = { draft: 'booked', sent: 'transit', finalised: 'customs', settled: 'delivered' }
const th = 'px-3 py-2.5 text-left text-fs-caption font-semibold text-text-2'
const td = 'px-3 py-2.5 align-top text-fs-body text-text'
const num = 'whitespace-nowrap text-right tabular-nums'
const tap = 'max-md:min-h-[40px]'
const link = `text-fs-body font-semibold text-link hover:underline ${tap}`
const lastMonth = () => { const [y, m] = todayIst().split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}` }
const figure = (v: number | null | undefined) => (v ? amt(v) : v === 0 ? '–' : '')

function AdminsOnly({ title }: { title: string }) { return <div className="space-y-4"><PageHeader title={title} /><Card><p className="px-5 py-6 text-fs-body text-text-2">The agent SOA is for Admins only.</p></Card></div> }

/* ── the list ───────────────────────────────────────────────────────────────────────────────────────────────────────────── */
export function SettlementListPage() {
  const admin = useIsAdminView(), portal = useAgentPortalOn()
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const [rows, setRows] = useState<SettlementRow[] | null>(null)
  const [missing, setMissing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [agents, setAgents] = useState<AgentLite[]>([])
  const [withAgr, setWithAgr] = useState<Set<string>>(new Set())
  const [start, setStart] = useState(false)
  const [show, setShow] = useBackState<'open' | 'settled' | 'all'>('settlement-page.show', 'open')

  useEffect(() => {
    if (!admin) return
    let live = true
    void Promise.all([loadSettlements(), loadAgents()]).then(async ([r, a]) => {
      if (!live) return
      setMissing(r.missing); setError(r.error); setRows(r.rows); setAgents(a)
      const g = await loadAgreements(a); if (live) setWithAgr(new Set(g.rows.map((x) => x.agentId)))
    })
    return () => { live = false }
  }, [admin])
  if (!admin) return <AdminsOnly title="Agent SOA" />
  const list = (rows ?? []).filter((r) => show === 'all' || (r.status === 'settled') === (show === 'settled'))
  const listExcel = (l: SettlementRow[]) => saveSoaExcel(`Agent SOA list ${dmy(todayIst())}`, 'Agent SOA', [`${{ open: 'Not settled', settled: 'Settled', all: 'All statements' }[show]} · NVOCC agents`], [{ name: 'Agent SOA', cols: [
    { label: 'Statement', w: 18 }, { label: 'Agent', w: 30 }, { label: 'Month', w: 16 }, { label: 'Step', w: 16 }, { label: 'Bookings', num: true, w: 10 }, { label: 'Currency', w: 10 }, { label: 'Due to us', num: true, w: 13 }, { label: 'Due to agent', num: true, w: 13 }, { label: 'Net', num: true, w: 13 }, { label: 'Still open', num: true, w: 13 }],
  rows: l.map((r) => [r.ref, r.agentName, monthName(r.month), STATUS_WORD[r.status], r.bookings, r.currency, r.kineticDue, r.agentDue, r.net, r.status === 'draft' ? null : r.open]) }]).catch(() => setError('The file could not be made.'))
  const close = () => { setStart(false); if (params.get('start')) setParams({}, { replace: true }) }

  return (
    <div className="space-y-4" data-testid="kl-settlements">
      <BackLink to="/soa" className={`inline-block ${link}`}>← SOA and settlement</BackLink>
      <PageHeader title="Agent SOA" tag={<AdminOnlyTag />} subtitle="One statement per NVOCC agent and month of booking date, worked out from the agreement"
        actions={!missing && <><Button variant="secondary" className={tap} disabled={!list.length} why="There is nothing in the list" onClick={() => void listExcel(list)}>Excel</Button>
          <Button className={tap} onClick={() => setStart(true)}>Start a month</Button></>} />
      <AgentDueNote />
      {portal && rows && <AgentSoaInbox statements={rows} />}
      {missing ? <NotSwitchedOn what="Agent SOA" /> : (
        <Card>
          <div className="flex flex-wrap items-center gap-2 px-5 py-3" role="group" aria-label="Which statements">
            {(['open', 'settled', 'all'] as const).map((k) => <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)} className={`rounded-btn border px-3 py-1.5 text-fs-body font-medium ${tap} ${show === k ? 'border-accent bg-accent-tint text-text' : 'border-border text-text-2 hover:bg-surface-head'}`}>{{ open: 'Not settled', settled: 'Settled', all: 'All' }[k]}</button>)}
          </div>
          {error && <p className="px-5 pb-3 text-fs-body text-danger" role="alert">{error}</p>}
          {!rows ? <div className="border-t border-border p-5"><Loading /></div> : list.length === 0 ? <p className="border-t border-border px-5 py-10 text-center text-fs-body text-text-2">{rows.length ? 'Nothing here.' : 'No statements yet. Start a month for an agent.'}</p> : <>
            <div className="hidden overflow-x-auto border-t border-border md:block">
              <table className="w-full"><caption className="sr-only">Agent statements</caption>
                <thead><tr className="bg-surface-head"><th scope="col" className={th}>Agent</th><th scope="col" className={th}>Month</th><th scope="col" className={th}>Step</th><th scope="col" className={`${th} text-right`}>Bookings</th><th scope="col" className={`${th} text-right`}>Due to us</th><th scope="col" className={`${th} text-right`}>Due to agent</th><th scope="col" className={`${th} text-right`}>Net</th><th scope="col" className={`${th} text-right`}>Still open</th></tr></thead>
                <tbody>{list.map((r) => (
                  <tr key={r.id} className="border-t border-border hover:bg-surface-head">
                    <th scope="row" className={`${td} text-left font-normal`}><Link className="font-semibold text-link hover:underline" to={`/soa/nvocc/${r.id}`}>{r.agentName}</Link><span className="block text-fs-caption text-text-2">{r.ref}</span></th>
                    <td className={td}>{monthName(r.month)}</td><td className={td}><Step r={r} /></td><td className={`${td} ${num}`}>{r.bookings}</td>
                    <td className={`${td} ${num}`}>{amt(r.kineticDue)}</td><td className={`${td} ${num}`}>{amt(r.agentDue)}</td><td className={`${td} ${num}`}>{r.currency} {amt(r.net)}</td>
                    <td className={`${td} ${num} font-semibold`}>{r.status === 'draft' ? '' : r.open === 0 ? 'None' : <>{r.currency} {amt(Math.abs(r.open))}<span className="block text-fs-caption font-normal text-text-2">{r.open > 0 ? 'agent owes us' : 'we owe agent'}</span></>}</td>
                  </tr>))}</tbody></table>
            </div>
            <ul className="divide-y divide-border border-t border-border md:hidden">{list.map((r) => (
              <li key={r.id}><Link to={`/soa/nvocc/${r.id}`} className="block space-y-1 px-4 py-3">
                <span className="flex items-start justify-between gap-2"><span className="text-fs-body font-semibold text-text">{r.agentName}</span><Step r={r} /></span>
                <span className="flex justify-between gap-2 text-fs-body text-text-2"><span>{monthName(r.month)}, {r.bookings} booking{r.bookings === 1 ? '' : 's'}</span><span className="tabular-nums">{r.currency} {amt(r.net)}</span></span>
                {r.status !== 'draft' && r.open !== 0 && <span className="block text-fs-body font-semibold text-text">{r.open > 0 ? 'Agent owes us' : 'We owe the agent'} {r.currency} {amt(Math.abs(r.open))}</span>}
              </Link></li>))}</ul>
          </>}
        </Card>
      )}
      {(start || !!params.get('start')) && <StartModal key={`${params.get('start')}${params.get('month')}`} agents={agents} first={withAgr} agent={params.get('start') ?? ''} month={params.get('month') ?? lastMonth()} onClose={close} onDone={(id) => nav(`/soa/nvocc/${id}`)} />}
    </div>
  )
}
function Step({ r }: { r: SettlementRow }) {
  return <span className="inline-flex flex-wrap items-center gap-1.5"><Chip variant={CHIP[r.status]}>{STATUS_WORD[r.status]}</Chip>
    {r.flagged > 0 && r.status === 'draft' && <span className="text-fs-caption font-semibold text-danger">{r.flagged} to price</span>}{r.disputed > 0 && <span className="text-fs-caption font-semibold text-danger">{r.disputed} disputed</span>}</span>
}

function StartModal({ agents, first, agent: given, month: gm, onClose, onDone }: { agents: AgentLite[]; first: Set<string>; agent: string; month: string; onClose: () => void; onDone: (id: string) => void }) {
  const [agent, setAgent] = useState(given)
  const [month, setMonth] = useState(gm)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const go = async () => {
    if (!agent) { setErr('Choose the agent.'); return }
    if (!month) { setErr('Choose the month.'); return }
    if (month > todayIst().slice(0, 7)) { setErr('That month has not started yet.'); return }
    setBusy(true); setErr(null)
    const o = await klRpc('kl_settlement_open', { p_agent: agent, p_month: `${month}-01` })
    setBusy(false)
    if (o.error || !o.data) { setErr(o.error ?? 'The agent SOA is not switched on yet.'); return }
    onDone(o.data as string)
  }
  const yes = agents.filter((a) => first.has(a.id)), no = agents.filter((a) => !first.has(a.id))
  return (
    <Modal open onClose={onClose} title="Start a month" subtitle="Opens the agent's statement for the month, or the one that is there already."
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" className={tap} onClick={onClose}>Cancel</Button><Button className={tap} disabled={busy} onClick={() => void go()}>{busy ? 'Working it out…' : 'Open'}</Button></div>}>
      <DialogFocus />
      <div className="space-y-3">
        <label className={fieldLabel}>Agent
          <select className={field} value={agent} onChange={(e) => setAgent(e.target.value)}><option value="">Choose an agent</option>
            {yes.length > 0 && <optgroup label="With an agreement">{yes.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>}
            <optgroup label="No agreement yet">{no.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup></select></label>
        <label className={fieldLabel}>Month of the booking dates<input type="month" max={todayIst().slice(0, 7)} className={field} value={month} onChange={(e) => setMonth(e.target.value)} /></label>
        {err && <p className="text-fs-body text-danger" role="alert">{err}</p>}
      </div>
    </Modal>
  )
}

/* ── one statement ──────────────────────────────────────────────────────────────────────────────────────────────────────── */
type Ask = { kind: 'price' | 'accept' | 'reply' | 'answer'; line: KlSoaLine } | { kind: 'add' | 'pay' | 'finalise' | 'send' | 'takeback' } | { kind: 'undo'; group: string } | null

export function SettlementDetailPage() {
  const admin = useIsAdminView()
  const { id = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const detail = params.get('sheet') === 'detailed'
  const [s, setS] = useState<KlSoaSheet | null>(null)
  const [state, setState] = useState<'loading' | 'missing' | 'ready'>('loading')
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [ask, setAsk] = useState<Ask>(null)
  const [busy, setBusy] = useState(false)
  const ourOn = useFeature('nv_profit')
  const portal = useAgentPortalOn()
  const [logins, setLogins] = useState<number | null>(null) // portal logins of this agent; -1 = could not be read

  const load = useCallback(async () => {
    const r = await loadSoaSheet(id)
    if (r.missing) { setState('missing'); return null }
    if (r.error) setErr(r.error); else { setErr(''); setS(r.s) }
    setState('ready'); return r.s
  }, [id])
  // a draft is worked out again every time it is opened, so it always follows the bookings and the agreement
  useEffect(() => {
    if (!admin) return
    let live = true
    void load().then(async (x) => { if (!live || x?.status !== 'draft') return; const b = await klRpc('kl_settlement_build', { p_settlement: id }); if (!live) return; if (b.error) setMsg({ ok: false, text: b.error }); await load() })
    return () => { live = false }
  }, [admin, load, id])

  const rows = useMemo(() => (s ? rowsOf(s) : []), [s])
  if (!admin) return <AdminsOnly title="Agent SOA" />
  if (state === 'missing') return <NotSwitchedOn what="Agent SOA" />
  if (state === 'loading') return <Loading />
  if (!s) return <Card className="px-5 py-8 text-center text-fs-body text-text-2">{err || 'This statement was not found.'} <Link to="/soa/nvocc" className={link}>Back to the list</Link></Card>

  const t = sums(s.lines), b = s.balance, draft = s.status === 'draft', live = s.lines.filter((l) => !l.removed)
  const red = live.filter((l) => l.red).length, disputed = live.filter((l) => l.says === 'disputed'), pending = live.filter((l) => l.says === 'pending').length, rates = missingRates(s.lines)
  const title = monthName(s.month), agent = s.agent.name

  const act = async (fn: string, args: Record<string, unknown>, done: string, rebuild = false) => {
    setBusy(true); setMsg(null)
    const r = await klRpc(fn, args)
    if (!r.error && rebuild) await klRpc('kl_settlement_build', { p_settlement: s.id })
    setBusy(false)
    if (r.error) { // the bookings may have changed since it was opened: show the figures as they are now
      if (fn === 'kl_settlement_send') { await klRpc('kl_settlement_build', { p_settlement: s.id }); await load() }
      setMsg({ ok: false, text: r.error }); return r.error
    }
    setMsg({ ok: true, text: done }); await load(); return null
  }
  const file = async (kind: 'excel' | 'pdf', our = false) => {
    const name = `Agent SOA ${agent} ${title}${our ? ' - OUR COPY' : ''}`
    try {
      let sheets = soaFiles(s)
      if (our) { const o = await loadOurCopy(s.id); if (!o) { setMsg({ ok: false, text: 'Our copy could not be read.' }); return } sheets = ourSoaFiles(s, o) }
      const warn = our ? ['Our copy: not for the agent. It shows slot cost and margin.'] : []
      if (kind === 'excel') await saveSoaExcel(name, `Statement of account · ${agent}`, [`${title} · by booking date · ${s.currency}${draft ? ' · DRAFT' : ''}`, ...warn, ...Object.entries(s.fx).map(([c, v]) => `1 ${s.currency} = ${v} ${c}`)], sheets)
      else await openSoaPdf(name, { title: 'STATEMENT OF ACCOUNT', sub: warn[0] ?? `${agent} · ${title}`, refs: [['Statement', s.ref], ['Month', title], ['Status', STATUS_WORD[s.status]], ...rateRefs(s)], sheets, draft, foot: `Statement of account · ${title}`, currency: s.currency })
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'The file could not be made.' }) }
  }
  const onPortal = portal && (logins ?? 0) > 0
  const answered = live.some((l) => l.says !== 'pending' || !!l.dispute_at) // then it cannot be taken back (SQL 4078)
  const main = draft ? <Button className={tap} disabled={busy || red > 0 || !live.length} why={red ? 'Price the red lines first' : 'There are no lines yet'} onClick={() => { setLogins(null); setAsk({ kind: 'send' }); void loadAgentsOverview().then((o) => setLogins(o.missing ? -1 : o.rows.get(s.agent.id)?.portalUsers ?? 0), () => setLogins(-1)) }}>Send to agent</Button>
    : s.status === 'sent' ? <Button className={tap} disabled={busy || disputed.length > 0} why="Settle the disputed lines first" onClick={() => setAsk({ kind: 'finalise' })}>Finalise</Button>
    : s.status === 'finalised' ? <Button className={tap} disabled={busy} onClick={() => setAsk({ kind: 'pay' })}>Record a payment</Button> : null

  return (
    <div className="space-y-5" data-testid="kl-settlement">
      <BackLink to="/soa/nvocc" className={`inline-block ${link}`}>← All agent SOAs</BackLink>
      <PageHeader title={`SOA · ${agent} · ${title}`} tag={<><AdminOnlyTag /><Chip variant={disputed.length && s.status === 'sent' ? 'hold' : CHIP[s.status]}>{disputed.length && s.status === 'sent' ? 'Disputed' : STATUS_WORD[s.status]}</Chip></>}
        subtitle={<>{s.ref} · by booking date · {s.currency}{s.agreements.length ? ` · agreement ${s.agreements.map((a) => `${a.ref} (${a.port})`).join(', ')}` : ''}{s.sent_at ? ` · sent ${fmtDate(s.sent_at)}` : ''}</>}
        actions={<>{ourOn && <CopyButtons label="Our copy" title="With slot cost and margin. Not for the agent." onPick={(k) => file(k, true)} />}<CopyButtons label="Agent's copy" title="Without slot cost or margin" onPick={(k) => file(k)} />{s.status === 'sent' && <Button variant="secondary" className={tap} disabled={busy || answered} why={answered ? 'The agent has answered a line already' : undefined} onClick={() => setAsk({ kind: 'takeback' })}>Take back</Button>}{main}</>} />
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`rounded-card border bg-surface px-4 py-2.5 text-fs-body ${msg.ok ? 'border-border text-text' : 'border-border text-danger'}`}>{msg.text}</p>}
      {draft && s.taken_back && <p className="text-fs-body text-text-2">Taken back {fmtDate(s.taken_back.at)}{s.taken_back.by ? ` by ${s.taken_back.by}` : ''}: {s.taken_back.reason}</p>}
      <AgentDueNote agentId={s.agent.id} except={s.id} tick={busy ? 0 : s.lines.length + b.left} />

      {draft && rates.map((c) => <FxAsk key={c} cur={c} to={s.currency} busy={busy} onSave={(v) => act('kl_settlement_set_fx', { p_settlement: s.id, p_currency: c, p_rate: v }, `1 ${s.currency} = ${v} ${c}. The lines are worked out again.`)} />)}
      {draft && red > 0 && <Note>{red} line{red === 1 ? ' is' : 's are'} not counted yet, shown in red on the detailed sheet. {rates.length ? 'Type the rate above, or price' : 'Price'} or take {red === 1 ? 'it' : 'them'} off before sending.</Note>}
      {s.no_agent.length > 0 && (
        <Note><p className="font-semibold">{s.no_agent.length} booking{s.no_agent.length === 1 ? '' : 's'} of {title} at this agent’s port {s.no_agent.length === 1 ? 'has' : 'have'} no agent, so {s.no_agent.length === 1 ? 'it is' : 'they are'} on nobody’s SOA.</p>
          <ul className="mt-1.5 space-y-1">{s.no_agent.map((x) => <li key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-1"><span><Link className="font-semibold underline" to={`/nvocc/${x.ref}`}>{x.ref}</Link>, {x.side.toLowerCase()}, {dmy(x.date)}, {x.end} {x.port}</span>
            <Button size="sm" variant="secondary" className={tap} disabled={busy} onClick={() => void act('kl_booking_agent_set', { p_booking: x.id, p_agent: s.agent.id, p_end: x.end }, `${agent} is the ${x.end} agent of ${x.ref} now.`, true)}>It is {agent}’s</Button></li>)}</ul></Note>
      )}

      {s.elsewhere.length > 0 && <Note><p className="font-semibold">Not on this statement, because it is on another one already:</p><ul className="mt-1 space-y-0.5">{s.elsewhere.map((x) => <li key={x.id + x.on_id}><Link className="font-semibold underline" to={`/nvocc/${x.ref}`}>{x.ref}</Link> is on <Link className="font-semibold underline" to={`/soa/nvocc/${x.on_id}`}>{x.on}</Link></li>)}</ul><p className="mt-1">Its agent or date was changed later. If the amounts belong here, type a line here and a correction for the other agent or month.</p></Note>}

      <Card>
        <CardHeader title={detail ? 'Detailed sheet' : 'Summary sheet'} action={<button type="button" className={link} onClick={() => setParams((p) => { const n = new URLSearchParams(p); if (detail) n.delete('sheet'); else n.set('sheet', 'detailed'); return n }, { replace: true })}>{detail ? 'Show the summary' : 'Show every charge'}</button>} />
        {rows.length === 0 ? <p className="border-t border-border px-5 py-10 text-center text-fs-body text-text-2">Nothing with {agent} in {title}. {draft ? 'Set the agent on the bookings, or type a line.' : ''}</p>
          : detail ? <Detailed s={s} rows={rows} busy={busy} onAsk={setAsk} onNote={(ok, text) => { setMsg({ ok, text }); if (ok) void load() }} onOff={(l) => act('kl_settlement_set_line', { p_line: l.id, p_collected: l.collected, p_kinetic: l.ours, p_agent: l.agent_due, p_removed: !l.removed }, l.removed ? 'Line put back.' : 'Line taken off.')} /> : <Summary rows={rows} t={t} />}
        {draft && <div className="border-t border-border px-5 py-3"><Button size="sm" variant="secondary" className={tap} onClick={() => setAsk({ kind: 'add' })}>+ Type a line (detention, correction, other)</Button></div>}
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title={`Balance with ${agent}`} />
          <dl className="text-fs-body">
            <Line k="Due to us" v={amt(t.ours)} /><Line k="Less due to the agent" v={`− ${amt(t.agentDue)}`} /><Line k={`Net for ${title}`} v={amt(b.net)} bold />
            {b.brought.map((x) => <Line key={x.id} k={<>Not settled from <Link className="text-link underline" to={`/soa/nvocc/${x.id}`}>{monthName(x.month)}</Link></>} v={amt(Number(x.amount))} />)}
            {b.payments.map((p) => (
              <div key={p.group} className="border-t border-border px-5 py-2.5"><div className="flex justify-between gap-3"><dt className="text-text-2">{p.amount > 0 ? 'Paid by the agent' : p.amount < 0 ? 'Paid to the agent' : 'Set off'} on {dmy(p.on)}{p.ref ? `, ${p.ref}` : ''}{p.by ? `, typed by ${p.by}` : ''}{Math.abs(p.total) !== Math.abs(p.amount) ? `, part of ${amt(Math.abs(p.total))}` : ''}</dt><dd className="whitespace-nowrap tabular-nums text-text">{p.amount > 0 ? '− ' : ''}{amt(Math.abs(p.amount))}</dd></div>
                <p className="mt-0.5 flex flex-wrap items-center justify-between gap-2 text-fs-caption text-text-2"><span>Settles {p.settles.map((x) => `${monthName(x.month)} ${amt(Math.abs(x.amount))}`).join(', ')}{p.typed_on !== s.ref ? ` (typed on ${p.typed_on})` : ''}</span><button type="button" className={`font-semibold text-link hover:underline ${tap}`} onClick={() => setAsk({ kind: 'undo', group: p.group })}>Take off</button></p></div>))}
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-border px-5 py-4"><dt className="font-semibold text-text">{owes(b.left, agent)}</dt><dd className="text-[24px] font-bold tabular-nums text-text" data-testid="soa-left">{s.currency} {amt(Math.abs(b.left))}</dd></div>
          </dl>
          <p className="border-t border-border px-5 py-3 text-fs-caption text-text-2">{draft ? 'After sending and finalising, what is not paid goes into the next month by itself.' : s.status === 'settled' ? `Settled${s.settled_at ? ` on ${fmtDate(s.settled_at)}` : ''}.` : 'It closes when the balance is settled. What is left goes into the next month by itself.'}</p>
        </Card>
        <div className="space-y-5">
          {!draft && <Card>
            <CardHeader title={disputed.length ? 'Disputed by the agent' : 'Answers of the agent'} />
            <div className="space-y-4 border-t border-border px-5 py-4 text-fs-body">
              {!disputed.length && <p className="text-text-2">{pending && s.status === 'sent' ? `${pending} line${pending === 1 ? '' : 's'} not answered yet. He answers on the portal if he has a login. You can also record the answer on the detailed sheet.` : 'No open dispute.'}</p>}
              {disputed.map((l) => <div key={l.id} className="space-y-1.5"><p className="text-text-2">{s.bookings.find((x) => x.id === l.booking_id)?.ref ?? 'Other'} · {l.what}{l.dispute_at ? ` · ${fmtDateTime(l.dispute_at)}` : ''}</p><p className="text-text">“{l.dispute}”</p>{l.reply && <p className="text-text"><b className="font-semibold">Our reply:</b> {l.reply}</p>}
                <div className="flex flex-wrap gap-2">{!l.note_id && <Button size="sm" variant="secondary" className={tap} onClick={() => setAsk({ kind: 'accept', line: l })}>Correct the line</Button>}<Button size="sm" variant="secondary" className={tap} onClick={() => setAsk({ kind: 'reply', line: l })}>Reply</Button></div></div>)}
            </div></Card>}
          <AgentNoteCard settlementId={s.id} month={title} currency={s.currency} agentId={s.agent.id} final={s.status === 'finalised' || s.status === 'settled'} tick={`${s.status} ${t.ours} ${t.agentDue}`}
            made={s.lines.filter((l) => l.note_id && !l.removed).map((l) => ({ id: l.note_id!, what: l.what, amount: Number(l.ours) }))} canCancel={draft || s.status === 'sent'} canEdit={draft} onNote={(ok, text) => { setMsg({ ok, text }); if (ok) void load() }} />
        </div>
      </div>

      {ask && 'line' in ask && (ask.kind === 'price' || ask.kind === 'accept') && <AmountsModal title={ask.kind === 'accept' ? 'Correct the disputed line' : ask.line.red ? 'Price the line' : 'Change the line'} line={ask.line} currency={s.currency} note={ask.kind === 'accept'} onClose={() => setAsk(null)}
        onDone={async (c, o, a, n) => { const e = ask.kind === 'accept' ? await act('kl_settlement_accept_dispute', { p_line: ask.line.id, p_collected: c, p_kinetic: o, p_agent: a, p_note: n }, 'Corrected. It is back with the agent.') : await act('kl_settlement_set_line', { p_line: ask.line.id, p_collected: c, p_kinetic: o, p_agent: a, p_removed: false }, 'Line saved.'); if (!e) setAsk(null); return e }} />}
      {ask?.kind === 'reply' && <TextModal title="Reply to the agent" label="Your reply" ok="Send the reply" onClose={() => setAsk(null)} onDone={async (v) => { const e = await act('kl_settlement_reply', { p_line: ask.line.id, p_reply: v }, 'Reply saved. The line stays disputed until the agent agrees.'); if (!e) setAsk(null); return e }} />}
      {ask?.kind === 'answer' && <AnswerModal line={ask.line} onClose={() => setAsk(null)} onDone={async (yes, note) => { const e = await act('kl_settlement_agent_answer', { p_line: ask.line.id, p_agreed: yes, p_note: note }, yes ? 'Marked agreed.' : 'Marked disputed.'); if (!e) setAsk(null); return e }} />}
      {ask?.kind === 'add' && <AddLineModal currency={s.currency} onClose={() => setAsk(null)} onDone={async (v) => { const e = await act('kl_settlement_add_line', { p_settlement: s.id, ...v }, 'Line added.'); if (!e) setAsk(null); return e }} />}
      {ask?.kind === 'send' && <Modal open onClose={() => setAsk(null)} title={`Send ${title} to ${agent}?`} footer={<div className="flex justify-end gap-2"><Button variant="ghost" className={tap} onClick={() => setAsk(null)}>Cancel</Button><Button className={tap} disabled={busy || logins === null} onClick={async () => { setAsk(null); await act('kl_settlement_send', { p_settlement: s.id }, onPortal ? `Sent. ${agent} sees it on the portal and agrees or disputes each line.` : `Marked as sent. ${agent} does not see it on the portal: send him the Agent's copy yourself and record his answers on the detailed sheet.`) }}>Send to agent</Button></div>}>
        <DialogFocus /><div className="space-y-3 text-fs-body text-text" data-testid="soa-send-ask">
          <p><b className="font-semibold">{owes(b.left, agent)}: {s.currency} {amt(Math.abs(b.left))}</b>, {rows.filter((r) => r.booking).length} booking{rows.filter((r) => r.booking).length === 1 ? '' : 's'}, {live.length} line{live.length === 1 ? '' : 's'}.</p>
          {s.no_agent.length > 0 && <Note>{s.no_agent.length} booking{s.no_agent.length === 1 ? '' : 's'} at this port {s.no_agent.length === 1 ? 'has' : 'have'} no agent and {s.no_agent.length === 1 ? 'is' : 'are'} left out: {s.no_agent.slice(0, 8).map((x) => x.ref).join(', ')}{s.no_agent.length > 8 ? ` and ${s.no_agent.length - 8} more` : ''}.</Note>}
          {logins === null ? <p className="text-text-2" role="status">Checking the agent's portal login…</p> : !onPortal && <Note>{logins < 0 ? 'His portal login could not be checked.' : !portal ? 'The agent portal is switched off, so he does not see it there.' : 'This agent has no portal login, so he does not see it there.'} Send him the Agent's copy (PDF or Excel) yourself.</Note>}
          <p className="text-text-2">It cannot be taken back after this. The lines can still be corrected until you finalise.</p></div></Modal>}
      {ask?.kind === 'finalise' && <Modal open onClose={() => setAsk(null)} title={`Finalise ${title}?`} footer={<div className="flex justify-end gap-2"><Button variant="ghost" className={tap} onClick={() => setAsk(null)}>Cancel</Button><Button className={tap} disabled={busy} onClick={async () => { setAsk(null); await act('kl_settlement_finalise', { p_settlement: s.id }, 'Finalised.') }}>Finalise</Button></div>}>
        <DialogFocus /><p className="text-fs-body text-text">The lines are fixed after this. A correction goes into the next month.{pending > 0 ? ` ${pending} line${pending === 1 ? ' has' : 's have'} no answer from the agent yet.` : ''}</p></Modal>}
      {ask?.kind === 'pay' && <PayModal currency={s.currency} left={b.left} agent={agent} onClose={() => setAsk(null)} onDone={async (v, on, ref) => { const e = await act('kl_settlement_record_payment', { p_settlement: s.id, p_amount: v, p_on: on, p_ref: ref }, 'Payment recorded.'); if (!e) setAsk(null); return e }} />}
      {ask?.kind === 'takeback' && <TextModal title={`Take back ${title} from ${agent}?`} subtitle="It becomes a draft again, so you can correct and send it. Tell the agent not to use the copy they have." label="Reason" ok="Take back" onClose={() => setAsk(null)} onDone={async (v) => { if (v.trim().length < 5) return 'Say why in a few words.'; const e = await act('kl_settlement_take_back', { p_settlement: s.id, p_reason: v.trim() }, 'Taken back. It is a draft again.'); if (!e) setAsk(null); return e }} />}
      {ask?.kind === 'undo' && <TextModal title="Take this payment off?" label="Reason" ok="Take it off" onClose={() => setAsk(null)} onDone={async (v) => { const e = await act('kl_settlement_payment_undo', { p_group: ask.group, p_reason: v }, 'The payment is taken off and the balance is open again.'); if (!e) setAsk(null); return e }} />}
    </div>
  )
}
/** The exchange rates of the statement, for the head of the PDF: the agent can check the converted amounts. */
const rateRefs = (s: KlSoaSheet): [string, string][] => Object.entries(s.fx).map(([c, v]) => [`1 ${s.currency}`, `${v} ${c}`])
const Note = ({ children }: { children: ReactNode }) => <div className="rounded-card border border-border bg-chip-customs-bg px-4 py-3 text-fs-body text-chip-customs-fg">{children}</div>
const Line = ({ k, v, bold }: { k: ReactNode; v: string; bold?: boolean }) => <div className={`flex justify-between gap-3 border-t border-border px-5 py-2.5 ${bold ? 'font-semibold' : ''}`}><dt className={bold ? 'text-text' : 'text-text-2'}>{k}</dt><dd className="whitespace-nowrap tabular-nums text-text">{v}</dd></div>

function FxAsk({ cur, to, busy, onSave }: { cur: string; to: string; busy: boolean; onSave: (v: number) => Promise<unknown> }) {
  const [v, setV] = useState('')
  const n = Number(v)
  return <Note><form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (n > 0) void onSave(n) }}><label className="flex flex-wrap items-center gap-2 font-semibold">Some charges are in {cur}. 1 {to} =<input aria-label={`How many ${cur} make 1 ${to}`} className={`${fieldBox} w-28 text-right`} inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} />{cur}</label><Button size="sm" type="submit" className={tap} disabled={busy || !(n > 0)}>Work it out</Button></form></Note>
}

/* ── the two sheets ─────────────────────────────────────────────────────────────────────────────────────────────────────── */
const Ref = ({ r }: { r: KlSoaRow }) => (r.booking ? <Link className="font-semibold text-link hover:underline" to={`/nvocc/${r.booking.ref}`}>{r.booking.ref}</Link> : <span className="font-semibold">Other lines</span>)
const Route = ({ r }: { r: KlSoaRow }) => (r.booking ? <>{r.booking.pol} → {r.booking.pod}</> : null)
const ToPrice = ({ n }: { n: number }) => (n ? <span className="block text-fs-caption font-semibold text-danger">{n} to price</span> : null)

function Summary({ rows, t }: { rows: KlSoaRow[]; t: ReturnType<typeof sums> }) {
  const heads: [string, boolean][] = [['Booking', false], ['Route', false], ['Containers', false], ['Freight', false], ['Freight collected', true], ['Locals collected', true], ['Agent share', true], ['Port share', true], ['Our share', true], ['Due to agent', true], ['Net', true]]
  const cells = (r: KlSoaRow | ReturnType<typeof sums>) => [r.freight, r.locals, r.agentShare, r.portShare, r.ours, r.agentDue]
  return <>
    <div className="hidden overflow-x-auto border-t border-border md:block"><table className="w-full"><caption className="sr-only">Summary sheet, one row per booking</caption>
      <thead><tr className="bg-surface-head">{heads.map(([h, r]) => <th key={h} scope="col" className={`${th} ${r ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.key} className="border-t border-border"><th scope="row" className={`${td} text-left font-normal`}><Ref r={r} />{r.booking && <span className="block text-fs-caption text-text-2">{dmy(r.booking.date)} · {r.booking.side}</span>}<ToPrice n={r.red} /></th>
          <td className={td}><Route r={r} /></td><td className={`${td} whitespace-nowrap`}>{boxText(r.booking)}</td><td className={td}>{r.booking?.terms ?? (r.booking ? 'Not set' : '')}</td>
          {cells(r).map((v, i) => <td key={i} className={`${td} ${num} ${i === 4 ? 'font-semibold' : ''}`}>{figure(v)}</td>)}<td className={`${td} ${num} font-semibold`}>{amt(r.net)}</td></tr>))}</tbody>
      <tfoot><tr className="border-t-2 border-border font-semibold"><th scope="row" colSpan={4} className={`${td} text-left`}>Total</th>{cells(t).map((v, i) => <td key={i} className={`${td} ${num}`}>{amt(v)}</td>)}<td className={`${td} ${num}`}>{amt(t.net)}</td></tr></tfoot></table></div>
    <ul className="divide-y divide-border border-t border-border md:hidden">{rows.map((r) => (
      <li key={r.key} className="space-y-1 px-4 py-3 text-fs-body text-text"><p className="flex justify-between gap-2"><Ref r={r} /><b className="font-semibold tabular-nums">{amt(r.net)}</b></p>
        {r.booking && <p className="text-text-2">{dmy(r.booking.date)} · {r.booking.side} · {boxText(r.booking)} · {r.booking.terms ?? 'terms not set'}<br /><Route r={r} /></p>}
        <p className="text-text-2">Collected {amt(r.collected)} · ours {amt(r.ours)} · agent {amt(r.agentShare)} · port {amt(r.portShare)}{r.agentDue ? ` · due to agent ${amt(r.agentDue)}` : ''}</p><ToPrice n={r.red} /></li>))}
      <li className="flex justify-between px-4 py-3 text-fs-body font-semibold text-text"><span>Net</span><span className="tabular-nums">{amt(t.net)}</span></li></ul>
  </>
}

function Detailed({ s, rows, busy, onAsk, onOff, onNote }: { onNote: (ok: boolean, text: string) => void; s: KlSoaSheet; rows: KlSoaRow[]; busy: boolean; onAsk: (a: Ask) => void; onOff: (l: KlSoaLine) => void }) {
  const draft = s.status === 'draft', act = `${link} px-1 py-0.5`
  const says = (l: KlSoaLine) => (l.removed ? <span className="text-fs-caption text-text-2">Taken off</span> : draft || (l.says === 'pending' && s.status !== 'sent') ? null : <Chip variant={l.says === 'agreed' ? 'delivered' : l.says === 'disputed' ? 'hold' : 'booked'}>{l.says === 'agreed' ? 'Agreed' : l.says === 'disputed' ? 'Disputed' : 'No answer yet'}</Chip>)
  const about = (l: KlSoaLine, r: KlSoaRow) => `${l.charge ?? l.what} of ${r.booking?.ref ?? 'other lines'}`
  // a line that is a debit note changes only with the debit note (SQL 4043)
  const noteBtn = (l: KlSoaLine) => <AgentNoteButtons id={l.note_id!} canCancel={!l.removed && (draft || s.status === 'sent')} canEdit={!l.removed && draft} onChanged={(said) => onNote(true, said)} onError={(t) => onNote(false, t)} />
  const buttons = (l: KlSoaLine, r: KlSoaRow) => l.note_id && draft ? noteBtn(l) : <>{l.note_id && noteBtn(l)}{typed(l, r)}</>
  const typed = (l: KlSoaLine, r: KlSoaRow) => draft ? <>{!l.removed && <button type="button" className={act} onClick={() => onAsk({ kind: 'price', line: l })}>{l.red ? 'Price' : 'Change'}<span className="sr-only"> {about(l, r)}</span></button>}<button type="button" className={act} disabled={busy} onClick={() => onOff(l)}>{l.removed ? 'Put back' : 'Take off'}<span className="sr-only"> {about(l, r)}</span></button></>
    : s.status === 'sent' && !l.removed && l.says !== 'agreed' ? <button type="button" className={act} onClick={() => onAsk({ kind: 'answer', line: l })}>Record the answer<span className="sr-only"> for {about(l, r)}</span></button> : null
  const what = (l: KlSoaLine) => <span className={l.removed ? 'text-text-2 line-through' : l.red ? 'font-medium text-danger' : ''}>{l.what}{l.red && !l.removed && <span className="block text-fs-caption font-semibold">{l.needs_rate ? `Needs the ${l.needs_rate} rate` : 'Not counted: price it or take it off'}</span>}</span>
  return <>
    <div className="hidden overflow-x-auto border-t border-border md:block"><table className="w-full"><caption className="sr-only">Detailed sheet, every charge</caption>
      <thead><tr className="bg-surface-head">{['For', 'Agent collected', 'Agent share', 'Port share', 'Our share', 'Due to agent', ''].map((h, i) => <th key={i} scope="col" className={`${th} ${i > 0 && i < 6 ? 'text-right' : ''}`}>{h || <span className="sr-only">Answer and actions</span>}</th>)}</tr></thead>
      {rows.map((r) => <tbody key={r.key}><tr className="border-t border-border bg-surface-head"><th scope="rowgroup" colSpan={7} className={`${td} text-left font-normal`}><Ref r={r} />{r.booking && <span className="ml-2 text-text-2">{dmy(r.booking.date)} · {r.booking.side} · <Route r={r} /> · {boxText(r.booking)} · {r.booking.terms ?? 'freight terms not set'}</span>}</th></tr>
        {r.lines.map((l) => <tr key={l.id} className="border-t border-border"><td className={`${td} pl-6`}>{what(l)}{l.edited && !l.removed && <span className="block text-fs-caption text-text-2">typed by an Admin</span>}</td>{[l.collected, l.agent_share, l.port_share, l.ours, l.agent_due].map((v, i) => <td key={i} className={`${td} ${num} ${l.removed ? 'text-text-2 line-through' : ''}`}>{figure(v)}</td>)}<td className={`${td} whitespace-nowrap text-right`}><span className="inline-flex items-center gap-2">{says(l)}{buttons(l, r)}</span></td></tr>)}</tbody>)}</table></div>
    <div className="divide-y divide-border border-t border-border md:hidden">{rows.map((r) => <section key={r.key} className="px-4 py-3 text-fs-body text-text"><h4><Ref r={r} /></h4>{r.booking && <p className="text-text-2">{dmy(r.booking.date)} · {r.booking.side} · {boxText(r.booking)}</p>}
      <ul className="mt-1 space-y-2">{r.lines.map((l) => <li key={l.id} className="rounded-card border border-border px-3 py-2">{what(l)}<p className="text-text-2">{l.collected != null ? `Collected ${amt(l.collected)} · ours ${amt(l.ours)} · agent ${amt(l.agent_share)} · port ${amt(l.port_share)}` : l.agent_due != null ? `Due to agent ${amt(l.agent_due)}` : l.ours != null ? `Due to us ${amt(l.ours)}` : ''}</p><p className="flex flex-wrap items-center gap-3">{says(l)}{buttons(l, r)}</p></li>)}</ul></section>)}</div>
  </>
}

/* ── windows ────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
type Done = Promise<string | null>
/** Runs one answer of a window at a time: a second click or Enter while the first is being saved does nothing (a payment was recorded twice, 26 Dec). */
type Run = { busy: boolean; run: (f: () => Done | string | null) => Promise<void> }
const WindowRun = createContext<Run>({ busy: false, run: async () => undefined })
function Second({ children, disabled, why, onOk }: { children: ReactNode; disabled?: boolean; why?: string; onOk: () => Done | string | null }) {
  const w = useContext(WindowRun)
  return <Button variant="secondary" className={tap} disabled={disabled || w.busy} why={w.busy ? 'Saving' : why} onClick={() => void w.run(onOk)}>{children}</Button>
}
const n0 = (v: string) => (v.trim() === '' ? null : Number(v.replace(/,/g, '')))
const badNum = (...v: string[]) => v.some((x) => x.trim() !== '' && !(Number(x.replace(/,/g, '')) >= 0))
function Window({ title, subtitle, ok, onClose, onOk, disabled, children, extra }: { title: string; subtitle?: string; ok: string; onClose: () => void; onOk: () => Done | string | null; disabled?: boolean; children: ReactNode; extra?: ReactNode }) {
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false), saving = useRef(false)
  const run = useCallback(async (f: () => Done | string | null) => {
    if (saving.current || stopAtBadDate()) return
    saving.current = true; setBusy(true); setErr(null)
    try { const e = await f(); if (e) setErr(e) } catch (x) { setErr(x instanceof Error ? x.message : 'It was not saved.') } finally { saving.current = false; setBusy(false) }
  }, [])
  const go = () => run(onOk)
  return <WindowRun.Provider value={{ busy, run }}><Modal open onClose={onClose} title={title} subtitle={subtitle} footer={<div className="flex w-full flex-wrap items-center justify-end gap-2">{err && <p role="alert" className="mr-auto text-fs-body text-danger">{err}</p>}<Button variant="ghost" className={tap} onClick={onClose}>Cancel</Button>{extra}<Button className={tap} disabled={disabled || busy} why={busy ? 'Saving' : undefined} onClick={() => void go()}>{busy ? 'Saving…' : ok}</Button></div>}>
    <DialogFocus /><form onSubmit={(e) => { e.preventDefault(); if (!disabled) void go() }}>{children}<button type="submit" hidden aria-hidden="true" tabIndex={-1} /></form></Modal></WindowRun.Provider>
}
const Amount = ({ label, v, on }: { label: string; v: string; on: (v: string) => void }) => <label className={fieldLabel}>{label}<input className={`${field} text-right tabular-nums`} inputMode="decimal" value={v} onChange={(e) => on(e.target.value)} /></label>

function AmountsModal({ title, line, currency, note, onClose, onDone }: { title: string; line: KlSoaLine; currency: string; note?: boolean; onClose: () => void; onDone: (c: number | null, o: number | null, a: number | null, n: string) => Done }) {
  const [c, setC] = useState(line.collected?.toString() ?? ''), [o, setO] = useState(line.ours?.toString() ?? ''), [a, setA] = useState(line.agent_due?.toString() ?? ''), [n, setN] = useState('')
  return <Window title={title} subtitle={line.what} ok="Save" onClose={onClose} disabled={!c && !o && !a} onOk={() => (badNum(c, o, a) ? 'Type the amounts as numbers.' : onDone(n0(c), n0(o), n0(a), n))}>
    <div className="grid gap-3 sm:grid-cols-3"><Amount label={`Agent collected (${currency})`} v={c} on={setC} /><Amount label={`Our share (${currency})`} v={o} on={setO} /><Amount label={`Due to agent (${currency})`} v={a} on={setA} />
      {note && <label className={`${fieldLabel} sm:col-span-3`}>Note to the agent<input className={field} value={n} onChange={(e) => setN(e.target.value)} /></label>}</div>
    <p className="mt-2 text-fs-caption text-text-2">What the agent collected and is not ours is the agent’s share, less the port’s part.</p></Window>
}
function TextModal({ title, subtitle, label, ok, onClose, onDone }: { title: string; subtitle?: string; label: string; ok: string; onClose: () => void; onDone: (v: string) => Done }) {
  const [v, setV] = useState('')
  return <Window title={title} subtitle={subtitle} ok={ok} disabled={!v.trim()} onClose={onClose} onOk={() => onDone(v)}><label className={fieldLabel}>{label}<textarea className={field} rows={3} value={v} onChange={(e) => setV(e.target.value)} /></label></Window>
}
function AnswerModal({ line, onClose, onDone }: { line: KlSoaLine; onClose: () => void; onDone: (yes: boolean, note: string) => Done }) {
  const [note, setNote] = useState('')
  return <Window title="Record the agent's answer" subtitle={`From the agent’s mail, when there is no answer on the portal. ${line.what}`} ok="Agreed" onClose={onClose} onOk={() => onDone(true, '')} extra={<Second disabled={!note.trim()} why="Type what is wrong" onOk={() => onDone(false, note)}>Disputed</Second>}>
    <label className={fieldLabel}>What is wrong (for a dispute)<textarea className={field} rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></label></Window>
}
function AddLineModal({ currency, onClose, onDone }: { currency: string; onClose: () => void; onDone: (v: Record<string, unknown>) => Done }) {
  const [kind, setKind] = useState<'dnd_share' | 'manual'>('dnd_share'), [ref, setRef] = useState(''), [what, setWhat] = useState('')
  const [c, setC] = useState(''), [o, setO] = useState(''), [a, setA] = useState('')
  const go = async () => {
    if (!what.trim()) return 'Say what the line is for.'
    if (badNum(c, o, a)) return 'Type the amounts as numbers.'
    let booking: string | null = null
    if (ref.trim()) { const { data } = await supabase.from('bookings').select('id').eq('booking_ref', ref.trim().toUpperCase()).maybeSingle(); if (!data) return 'No booking with that number.'; booking = (data as { id: string }).id }
    return onDone({ p_booking: booking, p_kind: kind, p_side: null, p_what: what, p_collected: n0(c), p_kinetic: n0(o), p_agent: n0(a) })
  }
  return <Window title="Type a line" subtitle={kind === 'dnd_share' ? 'Leave our share blank to use the detention share of the agreement.' : 'A correction, a bill of the agent, a balance from before the ERP.'} ok="Add the line" onClose={onClose} onOk={go}>
    <div className="grid gap-3 sm:grid-cols-2"><label className={fieldLabel}>Kind<select className={field} value={kind} onChange={(e) => setKind(e.target.value as 'dnd_share' | 'manual')}><option value="dnd_share">Detention the agent collected</option><option value="manual">Other</option></select></label>
      <label className={fieldLabel}>Booking number<input className={field} value={ref} onChange={(e) => setRef(e.target.value)} placeholder="KLNVO2627000001" /></label>
      <label className={`${fieldLabel} sm:col-span-2`}>For<input className={field} value={what} onChange={(e) => setWhat(e.target.value)} placeholder={kind === 'dnd_share' ? 'Detention 4 days, 2 containers' : 'Correction for October'} /></label></div>
    <div className="mt-3 grid gap-3 sm:grid-cols-3"><Amount label={`Agent collected (${currency})`} v={c} on={setC} /><Amount label={`Our share (${currency})`} v={o} on={setO} /><Amount label={`Due to agent (${currency})`} v={a} on={setA} /></div></Window>
}
function PayModal({ currency, left, agent, onClose, onDone }: { currency: string; left: number; agent: string; onClose: () => void; onDone: (v: number, on: string, ref: string) => Done }) {
  const [v, setV] = useState(Math.abs(left).toFixed(2)), [on, setOn] = useState(todayIst()), [ref, setRef] = useState('')
  return <Window title={left >= 0 ? `${agent} paid us` : `We paid ${agent}`} subtitle="A part is fine: the oldest month is settled first, and the rest stays open." ok="Record it" onClose={onClose} onOk={() => (badNum(v) || !v.trim() ? 'Type the amount paid.' : !on ? 'Type the date.' : on > todayIst() ? 'The payment date cannot be after today.' : onDone(n0(v) ?? 0, on, ref))}>
    <div className="grid gap-3 sm:grid-cols-3"><Amount label={`Amount (${currency})`} v={v} on={setV} /><label className={fieldLabel}>Paid on<DateInput value={on} max={todayIst()} onChange={setOn} aria-label="Paid on" /></label><label className={fieldLabel}>Bank reference<input className={field} value={ref} onChange={(e) => setRef(e.target.value)} /></label></div></Window>
}
