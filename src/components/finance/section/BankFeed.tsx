import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { RefreshCw } from 'lucide-react'
import { supabase } from '../../../lib/supabaseClient'
import { isMissingInDb, zohoFunctionError } from '../../../lib/zohoErrors'
import { todayIst } from '../../../lib/kpi'
import { amountIn } from '../shared'
import { Panel } from '../../reports/ops/Charts'
import { Loading } from '../../ui/Loading'
import { useFinanceAccess } from './financeAccess'
import { FinTable, RuleNote, splitLabel } from './ui'
import { feedLine, sinceText, STATUS_LABEL } from './bankFeedText'

/**
 * Finance › Bank (Zoho), RKS (19 Dec, Ameya: "live banking feed which you will take from zoho every 1 minute or so"). Admin only.
 * Reads what the server's Zoho bank feed saved (SQL 1890, edge function zoho-bank-feed): the bank accounts with their balances and the
 * last 90 days of lines. While this page is open it tells the server an Admin is looking (the feed then reads Zoho every minute) and
 * re-reads the saved rows every 20 seconds, so new lines appear without pressing anything. Read only: nothing is written to Zoho.
 * Other companies keep the live read (BankZoho.tsx).
 */
interface Account { account_id: string; name: string; account_type: string; currency: string; balance: number; bank_balance: number | null; uncategorized: number | null; is_active: boolean; synced_at: string }
interface Txn { txn_id: string; account_id: string; date: string; amount: number; direction: 'in' | 'out'; status: string; description: string; payee: string; reference: string; currency: string; first_seen_at: string; removed_at: string | null }
export interface FeedStatus {
  set_up: boolean; enabled: boolean; connected: boolean; busy_minutes: number; idle_minutes: number; daily_call_cap: number; calls_today: number
  last_ok_at: string | null; last_run_at: string | null; running: boolean; last_error: string | null; last_error_at: string | null; fail_count: number
}

const sel = 'rounded-input border border-border bg-surface px-2 py-1.5 text-[12px] text-text'
const shiftDays = (ymd: string, d: number) => new Date(Date.parse(ymd + 'T00:00:00Z') + d * 86_400_000).toISOString().slice(0, 10)
const POLL_MS = 20_000
const SEEN_MS = 60_000

export function BankFeed() {
  const a = useFinanceAccess()
  const today = todayIst()
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [txns, setTxns] = useState<Txn[] | null>(null)
  const [status, setStatus] = useState<FeedStatus | null>(null)
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [account, setAccount] = useState('')
  const [from, setFrom] = useState(shiftDays(today, -30))
  const [to, setTo] = useState(today)
  const [dir, setDir] = useState<'all' | 'in' | 'out'>('all')
  const [onlyUncat, setOnlyUncat] = useState(false)
  const [q, setQ] = useState('')

  const load = useCallback(async () => {
    const floor = shiftDays(todayIst(), -90)
    const [s, acc, tx] = await Promise.all([
      supabase.rpc('zoho_bank_feed_status'),
      supabase.from('zoho_bank_accounts').select('account_id, name, account_type, currency, balance, bank_balance, uncategorized, is_active, synced_at').order('name'),
      supabase.from('zoho_bank_txns').select('txn_id, account_id, date, amount, direction, status, description, payee, reference, currency, first_seen_at, removed_at')
        .gte('date', floor).is('removed_at', null).order('date', { ascending: false }).limit(5000),
    ])
    const bad = s.error ?? acc.error ?? tx.error
    if (bad) { setErr(isMissingInDb(bad) ? 'The bank feed is not installed in the database yet (SQL 1890).' : bad.message); return }
    setErr('')
    setStatus(s.data as FeedStatus)
    setAccounts((acc.data ?? []) as Account[])
    setTxns((tx.data ?? []) as Txn[])
    setNow(Date.now())
  }, [])

  // While the page is open and visible: re-read the saved rows every 20 seconds, and tell the server an Admin is looking every minute.
  useEffect(() => {
    if (!a.full) return
    void load()
    const seen = () => { if (document.visibilityState === 'visible') void supabase.rpc('zoho_bank_feed_seen') }
    seen()
    const p = window.setInterval(() => { if (document.visibilityState === 'visible') void load() }, POLL_MS)
    const s = window.setInterval(seen, SEEN_MS)
    const t = window.setInterval(() => setNow(Date.now()), 15_000)
    const vis = () => { if (document.visibilityState === 'visible') { seen(); void load() } }
    document.addEventListener('visibilitychange', vis)
    return () => { window.clearInterval(p); window.clearInterval(s); window.clearInterval(t); document.removeEventListener('visibilitychange', vis) }
  }, [a.full, load])

  const syncNow = async () => {
    setSyncing(true); setNote('')
    const r = await supabase.functions.invoke('zoho-bank-feed', { body: {} })
    setSyncing(false)
    if (r.error) { setNote(await zohoFunctionError(r.error)); return }
    const d = r.data as { busy?: boolean; message?: string; lines_new?: number }
    setNote(d.busy ? (d.message ?? 'A sync is running now.') : `Synced. ${d.lines_new ?? 0} new line(s).`)
    void load()
  }

  const names = useMemo(() => new Map((accounts ?? []).map((x) => [x.account_id, x.name])), [accounts])
  const needle = q.trim().toLowerCase()
  const shown = useMemo(() => (txns ?? []).filter((x) => (!account || x.account_id === account) && x.date >= from && x.date <= to
    && (dir === 'all' || x.direction === dir) && (!onlyUncat || x.status === 'uncategorized')
    && (!needle || `${x.description} ${x.payee} ${x.reference}`.toLowerCase().includes(needle))), [txns, account, from, to, dir, onlyUncat, needle])

  if (!a.loaded) return <div className="py-10"><Loading /></div>
  if (!a.full) return <p className="py-6 text-[13px] text-text-muted">The bank feed is for an Admin. <Link className="text-link hover:underline" to="/finance">Back to Finance</Link></p>

  const active = (accounts ?? []).filter((x) => x.is_active)
  const sum = (rows: { currency: string; amount: number }[]) => rows.reduce<Record<string, number>>((o, r) => { o[r.currency] = (o[r.currency] ?? 0) + r.amount; return o }, {})
  const totals = sum(shown.map((x) => ({ currency: x.currency, amount: x.direction === 'in' ? x.amount : -x.amount })))
  const line = status ? feedLine(status, now) : null
  return (
    <div className="space-y-4" data-testid="finance-bank-feed">
      <RuleNote>Bank accounts and lines as Zoho Books shows them, brought in by the server. While this page is open, Zoho is read every minute and new lines appear here by themselves. Nothing is written to Zoho.</RuleNote>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="inline-flex items-center gap-1.5 rounded-btn border border-border px-3 py-1.5 text-[12px] hover:bg-surface-head disabled:opacity-60"
          disabled={syncing || !status?.set_up} onClick={() => void syncNow()}>
          <RefreshCw size={13} className={syncing || status?.running ? 'animate-spin' : ''} />{syncing ? 'Reading Zoho…' : 'Sync now'}
        </button>
        {line && <span className={`text-[12px] ${line.tone === 'bad' ? 'text-danger' : line.tone === 'quiet' ? 'text-text-muted' : 'text-text'}`} data-testid="bank-feed-status">{line.text}</span>}
        {note && <span className="text-[12px] text-text-muted">{note}</span>}
      </div>
      {err && <p className="rounded-card border border-border bg-surface-head px-4 py-3 text-[13px] text-danger">{err}</p>}
      {!accounts && !err && <div className="py-6"><Loading /></div>}
      {accounts && accounts.length === 0 && !err && <p className="text-[13px] text-text-muted">Nothing has been brought in from Zoho yet. Press Sync now, or wait for the first automatic sync.</p>}
      {accounts && accounts.length > 0 && (
        <Panel title="Bank accounts">
          <FinTable title="Bank accounts in Zoho" rows={active} total={{ name: 'Total', balance: splitLabel(sum(active.map((x) => ({ currency: x.currency, amount: x.balance })))) }}
            cols={[
              { key: 'name', label: 'Account', value: (x) => x.name },
              { key: 'type', label: 'Type', value: (x) => (x.account_type === 'credit_card' ? 'Credit card' : 'Bank') },
              { key: 'cur', label: 'Currency', value: (x) => x.currency },
              { key: 'balance', label: 'Balance in Zoho', num: true, value: (x) => x.balance, render: (x) => amountIn(x.currency, x.balance, 0) },
              { key: 'bank', label: 'Per bank statement', num: true, value: (x) => x.bank_balance ?? 0, render: (x) => (x.bank_balance == null ? '' : amountIn(x.currency, x.bank_balance, 0)) },
              { key: 'uncat', label: 'Unmatched', num: true, value: (x) => x.uncategorized ?? 0, render: (x) => (x.uncategorized == null ? '' : String(x.uncategorized)) },
              { key: 'synced', label: 'Updated', value: (x) => x.synced_at, render: (x) => sinceText(x.synced_at, now) },
            ]} />
        </Panel>
      )}
      {txns && accounts && accounts.length > 0 && (
        <Panel title="Bank lines">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <select aria-label="Account" value={account} onChange={(e) => setAccount(e.target.value)} className={sel}>
              <option value="">All accounts</option>
              {active.map((x) => <option key={x.account_id} value={x.account_id}>{x.name}</option>)}
            </select>
            <input type="date" aria-label="From" value={from} min={shiftDays(today, -90)} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} className={sel} />
            <input type="date" aria-label="To" value={to} min={from} max={today} onChange={(e) => e.target.value && setTo(e.target.value)} className={sel} />
            <select aria-label="Money in or out" value={dir} onChange={(e) => setDir(e.target.value as 'all' | 'in' | 'out')} className={sel}>
              <option value="all">In and out</option><option value="in">Money in</option><option value="out">Money out</option>
            </select>
            <input type="search" aria-label="Search" placeholder="Search description, payee, reference" value={q} onChange={(e) => setQ(e.target.value)} className={`${sel} w-64`} />
            <label className="inline-flex items-center gap-1.5 text-[12px] text-text"><input type="checkbox" checked={onlyUncat} onChange={(e) => setOnlyUncat(e.target.checked)} />Unmatched only</label>
          </div>
          <FinTable title="Bank lines from Zoho" subtitle={[`${from} to ${to}`]} rows={shown} initialSort={{ col: 'date', desc: true }}
            total={{ date: 'Total', amount: `${shown.length} lines, net ${splitLabel(totals)}` }} empty="No lines for this choice."
            cols={[
              { key: 'date', label: 'Date', value: (x) => x.date },
              { key: 'account', label: 'Account', value: (x) => names.get(x.account_id) ?? '' },
              { key: 'dir', label: 'In / out', value: (x) => (x.direction === 'in' ? 'In' : 'Out') },
              { key: 'amount', label: 'Amount', num: true, value: (x) => (x.direction === 'in' ? x.amount : -x.amount), render: (x) => `${x.direction === 'in' ? '+' : '−'} ${amountIn(x.currency, x.amount, 0)}` },
              { key: 'status', label: 'Status', value: (x) => STATUS_LABEL[x.status] ?? x.status },
              { key: 'payee', label: 'Payee', value: (x) => x.payee },
              { key: 'desc', label: 'Description', value: (x) => x.description },
              { key: 'ref', label: 'Reference', value: (x) => x.reference },
              { key: 'seen', label: 'Came in', value: (x) => x.first_seen_at, render: (x) => sinceText(x.first_seen_at, now) },
            ]} />
        </Panel>
      )}
    </div>
  )
}
