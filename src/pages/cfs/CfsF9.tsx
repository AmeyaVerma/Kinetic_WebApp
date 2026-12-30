import { withWish } from '../../lib/season'
import { arrivalWords } from '../../components/ops/format'
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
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
import { useConfig, usePartners, useRows, fmtDT, inr, daysBetween, } from '../../lib/cfs/core'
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
  const cfg = useConfig(); const pro = useRows<{ id: string; proforma_no: string | null; customer_name: string; total: number; approve_note: string | null }>('cfs_invoices', { select: 'id, proforma_no, customer_name, total, approve_note', build: (q) => q.eq('status', 'draft').is('approved_at', null).is('deleted_at', null), limit: 500 })
  const notes = useRows<{ id: string; note_no: string; kind: string; total: number | null; amount: number; gst: number; created_by_name: string | null }>('cfs_notes', { select: 'id, note_no, kind, total, amount, gst, created_by_name', build: (q) => q.eq('status', 'pending'), limit: 500 })
  const toDecide = can('cfs.notes.view') ? notes.rows : []
  const toApprove = cfg.loading || cfg.map.proforma_approval === 'off' || !can('cfs.invoices.view') ? [] : pro.rows.filter((i) => !i.approve_note)
  const seen = ['cfs_customers', 'cfs_vendors', 'cfs_parties', 'cfs_lines', 'cfs_vessels', 'cfs_charges'].map((t) => ({ t, r: useRows<{ id: string }>(t, { select: 'id', build: (q) => q.eq('review_status', 'review'), limit: 1000 }) })) // eslint-disable-line react-hooks/rules-of-hooks
  const tabOf: Record<string, [string, string]> = { cfs_customers: ['customers', 'customers'], cfs_vendors: ['vendors', 'vendors'], cfs_parties: ['parties', 'CHAs, shippers, consignees'], cfs_lines: ['lines', 'shipping lines'], cfs_vessels: ['vessels', 'vessels'], cfs_charges: ['charges', 'charges'] }
  const rev = seen.filter((x) => x.r.rows.length)
  if (!bills.rows.length && !rev.length && !toApprove.length && !toDecide.length) return null
  return (
    <div className="mb-5 grid gap-4 lg:grid-cols-2">
      {toApprove.length > 0 && <Card title="Proformas to approve" right={`${toApprove.length}`} pad={false}>
        <Table head={['Proforma', 'Customer', 'Total']}>{toApprove.map((i) => <Tr key={i.id} onClick={() => nav(`/cfs/invoices/${i.id}`)}><Td bold>{i.proforma_no}</Td><Td>{i.customer_name}</Td><Td right>{inr(i.total)}</Td></Tr>)}</Table></Card>}
      {toDecide.length > 0 && <Card title="Credit and debit notes to approve" right={`${toDecide.length}`} pad={false}>
        <Table head={['Note', 'Kind', 'Total', 'By']}>{toDecide.map((n) => <Tr key={n.id} onClick={() => nav('/cfs/invoices?tab=notes')}><Td bold>{n.note_no}</Td><Td>{n.kind === 'credit' ? 'Credit' : 'Debit'}</Td><Td right>{inr(Number(n.total) || n.amount + n.gst)}</Td><Td>{n.created_by_name}</Td></Tr>)}</Table></Card>}
      {bills.rows.length > 0 && can('cfs.bills.view') && <Card title="Purchase bills to approve" right={`${bills.rows.length}`} pad={false}>
        <Table head={['Bill', 'Vendor', 'Total', 'By']}>{bills.rows.map((b) => <Tr key={b.id} onClick={() => nav(`/cfs/bills?bill=${b.id}`)}><Td bold>{b.bill_no}</Td><Td>{b.vendor_name}</Td><Td right>{inr(b.total)}</Td><Td>{b.created_by_name}</Td></Tr>)}</Table></Card>}
      {rev.length > 0 && <Card title="New master entries to look at">
        <ul className="space-y-1 text-[13.5px]">{rev.map((x) => <li key={x.t}><button type="button" className="font-medium text-accent hover:underline" onClick={() => nav(`/cfs/masters?tab=${tabOf[x.t][0]}`)}>{x.r.rows.length} new {tabOf[x.t][1]}</button></li>)}</ul>
        <p className="mt-2 text-[12.5px] text-mut">Added by staff and usable already. Approve or decline them in Masters.</p></Card>}
    </div>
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
  const cfg = useConfig(); const pro = useRows<{ id: string }>('cfs_invoices', { select: 'id', build: (q) => q.eq('status', 'draft').is('approved_at', null).is('approve_note', null).is('deleted_at', null), limit: 500 })
  const wait = (t: string, status: string) => ({ select: 'id', build: (q: { eq: (a: string, b: string) => unknown }) => q.eq('status', status), limit: 500, deps: [t] })
  const nts = useRows<{ id: string }>('cfs_notes', wait('n', 'pending')); const bls = useRows<{ id: string }>('cfs_bills', wait('b', 'entered'))
  const pend = appr.rows.filter((a) => a.status === 'pending').length + (can('cfs.approvals.use') && !cfg.loading && cfg.map.proforma_approval !== 'off' ? pro.rows.length : 0) + (can('cfs.approvals.use') ? (can('cfs.notes.view') ? nts.rows.length : 0) + (can('cfs.bills.view') ? bls.rows.length : 0) : 0)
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
    { key: 'appr', n: may('/cfs/approvals') ? pend : 0, title: 'Approvals waiting', note: 'Proformas, bills, notes and requests', tone: 'gray', to: '/cfs/approvals', action: 'Decide' },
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

export function CfsReadinessPanel() {
  const y = useYard(); const cfg = useConfig(); const pv = useRows<{ key: string; value: string | null }>('cfs_private'); const inv = useRows<{ id: string }>('cfs_invoices', { select: 'id', limit: 5 })
  const partners = usePartners(); const [zoho, setZoho] = useState(false); useEffect(() => { void supabase.rpc('cfs_bank_feed_info').then(({ data }) => setZoho(!!(data as { connected?: boolean } | null)?.connected)) }, [])
  const people = useRows<{ id: string; name: string; email: string | null; is_admin: boolean; note: string | null }>('cfs_people_to_invite', { order: 'name', asc: true })
  const items: [string, boolean, string][] = [
    ['Company numbers typed (GSTIN, PAN, TAN, Udyam)', !!(cfg.map.gstin && cfg.map.pan && cfg.map.tan && cfg.map.udyam_no), 'Settings, Company'],
    ['Bank account number and IFSC typed', !!(pv.rows.find((x) => x.key === 'bank_account')?.value && cfg.map.bank_ifsc), 'Settings, Company'],
    ['Number series fit GST (16 characters at most)', ['inv', 'cn', 'dn'].every((k) => ['mswc', 'drt'].every((c) => (cfg.map[`${k}_pattern_${c}`] ?? '').length <= 16)), 'Settings, Company: tax invoice, credit note and debit note numbers'],
    ['Mail account connected and sending on', cfg.map.mail_sending === 'on', 'Ameya connects it on the server; test it with the test address first'],
    ['Zoho connected (brings the bank lines)', zoho, 'An Admin connects it in Settings, Zoho'],
    ['DRT and MSWC have their EDI / IGM code', partners.rows.length > 0 && partners.rows.filter((p) => p.active).every((p) => p.edi_code), 'Settings, CFS partners: it marks your BLs in a Customs file'],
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
