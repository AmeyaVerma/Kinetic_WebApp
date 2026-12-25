import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { PageHeader } from '../../components/ui/PageHeader'
import { Card, CardHeader } from '../../components/ui/Card'
import { Chip, type ChipVariant } from '../../components/ui/Chip'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { CsvButton } from '../../components/ui/CsvButton'
import { DateInput } from '../../components/ui/DateInput'
import { AdminOnlyTag, useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { logExport } from '../../lib/exportLog'
import { NotSwitchedOn } from './KlState'
import { klRpc } from './klRelease'
import {
  loadAgents, loadSettlement, loadSettlements, money, plain, totals,
  type AgentLite, type SettlementDetail, type SettlementLine, type SettlementRow, type SettlementStatus,
} from './klAgency'
import { useBackState } from '../../lib/backState'

/**
 * K17 Agent settlement (Kinetic, 1009). Admin only. One statement per NVOCC agent and month, built from the bookings and the
 * agency agreement valid on each booking's date: commission, freight collect, local charge shares, handling, and destination
 * detention typed from the agent's report. Steps: Draft, Sent to agent, Confirmed or disputed, Finalised, Settled.
 * Red lines (no agreement or no rate) are never billed at zero: the Admin prices or takes them off before sending.
 */
const STATUS_LABEL: Record<SettlementStatus, string> = { draft: 'Draft', sent: 'Sent to agent', finalised: 'Finalised', settled: 'Settled' }
const STATUS_CHIP: Record<SettlementStatus, ChipVariant> = { draft: 'booked', sent: 'transit', finalised: 'arrived', settled: 'delivered' }
const monthText = (m: string) => new Date(`${m.slice(0, 7)}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })

export function SettlementListPage() {
  const admin = useIsAdminView()
  const nav = useNavigate()
  const [rows, setRows] = useState<SettlementRow[] | null>(null)
  const [missing, setMissing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [agents, setAgents] = useState<AgentLite[]>([])
  const [start, setStart] = useState(false)

  const reload = useCallback(async () => {
    const [r, a] = await Promise.all([loadSettlements(), loadAgents()])
    setMissing(r.missing); setError(r.missing ? null : r.error); setRows(r.rows); setAgents(a)
  }, [])
  useEffect(() => { if (admin) void reload() }, [admin, reload])

  if (!admin) return <div className="space-y-4"><PageHeader title="NVOCC agent settlement" /><Card><p className="px-5 py-6 text-fs-body text-text-muted">Agent settlement is for Admins only.</p></Card></div>

  return (
    <div className="space-y-4" data-testid="kl-settlements">
      <Link to="/soa" className="text-fs-body text-accent hover:underline">‹ SOA and settlement</Link>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <PageHeader title="NVOCC agent settlement" subtitle="One statement per NVOCC agent and month, built from the bookings and the agency agreements" />
        {!missing && <div className="flex gap-2">
          <CsvButton filename="kinetic-agent-settlement" label="Download agent settlement (CSV)" rows={(rows ?? []).map((r) => ({ Statement: r.ref, Agent: r.agentName, Month: monthText(r.month), Status: STATUS_LABEL[r.status], Currency: r.currency, 'Kinetic due': r.kineticDue, 'Agent due': r.agentDue, Net: r.net, Paid: r.paidAmount ?? '' }))} />
          <Button onClick={() => setStart(true)}>Start a month</Button>
        </div>}
      </div>
      {missing ? <NotSwitchedOn what="Agent settlement" file="1009" /> : (
        <Card>
          {error && <p className="px-5 pt-4 text-fs-body text-chip-hold-fg">{error}</p>}
          <div className="overflow-x-auto">
            <table className="w-full text-fs-body">
              <thead><tr className="bg-surface-head text-left text-fs-caption uppercase text-text-muted">
                <th className="px-4 py-2">Statement</th><th className="px-4 py-2">Agent</th><th className="px-4 py-2">Month</th><th className="px-4 py-2">Step</th>
                <th className="px-4 py-2 text-right">Kinetic due</th><th className="px-4 py-2 text-right">Agent due</th><th className="px-4 py-2 text-right">Net</th><th className="px-4 py-2" />
              </tr></thead>
              <tbody>
                {(rows ?? []).map((r) => (
                  <tr key={r.id} className="border-t border-border">
                    <td className="px-4 py-2 font-mono text-text">{r.ref}</td>
                    <td className="px-4 py-2 text-text">{r.agentName}</td>
                    <td className="px-4 py-2 text-text-2">{monthText(r.month)}</td>
                    <td className="px-4 py-2"><Chip variant={STATUS_CHIP[r.status]}>{STATUS_LABEL[r.status]}</Chip>
                      {r.flagged > 0 && <span className="ml-2 text-fs-caption text-chip-hold-fg">{r.flagged} red</span>}
                      {r.disputed > 0 && <span className="ml-2 text-fs-caption text-chip-hold-fg">{r.disputed} disputed</span>}</td>
                    <td className="px-4 py-2 text-right font-mono text-text">{plain(r.kineticDue)}</td>
                    <td className="px-4 py-2 text-right font-mono text-text">{plain(r.agentDue)}</td>
                    <td className="px-4 py-2 text-right font-mono text-text">{money(r.currency, r.net)}</td>
                    <td className="px-4 py-2 text-right"><Link className="text-accent hover:underline" to={`/soa/nvocc/${r.id}`}>Open</Link></td>
                  </tr>
                ))}
                {rows && rows.length === 0 && <tr><td colSpan={8} className="px-4 py-8 text-center text-text-muted">No statements yet. Start a month for an agent.</td></tr>}
                {!rows && <tr><td colSpan={8} className="px-4 py-8 text-center text-text-muted">Loading…</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {start && <StartModal agents={agents} onClose={() => setStart(false)} onDone={(id) => nav(`/soa/nvocc/${id}`)} />}
    </div>
  )
}

function StartModal({ agents, onClose, onDone }: { agents: AgentLite[]; onClose: () => void; onDone: (id: string) => void }) {
  const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1)
  const [agent, setAgent] = useState('')
  const [month, setMonth] = useBackState('kl-settlement.month', d.toISOString().slice(0, 7))
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const go = async () => {
    setBusy(true); setErr(null)
    const o = await klRpc('kl_settlement_open', { p_agent: agent, p_month: `${month}-01` })
    if (o.error) { setBusy(false); setErr(o.error); return }
    const id = o.data as string
    const b = await klRpc('kl_settlement_build', { p_settlement: id })
    setBusy(false)
    if (b.error && !/only a draft/i.test(b.error)) { setErr(b.error); return }
    onDone(id)
  }
  return (
    <Modal open onClose={onClose} title="Start a month" subtitle="Opens the agent's statement for the month (or the one already there) and adds the lines from the bookings."
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={!agent || !month || busy} onClick={() => void go()}>{busy ? 'Building…' : 'Open and build'}</Button></div>}>
      <div className="space-y-3">
        <label className="block text-fs-caption text-text-muted">Agent
          <select className="w-full rounded-input border border-border bg-surface px-3 py-1.5 text-fs-body text-text" value={agent} onChange={(e) => setAgent(e.target.value)}>
            <option value="">Choose an agent</option>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <label className="block text-fs-caption text-text-muted">Month
          <input type="month" className="w-full rounded-input border border-border bg-surface px-3 py-1.5 text-fs-body text-text" value={month} onChange={(e) => setMonth(e.target.value)} />
        </label>
        {err && <p className="text-fs-body text-chip-hold-fg" role="alert">{err}</p>}
      </div>
    </Modal>
  )
}

const STEPS = ['Draft', 'Sent to agent', 'Confirmed or disputed', 'Finalised', 'Settled'] as const
function stepAt(s: SettlementDetail, disputed: number, pending: number): number {
  if (s.status === 'settled') return 4
  if (s.status === 'finalised') return 3
  if (s.status === 'sent') return disputed > 0 || pending === 0 ? 2 : 1
  return 0
}

export function SettlementDetailPage() {
  const admin = useIsAdminView()
  const { id = '' } = useParams()
  const [s, setS] = useState<SettlementDetail | null>(null)
  const [agentName, setAgentName] = useState('')
  const [missing, setMissing] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [price, setPrice] = useState<SettlementLine | null>(null)
  const [accept, setAccept] = useState<SettlementLine | null>(null)
  const [reply, setReply] = useState<SettlementLine | null>(null)
  const [answer, setAnswer] = useState<SettlementLine | null>(null)
  const [add, setAdd] = useState(false)
  const [pay, setPay] = useState(false)
  const [busy, setBusy] = useState(false)

  const reload = useCallback(async () => {
    const r = await loadSettlement(id)
    setMissing(r.missing); setS(r.s); setLoaded(true)
    if (r.s) { const a = await loadAgents(); setAgentName(a.find((x) => x.id === r.s?.agentId)?.name ?? '') }
  }, [id])
  useEffect(() => { if (admin) void reload() }, [admin, reload])

  const live = useMemo(() => (s?.lines ?? []).filter((l) => !l.removed), [s])
  const t = useMemo(() => totals(s?.lines ?? []), [s])
  const pending = live.filter((l) => l.agentSays === 'pending').length
  const dispute = live.find((l) => l.agentSays === 'disputed') ?? null

  if (!admin) return <div className="space-y-4"><PageHeader title="Agent settlement" /><Card><p className="px-5 py-6 text-fs-body text-text-muted">Agent settlement is for Admins only.</p></Card></div>
  if (missing) return <NotSwitchedOn what="Agent settlement" file="1009" />
  if (!loaded) return <p className="text-fs-body text-text-muted">Loading…</p>
  if (!s) return <Card><p className="px-5 py-6 text-fs-body text-text-muted">This statement was not found.</p></Card>

  const act = async (fn: string, args: Record<string, unknown>, done: string) => {
    setBusy(true); setMsg(null)
    const r = await klRpc(fn, args)
    setBusy(false)
    if (r.error) { setMsg(r.error); return false }
    setMsg(done); await reload(); return true
  }
  const owes = t.net >= 0 ? `Net: ${agentName} owes Kinetic` : `Net: Kinetic owes ${agentName}`
  const at = stepAt(s, t.disputed, pending)
  const csvRows = live.map((l) => ({ Booking: l.bookingRef ?? '', Side: l.side, What: l.what, 'Agent collected': l.agentCollected ?? '', 'Kinetic due': l.kineticDue ?? '', 'Agent due': l.agentDue ?? '', 'Agent says': l.agentSays }))
  const pdf = async () => {
    const tab = window.open('', '_blank')
    try {
      const [{ pdf: render }, { createElement }, { KlSettlementDocument }, { loadInvoiceFonts }, { loadCompany }] = await Promise.all([
        import('@react-pdf/renderer'), import('react'), import('../../lib/pdf/templates/KlSettlementDocument'), import('../../lib/pdf/templates/InvoiceDocument'), import('../../lib/ffDocs'),
      ])
      const [fonts, co] = await Promise.all([loadInvoiceFonts(), loadCompany()])
      const p = { company: co.block, agent: agentName, ref: s.ref, month: monthText(s.month), currency: s.currency, status: STATUS_LABEL[s.status], generatedOn: fmtDate(new Date()),
        rows: live.map((l) => [l.bookingRef ?? '', l.side, l.what, plain(l.agentCollected), plain(l.kineticDue), plain(l.agentDue)]),
        kineticDue: plain(t.kineticDue), agentDue: plain(t.agentDue), net: plain(Math.abs(t.net)), netText: owes }
      const blob = await render(createElement(KlSettlementDocument, { f: fonts, logo: co.logoUrl, p }) as never).toBlob()
      logExport('pdf', `Agent settlement ${s.ref}`)
      const href = URL.createObjectURL(blob)
      if (tab) tab.location.href = href; else window.open(href, '_blank')
    } catch (e) { tab?.close(); setMsg(e instanceof Error ? e.message : 'Could not build the PDF.') }
  }

  return (
    <div className="space-y-4" data-testid="kl-settlement">
      <Link to="/soa/nvocc" className="text-fs-body text-accent hover:underline">‹ NVOCC agent settlement</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-semibold text-text">{s.ref} · {agentName}</h1>
            {t.disputed > 0 && s.status === 'sent' ? <Chip variant="hold">Disputed</Chip> : <Chip variant={STATUS_CHIP[s.status]}>{STATUS_LABEL[s.status]}</Chip>}
          </div>
          <p className="text-fs-body text-text-muted">{monthText(s.month)} · {s.currency} · {t.lines} lines</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <CsvButton filename={`${s.ref}`} rows={csvRows} />
          <Button variant="secondary" onClick={() => void pdf()}>Download PDF</Button>
          {s.status === 'draft' && <>
            <Button variant="secondary" disabled={busy} onClick={() => void act('kl_settlement_build', { p_settlement: s.id }, 'New bookings added.')}>Add new bookings</Button>
            <Button disabled={busy || t.flagged > 0} title={t.flagged > 0 ? 'Price or take off the red lines first' : undefined} onClick={() => void act('kl_settlement_send', { p_settlement: s.id }, 'Sent to the agent. They confirm or dispute each line on their portal.')}>Send to agent</Button>
          </>}
          {s.status === 'sent' && <Button disabled={busy || t.disputed > 0} title={t.disputed > 0 ? 'Settle the disputed lines first' : undefined}
            onClick={() => { if (window.confirm('Finalise this statement? Lines cannot change after this; a correction goes into next month.')) void act('kl_settlement_finalise', { p_settlement: s.id }, 'Finalised.') }}>Finalise</Button>}
        </div>
      </div>

      <ol className="flex items-center gap-2 overflow-x-auto pb-1" aria-label={`Step: ${STEPS[at]}`}>
        {STEPS.map((x, i) => (
          <li key={x} className="flex min-w-max items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-full ${i <= at ? 'bg-accent' : 'border border-border bg-surface'}`} />
            <span className={`text-fs-caption ${i <= at ? 'text-text' : 'text-text-muted'}`}>{x}</span>
            {i < STEPS.length - 1 && <span className={`h-px w-8 sm:w-16 ${i < at ? 'bg-accent' : 'bg-border'}`} />}
          </li>
        ))}
      </ol>
      {msg && <p className="text-fs-body text-text-2" role="status">{msg}</p>}

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-fs-body">
            <thead><tr className="bg-surface-head text-left text-fs-caption uppercase text-text-muted">
              <th className="px-4 py-2">Booking</th><th className="px-4 py-2">Side</th><th className="px-4 py-2">What</th>
              <th className="px-4 py-2 text-right">Agent collected</th><th className="px-4 py-2 text-right">Kinetic due</th><th className="px-4 py-2 text-right">Agent due</th><th className="px-4 py-2">Agent says</th><th className="px-4 py-2" />
            </tr></thead>
            <tbody>
              {s.lines.map((l) => (
                <tr key={l.id} className={`border-t border-border ${l.removed ? 'opacity-50' : ''}`}>
                  <td className="px-4 py-2 font-mono text-text">{l.bookingRef ? <Link className="hover:underline" to={`/nvocc/${l.bookingRef}`}>{l.bookingRef}</Link> : '—'}</td>
                  <td className="px-4 py-2 text-text-2">{l.side}</td>
                  <td className={`px-4 py-2 ${l.flagged ? 'text-chip-hold-fg' : 'text-text'}`}>{l.removed ? <s>{l.what}</s> : l.what}{l.flagged && !l.removed ? ' · no rate: price it' : ''}</td>
                  <td className="px-4 py-2 text-right font-mono text-text">{plain(l.agentCollected)}</td>
                  <td className="px-4 py-2 text-right font-mono text-text">{plain(l.kineticDue)}</td>
                  <td className="px-4 py-2 text-right font-mono text-text">{plain(l.agentDue)}</td>
                  <td className="px-4 py-2">{l.removed ? <span className="text-fs-caption text-text-muted">Taken off</span>
                    : s.status === 'draft' ? <span className="text-fs-caption text-text-muted">Not sent</span>
                    : <Chip variant={l.agentSays === 'agreed' ? 'delivered' : l.agentSays === 'disputed' ? 'hold' : 'booked'}>{l.agentSays === 'agreed' ? 'Agreed' : l.agentSays === 'disputed' ? 'Disputed' : 'Waiting'}</Chip>}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-right">
                    {s.status === 'draft' && !l.removed && <button className="text-fs-caption text-accent hover:underline" onClick={() => setPrice(l)}>{l.flagged ? 'Price' : 'Change'}</button>}
                    {s.status === 'draft' && <button className="ml-3 text-fs-caption text-text-muted hover:underline" disabled={busy}
                      onClick={() => void act('kl_settlement_set_line', { p_line: l.id, p_collected: l.agentCollected, p_kinetic: l.kineticDue, p_agent: l.agentDue, p_removed: !l.removed }, l.removed ? 'Line put back.' : 'Line taken off.')}>{l.removed ? 'Put back' : 'Take off'}</button>}
                    {s.status === 'sent' && !l.removed && l.agentSays !== 'agreed' && <button className="text-fs-caption text-accent hover:underline" onClick={() => setAnswer(l)}>Record agent's answer</button>}
                  </td>
                </tr>
              ))}
              {s.lines.length === 0 && <tr><td colSpan={8} className="px-4 py-8 text-center text-text-muted">No lines yet. Add new bookings, or type a line.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3">
          <p className="text-fs-caption text-text-muted">All {t.lines} lines · {owes} {money(s.currency, Math.abs(t.net))}{t.flagged > 0 ? ` · ${t.flagged} red line${t.flagged > 1 ? 's' : ''} to price` : ''}</p>
          {s.status === 'draft' && <Button size="sm" variant="secondary" onClick={() => setAdd(true)}>Type a line</Button>}
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title={dispute ? 'Dispute from the agent' : 'Agent answers'} />
          <div className="space-y-3 px-5 pb-5 text-fs-body">
            {!dispute && <p className="text-text-muted">{s.status === 'draft' ? 'The agent sees the statement once it is sent.' : pending > 0 ? `${pending} line${pending > 1 ? 's' : ''} waiting for the agent.` : 'No open dispute.'}</p>}
            {dispute && <>
              <p className="text-fs-caption text-text-muted">{agentName}{dispute.disputeAt ? ` · ${fmtDateTime(dispute.disputeAt)}` : ''} · {dispute.bookingRef ?? dispute.what}</p>
              <p className="text-text">"{dispute.disputeNote}"</p>
              {dispute.adminReply && <p className="font-semibold text-text">{dispute.adminReply}</p>}
              <div className="flex flex-wrap gap-2 pt-2">
                <Button variant="secondary" size="sm" onClick={() => setAccept(dispute)}>Accept and re-issue</Button>
                <Button size="sm" onClick={() => setReply(dispute)}>Reply with our evidence</Button>
              </div>
            </>}
          </div>
        </Card>
        <Card>
          <CardHeader title="Settlement" tag={<AdminOnlyTag />} />
          <div className="space-y-2 px-5 pb-5 text-fs-body">
            <div className="flex justify-between"><span className="text-text-2">Kinetic due from agent</span><span className="font-mono text-text">{money(s.currency, t.kineticDue)}</span></div>
            <div className="flex justify-between"><span className="text-text-2">Agent due from Kinetic</span><span className="font-mono text-text">{money(s.currency, t.agentDue)}</span></div>
            <div className="flex justify-between border-t border-border pt-2 font-semibold"><span className="text-text">{t.net >= 0 ? `Net ${agentName} owes Kinetic` : `Net Kinetic owes ${agentName}`}</span><span className="font-mono text-text">{money(s.currency, Math.abs(t.net))}</span></div>
            {s.status === 'settled' && <p className="text-text-2">Paid {money(s.currency, s.paidAmount)} on {s.paidOn ? fmtDate(s.paidOn) : '—'}{s.paidRef ? ` · ${s.paidRef}` : ''}.</p>}
            <p className="pt-2 text-fs-caption text-text-muted">Finalising locks the statement. Payment is recorded against it and the agent sees Settled on their portal. Lines can't change after Finalised; a correction goes into next month's statement.</p>
            {s.status === 'finalised' && <Button variant="secondary" size="sm" onClick={() => setPay(true)}>Record payment</Button>}
          </div>
        </Card>
      </div>

      {price && <AmountsModal title={price.flagged ? 'Price the line' : 'Change the line'} line={price} currency={s.currency} onClose={() => setPrice(null)}
        onDone={async (c, k, a) => { if (await act('kl_settlement_set_line', { p_line: price.id, p_collected: c, p_kinetic: k, p_agent: a, p_removed: false }, 'Line saved.')) setPrice(null) }} />}
      {accept && <AmountsModal title="Accept and re-issue" line={accept} currency={s.currency} note onClose={() => setAccept(null)}
        onDone={async (c, k, a, n) => { if (await act('kl_settlement_accept_dispute', { p_line: accept.id, p_collected: c, p_kinetic: k, p_agent: a, p_note: n ?? '' }, 'Corrected and back with the agent.')) setAccept(null) }} />}
      {reply && <TextModal title="Reply to the agent" label="Your reply (for example what Depot moves shows)" onClose={() => setReply(null)}
        onDone={async (txt) => { if (await act('kl_settlement_reply', { p_line: reply.id, p_reply: txt }, 'Reply saved. The line stays disputed until the agent agrees.')) setReply(null) }} />}
      {answer && <AnswerModal line={answer} onClose={() => setAnswer(null)}
        onDone={async (agreed, note) => { if (await act('kl_settlement_agent_answer', { p_line: answer.id, p_agreed: agreed, p_note: note }, agreed ? 'Marked agreed.' : 'Marked disputed.')) setAnswer(null) }} />}
      {add && <AddLineModal currency={s.currency} onClose={() => setAdd(false)}
        onDone={async (v) => { if (await act('kl_settlement_add_line', { p_settlement: s.id, ...v }, 'Line added.')) setAdd(false) }} />}
      {pay && <PayModal currency={s.currency} net={Math.abs(t.net)} onClose={() => setPay(false)}
        onDone={async (amt, on, ref) => { if (await act('kl_settlement_record_payment', { p_settlement: s.id, p_amount: amt, p_on: on, p_ref: ref }, 'Payment recorded. The statement is settled.')) setPay(false) }} />}
    </div>
  )
}

const inputCls = 'w-full rounded-input border border-border bg-surface px-3 py-1.5 text-fs-body text-text'
const lbl = 'block text-fs-caption text-text-muted'
const num = (v: string) => v.trim() === '' ? null : Number(v)

function AmountsModal({ title, line, currency, note, onClose, onDone }: { title: string; line: SettlementLine; currency: string; note?: boolean; onClose: () => void; onDone: (c: number | null, k: number | null, a: number | null, n?: string) => void | Promise<void> }) {
  const [c, setC] = useState(line.agentCollected?.toString() ?? '')
  const [k, setK] = useState(line.kineticDue?.toString() ?? '')
  const [a, setA] = useState(line.agentDue?.toString() ?? '')
  const [n, setN] = useState('')
  return (
    <Modal open onClose={onClose} title={title} subtitle={`${line.bookingRef ?? ''} ${line.what}`.trim()}
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={!c && !k && !a} onClick={() => void onDone(num(c), num(k), num(a), n)}>Save</Button></div>}>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={lbl}>Agent collected ({currency})<input className={inputCls} inputMode="decimal" value={c} onChange={(e) => setC(e.target.value)} /></label>
        <label className={lbl}>Kinetic due ({currency})<input className={inputCls} inputMode="decimal" value={k} onChange={(e) => setK(e.target.value)} /></label>
        <label className={lbl}>Agent due ({currency})<input className={inputCls} inputMode="decimal" value={a} onChange={(e) => setA(e.target.value)} /></label>
        {note && <label className={`${lbl} sm:col-span-3`}>Note to the agent<input className={inputCls} value={n} onChange={(e) => setN(e.target.value)} /></label>}
      </div>
    </Modal>
  )
}

function TextModal({ title, label, onClose, onDone }: { title: string; label: string; onClose: () => void; onDone: (t: string) => void | Promise<void> }) {
  const [v, setV] = useState('')
  return (
    <Modal open onClose={onClose} title={title}
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={!v.trim()} onClick={() => void onDone(v)}>Save</Button></div>}>
      <label className={lbl}>{label}<textarea className={inputCls} rows={4} value={v} onChange={(e) => setV(e.target.value)} /></label>
    </Modal>
  )
}

function AnswerModal({ line, onClose, onDone }: { line: SettlementLine; onClose: () => void; onDone: (agreed: boolean, note: string) => void | Promise<void> }) {
  const [note, setNote] = useState('')
  return (
    <Modal open onClose={onClose} title="Record the agent's answer" subtitle={`From the agent's mail, until they answer on their portal. ${line.bookingRef ?? ''} ${line.what}`.trim()}
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="secondary" disabled={!note.trim()} onClick={() => void onDone(false, note)}>Disputed</Button><Button onClick={() => void onDone(true, '')}>Agreed</Button></div>}>
      <label className={lbl}>What the agent says is wrong (for a dispute)<textarea className={inputCls} rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></label>
    </Modal>
  )
}

function AddLineModal({ currency, onClose, onDone }: { currency: string; onClose: () => void; onDone: (v: Record<string, unknown>) => void | Promise<void> }) {
  const [kind, setKind] = useState<'dnd_share' | 'manual'>('dnd_share')
  const [ref, setRef] = useState('')
  const [what, setWhat] = useState('')
  const [c, setC] = useState(''); const [k, setK] = useState(''); const [a, setA] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const go = async () => {
    setErr(null)
    let booking: string | null = null
    if (ref.trim()) {
      const { supabase } = await import('../../lib/supabaseClient')
      const { data } = await supabase.from('bookings').select('id').eq('booking_ref', ref.trim()).maybeSingle()
      if (!data) { setErr('No booking with that number.'); return }
      booking = (data as { id: string }).id
    }
    await onDone({ p_booking: booking, p_kind: kind, p_side: 'Import', p_what: what, p_collected: num(c), p_kinetic: num(k), p_agent: num(a) })
  }
  return (
    <Modal open onClose={onClose} title="Type a line" subtitle={kind === 'dnd_share' ? "From the agent's detention report. Leave Kinetic due empty to use the agreement's share." : 'An agent invoice, a correction from last month, anything else.'}
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={!what.trim()} onClick={() => void go()}>Add line</Button></div>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={lbl}>Kind
          <select className={inputCls} value={kind} onChange={(e) => setKind(e.target.value as 'dnd_share' | 'manual')}><option value="dnd_share">Destination detention</option><option value="manual">Other</option></select>
        </label>
        <label className={lbl}>Booking number<input className={inputCls} value={ref} onChange={(e) => setRef(e.target.value)} placeholder="KLNVO2627000187" /></label>
        <label className={`${lbl} sm:col-span-2`}>What<input className={inputCls} value={what} onChange={(e) => setWhat(e.target.value)} placeholder="Detention 4 days × 2 boxes" /></label>
        <label className={lbl}>Agent collected ({currency})<input className={inputCls} inputMode="decimal" value={c} onChange={(e) => setC(e.target.value)} /></label>
        <label className={lbl}>Kinetic due ({currency})<input className={inputCls} inputMode="decimal" value={k} onChange={(e) => setK(e.target.value)} /></label>
        <label className={lbl}>Agent due ({currency})<input className={inputCls} inputMode="decimal" value={a} onChange={(e) => setA(e.target.value)} /></label>
        {err && <p className="text-fs-body text-chip-hold-fg sm:col-span-2" role="alert">{err}</p>}
      </div>
    </Modal>
  )
}

function PayModal({ currency, net, onClose, onDone }: { currency: string; net: number; onClose: () => void; onDone: (amt: number, on: string, ref: string) => void | Promise<void> }) {
  const [amt, setAmt] = useState(net.toFixed(2))
  const [on, setOn] = useState(new Date().toISOString().slice(0, 10))
  const [ref, setRef] = useState('')
  return (
    <Modal open onClose={onClose} title="Record payment" subtitle="The statement becomes Settled."
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={!amt || !on} onClick={() => void onDone(Number(amt), on, ref)}>Record payment</Button></div>}>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={lbl}>Amount ({currency})<input className={inputCls} inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} /></label>
        <label className={lbl}>Paid on<DateInput className={inputCls} value={on} onChange={setOn} aria-label="Paid on" /></label>
        <label className={lbl}>Bank reference<input className={inputCls} value={ref} onChange={(e) => setRef(e.target.value)} /></label>
      </div>
    </Modal>
  )
}
