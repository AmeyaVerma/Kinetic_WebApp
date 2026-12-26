import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../../lib/supabaseClient'
import { profitTone } from '../../../lib/profitTone'
import { useIsAdminView } from '../../ui/AdminOnlyTag'
import { Panel } from '../../reports/ops/Charts'
import { Loading } from '../../ui/Loading'
import { useFinanceFilters } from './financeFilters'
import { FinTable, RuleNote, fmtInr, fmtUsd } from './ui'

/**
 * Finance › Line freight, RKS, Admin only (20 Dec, Ameya, SQL 2280): "the line's payment usd charges are all ocean freight, the inr
 * are locals here, use that info, scan the purchase invoices yourself". The sync reads each Zoho bill's lines and its attached line
 * invoice, and marks each line USD (ocean freight) or INR (locals). Per booking: the line's freight beside the freight buy entered,
 * and the real freight profit = Sell − (line freight − rebate received + rebate paid) − Incentive. Opening a booking shows its bill
 * lines, where an Admin can turn a line to Freight or Locals by hand. Zoho data stays on Finance (Ameya, 20 Dec).
 */
interface Row {
  booking_id: string; ref: string; profit_month: string | null; agent: string | null; prepaid: boolean; containers: number; fx: number | null
  sell_usd: number | null; buy_usd: number | null; paid_usd: number | null; rebate_in_usd: number; rebate_out_usd: number; incentive_usd: number
  est_profit_usd: number | null; expected_freight_usd: number | null; line_freight_usd: number | null; line_freight_inr: number | null; locals_inr: number | null
  freight_diff_usd: number | null; actual_buy_usd: number | null; actual_profit_usd: number | null; bills: number; bills_unread: number; lines_guessed: number; unconverted: boolean
}
interface Line {
  zoho_id: string; bill_no: string; party: string; bill_date: string | null; pdf: string; line_no: number | null; name: string | null; description: string | null
  amount_inr: number | null; usd: number | null; currency: 'USD' | 'INR' | null; how: string | null; kind: 'freight' | 'local' | null; manual: boolean
}

const n = (v: unknown) => (v == null ? null : Number(v))
const usd = (v: number | null) => (v == null ? '—' : fmtUsd(v))
const inr = (v: number | null) => (v == null ? '—' : fmtInr(v))
const HOW: Record<string, string> = {
  note: 'USD in the line’s text', pdf: 'from the line invoice', bill: 'bill in USD', name: 'guessed from the name', none: 'no currency found',
}
const PDF: Record<string, string> = {
  read: 'Line invoice read', no_text: 'Line invoice is a scan, no text to read', not_pdf: 'Attachment is not a PDF', none: 'No line invoice attached',
  error: 'Line invoice could not be opened', unread: 'Not read yet',
}

export function LineFreight() {
  const admin = useIsAdminView()
  const f = useFinanceFilters()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [err, setErr] = useState('')
  const [open, setOpen] = useState<Row | null>(null)
  const [allDates, setAllDates] = useState(false)
  const from = allDates ? null : f.query.from
  const to = allDates ? null : f.query.to

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('fin_line_freight', { p_from: from, p_to: to })
    if (error) { setErr(/fin_line_freight|function .* does not exist|schema cache/i.test(error.message) ? 'Line freight starts once its database update is applied.' : error.message); setRows([]); return }
    setErr('')
    setRows(((data ?? []) as Record<string, unknown>[]).map((r) => ({
      ...(r as unknown as Row),
      ...Object.fromEntries(['fx', 'sell_usd', 'buy_usd', 'paid_usd', 'est_profit_usd', 'expected_freight_usd', 'line_freight_usd', 'line_freight_inr', 'locals_inr', 'freight_diff_usd', 'actual_buy_usd', 'actual_profit_usd'].map((k) => [k, n(r[k])])),
      rebate_in_usd: Number(r.rebate_in_usd ?? 0), rebate_out_usd: Number(r.rebate_out_usd ?? 0), incentive_usd: Number(r.incentive_usd ?? 0),
    })))
  }, [from, to])
  useEffect(() => { if (admin) void load() }, [admin, load])

  const tot = useMemo(() => (rows ?? []).filter((r) => r.actual_profit_usd !== null).reduce((t, r) => ({
    n: t.n + 1, est: t.est + (r.est_profit_usd ?? 0), act: t.act + (r.actual_profit_usd ?? 0), diff: t.diff + (r.freight_diff_usd ?? 0), loc: t.loc + (r.locals_inr ?? 0),
  }), { n: 0, est: 0, act: 0, diff: 0, loc: 0 }), [rows])

  if (!admin) return <p className="py-6 text-[13px] text-text-muted">This page is for an Admin. <Link className="text-link hover:underline" to="/finance">Back to Finance</Link></p>
  return (
    <div className="space-y-4" data-testid="finance-line-freight">
      <RuleNote>
        Each line bill from Zoho is read with its attached line invoice. USD charges are ocean freight, INR charges are locals. Only bills with the
        booking no. or HBL in Zoho’s Order Number box, or linked to a booking on Zoho by booking, count. Real freight profit = Sell − (line freight
        − rebate received + rebate paid) − Incentive, in USD at the booking’s rate. Nothing is written to Zoho.
      </RuleNote>
      <div className="flex flex-wrap items-center gap-3 text-[13px]">
        {tot.n > 0 && <>
          <span>{tot.n} booking{tot.n === 1 ? '' : 's'} with line freight</span>
          <span>Profit from rates <b className={profitTone(tot.est)}>{fmtUsd(tot.est)}</b></span>
          <span>Real freight profit <b className={profitTone(tot.act)}>{fmtUsd(tot.act)}</b></span>
          <span>Line freight over expected <b className={tot.diff > 0.5 ? 'text-danger' : 'text-text'}>{fmtUsd(tot.diff)}</b></span>
          <span>Locals <b className="amt-buy">{fmtInr(tot.loc)}</b></span>
        </>}
        <label className="ml-auto inline-flex items-center gap-1.5 text-[12px] text-text"><input type="checkbox" checked={allDates} onChange={(e) => setAllDates(e.target.checked)} />All dates</label>
      </div>
      {err && <p className="rounded-card border border-border bg-surface-head px-4 py-3 text-[13px] text-danger">{err}</p>}
      {rows === null && <div className="py-6"><Loading /></div>}
      {rows && !err && (
        <Panel title="Bookings">
          <FinTable title="Line freight by booking" subtitle={[allDates ? 'All dates' : `${f.query.from} to ${f.query.to}`]} rows={rows} onRow={(r) => setOpen(r)}
            initialSort={{ col: 'month', desc: true }} empty="No booking with rates or a linked line bill for these dates."
            cols={[
              { key: 'ref', label: 'Booking', own: true, value: (r) => r.ref, render: (r) => <Link className="text-link hover:underline" to={`/freight/${encodeURIComponent(r.ref)}`} onClick={(e) => e.stopPropagation()}>{r.ref}</Link> },
              { key: 'month', label: 'Month', value: (r) => (r.profit_month ?? '').slice(0, 7) },
              { key: 'terms', label: 'Terms', value: (r) => (r.prepaid ? 'Prepaid' : 'Collect') },
              { key: 'sell', label: 'Sell', num: true, value: (r) => r.sell_usd ?? 0, render: (r) => <span className="amt-sell">{usd(r.sell_usd)}</span> },
              { key: 'exp', label: 'Freight buy entered', num: true, value: (r) => r.expected_freight_usd ?? 0, render: (r) => <span className="amt-buy" title={r.prepaid ? 'Buy' : 'Payable to line'}>{usd(r.expected_freight_usd)}</span> },
              { key: 'line', label: 'Line freight billed', num: true, value: (r) => r.line_freight_usd ?? 0, render: (r) => <span className="amt-line">{usd(r.line_freight_usd)}</span> },
              { key: 'diff', label: 'Difference', num: true, value: (r) => r.freight_diff_usd ?? 0, render: (r) => r.freight_diff_usd == null ? '—' : <span className={Math.abs(r.freight_diff_usd) < 0.5 ? 'text-text-muted' : r.freight_diff_usd > 0 ? 'text-danger' : 'text-success'}>{r.freight_diff_usd > 0 ? '+' : ''}{fmtUsd(r.freight_diff_usd)}</span> },
              { key: 'inc', label: 'Incentive', num: true, value: (r) => r.incentive_usd, render: (r) => <span className="amt-incentive">{usd(r.incentive_usd)}</span> },
              { key: 'est', label: 'Profit from rates', num: true, value: (r) => r.est_profit_usd ?? 0, render: (r) => <span className={profitTone(r.est_profit_usd)}>{usd(r.est_profit_usd)}</span> },
              { key: 'act', label: 'Real freight profit', num: true, value: (r) => r.actual_profit_usd ?? 0, render: (r) => r.actual_profit_usd == null ? <span className="text-text-muted">{r.bills ? 'no freight on bills' : 'no line bill'}</span> : <span className={profitTone(r.actual_profit_usd)}>{fmtUsd(r.actual_profit_usd)}</span> },
              { key: 'loc', label: 'Locals (INR)', num: true, value: (r) => r.locals_inr ?? 0, render: (r) => <span className="amt-buy">{inr(r.locals_inr)}</span> },
              { key: 'check', label: 'Check', value: (r) => [r.bills_unread ? `${r.bills_unread} not read` : '', r.lines_guessed ? `${r.lines_guessed} guessed` : '', r.unconverted ? 'no USD rate' : ''].filter(Boolean).join(', '),
                render: (r) => <span className="text-[12px] text-warning">{[r.bills_unread ? `${r.bills_unread} bill${r.bills_unread === 1 ? '' : 's'} not read` : '', r.lines_guessed ? `${r.lines_guessed} line${r.lines_guessed === 1 ? '' : 's'} guessed` : '', r.unconverted ? 'no USD rate saved' : ''].filter(Boolean).join(' · ')}</span> },
            ]} />
        </Panel>
      )}
      {open && <BookingLines row={open} onClose={() => setOpen(null)} onChanged={() => void load()} />}
    </div>
  )
}

/** One booking's line bills, line by line: freight or locals, how that was found, and a switch for an Admin. */
function BookingLines({ row, onClose, onChanged }: { row: Row; onClose: () => void; onChanged: () => void }) {
  const [lines, setLines] = useState<Line[] | null>(null)
  const [msg, setMsg] = useState('')
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('fin_line_freight_lines', { p_booking: row.booking_id })
    if (error) { setMsg(error.message); setLines([]); return }
    setLines(((data ?? []) as Line[]).map((l) => ({ ...l, amount_inr: n(l.amount_inr), usd: n(l.usd) })))
  }, [row.booking_id])
  useEffect(() => { void load() }, [load])
  const set = async (l: Line, kind: 'freight' | 'local' | null) => {
    setMsg('')
    const { error } = await supabase.rpc('fin_line_freight_set', { p_zoho_id: l.zoho_id, p_line_no: l.line_no, p_kind: kind })
    if (error) { setMsg(error.message); return }
    await load(); onChanged()
  }
  const bills = useMemo(() => {
    const m = new Map<string, { bill: Line; lines: Line[] }>()
    for (const l of lines ?? []) { const b = m.get(l.zoho_id) ?? { bill: l, lines: [] }; if (l.line_no != null) b.lines.push(l); m.set(l.zoho_id, b) }
    return [...m.values()]
  }, [lines])
  const btn = (on: boolean) => `rounded-btn border px-2 py-0.5 text-[11px] font-semibold ${on ? 'border-primary bg-primary text-white' : 'border-border text-text-muted hover:text-text'}`
  return (
    <Panel title={`${row.ref}: line bills`}>
      <div className="mb-2 flex flex-wrap items-center gap-3 text-[13px]">
        <span>Freight buy entered <b className="amt-buy">{usd(row.expected_freight_usd)}</b></span>
        <span>Line freight billed <b className="amt-line">{usd(row.line_freight_usd)}</b></span>
        {!row.prepaid && (row.rebate_in_usd > 0 || row.rebate_out_usd > 0) && <span>Rebate <b className="amt-rebate">{row.rebate_in_usd > 0 ? `− ${fmtUsd(row.rebate_in_usd)} received` : ''}{row.rebate_out_usd > 0 ? ` + ${fmtUsd(row.rebate_out_usd)} paid` : ''}</b></span>}
        <span>Incentive <b className="amt-incentive">{usd(row.incentive_usd)}</b></span>
        <span>Real freight profit <b className={profitTone(row.actual_profit_usd)}>{usd(row.actual_profit_usd)}</b></span>
        <button type="button" className="ml-auto text-[12px] text-text-muted hover:underline" onClick={onClose}>Close</button>
      </div>
      {msg && <p className="mb-2 text-[12px] text-danger">{msg}</p>}
      {lines === null ? <Loading /> : bills.length === 0 ? <p className="text-[13px] text-text-muted">No Zoho bill is linked to this booking yet. Put the booking no. or HBL in the bill’s Order Number in Zoho, or link it on Zoho by booking.</p> : (
        <div className="space-y-3">
          {bills.map(({ bill, lines: ls }) => (
            <div key={bill.zoho_id} className="overflow-x-auto rounded-card border border-border">
              <p className="border-b border-border bg-surface-head px-3 py-2 text-[12px] text-text">
                <b>{bill.bill_no}</b> · {bill.party}{bill.bill_date ? ` · ${bill.bill_date}` : ''} · <span className={bill.pdf === 'read' ? 'text-text-muted' : 'text-warning'}>{PDF[bill.pdf] ?? bill.pdf}</span>
              </p>
              {ls.length === 0 ? <p className="px-3 py-2 text-[12px] text-text-muted">Its lines are read on the next Zoho sync.</p> : (
                <table className="w-full text-[12px]">
                  <thead><tr className="text-left text-[11px] uppercase tracking-wide text-text-muted"><th className="px-3 py-1.5">Charge</th><th className="px-3 py-1.5 text-right">INR</th><th className="px-3 py-1.5 text-right">USD</th><th className="px-3 py-1.5">Currency found</th><th className="px-3 py-1.5">Counts as</th></tr></thead>
                  <tbody>
                    {ls.map((l) => (
                      <tr key={l.line_no} className="border-t border-border">
                        <td className="px-3 py-1.5 text-text">{l.name}{l.description ? <span className="ml-1 text-text-muted">{l.description}</span> : null}</td>
                        <td className="px-3 py-1.5 text-right font-mono">{inr(l.amount_inr)}</td>
                        <td className="px-3 py-1.5 text-right font-mono">{l.kind === 'freight' ? usd(l.usd) : '—'}</td>
                        <td className={`px-3 py-1.5 ${l.how === 'name' || l.how === 'none' ? 'text-warning' : 'text-text-muted'}`}>{l.currency ?? '—'} · {HOW[l.how ?? 'none']}</td>
                        <td className="px-3 py-1.5">
                          <span className="inline-flex gap-1">
                            <button type="button" className={btn(l.kind === 'freight')} onClick={() => void set(l, 'freight')}>Freight</button>
                            <button type="button" className={btn(l.kind === 'local')} onClick={() => void set(l, 'local')}>Locals</button>
                            {l.manual && <button type="button" className="text-[11px] text-text-muted hover:underline" onClick={() => void set(l, null)}>Undo</button>}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          ))}
        </div>
      )}
    </Panel>
  )
}
