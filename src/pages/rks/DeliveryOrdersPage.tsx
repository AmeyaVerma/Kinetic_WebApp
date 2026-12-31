import { etaAsc } from '../../lib/etaOrder'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { useAccess } from '../../lib/access'
import { useFeature, useFeaturesRead } from '../../lib/features'
import { useCompanyKind } from '../../lib/company'
import { useModuleOpen } from '../../components/layout/routeAccess'
import { useAuthStore } from '../../store/useAuthStore'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { supabase } from '../../lib/supabaseClient'
import { useBackState } from '../../lib/backState'
import { downloadXlsx, sheetBrand } from '../../lib/dsrDownload'
import { doChips, doNotOut, doOrder, doTurn, freeDayTone, isMine, whoName, type DoRow, type DoTurn } from '../../lib/deliveryOrders'
import { shortDate } from '../../lib/myWork'
import { clearLinePaid, markLinePaid, releaseDo } from '../../lib/quickSteps'
import { LEAVE_MS, inHeldOrder, rksMotion } from '../../lib/doneMotion'
import { useSlide } from '../../components/ui/doneMotion'
import { Card, OpsPage } from '../../components/ops/ui'
import { useDeliveryOrders, useMyLanes } from '../../components/ops/useDeliveryOrders'
import { StepDot, WorkButton, WorkPill } from '../../components/ops/WorkPills'
import { fmtDay, plural, todayIso } from '../../components/ops/format'

/**
 * Delivery orders (RKS audit F187, mockup 4): sea imports from 10 days before arrival until every container is back, the seven facts of each DO and whose
 * turn it is, so nobody has to ask three people. The facts come from what is already entered (SQL 3383); the release keeps its block in the database.
 */
export function DeliveryOrdersPage() {
  const access = useAccess()
  const lanes = useMyLanes()
  const on = useFeature('delivery_orders'), read = useFeaturesRead()
  if (!lanes.loaded || !read) return null
  if (!on) return <Navigate to="/home" replace />
  if (!lanes.admin && !access.can('rb.lifecycle.view')) return <Navigate to="/home" replace />
  return <List />
}

const COLS = ["Line's invoice in", 'Our invoice sent', 'Customer paid', 'Line paid', 'DO in', 'DO released'] as const
const dayOr = (d: string | null, on: string, off: string) => (d ? `${on} ${shortDate(d)}` : off)

function steps(r: DoRow, t: DoTurn) {
  const sent = !r.missing.length && !r.approval && !r.unsent
  return [
    { on: !!r.line_inv_on, alert: t.act === 'upload' && !r.line_inv_on, label: dayOr(r.line_inv_on, "Line's local invoice came in on", r.line_freight_on ? "Only the line's freight invoice is in" : "Line's invoice not in yet") },
    { on: sent, label: r.missing.length ? `Our ${r.missing.join(' and ')} invoice is not made` : r.approval ? 'Proforma waits for approval' : r.unsent ? 'Proforma not sent for approval' : 'Our invoices are made' },
    { on: r.paid, label: !r.paid ? 'Customer has not paid the freight and local invoices' : r.extra_open ? `Freight and local paid. Additional still to be paid: ${r.extra_open}` : 'Customer has paid' },
    { on: !!r.line_paid_on, label: dayOr(r.line_paid_on, 'Line paid on', 'Line not marked as paid') },
    { on: !!r.do_in_on, label: dayOr(r.do_in_on, 'DO came in on', 'DO not in yet') },
    { on: !!r.do_out_on, label: dayOr(r.do_out_on, 'DO released on', 'DO not released') },
  ]
}
const about = (r: DoRow) => [r.customer, r.boxes, r.do_out_on ? `${r.back} of ${r.n} empty back` : r.arrived_on ? `arrived ${shortDate(r.arrived_on)}` : r.eta ? `ETA ${shortDate(r.eta)}` : 'no ETA'].filter(Boolean).join(' · ')

function List() {
  // Kinetic: these are its freight imports; an NVOCC import gets our own numbered DO on the DO desk
  const kl = useCompanyKind() === 'kinetic', open = useModuleOpen()
  const lanes = useMyLanes()
  const { data, err, reload } = useDeliveryOrders()
  // Home and Everything open the arrived ones whose DO is not out (?show=notout); the chip stands only then
  const [sp] = useSearchParams(), asks = sp.get('show') === 'notout'
  const [pick, setPick] = useBackState<string>('rks-do.pick', asks ? 'notout' : 'all')
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null)
  const [asked, setAsked] = useState<Set<string>>(new Set())
  const company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const logo = useCompanyBrand().logoUrl
  const today = todayIso()
  const people = data?.people ?? {}
  const rows = useMemo(() => [...(data?.rows ?? [])].sort((a, b) => etaAsc(a.eta, b.eta) || doOrder(a, b)), [data])
  // the paper itself: a DO ready to be released with no DO file on the booking is told beside its button, it does not stop the release
  const toRelease = useMemo(() => rows.filter((r) => doTurn(r, today).act === 'release').map((r) => r.id), [rows, today])
  const [withFile, setWithFile] = useState<Set<string> | null>(null)
  useEffect(() => {
    let live = true
    if (!toRelease.length) return
    void supabase.from('ff_doc_files').select('ff_shipment_id').eq('slot', 'DO').in('ff_shipment_id', toRelease).then(({ data: d, error }) => { if (live) setWithFile(error ? null : new Set(((d as { ff_shipment_id: string }[]) ?? []).map((x) => x.ff_shipment_id))) })
    return () => { live = false }
  }, [toRelease])
  const noFile = (r: DoRow, t: DoTurn) => t.act === 'release' && withFile && !withFile.has(r.id)
    ? <span className="mt-1 block text-[12.5px] text-wa" data-testid="no-do-file">No DO file on this booking</span> : null
  const chips = useMemo(() => { const l = doChips(rows, data?.people ?? {}, lanes, today); return asks ? [...l, { key: 'notout', label: 'Arrived, not released', n: rows.filter(doNotOut).length, mine: false }] : l }, [rows, data, lanes, today, asks])
  const on = chips.some((c) => c.key === pick) ? pick : 'all'
  // by POD ETA (Siddharth, 31 Dec), the last free day breaks a tie; the Mine chip still picks out one's own
  const all = rows.map((r) => ({ r, t: doTurn(r, today) }))
  const now = all.filter(({ r, t }) => on === 'all' || on === 'notout' && doNotOut(r) || (on === 'mine' ? isMine(t.who, lanes) : t.who === on))

  /**
   * What the press on this screen did (25 Dec): the row stays where it is while its new tick draws itself, then slides to its new place, or out when it no
   * longer belongs to the chip. Only the order waits, for a moment; the save, the figures and the buttons do not.
   */
  const slide = useSlide<HTMLDivElement>()
  const [held, setHeld] = useState<{ ids: string[]; step?: { id: string; i: number }; out?: string[] } | null>(null)
  const shown = inHeldOrder(all, now, held?.ids ?? null, (x) => x.r.id)
  const turn = useRef(0), timer = useRef(0), nowIds = useRef<string[]>([]), seenIds = useRef<string[]>([])
  nowIds.current = now.map((x) => x.r.id); seenIds.current = shown.map((x) => x.r.id)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  /** `i`: the step this press is to tick. */
  const act = async (id: string, work: Promise<string>, i?: number) => {
    setMsg(null)
    const mine = ++turn.current, was = data?.rows.find((r) => r.id === id)
    window.clearTimeout(timer.current)
    if (rksMotion()) setHeld({ ids: seenIds.current })
    let got = null, why = ''
    try { why = await work; if (why) setMsg({ text: why, bad: true }); got = await reload() } finally {
      if (turn.current === mine) {
        const r = got?.rows.find((x) => x.id === id)
        const ticked = !why && i !== undefined && !!was && !!r && !steps(was, doTurn(was, today))[i].on && steps(r, doTurn(r, today))[i].on
        const settle = () => { slide.arm(id); setHeld(null) }
        if (!rksMotion()) setHeld(null)
        else {
          if (ticked) setHeld((h) => h && { ...h, step: { id, i: i! } })
          timer.current = window.setTimeout(() => {
            // every row that no longer belongs here goes together: two pressed quickly leave as two
            const out = seenIds.current.filter((x) => !nowIds.current.includes(x))
            if (!out.length) { settle(); return }
            setHeld((h) => h && { ...h, out })
            timer.current = window.setTimeout(settle, LEAVE_MS)
          }, ticked ? 650 : 0)
        }
      }
    }
  }
  const choose = (k: string) => { turn.current++; window.clearTimeout(timer.current); setHeld(null); setPick(k) }
  const fresh = (r: DoRow, i: number) => held?.step?.id === r.id && held.step.i === i
  const remind = async (r: DoRow, t: DoTurn) => {
    setMsg(null)
    const { data: d, error } = await supabase.rpc('rks_do_remind', { p_ff: r.id, p_lane: t.who })
    if (error) { setMsg({ text: error.message, bad: true }); return }
    setAsked((s) => new Set(s).add(r.id))
    setMsg({ text: d === 'already' ? `${whoName(t.who, people)} was already reminded of ${r.ref} today.` : `${whoName(t.who, people)} is reminded of ${r.ref}.` })
  }
  // a mark pressed by mistake can be taken back until the DO is out, not only in the 10 seconds of Undo
  const takeBack = (r: DoRow) => r.line_paid_mark && r.line_paid_on && !r.do_out_on && data?.may_mark_paid
    ? <button type="button" aria-label={`Take back: the line of ${r.ref} is not paid`} className="min-h-7 text-[12.5px] font-semibold text-link hover:underline max-lg:min-h-10"
        onClick={() => { if (window.confirm(`${r.ref}: mark the line as not paid?`)) void act(r.id, clearLinePaid(r.id)) }}>Take back</button> : null
  const button = (r: DoRow, t: DoTurn) => {
    const mine = isMine(t.who, lanes) || (lanes.admin && !!data)
    if (t.act === 'release' && mine && data?.may_release) return <WorkButton main onClick={() => act(r.id, releaseDo(r.id, r.ref, () => void act(r.id, Promise.resolve(''))), 5)} label={`Release the DO of ${r.ref}`}>Release DO</WorkButton>
    if (t.act === 'line_paid' && isMine(t.who, lanes)) return <WorkButton main onClick={() => act(r.id, markLinePaid(r.id, r.ref, () => void act(r.id, Promise.resolve(''))), 3)} label={`The line is paid for ${r.ref}`}>Line is paid</WorkButton>
    if (t.act === 'containers') return <WorkButton to={`/mnr-tracking/${r.id}`} label={`Containers of ${r.ref}`}>Containers</WorkButton>
    if (t.act === 'upload' && isMine(t.who, lanes)) return <WorkButton to={`/freight/${r.id}?tab=documents`} label={`Upload for ${r.ref}`}>Upload</WorkButton>
    if (t.act === 'invoice' && isMine(t.who, lanes)) return <WorkButton to={`/freight/${r.id}?tab=invoicing`} label={`Invoices of ${r.ref}`}>Invoices</WorkButton>
    if ((t.who === 'documents' || t.who === 'accounts') && people[t.who]?.id && !isMine(t.who, lanes)) return <WorkButton disabled={asked.has(r.id)} onClick={() => remind(r, t)} label={`Remind ${whoName(t.who, people)} of ${r.ref}`}>{asked.has(r.id) ? 'Reminded' : 'Remind'}</WorkButton>
    return <WorkButton to={`/freight/${r.id}?tab=lifecycle`} label={`Open ${r.ref}`}>Open</WorkButton>
  }
  const turnPill = (t: DoTurn) => {
    const mine = isMine(t.who, lanes)
    return <WorkPill tone={mine ? 'danger' : t.who === 'customer' || t.who === 'line' || t.who === 'hold' ? 'muted' : 'accent'}>{mine ? 'You' : whoName(t.who, people)}{`: ${t.text}`}</WorkPill>
  }
  const free = (r: DoRow) => {
    const tone = freeDayTone(r.last_free_day, today)
    return tone ? <WorkPill tone={tone}>{shortDate(r.last_free_day!)}</WorkPill> : <span className="text-[13px] text-text-muted">{r.started ? 'Free days not set' : 'After discharge'}</span>
  }
  const excel = async () => setMsg({ text: await downloadXlsx({
    title: 'Delivery orders', noGroups: true, subtitle: [`${plural(shown.length, 'booking')} · ${fmtDay(today)}`], ...sheetBrand(company, logo),
    cols: ['Booking', 'Customer', 'Containers', 'ETA', 'Arrived', ...COLS, 'Last free day', 'Empty back', 'Waiting on', 'For'].map((label) => ({ label, group: '' })),
    rows: shown.map(({ r, t }) => [r.ref, r.customer ?? '', r.boxes ?? '', r.eta ? fmtDay(r.eta) : '', r.arrived_on ? fmtDay(r.arrived_on) : '', r.line_inv_on ? fmtDay(r.line_inv_on) : 'No', steps(r, t)[1].on ? 'Yes' : 'No', r.paid ? 'Yes' : 'No',
      r.line_paid_on ? fmtDay(r.line_paid_on) : 'No', r.do_in_on ? fmtDay(r.do_in_on) : 'No', r.do_out_on ? fmtDay(r.do_out_on) : 'No', r.last_free_day ? fmtDay(r.last_free_day) : '', `${r.back} of ${r.n}`, whoName(t.who, people), t.text]),
  }, `Delivery orders ${today}.xlsx`), bad: true })

  return (
    <OpsPage title="Delivery orders" sub={kl ? 'Freight imports, until every container is back' : 'Imports from 10 days before arrival until every container is back'}
      actions={<button type="button" data-own-excel className="ops-btn min-h-10" disabled={!shown.length} onClick={() => void excel()}>Excel</button>}>
      {msg?.text && <p role={msg.bad ? 'alert' : 'status'} className={`rounded-card border border-border bg-surface px-4 py-3 text-[13.5px] font-medium ${msg.bad ? 'text-er' : 'text-ok'}`} data-testid="do-message">{msg.text}</p>}
      <Card>
        <div className="flex flex-wrap gap-2 px-4 pb-3 pt-4 sm:px-6" role="group" aria-label="Whose turn" data-testid="do-chips">
          {chips.map((c) => (
            <button key={c.key} type="button" aria-pressed={on === c.key} onClick={() => choose(c.key)}
              className={`inline-flex min-h-8 items-center rounded-full px-3.5 text-[13px] font-semibold max-md:min-h-10 ${on === c.key ? 'bg-primary text-primary-ink' : c.mine ? 'bg-ers text-er' : 'bg-surface-2 text-text-2 hover:bg-accent-tint'}`}>{c.label}&nbsp;{data ? c.n : '–'}</button>
          ))}
        </div>
        {data === undefined ? <div className="space-y-3 px-6 pb-6" aria-busy="true">{[1, 2, 3, 4].map((i) => <span key={i} className="shimmer block h-12 rounded-chip" />)}</div>
          : data === null ? <p className="px-6 pb-8 pt-2 text-[13.5px] text-er">{err || 'The delivery orders could not be read. Reload to try again.'}</p>
          : !shown.length ? <p className="px-6 pb-10 pt-4 text-center text-[13.5px] text-text-muted">No delivery order is open.</p>
          : <div ref={slide.box}>
            <div className="overflow-x-auto max-lg:hidden"><table className="w-full border-collapse text-left text-[13.5px]" data-testid="do-table">
              <thead><tr className="border-y border-border bg-surface-head text-[13px] text-text-muted">
                <th className="py-2.5 pl-6 pr-3 font-medium">Booking</th>{COLS.map((c) => <th key={c} className="px-2 py-2.5 font-medium">{c}</th>)}<th className="px-2 py-2.5 font-medium">Last free day</th><th className="px-2 py-2.5 font-medium">Waiting on</th><th className="py-2.5 pl-2 pr-6"><span className="sr-only">Action</span></th>
              </tr></thead>
              <tbody className="divide-y divide-border">
                {shown.map(({ r, t }) => (
                  <tr key={r.id} data-slide={`t${r.id}`} className={`hover:bg-accent-tint/40 ${held?.out?.includes(r.id) ? 'dm-leave' : ''}`}>
                    <td className="max-w-[270px] py-3 pl-6 pr-3"><Link to={`/freight/${r.id}?tab=lifecycle`} className="font-semibold text-text hover:underline">{r.ref}</Link><span className="block text-[12.5px] text-text-muted">{about(r)}</span>{r.extra_open && <span className="block text-[12.5px] text-text-muted" data-testid="do-extra">Additional still to be paid: {r.extra_open}</span>}</td>
                    {steps(r, t).map((s, i) => <td key={i} className="px-2 py-3"><StepDot {...s} fresh={fresh(r, i)} />{i === 3 && <div>{takeBack(r)}</div>}</td>)}
                    <td className="whitespace-nowrap px-2 py-3">{free(r)}</td>
                    <td className="px-2 py-3">{turnPill(t)}</td>
                    <td key={t.act} className="py-3 pl-2 pr-6 text-right">{button(r, t)}{noFile(r, t)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            <ul className="divide-y divide-border border-t border-border lg:hidden" data-testid="do-cards">
              {shown.map(({ r, t }) => (
                <li key={r.id} data-slide={`c${r.id}`} className={`space-y-3 px-4 py-4 ${held?.out?.includes(r.id) ? 'dm-leave' : ''}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0"><Link to={`/freight/${r.id}?tab=lifecycle`} className="inline-block py-0.5 text-[15px] font-semibold text-text">{r.ref}</Link><span className="block text-[13px] text-text-muted">{about(r)}</span>{r.extra_open && <span className="block text-[13px] text-text-muted">Additional still to be paid: {r.extra_open}</span>}</div>
                    <div key={t.act} className="shrink-0 text-right">{button(r, t)}{noFile(r, t)}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">{turnPill(t)}</div>
                  <ol className="flex gap-1 text-center text-[11.5px] leading-tight text-text-muted">
                    {steps(r, t).map((s, i) => <li key={i} className="flex min-w-0 flex-1 flex-col items-center gap-1"><StepDot {...s} fresh={fresh(r, i)} />{["Line's invoice", 'Our invoice', 'Cust. paid', 'Line paid', 'DO in', 'DO out'][i]}</li>)}
                  </ol>
                  <p className="flex flex-wrap items-center gap-2 text-[13px] text-text-muted">Last free day {free(r)}{takeBack(r) && <span className="ml-auto">Line paid: {takeBack(r)}</span>}</p>
                </li>
              ))}
            </ul>
          </div>}
      </Card>
      {kl && open('do_desk') && <p className="px-1 text-[13px] text-text-muted">NVOCC delivery orders, which we issue ourselves, are on the <Link className="font-semibold text-link hover:underline" to="/documents?tab=do">DO desk</Link>.</p>}
      <p className="px-1 text-[12.5px] text-text-muted">A DO can be released once the freight invoice and the local invoice are paid. An additional local invoice can be paid later. An Admin can release it earlier, with a reason, on the booking's Lifecycle.</p>
    </OpsPage>
  )
}
