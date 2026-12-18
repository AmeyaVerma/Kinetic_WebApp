import { useState, type ReactNode } from 'react'
import { useAccess } from '../../lib/access'
import { PageLoading } from '../../components/ui/Loading'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { PageHeader } from '../../components/ui/PageHeader'
import { Button } from '../../components/ui/Button'
import { toast } from '../../components/ui/Toast'
import { useYard } from '../../lib/cfs/yard'
import { useConfig, useRows, fmtDate, fmtDT, inr, daysBetween, todayIso } from '../../lib/cfs/core'
import { Card, Chip, ErrorLine, Note, Table, Td, Tile, Tr, useCan } from '../../components/cfs/ui'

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

export function CfsHome() {
  const y = useYard(); const can = useCan(); const access = useAccess()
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
  const tiles: ReactNode[] = [
    may('/cfs/job-orders') && <Tile key="jo" label="Job orders open" value={y.list.filter((j) => !j.invoiced).length} to="/cfs/job-orders" />,
    may('/cfs/pipeline') && <Tile key="pipe" label="Pipeline" value={y.pipeline.length} sub={`${y.arriving.length} arriving this week`} to="/cfs/pipeline" />,
    may('/cfs/port') && <Tile key="port" label="At the port" value={y.port.length} tone={portRed.length ? 'red' : undefined} to="/cfs/port" />,
    may('/cfs/in-cfs') && <Tile key="in" label="In CFS" value={y.inCfs.length} sub={`${y.teu} TEU`} to="/cfs/in-cfs" />,
    may('/cfs/in-cfs') && <Tile key="free" label="Free days ending" value={y.freeEnding.length} tone="amber" to="/cfs/in-cfs" />,
    may('/cfs/customs') && <Tile key="customs" label="Customs pending" value={y.customsPending.length} to="/cfs/customs" />,
    can('cfs.unbilled.view') && <Tile key="unbilled" label="Out, not invoiced" value={y.outNotInvoiced.length} to="/cfs/reports" />,
    may('/cfs/in-cfs') && <Tile key="long" label="Long outstanding" value={y.longOut.length} tone="red" to="/cfs/in-cfs" />,
    may('/cfs/out') && <Tile key="cleared" label="Cleared, awaiting delivery" value={y.cleared.length} to="/cfs/out" />,
    may('/cfs/approvals') && <Tile key="appr" label="Approvals" value={pend} to="/cfs/approvals" />,
  ].filter(Boolean)
  const gate = may('/cfs/in-cfs') || may('/cfs/out')
  if (!access.loaded) return <><PageHeader title="Home" subtitle="Fedrex Terminals" /><PageLoading /></>
  return (
    <>
      <PageHeader title="Home" subtitle="Fedrex Terminals · every number opens its list" />
      {tiles.length === 0 && !gate ? (
        <Note>No screens are open to you yet. An Admin gives you ticks in Users and roles; each tick opens its screen and its numbers here.</Note>
      ) : (<>
        <ErrorLine msg={y.error} />
        {tiles.length > 0 && <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{tiles}</div>}
        <div className="grid gap-5 lg:grid-cols-2">
          <Card title="Work to do today">{work.filter((w) => w[0] > 0).map(([n, t, to]) => <a key={t} href={to} className="flex justify-between border-b border-line py-2 text-[13.5px] hover:bg-hov"><span>{t}</span><b>{n}</b></a>)}{!work.some((w) => w[0] > 0) && <p className="text-sm text-mut">Nothing needs attention.</p>}</Card>
          {gate && <Card title="Gate in and out this month"><div className="flex items-end gap-8 pt-2">{[['Gate in', inM, 'bg-acc'], ['Gate out', outM, 'bg-oks']].map(([l, v, c]) => <div key={l as string} className="flex-1 text-center text-[13px]"><div className="mx-auto flex h-[120px] items-end"><div className={`w-full rounded-t ${c}`} style={{ height: `${Math.max(4, (Number(v) / Math.max(inM, outM, 1)) * 120)}px` }} /></div><b>{v}</b><br />{l}</div>)}</div></Card>}
        </div>
      </>)}
    </>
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
