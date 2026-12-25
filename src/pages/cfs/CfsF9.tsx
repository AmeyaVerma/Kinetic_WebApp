import { withWish } from '../../lib/season'
import { arrivalWords } from '../../components/ops/format'
import { useState, type CSSProperties, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { InHero } from '../../components/ui/heroSlot'
import { OpsPage, Stat } from '../../components/ops/ui'
import { firstName } from '../../lib/firstName'
import { useCurrentUser } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import { PageLoading } from '../../components/ui/Loading'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { PageHeader } from '../../components/ui/PageHeader'
import { Button } from '../../components/ui/Button'
import { toast } from '../../components/ui/Toast'
import { useYard } from '../../lib/cfs/yard'
import { useConfig, useRows, fmtDate, fmtDT, inr, daysBetween, todayIso } from '../../lib/cfs/core'
import { Card, Chip, ErrorLine, Note, Table, Td, Tr, useCan } from '../../components/cfs/ui'
import { FxMeters, FxPanel, FxSplit, FxTodo, FxWeek, type Meter, type SplitPart, type TodoItem, type WeekDay, type WeekItem } from '../../components/cfs/FxCards'
import { NotInZohoCard } from '../../components/cfs/NotInZoho'

interface Appr { id: string; kind: string; title: string; reason: string | null; status: 'pending' | 'approved' | 'rejected'; requested_by_name: string | null; decided_by_name: string | null; created_at: string }

export function CfsApprovalsPage() {
  const rows = useRows<Appr>('cfs_approvals', { order: 'created_at', limit: 1000 })
  const can = useCan(); const me = useAuthStore((s) => s.profile?.name ?? null)
  const [err, setErr] = useState<string | null>(null)
  const decide = async (a: Appr, status: 'approved' | 'rejected') => {
    const { error } = await supabase.from('cfs_approvals').update({ status, decided_by_name: me }).eq('id', a.id)
    if (error) setErr(error.message); else { toast(`Request ${status}`); rows.reload() }
  }
  return (
    <>
      <PageHeader title="Approvals" subtitle="Requests that need an Admin." />
      <ErrorLine msg={err ?? rows.error} />
      <BillsAndMastersToDecide />
      <Table head={['Request', 'Reason', 'By', 'When', 'Status', '']} loading={rows.loading} empty="Nothing to approve.">
        {rows.rows.map((a) => <Tr key={a.id}><Td bold>{a.title}</Td><Td>{a.reason}</Td><Td>{a.requested_by_name}</Td><Td>{fmtDT(a.created_at)}</Td><Td><Chip tone={a.status === 'approved' ? 'green' : a.status === 'rejected' ? 'red' : 'amber'}>{a.status}</Chip></Td>
          <Td>{a.status === 'pending' && can('cfs.approvals.use') && <div className="flex gap-1"><Button size="sm" onClick={() => decide(a, 'approved')}>Approve</Button><Button size="sm" variant="secondary" onClick={() => decide(a, 'rejected')}>Reject</Button></div>}</Td></Tr>)}
      </Table>
    </>
  )
}

/** 2440 (RKS way): purchase bills waiting for approval and new master entries an Admin looks at, beside the other requests. */
function BillsAndMastersToDecide() {
  const nav = useNavigate(); const can = useCan()
  const bills = useRows<{ id: string; bill_no: string; vendor_name: string; total: number; created_by_name: string | null; status: string | null; bill_date: string }>('cfs_bills', { build: (q) => q.eq('status', 'entered'), limit: 500 })
  const seen = ['cfs_customers', 'cfs_vendors', 'cfs_parties', 'cfs_lines', 'cfs_vessels', 'cfs_charges'].map((t) => ({ t, r: useRows<{ id: string }>(t, { select: 'id', build: (q) => q.eq('review_status', 'review'), limit: 1000 }) })) // eslint-disable-line react-hooks/rules-of-hooks
  const tabOf: Record<string, [string, string]> = { cfs_customers: ['customers', 'customers'], cfs_vendors: ['vendors', 'vendors'], cfs_parties: ['parties', 'CHAs, shippers, consignees'], cfs_lines: ['lines', 'shipping lines'], cfs_vessels: ['vessels', 'vessels'], cfs_charges: ['charges', 'charges'] }
  const rev = seen.filter((x) => x.r.rows.length)
  if (!bills.rows.length && !rev.length) return null
  return (
    <div className="mb-5 grid gap-4 lg:grid-cols-2">
      {bills.rows.length > 0 && can('cfs.bills.view') && <Card title="Purchase bills to approve" right={`${bills.rows.length}`} pad={false}>
        <Table head={['Bill', 'Vendor', 'Total', 'By']}>{bills.rows.map((b) => <Tr key={b.id} onClick={() => nav('/cfs/bills')}><Td bold>{b.bill_no}</Td><Td>{b.vendor_name}</Td><Td right>{inr(b.total)}</Td><Td>{b.created_by_name}</Td></Tr>)}</Table></Card>}
      {rev.length > 0 && <Card title="New master entries to look at">
        <ul className="space-y-1 text-[13.5px]">{rev.map((x) => <li key={x.t}><button type="button" className="font-medium text-accent hover:underline" onClick={() => nav(`/cfs/masters?tab=${tabOf[x.t][0]}`)}>{x.r.rows.length} new {tabOf[x.t][1]}</button></li>)}</ul>
        <p className="mt-2 text-[12.5px] text-mut">Added by staff and usable already. Approve or decline them in Masters.</p></Card>}
    </div>
  )
}

interface Txn { id: string; txn_date: string; narration: string | null; ref: string | null; debit: number; credit: number; balance: number | null; match_status: string; suggested_invoice_id: string | null; fed_at: string }
export function CfsBankPage() {
  const tx = useRows<Txn>('cfs_bank_txns', { order: 'txn_date', limit: 2000 }); const cfg = useConfig(); const can = useCan(); const me = useAuthStore((s) => s.profile?.name ?? null)
  const [err, setErr] = useState<string | null>(null)
  const last = tx.rows.reduce((m, t) => (t.fed_at > m ? t.fed_at : m), '')
  const late = last ? (daysBetween(last, todayIso()) ?? 0) >= 2 : true
  const pv = useRows<{ key: string; value: string | null }>('cfs_private'); const acNo = pv.rows.find((x) => x.key === 'bank_account')?.value ?? ''
  const acct = acNo ? '•••• ' + acNo.slice(-4) : 'not set'
  const act = async (t: Txn, s: 'approved' | 'rejected') => {
    const { error } = await supabase.from('cfs_bank_txns').update({ match_status: s, matched_by_name: me }).eq('id', t.id)
    if (error) setErr(error.message); else tx.reload()
  }
  return (
    <>
      <PageHeader title="Bank (view only)" subtitle={`${cfg.map.bank_name || 'Bank'} · account ${acct} · IFSC ${cfg.map.bank_ifsc || 'not set'}. Nothing here moves money.`} />
      <ErrorLine msg={err ?? tx.error} />
      <Note tone={late ? 'amber' : 'green'}>{last ? `Last bank feed ${fmtDT(last)}.` : 'No bank feed received yet: the Zoho feed is not connected.'}{late && last ? ' The feed is late.' : ''}</Note>
      <Table head={['Date', 'Narration', 'Ref', 'Debit', 'Credit', 'Match', '']} loading={tx.loading} empty="No transactions.">
        {tx.rows.map((t) => <Tr key={t.id}><Td>{fmtDate(t.txn_date)}</Td><Td>{t.narration}</Td><Td>{t.ref}</Td><Td right>{t.debit ? inr(t.debit) : ''}</Td><Td right>{t.credit ? inr(t.credit) : ''}</Td><Td><Chip tone={t.match_status === 'approved' ? 'green' : t.match_status === 'suggested' ? 'amber' : 'gray'}>{t.match_status}</Chip></Td>
          <Td>{t.match_status === 'suggested' && can('cfs.bank.use') && <div className="flex gap-1"><Button size="sm" onClick={() => act(t, 'approved')}>Approve</Button><Button size="sm" variant="secondary" onClick={() => act(t, 'rejected')}>Reject</Button></div>}</Td></Tr>)}
      </Table>
    </>
  )
}

const STAGGER = { ['--m-step' as string]: '40ms' } as CSSProperties
const greeting = () => {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date()))
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}
const todayLong = () => withWish(new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date()))

export function CfsHome() {
  const y = useYard(); const can = useCan(); const access = useAccess(); const nav = useNavigate(); const user = useCurrentUser()
  const appr = useRows<Appr>('cfs_approvals', { limit: 500 })
  const pend = appr.rows.filter((a) => a.status === 'pending').length
  const portRed = y.port.filter((r) => (daysBetween(r.c.port_in_date, y.today) ?? 0) > y.redDays)
  const month = y.today.slice(0, 7)
  const inM = y.rows.filter((r) => r.c.cfs_in_date?.slice(0, 7) === month).length; const outM = y.out.filter((r) => r.c.cfs_out_date?.slice(0, 7) === month).length
  // Full check #16 and #17: a tile, a work line or the chart shows only when the person holds the tick of the screen it opens (the same ticks CfsRoutes checks).
  // Staff with no ticks see Home with a line saying so, not every number.
  const may = (to: string): boolean => {
    const keys: Record<string, string[]> = {
      '/cfs/job-orders': ['cfs.jo.view'], '/cfs/pipeline': ['cfs.pipeline.view'], '/cfs/port': ['cfs.port.view'], '/cfs/in-cfs': ['cfs.incfs.view'],
      '/cfs/customs': ['cfs.customs.view'], '/cfs/out': ['cfs.out.view'], '/cfs/reports': ['cfs.reports.view', 'cfs.unbilled.view'], '/cfs/approvals': ['cfs.approvals.view'],
    }
    return (keys[to] ?? []).some((k) => can(k))
  }
  const gate = may('/cfs/in-cfs') || may('/cfs/out')
  const overFree = y.inCfs.filter((r) => (y.fd(r)?.left ?? 0) < 0)
  // Siddharth 20 Dec ("like rks, some data should be shown in glass mode with the bg in fedrex home too"): the RKS Home layout.
  // Greeting and date in the band, the four key numbers as RKS glass figure cards on the band, the rest on the page below,
  // with the same figure card (ops/ui Stat) and panel (ops/ui Card) RKS Home uses.
  const ld = y.loading
  const v = (n: number) => (ld ? undefined : n)
  const first = firstName(user?.name)
  const hero: ReactNode[] = [
    may('/cfs/job-orders') && <Stat key="jo" label="Live job orders" value={v(y.list.filter((j) => !j.closed && !(j as typeof j & { cancelled_at?: string | null }).cancelled_at).length)} note={ld ? '' : `${y.notMailed.length} ready, not mailed to the CFS`} to="/cfs/job-orders" />,
    may('/cfs/port') && <Stat key="port" label="At the port" value={v(y.port.length)} tone={portRed.length ? 'danger' : undefined} note={ld ? '' : `${portRed.length} over ${y.redDays} days`} to="/cfs/port" />,
    may('/cfs/in-cfs') && <Stat key="in" label="In CFS" value={v(y.inCfs.length)} note={ld ? '' : `${y.teu} TEU in the yard`} to="/cfs/in-cfs" />,
    may('/cfs/in-cfs') && <Stat key="free" label="Free days ending" value={v(y.freeEnding.length)} tone={y.freeEnding.length ? 'warn' : undefined} note={ld ? '' : overFree.length ? `${overFree.length} already past free days` : `${y.longOut.length} long outstanding`} to="/cfs/in-cfs" />,
  ].filter(Boolean)
  const title = `${greeting()}${first ? `, ${first}` : ''}`
  if (!access.loaded) return <><PageHeader title={title} subtitle={todayLong()} /><PageLoading /></>
  // Ameya (21 Dec, "do the same for fedrex pages"): the RKS card set, not all the same: a to-do list with buttons, a week strip,
  // a split bar, meters and the gate chart. No route card on Home. Each card shows only to someone who holds the tick of the screen it opens.
  const todo: TodoItem[] = [
    { key: 'mail', n: may('/cfs/job-orders') ? y.notMailed.length : 0, title: 'Job orders not mailed to the CFS', note: 'Ready, waiting for Send to CFS', tone: 'coral', to: '/cfs/job-orders', action: 'Send' },
    { key: 'port', n: may('/cfs/port') ? portRed.length : 0, title: `Boxes at the port over ${y.redDays} days`, note: 'Port pendency is running', tone: 'red', to: '/cfs/port', action: 'Port' },
    { key: 'over', n: may('/cfs/in-cfs') ? overFree.length : 0, title: 'Boxes past their free days', note: 'Ground rent is running', tone: 'red', to: '/cfs/in-cfs', action: 'In CFS' },
    { key: 'free', n: may('/cfs/in-cfs') ? y.freeEnding.length : 0, title: 'Free days ending soon', note: `Within ${y.alertDays} days`, tone: 'amber', to: '/cfs/in-cfs', action: 'In CFS' },
    { key: 'customs', n: may('/cfs/customs') ? y.customsPending.length : 0, title: 'Customs not cleared', note: 'Waiting for out of charge', tone: 'amber', to: '/cfs/customs', action: 'Customs' },
    { key: 'unbilled', n: can('cfs.unbilled.view') ? y.outNotInvoiced.length : 0, title: 'Out, not invoiced', note: 'Gated out, no tax invoice yet', tone: 'coral', to: '/cfs/reports', action: 'Invoice' },
    { key: 'appr', n: may('/cfs/approvals') ? pend : 0, title: 'Approvals waiting', note: 'Need an Admin decision', tone: 'gray', to: '/cfs/approvals', action: 'Decide' },
  ]
  const week: WeekDay[] = Array.from({ length: 7 }, (_, i) => {
    const iso = y.addDays(y.today, i)
    const d = new Date(`${iso}T00:00:00Z`)
    return { iso, dow: d.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' }), day: String(d.getUTCDate()), n: new Set(y.pipeline.filter((r) => r.jo.eta === iso).map((r) => r.jo.id)).size, today: i === 0 }
  })
  const due = [...new Map(y.arriving.map((r) => [r.jo.id, r])).values()].slice(0, 5)
  const weekItems: WeekItem[] = due.map((r) => {
    const boxes = y.pipeline.filter((x) => x.jo.id === r.jo.id).length
    const d = new Date(`${r.jo.eta}T00:00:00Z`)
    return { key: r.jo.id, when: d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }), title: r.jo.jo_no, sub: [arrivalWords(r.jo.eta, y.today), r.jo.customer_name, r.jo.vessel, `${r.jo.partner_code} CFS`].filter(Boolean).join(' · '), to: `/cfs/job-orders/${r.jo.id}`, tag: `${boxes} box${boxes === 1 ? '' : 'es'}` }
  })
  const plainIn = y.inCfs.filter((r) => !r.c.customs_status).length
  const split: SplitPart[] = [
    { key: 'pipe', label: 'Coming', n: y.pipeline.length, color: '#B9A9A3', to: may('/cfs/pipeline') ? '/cfs/pipeline' : undefined },
    { key: 'port', label: 'At the port', n: y.port.length, color: 'var(--fx-amber)', to: may('/cfs/port') ? '/cfs/port' : undefined },
    { key: 'in', label: 'In CFS', n: plainIn, color: 'var(--fx-coral)', to: may('/cfs/in-cfs') ? '/cfs/in-cfs' : undefined },
    { key: 'customs', label: 'Customs', n: y.inCfs.length - plainIn, color: '#7A2A23', to: may('/cfs/customs') ? '/cfs/customs' : undefined },
    { key: 'out', label: 'Out this month', n: outM, color: 'var(--success)', to: may('/cfs/out') ? '/cfs/out' : undefined },
  ]
  const meters: Meter[] = y.inCfs.map((r) => ({ r, f: y.fd(r) })).filter((x) => x.f && (x.r.c.free_days ?? 0) > 0).sort((a, b) => a.f!.left - b.f!.left).slice(0, 5).map(({ r, f }) => ({
    key: r.c.id, label: r.c.container_no, to: `/cfs/job-orders/${r.jo.id}`, pct: (f!.used / Math.max(1, r.c.free_days ?? 1)) * 100,
    tone: f!.left < 0 ? 'red' : f!.left <= y.alertDays ? 'amber' : 'green', sub: f!.left < 0 ? `${-f!.left} days over` : f!.left === 0 ? 'last free day today' : `${f!.left} days left`,
  }))
  const none = hero.length === 0 && !gate && !may('/cfs/pipeline') && !can('cfs.invoices.view')
  return (
    <OpsPage title={title} sub={todayLong()}
      actions={can('cfs.jo.use') ? <button type="button" className="ops-btn ops-btn-primary" onClick={() => nav('/cfs/job-orders/new')}>New job order</button> : undefined}>
      {none ? (
        <Note>No screens are open to you yet. An Admin gives you ticks in Users and roles; each tick opens its screen and its numbers here.</Note>
      ) : (<>
        <ErrorLine msg={y.error} />
        {hero.length > 0 && <InHero><div className="rks-hero-kpis m-stagger grid grid-cols-2 gap-3 xl:grid-cols-4" style={STAGGER} data-testid="fx-home-hero-cards">{hero}</div></InHero>}
        <div className="grid items-start gap-4 xl:grid-cols-[1.25fr_1fr]" data-testid="fx-home-cards">
          <div className="space-y-4">
            <FxPanel title="Needs you today"><FxTodo items={todo} /></FxPanel>
            {may('/cfs/pipeline') && <FxPanel title="Arriving this week" link={{ to: '/cfs/pipeline', label: 'Pipeline' }}><FxWeek days={week} items={weekItems} empty={`Nothing due at the port in the next ${y.ahead} days.`} /></FxPanel>}
            {gate && <FxPanel title="Gate in and out this month" link={may('/cfs/out') ? { to: '/cfs/out', label: 'CFS OUT' } : undefined}><div className="flex items-end gap-8 pt-1">{[['Gate in', inM, 'bg-accent'], ['Gate out', outM, 'bg-success']].map(([l, val, c]) => <div key={l as string} className="flex-1 text-center text-[13px] text-text-2"><div className="mx-auto flex h-[96px] items-end"><div className={`w-full rounded-t ${c}`} style={{ height: `${Math.max(4, (Number(val) / Math.max(inM, outM, 1)) * 96)}px` }} /></div><b className="mt-1 block text-[15px] text-text">{val}</b>{l}</div>)}</div></FxPanel>}
          </div>
          <div className="space-y-4">
            {(may('/cfs/pipeline') || may('/cfs/in-cfs')) && <FxPanel title="Boxes by place"><FxSplit parts={split} note={ld ? undefined : `${y.open.length} boxes on live job orders, ${y.teu} TEU inside the CFS.`} /></FxPanel>}
            {can('cfs.invoices.view') && <NotInZohoCard />}
            {may('/cfs/in-cfs') && <FxPanel title="Free days" link={{ to: '/cfs/in-cfs', label: 'In CFS' }}><FxMeters items={meters} empty="No box inside the CFS has free days running." /></FxPanel>}
          </div>
        </div>
      </>)}
    </OpsPage>
  )
}

export function CfsZohoPanel() {
  const cfg = useConfig(); const log = useRows<{ id: string; created_at: string; kind: string | null; status: string | null; message: string | null }>('cfs_sync_log', { order: 'created_at', limit: 20 })
  return (
    <div className="space-y-4">
      <Note tone="amber">Not connected. {cfg.map.zoho_plan || 'Zoho Books Premium'}. Fedrex does not call Zoho and no secret is stored in the app. The connection is set up on the server later by Ameya.</Note>
      <Card title="Switches"><ul className="space-y-1 text-[13.5px]"><li>Push invoices and bills to Zoho: <Chip>off</Chip></li><li>Match the bank feed: <Chip>off</Chip></li><li>Refresh masters from Zoho: <Chip>off</Chip> (masters were loaded once from the exports)</li><li>Switch: {cfg.map.zoho_switch || 'off'}</li></ul></Card>
      <Card title="Sync log" pad={false}><Table head={['When', 'Kind', 'Status', 'Message']} empty="No sync yet.">{log.rows.map((l) => <Tr key={l.id}><Td>{fmtDT(l.created_at)}</Td><Td>{l.kind}</Td><Td>{l.status}</Td><Td>{l.message}</Td></Tr>)}</Table></Card>
    </div>
  )
}

export function CfsReadinessPanel() {
  const y = useYard(); const cfg = useConfig(); const pv = useRows<{ key: string; value: string | null }>('cfs_private'); const inv = useRows<{ id: string }>('cfs_invoices', { select: 'id', limit: 5 })
  const people = useRows<{ id: string; name: string; email: string | null; is_admin: boolean; note: string | null }>('cfs_people_to_invite', { order: 'name', asc: true })
  const items: [string, boolean, string][] = [
    ['Company numbers typed (GSTIN, PAN, TAN, Udyam)', !!(cfg.map.gstin && cfg.map.pan && cfg.map.tan && cfg.map.udyam_no), 'Settings, Company'],
    ['Bank account number and IFSC typed', !!(pv.rows.find((x) => x.key === 'bank_account')?.value && cfg.map.bank_ifsc), 'Settings, Company'],
    ['Mail sending off until go-live', cfg.map.mail_sending !== 'on', 'Turn on only when Ameya says'],
    ['Zoho connection', cfg.map.zoho_switch === 'on', 'Not connected; built and waiting'],
    ['Test job orders removed before go-live', y.list.length === 0, `${y.list.length} job order(s) now; remove test data, then load real ones`],
    ['Test invoices removed', inv.rows.length === 0, 'Invoices are never deleted: start the real series clean'],
  ]
  return (
    <div className="space-y-4">
      <Note>Checklist only. This screen deletes nothing and loads nothing.</Note>
      <Card title="Go-live checklist">{items.map(([t, ok, h]) => <div key={t} className="flex items-center justify-between border-b border-line py-2 text-[13.5px]"><span>{t}<br /><span className="text-[12px] text-mut">{h}</span></span><Chip tone={ok ? 'green' : 'amber'}>{ok ? 'Done' : 'Open'}</Chip></div>)}</Card>
      <Card title="People still to invite (accounts not created)">{people.rows.map((p) => <div key={p.id} className="border-b border-line py-2 text-[13.5px]"><b>{p.name}</b> {p.is_admin && <Chip dot={false}>Admin, 2FA</Chip>}<br /><span className="text-mut">{p.email ?? 'no email yet'}</span></div>)}</Card>
    </div>
  )
}
