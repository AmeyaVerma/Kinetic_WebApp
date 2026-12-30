import { HistoryFold } from '../../components/admin/HistoryFold'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { askWhy, hideRecord, hidingOn, RemovedFold } from '../../lib/removed'
import { useAuthStore } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { fmtDate } from '../../lib/dates'
import { monthTitle } from '../../lib/soa'
import { agentCopy, amt, arrivedText, balance, dmy, mixOf, ourCopy, soaStep, type SoaEntry, type SoaRow, type SoaSheet, type Terms } from '../../lib/rksSoa'
import { openRebateInvoicePdf, openSoaPdf, saveSoaExcel } from '../../lib/rksSoaFiles'
import { profitTone } from '../../lib/profitTone'
import { PageHeader } from '../../components/ui/PageHeader'
import { Card, CardHeader } from '../../components/ui/Card'
import { Chip } from '../../components/ui/Chip'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { Loading } from '../../components/ui/Loading'
import { DateInput } from '../../components/ui/DateInput'
import { AdminTag, LockPage, todayIst, useIsAdmin } from '../../components/finance/shared'
import { ReceiptDialog } from './SoaMonthPage'
import { AgentNoteButtons } from '../../components/soa/AgentDebitNote'
import { useMdView } from '../../lib/simpleView'
import { useCompanyKind } from '../../lib/company'

/**
 * The agent SOA sheet of RKS and of Kinetic freight (SQL 3649) for one agent and one month (mockup 6, 25 Dec): summary sheet, detailed sheet, the credits the agent asked for, the net, the
 * two copies as Excel and PDF, and the debit note for the rebates. Admins only: every figure comes from rks_soa_sheet (SQL 3350), which refuses
 * everyone else. The agent's copy is a file of its own without buy, sell or margin (lib/rksSoa agentCopy). NVOCC agents have their own settlement (/soa/nvocc).
 */
const input = 'h-10 w-full rounded-input border border-border bg-surface px-3 text-[13px] text-text focus:border-acc focus:outline-none focus:ring-1 focus:ring-acc'
const th = 'px-3 py-2.5 text-left text-[12px] font-semibold text-text-muted'
const td = 'px-3 py-3 align-top text-[13px]'
const num = 'whitespace-nowrap text-right tabular-nums'
const tapBtn = 'max-md:min-h-[40px]'

type Ask = { kind: 'credit' } | { kind: 'approve' } | { kind: 'reopen' } | { kind: 'sent' } | { kind: 'cancelNote' } | { kind: 'receipt' } | null

export function RksSoaPage() {
  const admin = useIsAdmin()
  const nvocc = useCompanyKind() === 'kinetic'
  const md = useMdView() // Company settings do not open there
  const { agentId = '', month: ym = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const detail = params.get('sheet') === 'detailed'
  const [s, setS] = useState<SoaSheet | null>(null)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [ask, setAsk] = useState<Ask>(null)
  const company = useAuthStore((x) => x.activeCompanyId)

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('rks_soa_sheet', { p_agent: agentId, p_month: `${ym}-01` })
    if (error) { setErr(error.message); return }
    setErr(''); setS(data as SoaSheet)
  }, [agentId, ym])
  useEffect(() => { if (admin) void load() }, [admin, load])

  if (!admin) return <LockPage title="SOA" what="SOA" />
  if (err) return <Card className="px-5 py-8 text-center text-[13px] text-text-muted">{err} <Link to="/soa" className="text-link hover:underline">Back to SOA</Link></Card>
  if (!s) return <Loading />

  const m = s.month, t = s.sheet.totals, step = soaStep(m), b = balance(s), title = monthTitle(ym), mon = title.split(' ')[0]
  const editable = !m || m.status === 'Draft' || m.status === 'Reopened'
  const changed = !editable && (Number(s.live_net) !== Number(t.net) || Number(s.live_bookings) !== Number(t.bookings))

  /** Runs one server step, says what happened and reads the sheet again. */
  const run = async (fn: string, args: Record<string, unknown>, ok: string) => {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc(fn, args)
    setBusy(false)
    if (error) { setMsg({ ok: false, text: error.message }); return false }
    setMsg({ ok: true, text: data === 'approval' ? 'Sent to a second Admin. The SOA stays settled until they agree.' : ok })
    await load(); return true
  }
  const start = async () => { setBusy(true); const { error } = await supabase.rpc('soa_open', { p_agent: agentId, p_month: `${ym}-01` }); setBusy(false); if (error) { setMsg({ ok: false, text: error.message }); return false } await load(); return true }
  const raise = async () => { if (m && await run('rks_soa_raise_rebate_invoice', { p_month: m.id }, 'The debit note is made. Open it below and send it to the agent.')) return }
  const setTerms = async (r: SoaRow, v: Terms) => {
    setBusy(true); setMsg(null)
    const { error } = await supabase.from('ff_shipments').update({ mbl_freight_terms: v }).eq('id', r.id)
    setBusy(false)
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: `${r.ref} is ${v}.` })
    if (!error) { void useDataStore.getState().fetchFfShipments(); await load() }
  }

  const draft = editable
  const file = `SOA ${s.agent.name} ${title}`
  const ours = (kind: 'excel' | 'pdf') => copy(kind, `${file} - OUR COPY`, 'Our copy: not for the agent. It shows sell, buy and margin.', ourCopy(s))
  const theirs = (kind: 'excel' | 'pdf') => copy(kind, file, '', agentCopy(s))
  const copy = async (kind: 'excel' | 'pdf', name: string, warn: string, sheets: ReturnType<typeof ourCopy>) => {
    try {
      if (kind === 'excel') await saveSoaExcel(name, `Statement of account · ${s.agent.name}`, [`${title} · by booking date · USD${draft ? ' · DRAFT' : ''}`, ...(warn ? [warn] : [])], sheets)
      else await openSoaPdf(name, { title: 'STATEMENT OF ACCOUNT', sub: warn || `${s.agent.name} · ${title}`, refs: [['Agent', s.agent.name], ['Month', title], ['Status', draft ? 'Draft' : 'Approved']], sheets, draft, foot: `Statement of account · ${title}` })
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'The file could not be made.' }) }
  }

  // a later approved SOA already holds this balance and settles it; a net of nothing needs no payment proof
  const into = m?.carried_into ? monthTitle(m.carried_into.slice(0, 7)) : null
  const noProof = !!m && (!!m.receipt_path || Number(m.net ?? 0) === 0)

  // one main button: the next thing to do for this month
  const canRaise = !editable && !s.invoice && t.to_invoice > 0
  const main = !m ? <Button className={tapBtn} disabled={busy || !t.bookings} why="No bookings with this agent in this month" onClick={() => start()}>Start this SOA</Button>
    : editable ? <Button className={tapBtn} disabled={busy} onClick={() => setAsk({ kind: 'approve' })}>Approve SOA</Button>
    : canRaise && !s.missing.length ? <Button className={tapBtn} disabled={busy} onClick={() => raise()}>Raise debit note</Button>
    : step === 'Approved' ? <Button className={tapBtn} disabled={busy} onClick={() => setAsk({ kind: 'sent' })}>Mark as sent</Button>
    : step === 'Sent' && !into ? <Button className={tapBtn} disabled={busy} onClick={() => (noProof ? run('soa_complete', { p_month: m.id }, 'Settled.') : setAsk({ kind: 'receipt' }))}>{noProof ? 'Mark settled' : 'Add payment proof'}</Button> : null

  return (
    <div className="space-y-5" data-testid="rks-soa">
      <div className="flex flex-wrap gap-x-5 gap-y-1"><Link to={`/soa?party=${agentId}`} className="inline-block text-[13px] font-medium text-link hover:underline">← All agents</Link>{nvocc && <Link to="/soa/nvocc" className="inline-block text-[13px] font-medium text-link hover:underline">NVOCC agent settlement</Link>}</div>
      <PageHeader title={`SOA · ${s.agent.name} · ${title}`} tag={<><AdminTag /><StepChip step={step} /></>}
        subtitle={<>By booking date{m?.approved_by && !editable ? ` · approved by ${m.approved_by} on ${fmtDate(m.approved_at)}` : ''}{m?.sent_at ? ` · sent by ${m.sent_by ?? 'an Admin'} on ${fmtDate(m.sent_at)}` : ''}</>}
        actions={<><CopyButtons label="Our copy" onPick={ours} /><CopyButtons label="Agent's copy" title="Without buy, sell or margin" onPick={theirs} />{main}</>} />

      {msg && <p role="status" className={`rounded-card border px-4 py-2.5 text-[13px] ${msg.ok ? 'border-border bg-surface text-success' : 'border-danger/40 bg-surface text-danger'}`}>{msg.text}</p>}
      {t.no_terms > 0 && editable && <Note tone="warn"><b>Freight terms not set on {t.no_terms} booking{t.no_terms === 1 ? '' : 's'}.</b> Choose Collect or Prepaid in the sheet below. Their rebate{t.waiting_rebate ? ` (USD ${amt(t.waiting_rebate)})` : ''} is not counted until then, and the SOA cannot be approved.</Note>}
      {t.no_rates > 0 && editable && <Note tone="warn">{t.no_rates} booking{t.no_rates === 1 ? ' has' : 's have'} no sell and buy yet, so any rebate on {t.no_rates === 1 ? 'it' : 'them'} is missing here.</Note>}
      {t.other_cur > 0 && <Note tone="warn">{t.other_cur} booking{t.other_cur === 1 ? ' has' : 's have'} rates in rupees. Only USD rates count on this SOA.</Note>}
      {changed && <Note tone="warn">The bookings or rates changed after this SOA was approved: they now give USD {amt(s.live_net)} from {s.live_bookings} booking{s.live_bookings === 1 ? '' : 's'}. The approved figures are kept. Reopen the SOA to take the new ones.</Note>}

      <Card>
        <CardHeader title={detail ? 'Detailed sheet' : 'Summary sheet'} action={<button type="button" className="min-h-[40px] text-[13px] font-semibold text-link hover:underline" onClick={() => setParams((p) => { const n = new URLSearchParams(p); if (detail) n.delete('sheet'); else n.set('sheet', 'detailed'); return n }, { replace: true })}>{detail ? '‹ Summary sheet' : 'Detailed sheet ›'}</button>} />
        {s.sheet.rows.length === 0 ? <p className="border-t border-row-line px-5 py-10 text-center text-[13px] text-text-muted">No bookings with {s.agent.name} in {title}.</p>
          : <>
            {detail ? <Detailed s={s} /> : <Summary s={s} editable={editable} busy={busy} onTerms={setTerms} />}
            <Phone s={s} detail={detail} editable={editable} busy={busy} onTerms={setTerms} />
          </>}
        {s.sheet.left_out.length > 0 && <p className="border-t border-row-line px-5 py-3 text-[12px] text-text-muted">Left out: {s.sheet.left_out.map((x) => `${x.ref} (${x.why})`).join(', ')}.</p>}
      </Card>

      <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
        <Card>
          <CardHeader title="Credits the agent asked for" />
          <Entries list={s.sheet.credits} editable={editable} busy={busy} none="None. Add one only when the agent asks for it." onRemove={(e) => removeEntry(e)} onPaper={openPaper} />
          {s.sheet.charges.length > 0 && <><p className="border-t border-row-line px-5 pb-1 pt-4 text-[13px] font-semibold text-text">Other charges to the agent</p><Entries list={s.sheet.charges} editable={editable} busy={busy} none="" onRemove={(e) => removeEntry(e)} onPaper={openPaper} onNote={(ok, text) => { setMsg({ ok, text }); if (ok) void load() }} /></>}
          <RemovedFold kinds={['soa_extra']} parent={agentId} version={busy} onBack={() => void load()} />
          {s.sheet.not_usd.length > 0 && <p className="border-t border-row-line px-5 py-3 text-[12px] text-warning">Not counted, because not in USD: {s.sheet.not_usd.map((e) => `${e.what} ${e.currency} ${amt(e.amount)}`).join(', ')}.</p>}
          {editable && <div className="border-t border-row-line px-5 py-4"><Button variant="secondary" className={tapBtn} disabled={busy} onClick={() => setAsk({ kind: 'credit' })}>+ Add a credit</Button></div>}
        </Card>
        <Card>
          <CardHeader title={`Net for ${mon}`} />
          <dl className="text-[13px]">
            <Line k="Rebates to invoice" v={`USD ${amt(t.rebate)}`} />
            {t.charges > 0 && <Line k="Other charges to the agent" v={`USD ${amt(t.charges)}`} />}
            <Line k="Less credits asked for" v={`− USD ${amt(t.credits)}`} />
            {s.carry.map((c) => <Line key={c.month} k={`Not settled from ${monthTitle(c.month.slice(0, 7))}`} v={`USD ${amt(c.amount)}`} />)}
            {m && (editable
              ? <Opening value={m.opening} busy={busy} onSave={(v) => run('soa_set_opening', { p_month: m.id, p_amount: v }, 'Previous balance saved.')} />
              : b.opening !== 0 && <Line k="Previous balance" v={`USD ${amt(b.opening)}`} />)}
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-row-line px-5 py-4">
              <dt className="font-semibold text-text">{b.words}</dt>
              <dd className={`text-[24px] font-bold tabular-nums ${b.total < 0 ? 'text-danger' : 'text-success'}`} data-testid="soa-net">USD {amt(Math.abs(b.total))}</dd>
            </div>
          </dl>
        </Card>
      </div>

      <Card>
        <CardHeader title="Debit note for the rebates" tag={<AdminTag />} action={s.invoice ? <div className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" className={tapBtn} onClick={() => openRebateInvoicePdf(s.invoice!, title)}>Open PDF</Button><Button size="sm" variant="ghost" className={tapBtn} disabled={busy} onClick={() => setAsk({ kind: 'cancelNote' })}>Cancel it</Button></div> : canRaise ? <Button size="sm" variant="secondary" className={tapBtn} disabled={busy || s.missing.length > 0} why={s.missing.join(' ')} onClick={() => raise()}>Raise debit note</Button> : undefined} />
        <div className="space-y-2 border-t border-row-line px-5 py-4 text-[13px] text-text-2">
          {s.invoice ? <p><b className="font-semibold text-text">{s.invoice.invoice_no}</b> · {dmy(s.invoice.invoice_date)} · USD {amt(s.invoice.amount)} · made by {s.invoice.created_by_name ?? 'an Admin'}. It covers the rebates{t.charges > (t.noted ?? 0) ? ' and other charges' : ''}; the credits stay on this SOA.</p>
            : t.to_invoice <= 0 ? <p>No rebate to invoice in {title}.</p>
            : editable ? <p>USD {amt(t.to_invoice)}. It can be raised once this SOA is approved.</p>
            : s.missing.length === 0 && <p>USD {amt(t.to_invoice)} is ready to be raised.</p>}
          {!s.invoice && t.to_invoice > 0 && s.missing.length > 0 && (
            <div className="rounded-card border border-warning/40 bg-chip-customs-bg px-4 py-3 text-chip-customs-fg" data-testid="soa-missing">
              <p className="font-semibold">Missing before it can be made:</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">{s.missing.map((x) => <li key={x}>{x} {/LUT/.test(x) ? (md ? <b className="font-semibold">Siddharth or Ameya can do this.</b> : <Link className="font-semibold underline" to="/settings?tab=company">Company settings</Link>) : /country/i.test(x) ? <Link className="font-semibold underline" to={`/agents/${agentId}`}>Agent's page</Link> : null}</li>)}</ul>
            </div>
          )}
          {!s.invoice && t.to_invoice > 0 && !s.agent.address && <p className="text-[12px] text-text-muted">The agent's address is blank too. The debit note can be made, but it will show no address.</p>}
          <HistoryFold table="soa_rebate_invoices" recordId={s.invoice?.id} />
          {s.cancelled.map((c) => <p key={c.no} className="text-[12px] text-text-muted">{c.no} (USD {amt(c.amount)}) cancelled by {c.by ?? 'an Admin'}: {c.reason}</p>)}
          <p className="text-[12px] text-text-muted">Only Admins can see this. Staff do not find it in Invoicing, in reports or in search.</p>
        </div>
      </Card>

      {m && !editable && (
        <Card className="flex flex-wrap items-center gap-3 px-5 py-4 text-[13px] text-text-2">
          <span className="mr-auto">{step === 'Settled' ? `Settled${m.completed_at ? ` on ${fmtDate(m.completed_at)}` : ''}.` : step === 'Sent' ? `Sent to the agent${m.sent_note ? `: ${m.sent_note}` : ''}.${into ? '' : noProof ? ' Next: mark it settled.' : ' Next: add the payment proof and mark it settled.'}` : 'Approved. Send the agent’s copy, then mark it as sent.'}{into && step !== 'Settled' ? ` Its balance is in the approved SOA of ${into}, which settles both.` : ''}</span>
          {m.receipt_path && <Button size="sm" variant="secondary" className={tapBtn} onClick={() => openPaper({ paper_path: m.receipt_path, paper_name: m.receipt_name })}>Payment proof</Button>}
          {step === 'Approved' && canRaise && !s.missing.length && <Button size="sm" variant="secondary" className={tapBtn} disabled={busy} onClick={() => setAsk({ kind: 'sent' })}>Mark as sent</Button>}
          {into ? <Link to={`/soa/${agentId}/${m.carried_into!.slice(0, 7)}`} className="inline-flex min-h-[40px] items-center font-semibold text-link hover:underline">Open {into}</Link>
            : <Button size="sm" variant="ghost" className={tapBtn} disabled={busy} onClick={() => setAsk({ kind: 'reopen' })}>Reopen</Button>}
        </Card>
      )}

      {ask?.kind === 'credit' && <CreditDialog agentId={agentId} monthStart={`${ym}-01`} company={company ?? ''} rows={s.sheet.rows} onClose={() => setAsk(null)} onDone={async () => { setAsk(null); setMsg({ ok: true, text: 'Added.' }); await load() }} />}
      {ask?.kind === 'approve' && m && (
        <TextAsk title={`Approve ${title}?`} label="Previous balance (USD). Type 0 if there is none; a minus if we owe the agent." type="number" initial={m.opening === null ? '' : String(m.opening)} ok="Approve" onClose={() => setAsk(null)}
          body={<>The figures are fixed once approved. An Admin can reopen it with a reason. Net for {mon}: USD {amt(t.net)}.{t.no_rates > 0 && <> <b>{t.no_rates} booking{t.no_rates === 1 ? '' : 's'} without rates {t.no_rates === 1 ? 'is' : 'are'} in it at 0.</b></>}</>}
          onOk={async (v) => { setAsk(null); if (m.opening === null || Number(v) !== Number(m.opening)) { if (!await run('soa_set_opening', { p_month: m.id, p_amount: Number(v) }, 'Saved.')) return } await run('soa_finalise', { p_month: m.id, p_with_disputed: false }, 'Approved.') }} />
      )}
      {ask?.kind === 'reopen' && m && <TextAsk title={`Reopen ${title}?`} label="Reason (kept in the history)" ok={step === 'Settled' ? 'Ask a second Admin' : 'Reopen'} body={step === 'Settled' ? 'A settled SOA needs a second Admin to agree.' : 'The sent mark goes too, so it can be sent again.'} onClose={() => setAsk(null)} onOk={async (v) => { setAsk(null); await run('soa_reopen', { p_month: m.id, p_reason: v }, 'Reopened. Approve it again when the changes are done.') }} />}
      {ask?.kind === 'sent' && m && <TextAsk title="Mark as sent" label="How or to whom was it sent? (you can leave this blank)" ok="Mark as sent" optional body={`This records that ${s.agent.name} has the SOA. The ERP does not send it.`} onClose={() => setAsk(null)} onOk={async (v) => { setAsk(null); await run('soa_mark_sent', { p_month: m.id, p_note: v }, 'Marked as sent.') }} />}
      {ask?.kind === 'cancelNote' && s.invoice && <TextAsk title={`Cancel ${s.invoice.invoice_no}?`} label="Reason" ok="Cancel the debit note" body="It stays in the history as cancelled, and a new one can be raised. If the agent already has it, tell them." onClose={() => setAsk(null)} onOk={async (v) => { const id = s.invoice!.id; setAsk(null); await run('rks_soa_cancel_rebate_invoice', { p_id: id, p_reason: v }, 'Cancelled.') }} />}
      {ask?.kind === 'receipt' && m && <ReceiptDialog tenantKey={`${company}/soa/${agentId}`} monthId={m.id} onClose={() => setAsk(null)} onDone={() => { setAsk(null); setMsg({ ok: true, text: 'Payment proof added. Now mark it settled.' }); void load() }} />}
    </div>
  )

  async function removeEntry(e: SoaEntry) {
    const why = hidingOn() ? await askWhy(`"${e.what}" (USD ${amt(e.amount)})`) : window.confirm(`Remove "${e.what}" (USD ${amt(e.amount)})?`) ? '' : null
    if (why === null) return
    setBusy(true); setMsg(null)
    const error = hidingOn() ? await hideRecord('soa_extra', e.id, why).then((m) => (m ? { message: m } : null)) : (await supabase.from('soa_agent_extras').delete().eq('id', e.id)).error
    setBusy(false)
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: 'Removed.' })
    if (!error) await load()
  }
  async function openPaper(e: { paper_path: string | null; paper_name: string | null }) {
    if (!e.paper_path) return
    const { data, error } = await supabase.storage.from('ff-doc-files').createSignedUrl(e.paper_path, 120)
    if (data) window.open(data.signedUrl, '_blank'); else setMsg({ ok: false, text: error?.message ?? 'The file could not be opened.' })
  }
}

/* ── the sheets ─────────────────────────────────────────────────────────── */
const MARGIN_TIP = 'Sell less what the line charged on its freight invoice (after the rebate), less the incentive'
const EST_TIP = 'The line’s freight invoice is not in yet, so this uses the typed buy'

function TermsChip({ r, editable, busy, onTerms }: { r: SoaRow; editable: boolean; busy: boolean; onTerms: (r: SoaRow, v: Terms) => void }) {
  if (r.terms && !editable) return <Chip variant={r.terms === 'Collect' ? 'transit' : 'delivered'}>{r.terms}</Chip>
  if (!editable) return <Chip variant="customs">Not set</Chip>
  return (
    <select aria-label={`Freight terms of ${r.ref}`} disabled={busy} value={r.terms ?? ''} onChange={(e) => onTerms(r, e.target.value as Terms)} className={`h-8 rounded-full border px-2 text-[12px] font-semibold max-md:h-10 ${r.terms ? 'border-line bg-card text-text' : 'border-warning bg-chip-customs-bg text-chip-customs-fg'}`}>
      <option value="" disabled>Not set</option><option>Collect</option><option>Prepaid</option>
    </select>
  )
}
function Margin({ r }: { r: SoaRow }) {
  if (r.margin === null) return <span className="text-text-muted" title="Sell or buy is blank">–</span>
  return <span className={profitTone(r.margin)} title={r.margin_actual ? MARGIN_TIP : EST_TIP}>{amt(r.margin)}{!r.margin_actual && <span className="block text-[11px] font-normal text-text-muted">typed buy</span>}</span>
}
function Invoice({ r }: { r: SoaRow }) { return r.to_invoice > 0 ? <b className="font-semibold text-text">{amt(r.to_invoice)}</b> : <span className="text-text-muted">none</span> }
function Ref({ r }: { r: SoaRow }) {
  const id = useDataStore((x) => x.ffShipments.find((f) => f.dbId === r.id)?.id) ?? r.id
  return <Link to={`/freight/${id}`} className="font-semibold text-text hover:text-link hover:underline">{r.ref}</Link>
}

function Summary({ s, editable, busy, onTerms }: { s: SoaSheet; editable: boolean; busy: boolean; onTerms: (r: SoaRow, v: Terms) => void }) {
  const t = s.sheet.totals
  return (
    <div className="hidden overflow-x-auto md:block">
      <table className="keep-end w-full min-w-[1080px]">
        <thead><tr className="border-y border-row-line bg-surface-head">
          {['Booking date', 'Booking no.', 'POL', 'POD', 'Containers', 'Shipper', 'Consignee', 'ETD origin', 'Arrived destination', 'Agent', 'Freight'].map((h, i) => <th key={h} className={`${th} ${i === 0 ? 'pl-5' : ''}`}>{h}</th>)}
          {['Sell', 'Buy', 'Margin actual', 'Rebate to invoice'].map((h, i) => <th key={h} className={`${th} text-right ${i === 3 ? 'pr-5' : ''}`} title={h === 'Margin actual' ? MARGIN_TIP : undefined}>{h}</th>)}
        </tr></thead>
        <tbody>{s.sheet.rows.map((r) => (
          <tr key={r.id} className="border-b border-row-line">
            <td className={`${td} whitespace-nowrap pl-5`}>{dmy(r.date)}</td><td className={td}><Ref r={r} /></td><td className={td}>{r.pol}</td><td className={td}>{r.pod}</td><td className={`${td} whitespace-nowrap`}>{r.mix}</td>
            <td className={td}>{r.shipper}</td><td className={td}>{r.consignee}</td><td className={`${td} whitespace-nowrap`}>{dmy(r.etd)}</td>
            <td className={`${td} whitespace-nowrap ${r.arrived ? '' : 'text-text-muted'}`}>{arrivedText(r)}</td><td className={td}>{s.agent.name}</td><td className={td}><TermsChip r={r} editable={editable} busy={busy} onTerms={onTerms} /></td>
            <td className={`${td} ${num} amt-sell`}>{r.sell ? amt(r.sell) : '–'}</td><td className={`${td} ${num} amt-buy`}>{r.buy ? amt(r.buy) : '–'}</td><td className={`${td} ${num}`}><Margin r={r} /></td><td className={`${td} ${num} pr-5`}><Invoice r={r} /></td>
          </tr>))}</tbody>
        <tfoot><tr className="bg-surface-head text-[13px] font-semibold text-text">
          <td className="whitespace-nowrap px-3 py-3 pl-5" colSpan={4}>{t.bookings} booking{t.bookings === 1 ? '' : 's'}</td><td className="whitespace-nowrap px-3 py-3" colSpan={7}>{mixOf(s.sheet.rows)}</td>
          <td className={`px-3 py-3 ${num}`}>{amt(t.sell)}</td><td className={`px-3 py-3 ${num}`}>{amt(t.buy)}</td><td className={`px-3 py-3 ${num}`}>{amt(t.margin)}</td><td className={`px-3 py-3 pr-5 ${num}`}>{amt(t.rebate)}</td>
        </tr></tfoot>
      </table>
    </div>
  )
}

/** What the line charged against what we meant to pay it (Payable to line on Collect, the buy on Prepaid). */
const lineGap = (r: SoaRow) => { const want = r.payable ?? r.buy; return r.line_paid && want ? Math.round((r.line_paid - want) * 100) / 100 : 0 }
function LinePaid({ r }: { r: SoaRow }) {
  if (!r.line_paid) return <span className="text-text-muted">not in yet</span>
  const g = lineGap(r)
  return <span title={r.line_nos ? `Line invoice ${r.line_nos}` : undefined}>{amt(r.line_paid)}{Math.abs(g) >= 1 && <span className="block text-[11px] font-semibold text-warning">{amt(Math.abs(g))} {g > 0 ? 'more' : 'less'} than planned</span>}</span>
}
const rebateWith = (r: SoaRow) => (r.rebate ? `${r.rebate_dir === 'to' ? 'To' : 'From'} ${r.rebate_with ?? ''}` : '')

function Detailed({ s }: { s: SoaSheet }) {
  const t = s.sheet.totals
  return (
    <div className="hidden overflow-x-auto md:block">
      <table className="keep-end w-full min-w-[1000px]">
        <thead><tr className="border-y border-row-line bg-surface-head">
          <th className={`${th} pl-5`}>Booking no.</th><th className={th}>Containers</th><th className={th}>Freight</th>
          {['Sell', 'Buy', 'Payable to line', 'Rebate'].map((h) => <th key={h} className={`${th} text-right`}>{h}</th>)}<th className={th}>Rebate with</th>
          {['Incentive', 'Actual paid to line', 'Margin'].map((h, i) => <th key={h} className={`${th} text-right ${i === 2 ? 'pr-5' : ''}`}>{h}</th>)}
        </tr></thead>
        <tbody>{s.sheet.rows.map((r) => (
          <tr key={r.id} className="border-b border-row-line">
            <td className={`${td} pl-5`}><Ref r={r} /></td><td className={`${td} whitespace-nowrap`}>{r.mix}</td><td className={td}>{r.terms ? <Chip variant={r.terms === 'Collect' ? 'transit' : 'delivered'}>{r.terms}</Chip> : <Chip variant="customs">Not set</Chip>}</td>
            <td className={`${td} ${num} amt-sell`}>{r.sell ? amt(r.sell) : '–'}</td><td className={`${td} ${num} amt-buy`}>{r.buy ? amt(r.buy) : '–'}</td><td className={`${td} ${num} amt-line`}>{r.payable ? amt(r.payable) : '–'}</td>
            <td className={`${td} ${num} amt-rebate`}>{r.rebate ? amt(r.rebate) : '–'}</td><td className={td}>{rebateWith(r)}</td><td className={`${td} ${num} amt-incentive`}>{r.incentive ? amt(r.incentive) : '–'}</td>
            <td className={`${td} ${num}`}><LinePaid r={r} /></td><td className={`${td} ${num} pr-5`}><Margin r={r} /></td>
          </tr>))}</tbody>
        <tfoot><tr className="bg-surface-head text-[13px] font-semibold text-text">
          <td className="px-3 py-3 pl-5">Total</td><td className="whitespace-nowrap px-3 py-3" colSpan={2}>{mixOf(s.sheet.rows)}</td>
          <td className={`px-3 py-3 ${num}`}>{amt(t.sell)}</td><td className={`px-3 py-3 ${num}`}>{amt(t.buy)}</td><td className={`px-3 py-3 ${num}`}>{amt(t.payable)}</td><td colSpan={2} />
          <td className={`px-3 py-3 ${num}`}>{amt(t.incentive)}</td><td className={`px-3 py-3 ${num}`}>{amt(t.line_paid)}</td><td className={`px-3 py-3 pr-5 ${num}`}>{amt(t.margin)}</td>
        </tr></tfoot>
      </table>
      <p className="px-5 py-3 text-[12px] text-text-muted">Actual paid to line is read from the line's own freight invoice. Margin = sell − what the line charged + rebate − incentive; until that invoice is in, the typed buy is used.</p>
    </div>
  )
}

/** The same sheet on a phone: one block per booking, no sideways scrolling. */
function Phone({ s, detail, editable, busy, onTerms }: { s: SoaSheet; detail: boolean; editable: boolean; busy: boolean; onTerms: (r: SoaRow, v: Terms) => void }) {
  const t = s.sheet.totals
  const pair = (k: string, v: ReactNode) => <div key={k} className="flex justify-between gap-3"><dt className="text-text-muted">{k}</dt><dd className="text-right tabular-nums text-text">{v}</dd></div>
  return (
    <div className="md:hidden">
      {s.sheet.rows.map((r) => (
        <div key={r.id} className="border-t border-row-line px-4 py-3 text-[13px]">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0"><Ref r={r} /><p className="text-[12px] text-text-muted">{dmy(r.date)} · {r.mix} · {r.pol} → {r.pod}</p>{!detail && <p className="text-[12px] text-text-muted">{[r.shipper, r.consignee].filter(Boolean).join(' → ')}</p>}</div>
            <TermsChip r={r} editable={editable} busy={busy} onTerms={onTerms} />
          </div>
          <dl className="mt-2 space-y-1">
            {!detail && pair('ETD / arrived', `${dmy(r.etd) || '–'} / ${arrivedText(r) || '–'}`)}
            {pair('Sell / buy', `${r.sell ? amt(r.sell) : '–'} / ${r.buy ? amt(r.buy) : '–'}`)}
            {detail && pair('Payable to line', r.payable ? amt(r.payable) : '–')}
            {detail && pair('Actual paid to line', <LinePaid r={r} />)}
            {detail && r.rebate > 0 && pair(`Rebate ${rebateWith(r).toLowerCase().slice(0, 4)} ${r.rebate_with ?? ''}`, amt(r.rebate))}
            {detail && r.incentive > 0 && pair('Incentive', amt(r.incentive))}
            {pair('Margin actual', <Margin r={r} />)}
            {!detail && pair('Rebate to invoice', <Invoice r={r} />)}
          </dl>
        </div>
      ))}
      <div className="flex flex-wrap justify-between gap-2 border-t border-row-line bg-surface-head px-4 py-3 text-[13px] font-semibold text-text"><span>{t.bookings} booking{t.bookings === 1 ? '' : 's'} · {mixOf(s.sheet.rows)}</span><span className="tabular-nums">Rebate {amt(t.rebate)}</span></div>
    </div>
  )
}

/* ── small parts ────────────────────────────────────────────────────────── */
function StepChip({ step }: { step: ReturnType<typeof soaStep> }) { return <Chip variant={step === 'Settled' ? 'delivered' : step === 'Sent' ? 'arrived' : step === 'Approved' ? 'transit' : 'booked'}>{step}</Chip> }
function Note({ children }: { tone: 'warn'; children: ReactNode }) { return <p className="rounded-card border border-warning/40 bg-chip-customs-bg px-4 py-3 text-[13px] text-chip-customs-fg">{children}</p> }
function Line({ k, v }: { k: string; v: string }) { return <div className="flex justify-between gap-3 border-t border-row-line px-5 py-3"><dt className="text-text-muted">{k}</dt><dd className="whitespace-nowrap tabular-nums text-text">{v}</dd></div> }
export function CopyButtons({ label, title, onPick }: { label: string; title?: string; onPick: (k: 'excel' | 'pdf') => Promise<void> }) {
  const b = 'inline-flex h-9 items-center px-3 text-[13px] font-semibold hover:bg-surface-2 max-md:h-10'
  return (
    <span title={title} role="group" aria-label={label} className="inline-flex items-center overflow-hidden rounded-btn border border-line bg-surface text-body">
      <span className="px-3 text-[13px] font-medium text-text-2">{label}</span>
      <button type="button" className={`${b} border-l border-line`} aria-label={`${label} as Excel`} onClick={() => void onPick('excel')}>Excel</button>
      <button type="button" className={`${b} border-l border-line`} aria-label={`${label} as PDF`} onClick={() => void onPick('pdf')}>PDF</button>
    </span>
  )
}
function Entries({ list, editable, busy, none, onRemove, onPaper, onNote }: { onNote?: (ok: boolean, text: string) => void; list: SoaEntry[]; editable: boolean; busy: boolean; none: string; onRemove: (e: SoaEntry) => void; onPaper: (e: SoaEntry) => void }) {
  if (!list.length) return <p className="border-t border-row-line px-5 py-4 text-[13px] text-text-muted">{none}</p>
  return <ul>{list.map((e) => (
    <li key={e.id} className="flex !flex-nowrap items-start justify-between gap-3 border-t border-row-line px-5 py-3 text-[13px]">
      <div className="min-w-0">
        <p className="font-semibold text-text">{[e.ref, e.what].filter(Boolean).join(' · ')}</p>
        {e.note_id ? <p className="text-[12px] text-text-muted">{dmy(e.asked_on)} · <AgentNoteButtons id={e.note_id} canCancel={editable} onChanged={(said) => onNote?.(true, said)} onError={(t) => onNote?.(false, t)} /></p> : <p className="text-[12px] text-text-muted">{e.asked_on ? `Asked ${dmy(e.asked_on)}` : 'No date'} · {e.paper_path ? <button type="button" className="text-link hover:underline max-md:min-h-[40px]" onClick={() => onPaper(e)}>agent's paper</button> : <span className="text-warning">no paper from the agent</span>}</p>}
      </div>
      <div className="shrink-0 text-right"><p className="font-semibold tabular-nums text-text">USD {amt(e.amount)}</p>{editable && !e.note_id && <button type="button" disabled={busy} className="text-[12px] text-link hover:underline max-md:min-h-[40px]" onClick={() => onRemove(e)}>Remove</button>}</div>
    </li>))}</ul>
}
function Opening({ value, busy, onSave }: { value: number | null; busy: boolean; onSave: (n: number) => void }) {
  const [v, setV] = useState(value === null ? '' : String(value))
  useEffect(() => { setV(value === null ? '' : String(value)) }, [value])
  const n = Number(v), dirty = v.trim() !== '' && Number.isFinite(n) && n !== value
  return (
    <div className="flex items-center justify-between gap-3 border-t border-row-line px-5 py-2.5"><dt className="text-text-muted">Previous balance</dt>
      <dd className="flex items-center gap-2">{dirty && <button type="button" disabled={busy} className="min-h-[40px] text-[13px] font-semibold text-link hover:underline" onClick={() => onSave(n)}>Save</button>}
        <input aria-label="Previous balance in USD" inputMode="decimal" placeholder="0.00" value={v} onChange={(e) => setV(e.target.value.replace(/[^0-9.-]/g, ''))} className={`${input} !w-28 text-right tabular-nums`} /></dd></div>
  )
}

/** One question with one box: approve (previous balance), reopen, mark as sent, cancel the debit note. */
function TextAsk({ title, body, label, ok, onOk, onClose, initial = '', optional, type = 'text' }: { title: string; body: ReactNode; label: string; ok: string; onOk: (v: string) => void | Promise<void>; onClose: () => void; initial?: string; optional?: boolean; type?: 'text' | 'number' }) {
  const [v, setV] = useState(initial)
  const good = optional || (type === 'number' ? v.trim() !== '' && Number.isFinite(Number(v)) : v.trim() !== '')
  return (
    <Modal open onClose={onClose} title={title} footer={<><Button variant="secondary" className={tapBtn} onClick={onClose}>Back</Button><Button className={tapBtn} disabled={!good} why={type === 'number' ? 'Type the previous balance' : 'Type a reason'} onClick={() => onOk(v.trim())}>{ok}</Button></>}>
      <p className="mb-4 text-[13px] text-text-2">{body}</p>
      <label className="block text-[13px] text-text-muted">{label}<input autoFocus className={`${input} mt-1.5`} inputMode={type === 'number' ? 'decimal' : undefined} value={v} onChange={(e) => setV(type === 'number' ? e.target.value.replace(/[^0-9.-]/g, '') : e.target.value)} /></label>
    </Modal>
  )
}

function CreditDialog({ agentId, monthStart, company, rows, onClose, onDone }: { agentId: string; monthStart: string; company: string; rows: SoaRow[]; onClose: () => void; onDone: () => void | Promise<void> }) {
  const [kind, setKind] = useState<'Paid to agent' | 'Extra charge'>('Paid to agent')
  const [booking, setBooking] = useState(''), [what, setWhat] = useState(''), [value, setValue] = useState(''), [asked, setAsked] = useState(todayIst()), [paper, setPaper] = useState<File | null>(null), [err, setErr] = useState('')
  const credit = kind === 'Paid to agent'
  const save = async () => {
    const n = Number(value)
    if (!what.trim()) { setErr('Type what it is for.'); return }
    if (!(n > 0)) { setErr('Type an amount more than zero.'); return }
    if (paper && paper.size > 15 * 1024 * 1024) { setErr('The file is over 15 MB.'); return }
    setErr('')
    let path: string | null = null
    if (paper) {
      path = `${company}/soa/${agentId}/credit-${Date.now()}-${paper.name.replace(/[^A-Za-z0-9._-]+/g, '_')}`
      const up = await supabase.storage.from('ff-doc-files').upload(path, paper, { upsert: false, contentType: paper.type || 'application/octet-stream' })
      if (up.error) { setErr(up.error.message); return }
    }
    const { error } = await supabase.from('soa_agent_extras').insert({ agent_id: agentId, month: monthStart, kind, ff_shipment_id: booking || null, narration: what.trim(), currency: 'USD', amount: Math.round(n * 100) / 100, asked_on: asked || null, paper_path: path, paper_name: paper?.name ?? null })
    if (error) { if (path) await supabase.storage.from('ff-doc-files').remove([path]); setErr(error.message); return }
    await onDone()
  }
  const lab = 'block text-[13px] text-text-muted'
  return (
    <Modal open onClose={onClose} title={credit ? 'Add a credit' : 'Add a charge to the agent'} footer={<><Button variant="secondary" className={tapBtn} onClick={onClose}>Back</Button><Button className={tapBtn} onClick={() => save()}>Add</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={`${lab} sm:col-span-2`}>What is it<select className={`${input} mt-1.5`} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}><option value="Paid to agent">Credit the agent asked for (taken off the net)</option><option value="Extra charge">Other charge to the agent (goes on the debit note)</option></select></label>
        <label className={lab}>Booking<select className={`${input} mt-1.5`} value={booking} onChange={(e) => setBooking(e.target.value)}><option value="">The whole month</option>{rows.map((r) => <option key={r.id} value={r.id}>{r.ref}{r.terms ? ` · ${r.terms}` : ''}</option>)}</select></label>
        <label className={lab}>Amount (USD)<input className={`${input} mt-1.5 text-right tabular-nums`} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value.replace(/[^0-9.-]/g, ''))} placeholder="0.00" /></label>
        <label className={`${lab} sm:col-span-2`}>For<input className={`${input} mt-1.5`} value={what} onChange={(e) => setWhat(e.target.value)} placeholder="Freight paid by the agent" /><span className="mt-1 block text-[12px]">The agent reads this on their copy.</span></label>
        <div className={lab}>{credit ? 'Asked on' : 'Date'}<DateInput className="mt-1.5" value={asked} onChange={setAsked} max={todayIst()} aria-label="Asked on" /></div>
        <label className={lab}>The agent's paper<input type="file" accept=".pdf,.jpg,.jpeg,.png,.xlsx,.xls" className="mt-1.5 block w-full text-[13px]" onChange={(e) => setPaper(e.target.files?.[0] ?? null)} /></label>
      </div>
      {err && <p role="alert" className="mt-3 text-[13px] text-danger">{err}</p>}
    </Modal>
  )
}
