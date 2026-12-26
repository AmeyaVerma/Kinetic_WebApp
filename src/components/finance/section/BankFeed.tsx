import { useBackState } from '../../../lib/backState'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useSimpleView } from '../../../lib/simpleView'
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Landmark, RefreshCw, Search, X } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { supabase } from '../../../lib/supabaseClient'
import { isMissingInDb, zohoFunctionError } from '../../../lib/zohoErrors'
import { todayIst } from '../../../lib/kpi'
import { amountIn } from '../shared'
import { DateInput } from '../../ui/DateInput'
import { Loading } from '../../ui/Loading'
import { useFinanceAccess } from './financeAccess'
import { FinanceExport, splitLabel } from './ui'
import { BankMatchChip, BankMatchPanel, useBankMatches, type MatchLine } from './BankMatch'
import { matchHover } from './bankMatchText'
import { MTick } from '../../ui/motionKit'
import { motionOn } from '../../../lib/motionKit'
import type { ExportTable } from '../../reports/ops/exportReport'
import { chartAnim } from '../../reports/ops/Charts'
import {
  accountTag, addDays, balanceTrail, compactAmount, dailyFlow, dayLabel, feedLine, groupByDay, shortDate, sinceText, staleness, STALE_DAYS, STATUS_LABEL,
} from './bankFeedText'

/**
 * Finance › Bank (Zoho), RKS (19 Dec, Ameya: "live banking feed which you will take from zoho every 1 minute or so"). Admin, and staff ticked for Bank without balances (SQL 1980).
 * Reads what the server's Zoho bank feed saved (SQL 1890, edge function zoho-bank-feed): the bank accounts with their balances and the
 * last 90 days of lines. While this page is open it tells the server an Admin is looking (the feed then reads Zoho every minute) and
 * re-reads the saved rows every 20 seconds, so new lines appear without pressing anything. Read only: nothing is written to Zoho.
 * Other companies keep the live read (BankZoho.tsx).
 *
 * Layout redone 19 Dec (Ameya: "make the bank live screen a little bold and creative it looks awful rn"): a bold balance band with the
 * live pulse, one card per account (statement and Zoho balances, unmatched count, a 30-day trend, a warning when the bank has sent no
 * line for a week), money in and out by day, and the lines grouped by day. Same data, same reads, same access; layout only.
 */
interface Account { account_id: string; name: string; account_type: string; currency: string; balance: number; bank_balance: number | null; uncategorized: number | null; is_active: boolean; synced_at: string }
interface Txn { txn_id: string; account_id: string; date: string; amount: number; direction: 'in' | 'out'; status: string; description: string; payee: string; reference: string; currency: string; first_seen_at: string; removed_at: string | null }
export interface FeedStatus {
  set_up: boolean; enabled: boolean; connected: boolean; busy_minutes: number; idle_minutes: number; daily_call_cap: number; calls_today: number
  last_ok_at: string | null; last_run_at: string | null; running: boolean; last_error: string | null; last_error_at: string | null; fail_count: number
}
type Period = '7' | '30' | '90' | 'custom'

const POLL_MS = 20_000
const SEEN_MS = 60_000
/** A line that came in from Zoho this recently gets a "New" mark. */
const NEW_MS = 15 * 60_000
const PERIODS: [Period, string][] = [['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['custom', 'Custom']]
const sumBy = (rows: { currency: string; amount: number }[]) => rows.reduce<Record<string, number>>((o, r) => { o[r.currency] = (o[r.currency] ?? 0) + r.amount; return o }, {})
const num = (v: unknown) => Number(v) || 0

export function BankFeed() {
  const a = useFinanceAccess()
  // Who may open this page, and who sees balances (19 Dec, Ameya: "bank live can be shown to staff but not balance"; bank balance Admin only).
  // Letting staff in, and hiding the balance columns on the server, belong to the staff Finance change; this page only draws what it is given.
  // SQL 1980: staff with the Bank box open the page too; they read lines through zoho_bank_lines_staff, which carries no balance.
  const canOpen = a.full || a.see('fin.bank')
  const showBalances = a.full
  const today = todayIst()
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [txns, setTxns] = useState<Txn[] | null>(null)
  const [status, setStatus] = useState<FeedStatus | null>(null)
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [account, setAccount] = useState('')
  const [period, setPeriod] = useBackState<Period>('bank-feed.period', '30')
  const [from, setFrom] = useBackState('bank-feed.from', addDays(today, -30))
  const [to, setTo] = useBackState('bank-feed.to', today)
  const [dir, setDir] = useBackState<'all' | 'in' | 'out'>('bank-feed.dir', 'all')
  // card review (20 Dec): the Finance card "Bank lines to match" opens this page on those lines (?only=unmatched)
  const [onlyUncat, setOnlyUncat] = useBackState('bank-feed.onlyUncat', () => new URLSearchParams(window.location.search).get('only') === 'unmatched')
  const [q, setQ] = useBackState('bank-feed.q', '')
  // ERP matching (SQL 2010): who can see bank lines can match them; removing a match that recorded a payment is Admin only (it voids it)
  const simple = useSimpleView() // 22 Dec: the MD reads the bank lines; matching and syncing are staff work
  const canMatch = canOpen && !simple
  const [tick, setTick] = useState(0)
  const [openLine, setOpenLine] = useState<MatchLine | null>(null)
  const [onlySuggested, setOnlySuggested] = useBackState('bank-feed.onlySuggested', false)
  // M1: a line of the morning summary opens its own bank line (?line=), once
  const wanted = useRef(new URLSearchParams(window.location.search).get('line'))
  useEffect(() => {
    if (!wanted.current || !txns || !canMatch) return
    const hit = txns.find((x) => x.txn_id === wanted.current)
    wanted.current = null
    if (hit) setOpenLine(hit)
  }, [txns, canMatch])
  const matches = useBankMatches(addDays(today, -90), canMatch, tick)
  // RKS animation 50: a line that has just been matched shows a tick, then slides out of a list it no longer belongs in
  // (kept on screen for that moment); a matched line that stays rises into its new state. Off for Kinetic and under reduce motion.
  const [justMatched, setJustMatched] = useState<{ ids: Set<string>; phase: 'tick' | 'out' } | null>(null)
  const matchedBefore = useRef<Set<string> | null>(null)
  useEffect(() => {
    const now = new Set(Object.entries(matches.state).filter(([, m]) => (m.links?.length ?? 0) > 0 && Number(m.left) <= 0.005).map(([id]) => id))
    const before = matchedBefore.current
    matchedBefore.current = now
    if (!before || !motionOn()) return
    const ids = new Set([...now].filter((id) => !before.has(id)))
    if (!ids.size) return
    setJustMatched({ ids, phase: 'tick' })
    const t1 = window.setTimeout(() => setJustMatched({ ids, phase: 'out' }), 700)
    const t2 = window.setTimeout(() => setJustMatched(null), 920)
    return () => { window.clearTimeout(t1); window.clearTimeout(t2) }
  }, [matches.state])

  const load = useCallback(async () => {
    const floor = addDays(todayIst(), -90)
    if (!showBalances) {
      // Staff (1980): lines only. The account list is made from the lines (name, kind, currency, lines to match), with no balance.
      const [s, tx] = await Promise.all([supabase.rpc('zoho_bank_feed_status'), supabase.rpc('zoho_bank_lines_staff', { p_from: floor, p_to: todayIst() })])
      const bad = s.error ?? tx.error
      if (bad) { setErr(isMissingInDb(bad) ? 'The bank lines for staff are not installed in the database yet (SQL 1980).' : bad.message); return }
      setErr('')
      setStatus(s.data as FeedStatus)
      const rows = (tx.data ?? []) as (Txn & { account_name: string; account_type: string })[]
      const acc = new Map<string, Account>()
      for (const r of rows) {
        const x = acc.get(r.account_id) ?? { account_id: r.account_id, name: r.account_name, account_type: r.account_type, currency: r.currency, balance: 0, bank_balance: null, uncategorized: 0, is_active: true, synced_at: '' }
        if (r.status === 'uncategorized') x.uncategorized = (x.uncategorized ?? 0) + 1
        acc.set(r.account_id, x)
      }
      setAccounts([...acc.values()].sort((x, y) => x.name.localeCompare(y.name)))
      setTxns(rows.map((x) => ({ txn_id: x.txn_id, account_id: x.account_id, date: x.date, amount: num(x.amount), direction: x.direction, status: x.status, description: x.description,
        payee: x.payee, reference: x.reference, currency: x.currency, first_seen_at: x.first_seen_at, removed_at: null })))
      setNow(Date.now())
      setTick((t) => t + 1)
      return
    }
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
    setAccounts(((acc.data ?? []) as Account[]).map((x) => ({ ...x, balance: num(x.balance), bank_balance: x.bank_balance == null ? null : num(x.bank_balance) })))
    setTxns(((tx.data ?? []) as Txn[]).map((x) => ({ ...x, amount: num(x.amount) })))
    setNow(Date.now())
    setTick((t) => t + 1)
  }, [showBalances])

  // While the page is open and visible: re-read the saved rows every 20 seconds, and tell the server an Admin is looking every minute.
  useEffect(() => {
    if (!canOpen) return
    void load()
    const seen = () => { if (document.visibilityState === 'visible') void supabase.rpc('zoho_bank_feed_seen') }
    seen()
    const p = window.setInterval(() => { if (document.visibilityState === 'visible') void load() }, POLL_MS)
    const s = window.setInterval(seen, SEEN_MS)
    const t = window.setInterval(() => setNow(Date.now()), 15_000)
    const vis = () => { if (document.visibilityState === 'visible') { seen(); void load() } }
    document.addEventListener('visibilitychange', vis)
    return () => { window.clearInterval(p); window.clearInterval(s); window.clearInterval(t); document.removeEventListener('visibilitychange', vis) }
  }, [canOpen, load])

  const syncNow = async () => {
    setSyncing(true); setNote('')
    const r = await supabase.functions.invoke('zoho-bank-feed', { body: {} })
    setSyncing(false)
    if (r.error) { setNote(await zohoFunctionError(r.error)); return }
    const d = r.data as { busy?: boolean; message?: string; lines_new?: number }
    setNote(d.busy ? (d.message ?? 'A sync is running now.') : `Synced. ${d.lines_new ?? 0} new line(s).`)
    void load()
  }

  const pickPeriod = (p: Period) => {
    setPeriod(p)
    if (p !== 'custom') { setFrom(addDays(today, -Number(p))); setTo(today) }
  }

  const active = useMemo(() => (accounts ?? []).filter((x) => x.is_active), [accounts])
  const names = useMemo(() => new Map((accounts ?? []).map((x) => [x.account_id, x.name])), [accounts])
  const tags = useMemo(() => new Map(active.map((x) => [x.account_id, accountTag(x.account_id, x.name, active)])), [active])
  const label = (id: string) => { const n = names.get(id) ?? ''; const t = tags.get(id); return t ? `${n} (${t})` : n }
  const needle = q.trim().toLowerCase()
  // The period and account set the chart and the totals; direction, unmatched and search narrow the list on top of that.
  const inPeriod = useMemo(() => (txns ?? []).filter((x) => (!account || x.account_id === account) && x.date >= from && x.date <= to), [txns, account, from, to])
  const passes = useCallback((x: (typeof inPeriod)[number]) => (dir === 'all' || x.direction === dir) && (!onlyUncat || x.status === 'uncategorized')
    && (!onlySuggested || ((matches.state[x.txn_id]?.suggestions.length ?? 0) > 0 && Number(matches.state[x.txn_id]?.left ?? 0) > 0.005))
    && (!needle || `${x.description} ${x.payee} ${x.reference}`.toLowerCase().includes(needle)), [dir, onlyUncat, onlySuggested, matches.state, needle])
  // 50: a line just matched stays for its tick and slide even when the filter would hide it now
  const shown = useMemo(() => inPeriod.filter((x) => passes(x) || !!justMatched?.ids.has(x.txn_id)), [inPeriod, passes, justMatched])
  const suggestedCount = useMemo(() => inPeriod.filter((x) => (matches.state[x.txn_id]?.suggestions.length ?? 0) > 0 && Number(matches.state[x.txn_id]?.left ?? 0) > 0.005).length, [inPeriod, matches.state])
  const days = useMemo(() => groupByDay(shown), [shown])
  const flow = useMemo(() => dailyFlow(inPeriod, from, to), [inPeriod, from, to])

  if (!a.loaded) return <div className="py-10"><Loading /></div>
  if (!canOpen) return <p className="py-6 text-[13px] text-text-muted">The bank feed is for an Admin, or staff an Admin ticks for Bank. <Link className="text-link hover:underline" to="/finance">Back to Finance</Link></p>

  const line = status ? feedLine(status, now) : null
  const live = !!status?.set_up && status.connected && line?.tone === 'ok'
  const stmt = sumBy(active.filter((x) => x.bank_balance != null).map((x) => ({ currency: x.currency, amount: x.bank_balance ?? 0 })))
  const books = sumBy(active.map((x) => ({ currency: x.currency, amount: x.balance })))
  const unmatched = active.reduce((n, x) => n + (x.uncategorized ?? 0), 0)
  const inSum = sumBy(inPeriod.filter((x) => x.direction === 'in'))
  const outSum = sumBy(inPeriod.filter((x) => x.direction === 'out'))
  const net = sumBy(inPeriod.map((x) => ({ currency: x.currency, amount: x.direction === 'in' ? x.amount : -x.amount })))
  const shownNet = sumBy(shown.map((x) => ({ currency: x.currency, amount: x.direction === 'in' ? x.amount : -x.amount })))
  const newest = (id: string) => (txns ?? []).find((x) => x.account_id === id)?.date ?? null
  const anyFilter = dir !== 'all' || onlyUncat || onlySuggested || !!q || !!account
  const clear = () => { setDir('all'); setOnlyUncat(false); setOnlySuggested(false); setQ(''); setAccount('') }
  const build = (): ExportTable => ({
    title: 'Bank lines from Zoho',
    subtitle: [`${from} to ${to}`, account ? label(account) : 'All accounts'],
    headers: ['Date', 'Account', 'In / out', 'Amount', 'Status', 'Payee', 'Description', 'Reference'],
    rows: shown.map((x) => [x.date, label(x.account_id), x.direction === 'in' ? 'In' : 'Out', x.direction === 'in' ? x.amount : -x.amount, STATUS_LABEL[x.status] ?? x.status, x.payee, x.description, x.reference]),
    total: ['Total', '', '', `${shown.length} lines, net ${splitLabel(shownNet)}`, '', '', '', ''],
  })

  return (
    <div className="space-y-5" data-testid="finance-bank-feed">
      {/* The balance band */}
      <section className="relative overflow-hidden rounded-[14px] bg-[linear-gradient(135deg,var(--accent)_0%,color-mix(in_srgb,var(--accent)_55%,#020617)_100%)] px-6 py-6 text-white shadow-card sm:px-8">
        <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-24 h-72 w-72 rounded-full bg-white/[0.07]" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-28 right-40 h-60 w-60 rounded-full bg-white/[0.05]" />
        <div className="relative flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-white/15"><Landmark size={18} aria-hidden="true" /></span>
            <div>
              <h2 className="text-[15px] font-semibold leading-tight">Bank</h2>
              <p className="text-[12px] text-white/70">{active.length ? `${active.length} account${active.length === 1 ? '' : 's'} from Zoho Books` : 'From Zoho Books'}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-8 items-center gap-2 rounded-full bg-white/15 px-3 text-[12px] font-medium" data-testid="bank-feed-live">
              <span className="relative flex h-2.5 w-2.5">
                {live && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-300 opacity-75" />}
                <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${live ? 'bg-emerald-300' : line?.tone === 'bad' ? 'bg-orange-300' : 'bg-white/50'}`} />
              </span>
              {live ? 'Live' : line?.tone === 'bad' ? 'Needs a look' : 'Paused'}
              {status?.last_ok_at && <span className="text-white/70">· synced {sinceText(status.last_ok_at, now)}</span>}
            </span>
            {showBalances && !simple && <button type="button" className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white px-3.5 text-[12px] font-semibold text-[#0b1530] transition hover:bg-white/90 disabled:cursor-not-allowed disabled:opacity-60"
              disabled={syncing || !status?.set_up} onClick={() => void syncNow()}>
              <RefreshCw size={13} className={syncing || status?.running ? 'animate-spin' : ''} aria-hidden="true" />{syncing ? 'Reading Zoho…' : 'Sync now'}
            </button>}
          </div>
        </div>

        <div className="relative mt-6 grid gap-6 sm:grid-cols-[1.3fr_1fr_1fr]">
          {showBalances ? <>
            <BandFigure label="In the bank, per statement" value={accounts ? splitLabel(stmt) : '…'} big />
            <BandFigure label="In Zoho Books" value={accounts ? splitLabel(books) : '…'} />
          </> : <>
            <BandFigure label={`Money in, ${period === 'custom' ? 'this period' : `last ${period} days`}`} value={txns ? splitLabel(inSum) : '…'} big />
            <BandFigure label="Money out" value={txns ? splitLabel(outSum) : '…'} />
          </>}
          <BandFigure label="Lines to match in Zoho" value={accounts ? unmatched.toLocaleString('en-IN') : '…'}
            sub={unmatched ? <button type="button" className="underline decoration-white/40 underline-offset-2 hover:decoration-white" onClick={() => { setOnlyUncat(true); setAccount('') }}>Show them below</button> : 'All matched'} />
        </div>

        {(line || note) && (
          <p className={`relative mt-5 border-t border-white/15 pt-3 text-[12px] ${line?.tone === 'bad' ? 'font-medium text-orange-200' : 'text-white/75'}`} data-testid="bank-feed-status">
            {line?.text}{note && <span className="text-white/90">{line ? ' · ' : ''}{note}</span>}
          </p>
        )}
      </section>

      {err && <p className="rounded-card border border-[color-mix(in_srgb,var(--danger)_40%,transparent)] bg-surface px-4 py-3 text-[13px] text-danger">{err}</p>}
      {!accounts && !err && <div className="py-6"><Loading /></div>}
      {accounts && active.length === 0 && !err && (
        <div className="rounded-card border border-dashed border-border bg-surface px-6 py-12 text-center">
          <p className="text-[14px] font-semibold text-text">Nothing has come in from Zoho yet</p>
          <p className="mt-1 text-[12.5px] text-text-muted">Press Sync now, or wait for the first automatic sync.</p>
        </div>
      )}

      {/* One card per account */}
      {accounts && active.length > 0 && (
        <div className={`grid gap-4 ${active.length > 1 ? 'md:grid-cols-2' : ''} ${active.length > 2 ? 'xl:grid-cols-3' : ''}`}>
          {active.map((x) => {
            const last = newest(x.account_id)
            const st = staleness(last, today)
            const mine = showBalances ? (txns ?? []).filter((t) => t.account_id === x.account_id) : []
            const on = account === x.account_id
            return (
              <article key={x.account_id} className={`group relative flex flex-col overflow-hidden rounded-[12px] border bg-surface shadow-card transition ${on ? 'border-accent ring-2 ring-[color-mix(in_srgb,var(--accent)_30%,transparent)]' : st.stale ? 'border-[color-mix(in_srgb,var(--warning)_50%,transparent)]' : 'border-border hover:border-[color-mix(in_srgb,var(--accent)_50%,transparent)]'}`}>
                <button type="button" aria-pressed={on} onClick={() => setAccount(on ? '' : x.account_id)} className="flex-1 px-5 pb-4 pt-4 text-left"
                  title={on ? 'Show every account' : 'Show only this account below'}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-semibold text-text">{x.name}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-text-muted">
                        <span>{x.account_type === 'credit_card' ? 'Credit card' : 'Bank'} · {x.currency}</span>
                        {tags.get(x.account_id) && <span className="rounded bg-surface-head px-1.5 py-px font-mono text-[10.5px] text-text-2">{tags.get(x.account_id)}</span>}
                      </p>
                    </div>
                    {(x.uncategorized ?? 0) > 0 && (
                      <span className="shrink-0 rounded-full bg-[color-mix(in_srgb,var(--warning)_14%,transparent)] px-2.5 py-0.5 text-[11.5px] font-semibold text-warning">{x.uncategorized} to match</span>
                    )}
                  </div>
                  {showBalances && <div className="mt-4 flex items-end justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-[11px] font-medium uppercase tracking-wide text-text-muted">Per bank statement</p>
                      <p className="mt-0.5 truncate text-[26px] font-bold leading-tight tabular-nums text-text">{x.bank_balance == null ? '—' : amountIn(x.currency, x.bank_balance, 0)}</p>
                      <p className="mt-1 text-[12px] text-text-muted">In Zoho Books <span className="font-semibold tabular-nums text-text-2">{amountIn(x.currency, x.balance, 0)}</span></p>
                    </div>
                    {x.bank_balance != null && <Spark id={`spark-${x.account_id}`} values={balanceTrail(x.bank_balance, mine, today, 30)} />}
                  </div>}
                </button>
                <div className={`flex items-center gap-2 border-t px-5 py-2.5 text-[11.5px] ${st.stale ? 'border-[color-mix(in_srgb,var(--warning)_30%,transparent)] bg-[color-mix(in_srgb,var(--warning)_9%,transparent)] text-warning' : 'border-border bg-surface-head text-text-muted'}`}>
                  {st.stale ? <AlertTriangle size={13} className="shrink-0" aria-hidden="true" /> : <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-success" />}
                  <span className="min-w-0 flex-1">
                    {st.stale
                      ? (last ? `No new bank line since ${shortDate(last, today)} (${st.days} days). The bank feed for this account in Zoho may have stopped.` : 'No bank line in the last 90 days. The bank feed for this account in Zoho may have stopped.')
                      : `Newest bank line ${last === today ? 'today' : last === addDays(today, -1) ? 'yesterday' : `on ${shortDate(last ?? today, today)}`}`}
                  </span>
                  {x.synced_at && <span className="shrink-0 text-text-muted">Updated {sinceText(x.synced_at, now)}</span>}
                </div>
              </article>
            )
          })}
        </div>
      )}

      {/* Money in and out */}
      {txns && active.length > 0 && (
        <section className="overflow-hidden rounded-[12px] border border-border bg-surface shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4">
            <div>
              <h3 className="text-[14px] font-semibold text-text">Money in and out</h3>
              <p className="text-[12px] text-text-muted">{account ? label(account) : 'All accounts'} · {shortDate(from, today)} to {shortDate(to, today)}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-full border border-border bg-surface-head p-0.5" role="group" aria-label="Period">
                {PERIODS.map(([p, l]) => (
                  <button key={p} type="button" aria-pressed={period === p} onClick={() => pickPeriod(p)}
                    className={`h-7 rounded-full px-3 text-[12px] font-medium transition ${period === p ? 'bg-surface text-text shadow-sm' : 'text-text-muted hover:text-text'}`}>{l}</button>
                ))}
              </div>
              {period === 'custom' && (
                <span className="flex items-center gap-1.5">
                  <DateInput aria-label="From" value={from} min={addDays(today, -90)} max={to} onChange={(v) => { if (v) setFrom(v) }} className="w-[9.5rem]" />
                  <span className="text-[12px] text-text-muted">to</span>
                  <DateInput aria-label="To" value={to} min={from} max={today} onChange={(v) => { if (v) setTo(v) }} className="w-[9.5rem]" />
                </span>
              )}
            </div>
          </div>
          <div className="grid gap-3 px-5 pt-4 sm:grid-cols-3">
            <FlowFigure tone="in" label="Money in" value={splitLabel(inSum)} count={inPeriod.filter((x) => x.direction === 'in').length} />
            <FlowFigure tone="out" label="Money out" value={splitLabel(outSum)} count={inPeriod.filter((x) => x.direction === 'out').length} />
            <FlowFigure tone="net" label="Net" value={splitLabel(net)} negative={Object.values(net).some((v) => v < 0)} />
          </div>
          <div className="h-[190px] px-2 pb-2 pt-4">
            {inPeriod.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={flow} stackOffset="sign" margin={{ top: 4, right: 12, bottom: 0, left: 4 }} barCategoryGap="18%">
                  <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
                  <XAxis dataKey="date" tickLine={false} axisLine={false} minTickGap={24} tick={{ fill: 'var(--text-muted)', fontSize: 12 }} tickFormatter={(d: string) => shortDate(d, today)} />
                  <YAxis tickLine={false} axisLine={false} width={56} tick={{ fill: 'var(--text-muted)', fontSize: 12 }} tickFormatter={(v: number) => compactAmount(v)} />
                  <ReferenceLine y={0} stroke="var(--border)" />
                  <Tooltip cursor={{ fill: 'var(--surface-head)' }}
                    contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12, color: 'var(--text)' }}
                    labelFormatter={(d) => dayLabel(String(d), today)}
                    formatter={(v, k) => [amountIn('INR', Math.abs(Number(v)), 0), k === 'inn' ? 'Money in' : 'Money out']} />
                  <Bar dataKey="inn" stackId="f" fill="var(--success)" radius={[3, 3, 0, 0]} maxBarSize={22} {...chartAnim()} />
                  <Bar dataKey="out" stackId="f" fill="var(--danger)" radius={[3, 3, 0, 0]} maxBarSize={22} {...chartAnim()} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="grid h-full place-items-center text-[12.5px] text-text-muted">No bank lines in this period{account ? ' for this account' : ''}.</div>
            )}
          </div>
        </section>
      )}

      {/* The lines, by day */}
      {txns && active.length > 0 && (
        <section className="overflow-hidden rounded-[12px] border border-border bg-surface shadow-card">
          <div className="space-y-3 px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[14px] font-semibold text-text">Bank lines <span className="ml-1 text-[12px] font-normal text-text-muted">{shown.length.toLocaleString('en-IN')} of {inPeriod.length.toLocaleString('en-IN')}</span></h3>
              <FinanceExport build={build} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-full border border-border bg-surface-head p-0.5" role="group" aria-label="Money in or out">
                {([['all', 'All'], ['in', 'Money in'], ['out', 'Money out']] as const).map(([v, l]) => (
                  <button key={v} type="button" aria-pressed={dir === v} onClick={() => setDir(v)}
                    className={`h-7 rounded-full px-3 text-[12px] font-medium transition ${dir === v ? `bg-surface shadow-sm ${v === 'in' ? 'text-success' : v === 'out' ? 'text-danger' : 'text-text'}` : 'text-text-muted hover:text-text'}`}>{l}</button>
                ))}
              </div>
              <button type="button" aria-pressed={onlyUncat} onClick={() => setOnlyUncat(!onlyUncat)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium transition ${onlyUncat ? 'border-warning bg-[color-mix(in_srgb,var(--warning)_12%,transparent)] text-warning' : 'border-border text-text-2 hover:border-[color-mix(in_srgb,var(--warning)_60%,transparent)]'}`}>
                Unmatched only
              </button>
              {canMatch && !matches.missing && (
                <button type="button" aria-pressed={onlySuggested} onClick={() => setOnlySuggested(!onlySuggested)} data-testid="bank-only-suggested"
                  className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium transition ${onlySuggested ? 'border-accent bg-accent-tint text-accent' : 'border-border text-text-2 hover:border-[color-mix(in_srgb,var(--accent)_50%,transparent)]'}`}>
                  Suggested matches{suggestedCount ? ` (${suggestedCount})` : ''}
                </button>
              )}
              {active.length > 1 && (
                <label className="flex h-8 items-center rounded-full border border-border bg-surface pl-3 text-[12px] focus-within:border-accent hover:border-[color-mix(in_srgb,var(--accent)_50%,transparent)]">
                  <span className="text-text-muted">Account</span>
                  <select aria-label="Account" value={account} onChange={(e) => setAccount(e.target.value)} className="h-full max-w-[16rem] cursor-pointer truncate bg-transparent pl-2 pr-6 text-[12px] text-text outline-none">
                    <option value="">All</option>
                    {active.map((x) => <option key={x.account_id} value={x.account_id}>{label(x.account_id)}</option>)}
                  </select>
                </label>
              )}
              <div className="ml-auto flex items-center gap-3">
                {anyFilter && <button type="button" onClick={clear} className="inline-flex items-center gap-1 text-[12px] font-medium text-accent hover:underline"><X size={12} aria-hidden="true" />Clear filters</button>}
                <label className="relative flex h-8 w-full items-center sm:w-72">
                  <Search size={14} className="pointer-events-none absolute left-3 text-text-muted" aria-hidden="true" />
                  <input type="search" aria-label="Search" placeholder="Search payee, description, reference" value={q} onChange={(e) => setQ(e.target.value)}
                    className="h-full w-full rounded-full border border-border bg-surface pl-8 pr-3 text-[12.5px] text-text outline-none placeholder:text-text-muted focus:border-accent focus:ring-1 focus:ring-accent" />
                </label>
              </div>
            </div>
          </div>

          {days.length === 0 ? (
            <div className="border-t border-border px-5 py-14 text-center">
              <p className="text-[13.5px] font-semibold text-text">No lines for this choice</p>
              <p className="mt-1 text-[12px] text-text-muted">{anyFilter ? 'Try another filter, or clear them.' : 'Pick a longer period above.'}</p>
            </div>
          ) : days.map((g) => (
            <div key={g.date} className="border-t border-border">
              <div className="flex flex-wrap items-baseline justify-between gap-2 bg-surface-head px-5 py-2">
                <span className="text-[12px] font-semibold text-text">{dayLabel(g.date, today)} <span className="ml-1 font-normal text-text-muted">{g.rows.length} line{g.rows.length === 1 ? '' : 's'}</span></span>
                <span className="flex gap-3 text-[11.5px] tabular-nums">
                  {g.inn > 0 && <span className="text-success">+ {compactAmount(g.inn)}</span>}
                  {g.out > 0 && <span className="text-danger">− {compactAmount(g.out)}</span>}
                </span>
              </div>
              <ul>
                {g.rows.map((x) => {
                  const fresh = now - Date.parse(x.first_seen_at) < NEW_MS
                  const isIn = x.direction === 'in'
                  const jm = justMatched?.ids.has(x.txn_id) ? justMatched.phase : null
                  const leaving = !!jm && !passes(x)
                  return (
                    <li key={x.txn_id} className={`flex items-center gap-3 border-t border-row-line px-5 py-3 first:border-t-0 hover:bg-surface-head ${canMatch && !matches.missing ? 'cursor-pointer' : ''} ${leaving && jm === 'out' ? 'm-out-l' : jm && !leaving ? 'm-rise' : ''}`}
                      onClick={canMatch && !matches.missing ? () => setOpenLine(x) : undefined} data-testid="bank-line">
                      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${isIn ? 'bg-[color-mix(in_srgb,var(--success)_13%,transparent)] text-success' : 'bg-[color-mix(in_srgb,var(--danger)_12%,transparent)] text-danger'}`}>
                        {isIn ? <ArrowDownLeft size={17} aria-label="Money in" /> : <ArrowUpRight size={17} aria-label="Money out" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="truncate text-[13px] font-semibold text-text">{x.payee || x.description || 'No payee'}</span>
                          {fresh && <span className="rounded-full bg-accent px-1.5 py-px text-[10px] font-bold uppercase tracking-wide text-accent-ink">New</span>}
                          <StatusChip s={x.status} title={canMatch && !matches.missing ? matchHover(x.status, x.amount, matches.state[x.txn_id]) : undefined} />
                        </p>
                        <p className="mt-0.5 truncate font-mono text-[11px] text-text-muted" title={x.description}>
                          {x.payee ? x.description.trim() : ''}{x.reference ? `${x.payee && x.description.trim() ? '  ·  ' : ''}Ref ${x.reference}` : ''}
                        </p>
                        {active.length > 1 && !account && <p className="mt-0.5 truncate text-[11px] text-text-2">{label(x.account_id)}</p>}
                        {canMatch && !matches.missing && <span className="inline-flex max-w-full items-center gap-1">{jm && <span className="mt-1 text-success" aria-hidden="true"><MTick size={13} /></span>}<BankMatchChip line={x} m={matches.state[x.txn_id]} onOpen={() => setOpenLine(x)} /></span>}
                      </div>
                      <div className="shrink-0 text-right">
                        <p className={`text-[15px] font-bold tabular-nums ${isIn ? 'text-success' : 'text-danger'}`}>{isIn ? '+' : '−'} {amountIn(x.currency, x.amount, 2)}</p>
                        <p className="mt-0.5 text-[11px] text-text-muted">came in {sinceText(x.first_seen_at, now)}</p>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
          {days.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-surface-head px-5 py-3 text-[12px]">
              <span className="text-text-muted">{shown.length.toLocaleString('en-IN')} line{shown.length === 1 ? '' : 's'} shown</span>
              <span className="font-semibold tabular-nums text-text">Net {splitLabel(shownNet)}</span>
            </div>
          )}
        </section>
      )}

      {openLine && (
        <BankMatchPanel line={openLine} m={matches.state[openLine.txn_id]} isAdmin={a.full} onClose={() => setOpenLine(null)} onChanged={() => void matches.reload()} />
      )}

      <p className="text-[11px] text-text-muted">
        Bank accounts and lines as Zoho Books shows them, brought in by the server. While this page is open, Zoho is read every minute and new lines appear here by themselves. Nothing is written to Zoho.
        {showBalances && 'The small trend on each account is its statement balance worked back from today using the lines above, so it is a guide, not a statement. '}An account with no new line for {STALE_DAYS} days or more is marked.
      </p>
    </div>
  )
}

function BandFigure({ label, value, sub, big }: { label: string; value: string; sub?: ReactNode; big?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="text-[11.5px] font-medium uppercase tracking-wider text-white/65">{label}</p>
      <p className={`mt-1 truncate font-bold tabular-nums leading-tight ${big ? 'text-[34px] sm:text-[38px]' : 'text-[22px] sm:text-[24px] text-white/95'}`}>{value}</p>
      {sub && <p className="mt-1 text-[12px] text-white/75">{sub}</p>}
    </div>
  )
}

function FlowFigure({ tone, label, value, count, negative }: { tone: 'in' | 'out' | 'net'; label: string; value: string; count?: number; negative?: boolean }) {
  const ink = tone === 'in' ? 'text-success' : tone === 'out' ? 'text-danger' : negative ? 'text-danger' : 'text-text'
  const bar = tone === 'in' ? 'bg-success' : tone === 'out' ? 'bg-danger' : 'bg-accent'
  return (
    <div className="relative overflow-hidden rounded-[10px] border border-border bg-surface-head px-4 py-3">
      <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1 ${bar}`} />
      <p className="text-[11.5px] font-medium text-text-muted">{label}{count !== undefined && <span className="ml-1.5">· {count} line{count === 1 ? '' : 's'}</span>}</p>
      <p className={`mt-0.5 truncate text-[20px] font-bold tabular-nums ${ink}`}>{tone === 'in' && value !== 'None' ? '+ ' : tone === 'out' && value !== 'None' ? '− ' : ''}{value}</p>
    </div>
  )
}

const STATUS_TONE: Record<string, string> = {
  uncategorized: 'bg-[color-mix(in_srgb,var(--warning)_14%,transparent)] text-warning',
  matched: 'bg-[color-mix(in_srgb,var(--success)_12%,transparent)] text-success',
  categorized: 'bg-accent-tint text-accent',
  manually_added: 'bg-surface-head text-text-2',
  excluded: 'bg-surface-head text-text-muted line-through',
}
function StatusChip({ s, title }: { s: string; title?: string }) {
  return <span title={title} className={`whitespace-nowrap rounded-full px-2 py-px text-[10.5px] font-semibold ${STATUS_TONE[s] ?? 'bg-surface-head text-text-2'}`}>{STATUS_LABEL[s] ?? s}</span>
}

/** A small area line of the last 30 days' statement balance; shape only, no axes. */
function Spark({ id, values }: { id: string; values: number[] }) {
  if (values.length < 2) return null
  const w = 120, h = 44, min = Math.min(...values), max = Math.max(...values), span = max - min || 1
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 4 - ((v - min) / span) * (h - 8)])
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const up = values[values.length - 1] >= values[0]
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="shrink-0 overflow-visible" role="img" aria-label={`Statement balance over 30 days, ${up ? 'up' : 'down'}`}>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={up ? 'var(--success)' : 'var(--danger)'} stopOpacity="0.28" />
          <stop offset="100%" stopColor={up ? 'var(--success)' : 'var(--danger)'} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${d} L${w},${h} L0,${h} Z`} fill={`url(#${id})`} />
      <path d={d} fill="none" stroke={up ? 'var(--success)' : 'var(--danger)'} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r="3" fill={up ? 'var(--success)' : 'var(--danger)'} />
    </svg>
  )
}
