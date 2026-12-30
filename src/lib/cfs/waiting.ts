import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useAccess } from '../access'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { daysBetween, todayIso, useCfsTenant, useCfsUi, useConfig } from './core'
import { billDue, SMALL } from './money'
import { useProformaStates, type FxStatus } from './proformaApproval'
import type { useYard } from './yard'
import { useLinkGaps } from './billSales'
import type { TodoItem } from '../../components/cfs/FxCards'

interface Pro { partner_code: string | null; approved_at: string | null; total: number; paid_amount: number }
interface Bl { partner_code: string | null; status: string | null; bill_date: string; due_date: string | null; total: number; paid_amount: number; net_payable: number | null }
interface Got { asks: number; pro: Pro[]; notes: number; bills: Bl[]; seen: number; bank: number }
const NONE: Got = { asks: 0, pro: [], notes: 0, bills: [], seen: 0, bank: 0 }

/** What waits for this person, one list for Home and for the bell: each line only with the tick of the page it opens, and only for the CFS picked on top.
 *  A new `again` reads the numbers afresh (the bell does so on every page and when it is opened). */
export function useWaiting(y: ReturnType<typeof useYard>, again: unknown = 0): { items: TodoItem[]; total: number; loading: boolean } {
  const tenant = useCfsTenant(); const a = useAccess(); const cfg = useConfig(); const { cfs } = useCfsUi()
  const [g, setG] = useState<Got | null>(null); const ap = useProformaStates(again)
  const can = a.can; const admin = useIsAdminView()
  const see = { appr: can('cfs.approvals.view'), inv: can('cfs.invoices.view'), notes: can('cfs.notes.view'), bills: can('cfs.bills.view'), bank: can('cfs.bank.view'), admin }
  const key = JSON.stringify(see); const gaps = useLinkGaps(!a.loaded || !see.bills, again)
  useEffect(() => {
    if (!tenant || !a.loaded) return
    let live = true
    const count = async (t: string, build: (q: any) => any) => (await build(supabase.from(t).select('id', { count: 'exact', head: true }).eq('tenant_id', tenant))).count ?? 0 // eslint-disable-line @typescript-eslint/no-explicit-any
    void (async () => {
      const [asks, pro, notes, bills, bank, ...seen] = await Promise.all([
        see.appr ? count('cfs_approvals', (q) => q.eq('status', 'pending')) : 0,
        see.inv ? supabase.from('cfs_invoices').select('partner_code, approved_at, total, paid_amount').eq('tenant_id', tenant).eq('status', 'draft').is('deleted_at', null).limit(1000).then((r) => (r.data ?? []) as Pro[]) : [],
        see.appr && see.notes ? count('cfs_notes', (q0) => { const q = see.admin ? q0.eq('status', 'pending') : q0.eq('status', 'pending').eq('kind', 'debit'); return cfs === 'all' ? q : q.or(`partner_code.eq.${cfs},partner_code.is.null`) }) : 0,
        see.bills ? supabase.from('cfs_bills').select('partner_code, status, bill_date, due_date, total, paid_amount, net_payable').eq('tenant_id', tenant).or(`status.eq.entered,and(status.eq.approved,due_date.lt.${todayIso()})`).limit(1000).then((r) => (r.data ?? []) as Bl[]) : [],
        see.bank ? count('cfs_bank_txns', (q) => q.or('match_status.is.null,match_status.in.(none,suggested)')) : 0,
        ...(see.appr ? ['cfs_customers', 'cfs_vendors', 'cfs_parties', 'cfs_lines', 'cfs_vessels', 'cfs_charges'].map((t) => count(t, (q) => q.eq('review_status', 'review'))) : []),
      ])
      if (live) setG({ asks, pro, notes, bills, bank, seen: seen.reduce((s, n) => s + n, 0) })
    })()
    return () => { live = false }
  }, [tenant, a.loaded, key, cfs, again]) // eslint-disable-line react-hooks/exhaustive-deps

  const d = g ?? NONE
  const mine = (p: string | null) => cfs === 'all' || !p || p === cfs
  const pro = d.pro.filter((p) => mine(p.partner_code)); const bills = d.bills.filter((b) => mine(b.partner_code))
  const asked = cfg.map.proforma_approval !== 'off'
  const paid = pro.filter((p) => (p.approved_at || !asked) && Number(p.total) > 0 && Number(p.total) - Number(p.paid_amount) < SMALL)
  const decide = can('cfs.approvals.use')
  const stand = (...s: FxStatus[]) => (asked ? ap.rows.filter((r) => mine(r.cfs) && s.includes(r.status)).length : 0)
  const red = y.port.filter((r) => (daysBetween(r.c.port_in_date, y.today) ?? 0) > y.redDays)
  const over = y.inCfs.filter((r) => (y.fd(r)?.left ?? 0) < 0)
  const hold = y.list.filter((j) => j.hold && !j.closed && !j.cancelled_at)
  const items: TodoItem[] = [
    { key: 'mail', n: can('cfs.jo.view') ? y.notMailed.length : 0, title: 'Job orders not mailed to the CFS', note: 'Ready, waiting for Send to CFS', tone: 'coral', to: '/cfs/job-orders', action: 'Send' },
    { key: 'port', n: can('cfs.port.view') ? red.length : 0, title: `Boxes at the port over ${y.redDays} days`, note: 'Port pendency is running', tone: 'red', to: '/cfs/port', action: 'Port' },
    { key: 'over', n: can('cfs.incfs.view') ? over.length : 0, title: 'Boxes past their free days', note: 'Ground rent is running', tone: 'red', to: '/cfs/in-cfs', action: 'In CFS' },
    { key: 'free', n: can('cfs.incfs.view') ? y.freeEnding.length : 0, title: 'Free days ending soon', note: `Within ${y.alertDays} days`, tone: 'amber', to: '/cfs/in-cfs', action: 'In CFS' },
    { key: 'customs', n: can('cfs.customs.view') ? y.customsPending.length : 0, title: 'Customs not cleared', note: 'Waiting for out of charge', tone: 'amber', to: '/cfs/customs', action: 'Customs' },
    { key: 'hold', n: can('cfs.jo.view') ? hold.length : 0, title: 'Job orders on hold', note: 'The gate is shut for them', tone: 'amber', to: '/cfs/job-orders', action: 'Open' },
    { key: 'unbilled', n: can('cfs.unbilled.view') ? y.outNotInvoiced.length : 0, title: 'Out, not invoiced', note: 'Gated out, no tax invoice yet', tone: 'coral', to: '/cfs/reports?r=r12', action: 'Invoice' },
    { key: 'paid', n: can('cfs.invoices.use') ? paid.length : 0, title: 'Paid, tax invoice not issued', note: 'The proforma is paid in full', tone: 'coral', to: '/cfs/invoices', action: 'Issue' },
    { key: 'back', n: can('cfs.invoices.use') ? stand('Rejected', 'Changed') : 0, title: 'Proformas that came back', note: 'Rejected or changed: send them again', tone: 'amber', to: '/cfs/invoice-approvals', action: 'Correct' },
    { key: 'unsent', n: can('cfs.invoices.use') ? stand(null, 'Withdrawn') : 0, title: 'Proformas not sent for approval', note: 'The customer gets them after that', tone: 'gray', to: '/cfs/invoices', action: 'Send' },
    { key: 'pro', n: ap.approver ? stand('Waiting') : 0, title: 'Proformas to approve', note: 'One yes is enough', tone: 'coral', to: '/cfs/invoice-approvals', action: 'Decide' },
    { key: 'bills', n: decide ? bills.filter((b) => b.status === 'entered').length : 0, title: 'Purchase bills to approve', note: 'Entered, not decided', tone: 'amber', to: '/cfs/approvals', action: 'Decide' },
    { key: 'notes', n: decide ? d.notes : 0, title: 'Credit and debit notes to approve', note: 'They count once approved', tone: 'amber', to: '/cfs/approvals', action: 'Decide' },
    { key: 'asks', n: d.asks, title: 'Requests waiting', note: 'They need an Admin', tone: 'amber', to: '/cfs/approvals', action: 'Decide' },
    { key: 'late', n: bills.filter((b) => b.status === 'approved' && billDue(b) >= SMALL).length, title: 'Purchase bills past the due date', note: 'Approved, not fully paid', tone: 'red', to: '/cfs/bills', action: 'Pay' },
    { key: 'nosale', n: can('cfs.invoices.use') ? gaps.no_sale.filter((g) => mine(g.cfs)).length : 0, title: 'Purchase bills without a sale', note: 'Bought, no proforma on the job order yet', tone: 'coral', to: '/cfs/bills?f=nosale', action: 'Invoice' },
    { key: 'nobill', n: can('cfs.bills.use') ? gaps.no_bill.filter((g) => mine(g.cfs)).length : 0, title: 'Invoiced, purchase bill not in', note: 'The CFS’s bill is not entered yet', tone: 'amber', to: '/cfs/invoices?f=nobill', action: 'Upload' },
    { key: 'bank', n: d.bank, title: 'Bank lines not matched', note: 'Which invoice or bill do they belong to', tone: 'gray', to: '/cfs/bank', action: 'Match' },
    { key: 'seen', n: d.seen, title: 'New master entries to look at', note: 'Added by staff, in use already', tone: 'gray', to: '/cfs/approvals', action: 'Look' },
  ]
  const live = items.filter((i) => i.n > 0)
  return { items: live, total: live.reduce((s, i) => s + i.n, 0), loading: y.loading || !g }
}
