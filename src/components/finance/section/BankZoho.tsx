import { useBackState } from '../../../lib/backState'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { RefreshCw } from 'lucide-react'
import { supabase } from '../../../lib/supabaseClient'
import { zohoFunctionError } from '../../../lib/zohoErrors'
import { todayIst } from '../../../lib/kpi'
import { amountIn } from '../shared'
import { Panel } from '../../reports/ops/Charts'
import { Loading } from '../../ui/Loading'
import { useFinanceAccess } from './financeAccess'
import { FinTable, RuleNote, splitLabel } from './ui'
import { timeAt } from '../../../lib/klClock'

/**
 * ZB1: Finance › Bank (Zoho). Admin only. Every active Zoho bank account with its balance, and the last 90 days of ALL its transactions
 * (not only the unmatched ones), read live from Zoho Books each time the page opens or Refresh is pressed. Read only: nothing is written
 * to Zoho and nothing is stored here. Filters (account, dates, in/out, unmatched) work on what was read.
 */
interface Account { account_id: string; name: string; type: string; currency: string; balance: number; bank_balance: number | null }
interface Txn { txn_id: string; account_id: string; account_name: string; date: string; amount: number; direction: 'in' | 'out'; status: string; description: string; payee: string; reference: string; currency: string }

const sel = 'rounded-input border border-border bg-surface px-2 py-1.5 text-[12px] text-text'
const shiftDays = (ymd: string, d: number) => new Date(Date.parse(ymd + 'T00:00:00Z') + d * 86_400_000).toISOString().slice(0, 10)

export function BankZoho() {
  const a = useFinanceAccess()
  const today = todayIst()
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [txns, setTxns] = useState<Txn[] | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [readAt, setReadAt] = useState('')
  const [account, setAccount] = useState('')
  const [from, setFrom] = useBackState('bank-zoho.from', shiftDays(today, -90))
  const [to, setTo] = useBackState('bank-zoho.to', today)
  const [dir, setDir] = useBackState<'all' | 'in' | 'out'>('bank-zoho.dir', 'all')
  const [onlyUncat, setOnlyUncat] = useBackState('bank-zoho.onlyUncat', false)

  const load = useCallback(async () => {
    setBusy(true); setErr('')
    const [b, t] = await Promise.all([
      supabase.functions.invoke('zoho-invoice', { body: { action: 'bank_balances' } }),
      supabase.functions.invoke('zoho-invoice', { body: { action: 'bank_transactions', from: shiftDays(today, -90), to: today } }),
    ])
    setBusy(false)
    if (b.error) { setErr(await zohoFunctionError(b.error)); return }
    if (t.error) { setErr(await zohoFunctionError(t.error)); return }
    setAccounts((b.data as { accounts: Account[] }).accounts)
    setTxns((t.data as { transactions: Txn[] }).transactions)
    { const d = new Date(); setReadAt(timeAt(d, () => d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }))) }
  }, [today])

  useEffect(() => { if (a.full) void load() }, [a.full, load])

  const shown = useMemo(() => (txns ?? []).filter((x) => (!account || x.account_id === account) && x.date >= from && x.date <= to
    && (dir === 'all' || x.direction === dir) && (!onlyUncat || x.status === 'uncategorized')), [txns, account, from, to, dir, onlyUncat])

  if (!a.loaded) return <div className="py-10"><Loading /></div>
  if (!a.full) return <p className="py-6 text-[13px] text-text-muted">The live bank view is for an Admin. <Link className="text-link hover:underline" to="/finance">Back to Finance</Link></p>

  const sum = (rows: { currency: string; amount: number }[]) => rows.reduce<Record<string, number>>((o, r) => { o[r.currency] = (o[r.currency] ?? 0) + r.amount; return o }, {})
  return (
    <div className="space-y-4" data-testid="finance-bank">
      <RuleNote>Read live from Zoho Books: each bank account with its balance, and the last 90 days of all its transactions. Nothing is written to Zoho. Balances are as Zoho Books keeps them (the bank statement balance is shown beside it when Zoho has one).</RuleNote>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="inline-flex items-center gap-1.5 rounded-btn border border-border px-3 py-1.5 text-[12px] hover:bg-surface-head disabled:opacity-60" disabled={busy} onClick={() => void load()}>
          <RefreshCw size={13} className={busy ? 'animate-spin' : ''} />{busy ? 'Reading Zoho…' : 'Refresh'}
        </button>
        {readAt && <span className="text-[11px] text-text-muted">Read at {readAt}</span>}
      </div>
      {err && <p className="rounded-card border border-border bg-surface-head px-4 py-3 text-[13px] text-danger">{err}</p>}
      {!accounts && !err && <div className="py-6"><Loading /></div>}
      {accounts && (
        <Panel title="Bank accounts">
          <FinTable title="Bank accounts in Zoho" rows={accounts} total={{ name: 'Total', balance: splitLabel(sum(accounts.map((x) => ({ currency: x.currency, amount: x.balance })))) }}
            cols={[
              { key: 'name', label: 'Account', value: (x) => x.name },
              { key: 'type', label: 'Type', value: (x) => x.type },
              { key: 'cur', label: 'Currency', value: (x) => x.currency },
              { key: 'balance', label: 'Balance in Zoho', num: true, value: (x) => x.balance, render: (x) => amountIn(x.currency, x.balance, 0) },
              { key: 'bank', label: 'Per bank statement', num: true, value: (x) => x.bank_balance ?? 0, render: (x) => (x.bank_balance == null ? '' : amountIn(x.currency, x.bank_balance, 0)) },
            ]} />
        </Panel>
      )}
      {txns && (
        <Panel title="Transactions, last 90 days">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <select aria-label="Account" value={account} onChange={(e) => setAccount(e.target.value)} className={sel}>
              <option value="">All accounts</option>
              {(accounts ?? []).map((x) => <option key={x.account_id} value={x.account_id}>{x.name}</option>)}
            </select>
            <input type="date" aria-label="From" value={from} min={shiftDays(today, -90)} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} className={sel} />
            <input type="date" aria-label="To" value={to} min={from} max={today} onChange={(e) => e.target.value && setTo(e.target.value)} className={sel} />
            <select aria-label="Money in or out" value={dir} onChange={(e) => setDir(e.target.value as 'all' | 'in' | 'out')} className={sel}>
              <option value="all">In and out</option><option value="in">Money in</option><option value="out">Money out</option>
            </select>
            <label className="inline-flex items-center gap-1.5 text-[12px] text-text"><input type="checkbox" checked={onlyUncat} onChange={(e) => setOnlyUncat(e.target.checked)} />Unmatched only</label>
          </div>
          <FinTable title="Bank transactions in Zoho" subtitle={[`${from} to ${to}`]} rows={shown} initialSort={{ col: 'date', desc: true }}
            total={{ date: 'Total', amount: `${shown.length} lines` }} empty="No transactions for this choice."
            cols={[
              { key: 'date', label: 'Date', value: (x) => x.date },
              { key: 'account', label: 'Account', value: (x) => x.account_name },
              { key: 'dir', label: 'In / out', value: (x) => (x.direction === 'in' ? 'In' : 'Out') },
              { key: 'amount', label: 'Amount', num: true, value: (x) => (x.direction === 'in' ? x.amount : -x.amount), render: (x) => `${x.direction === 'in' ? '+' : '−'} ${amountIn(x.currency, x.amount, 0)}` },
              { key: 'status', label: 'Status', value: (x) => (x.status === 'uncategorized' ? 'Unmatched' : x.status) },
              { key: 'payee', label: 'Payee', value: (x) => x.payee },
              { key: 'desc', label: 'Description', value: (x) => x.description },
              { key: 'ref', label: 'Reference', value: (x) => x.reference },
            ]} />
        </Panel>
      )}
    </div>
  )
}
