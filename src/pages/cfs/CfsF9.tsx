import { useState, type CSSProperties, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { InHero } from '../../components/ui/heroSlot'
import { OpsPage, Stat, Card as OpsCard } from '../../components/ops/ui'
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
      <PageHeader title="Approvals" subtitle="Requests that need an Admin: a job order type change after CFS IN, and more later." />
      <ErrorLine msg={err ?? rows.error} />
      <Table head={['Request', 'Reason', 'By', 'When', 'Status', '']} loading={rows.loading} empty="Nothing to approve.">
        {rows.rows.map((a) => <Tr key={a.id}><Td bold>{a.title}</Td><Td>{a.reason}</Td><Td>{a.requested_by_name}</Td><Td>{fmtDT(a.created_at)}</Td><Td><Chip tone={a.status === 'approved' ? 'green' : a.status === 'rejected' ? 'red' : 'amber'}>{a.status}</Chip></Td>
          <Td>{a.status === 'pending' && can('cfs.approvals.use') && <div className="flex gap-1"><Button size="sm" onClick={() => decide(a, 'approved')}>Approve</Button><Button size="sm" variant="secondary" onClick={() => decide(a, 'rejected')}>Reject</Button></div>}</Td></Tr>)}
      </Table>
    </>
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
const todayLong = () => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date())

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
  const work = ([
    [y.notMailed.length, 'job orders ready but not mailed to the CFS', '/cfs/job-orders'], [portRed.length, `containers at the port over ${y.redDays} days`, '/cfs/port'],
    [y.freeEnding.length, 'containers with free days ending', '/cfs/in-cfs'], [y.customsPending.length, 'containers with customs pending', '/cfs/customs'], [can('cfs.unbilled.view') ? y.outNotInvoiced.length : 0, 'containers out but not invoiced', '/cfs/reports'], [pend, 'approvals waiting', '/cfs/approvals'],
  ] as [number, string, string][]).filter((w) => may(w[2]))
  // Siddharth 20 Dec ("like rks, some data should be shown in glass mode with the bg in fedrex home too"): the RKS Home layout.
  // Greeting and date in the band, the four key numbers as RKS glass figure cards on the band, the rest on the page below,
  // with the same figure card (ops/ui Stat) and panel (ops/ui Card) RKS Home uses.
  const ld = y.loading
  const v = (n: number) => (ld ? undefined : n)
  const first = firstName(user?.name)
  const hero: ReactNode[] = [
    may('/cfs/job-orders') && <Stat key="jo" label="Job orders open" value={v(y.list.filter((j) => !j.invoiced).length)} note={ld ? '' : `${y.notMailed.length} ready, not mailed to the CFS`} to="/cfs/job-orders" />,
    may('/cfs/port') && <Stat key="port" label="At the port" value={v(y.port.length)} tone={portRed.length ? 'danger' : undefined} note={ld ? '' : `${portRed.length} over ${y.redDays} days`} to="/cfs/port" />,
    may('/cfs/in-cfs') && <Stat key="in" label="In CFS" value={v(y.inCfs.length)} note={ld ? '' : `${y.teu} TEU in the yard`} to="/cfs/in-cfs" />,
    may('/cfs/in-cfs') && <Stat key="free" label="Free days ending" value={v(y.freeEnding.length)} tone={y.freeEnding.length ? 'warn' : undefined} note={ld ? '' : `${y.longOut.length} long outstanding`} to="/cfs/in-cfs" />,
  ].filter(Boolean)
  const yard: ReactNode[] = [
    may('/cfs/pipeline') && <Stat key="pipe" label="Pipeline" value={v(y.pipeline.length)} note={ld ? '' : `${y.arriving.length} arriving this week`} to="/cfs/pipeline" />,
    may('/cfs/customs') && <Stat key="customs" label="Customs pending" value={v(y.customsPending.length)} tone={y.customsPending.length ? 'warn' : undefined} note="Waiting for out of charge" to="/cfs/customs" />,
    may('/cfs/out') && <Stat key="cleared" label="Cleared, awaiting delivery" value={v(y.cleared.length)} note="Customs done, not gated out" to="/cfs/out" />,
    may('/cfs/in-cfs') && <Stat key="long" label="Long outstanding" value={v(y.longOut.length)} tone={y.longOut.length ? 'danger' : undefined} note={`In the yard over ${y.longDays} days`} to="/cfs/in-cfs" />,
  ].filter(Boolean)
  const billing: ReactNode[] = [
    can('cfs.unbilled.view') && <Stat key="unbilled" label="Out, not invoiced" value={v(y.outNotInvoiced.length)} tone={y.outNotInvoiced.length ? 'warn' : undefined} note="Gated out, no tax invoice" to="/cfs/reports" />,
    may('/cfs/approvals') && <Stat key="appr" label="Approvals" value={appr.loading ? undefined : pend} tone={pend ? 'accent' : undefined} note="Waiting for a decision" to="/cfs/approvals" />,
  ].filter(Boolean)
  const gate = may('/cfs/in-cfs') || may('/cfs/out')
  const title = `${greeting()}${first ? `, ${first}` : ''}`
  if (!access.loaded) return <><PageHeader title={title} subtitle={todayLong()} /><PageLoading /></>
  const none = hero.length + yard.length + billing.length === 0 && !gate
  return (
    <OpsPage title={title} sub={todayLong()}
      actions={can('cfs.jo.use') ? <button type="button" className="ops-btn ops-btn-primary" onClick={() => nav('/cfs/job-orders/new')}>New job order</button> : undefined}>
      {none ? (
        <Note>No screens are open to you yet. An Admin gives you ticks in Users and roles; each tick opens its screen and its numbers here.</Note>
      ) : (<>
        <ErrorLine msg={y.error} />
        {hero.length > 0 && <InHero><div className="rks-hero-kpis m-stagger grid grid-cols-2 gap-3 xl:grid-cols-4" style={STAGGER} data-testid="fx-home-hero-cards">{hero}</div></InHero>}
        {yard.length > 0 && <section>
          <div className="mb-2 flex items-center gap-2"><h2 className="ops-h2">Yard</h2></div>
          <div className="m-stagger grid grid-cols-2 gap-3 xl:grid-cols-4" style={STAGGER}>{yard}</div>
        </section>}
        {billing.length > 0 && <section>
          <div className="mb-2 flex items-center gap-2"><h2 className="ops-h2">Billing</h2></div>
          <div className="m-stagger grid grid-cols-2 gap-3 xl:grid-cols-4" style={STAGGER}>{billing}</div>
        </section>}
        <div className="m-stagger grid grid-cols-1 gap-3 xl:grid-cols-2" style={STAGGER}>
          <OpsCard title="Work to do today"><div className="px-5 pb-4">{work.filter((w) => w[0] > 0).map(([n, t, to]) => <a key={t} href={to} className="flex justify-between border-b border-row-line py-2.5 text-[13.5px] text-text last:border-0 hover:text-accent"><span>{t}</span><b className="tabular-nums">{n}</b></a>)}{!work.some((w) => w[0] > 0) && <p className="py-2 text-[13.5px] text-text-muted">Nothing needs attention.</p>}</div></OpsCard>
          {gate && <OpsCard title="Gate in and out this month"><div className="flex items-end gap-8 px-5 pb-5 pt-2">{[['Gate in', inM, 'bg-accent'], ['Gate out', outM, 'bg-success']].map(([l, val, c]) => <div key={l as string} className="flex-1 text-center text-[13px] text-text-2"><div className="mx-auto flex h-[120px] items-end"><div className={`w-full rounded-t ${c}`} style={{ height: `${Math.max(4, (Number(val) / Math.max(inM, outM, 1)) * 120)}px` }} /></div><b className="mt-1 block text-[15px] text-text">{val}</b>{l}</div>)}</div></OpsCard>}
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
