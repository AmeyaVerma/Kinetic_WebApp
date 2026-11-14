import { useCallback, useEffect, useState } from 'react'
import { Landmark } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { fmtDate } from '../../lib/dates'

interface Rate {
  id: string
  rate_date: string
  currency: string
  rate_inr: number | string
}

const inputCls = 'rounded-input border border-[#E5E7EB] dark:border-line bg-surface px-3 py-2 text-sm text-heading focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary'

/**
 * Daily exchange rates to INR, entered by staff (REQ-050). The latest rate on or
 * before a date is the one used for INR equivalents; vendor bills prefill it and
 * show the rate they used.
 */
export function FxRatesSection() {
  const [rows, setRows] = useState<Rate[]>([])
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10))
  const [currency, setCurrency] = useState('USD')
  const [rate, setRate] = useState('')
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    const { data } = await supabase.from('fx_rates').select('id, rate_date, currency, rate_inr').order('rate_date', { ascending: false }).limit(15)
    setRows((data as Rate[]) ?? [])
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const save = async () => {
    setMsg('')
    const { error } = await supabase
      .from('fx_rates')
      .upsert({ rate_date: date, currency, rate_inr: Number(rate), entered_by: 'staff' }, { onConflict: 'tenant_id,rate_date,currency' })
    setMsg(error ? error.message : 'Saved.')
    if (!error) {
      setRate('')
      await load()
    }
  }

  return (
    <div className="rounded-card border border-line bg-surface p-5 shadow-card">
      <h2 className="flex items-center gap-2 text-[15px] font-semibold text-heading">
        <Landmark size={16} className="text-primary" /> Exchange rates to INR
      </h2>
      <p className="mt-1 text-xs text-muted">Admin, Finance and Operations enter the day's rate. The latest rate on or before a date is used.</p>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
        <select value={currency} onChange={(e) => setCurrency(e.target.value)} className={inputCls}>
          {['USD', 'EUR', 'AED', 'GBP', 'SGD'].map((c) => <option key={c}>{c}</option>)}
        </select>
        <input type="number" step="0.0001" placeholder="Rate" value={rate} onChange={(e) => setRate(e.target.value)} className={`${inputCls} w-28`} />
        <Button type="button" onClick={() => void save()} disabled={!rate} className="disabled:opacity-50">Save rate</Button>
        {msg && <span className="text-xs text-muted">{msg}</span>}
      </div>
      <div className="mt-4 space-y-1 text-xs">
        {rows.map((r) => (
          <p key={r.id} className="flex gap-4"><span className="w-28 text-muted">{fmtDate(r.rate_date)}</span><span className="w-12 font-medium text-heading">{r.currency}</span><span className="font-mono">{Number(r.rate_inr)}</span></p>
        ))}
        {rows.length === 0 && <p className="text-muted">No rates entered yet.</p>}
      </div>
    </div>
  )
}
