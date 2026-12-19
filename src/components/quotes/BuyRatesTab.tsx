import { useCallback, useEffect, useMemo, useState } from 'react'
import { Search, Trash2, Upload } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { Card } from '../ops/ui'
import { BUY_SHEET_COLUMNS, readBuySheet, type BuyRow } from '../../lib/buyRateSheet'
import { downloadBlob, readWorkbook, writeWorkbook } from '../../lib/xlsxBook'
import type { BuyRate } from '../../lib/quoteRequests'

/**
 * Buy rates (Admin only): one rate a row per line or agent, lane, box type and validity, kept in rate_cards (side 'buy'), which only
 * Admins can read at Kinetic and RKS. Upload from Excel (the template has the columns), or delete a rate. Sales see them only as the
 * Admin reference on a quote request; nothing is priced from them.
 */
const fmt = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-GB') : '…')
const todayIst = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())

export function BuyRatesTab() {
  const [rows, setRows] = useState<BuyRate[] | null>(null)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [pending, setPending] = useState<{ name: string; rows: BuyRow[]; problems: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('rate_cards').select('id, vendor_name, origin, destination, equipment, charge_code, rate, currency, valid_from, valid_to')
      .eq('side', 'buy').eq('active', true).order('origin').order('destination').limit(5000)
    if (error) { setErr(error.message); return }
    setRows(((data ?? []) as BuyRate[]).map((r) => ({ ...r, rate: Number(r.rate) })))
  }, [])
  useEffect(() => { void load() }, [load])

  const shown = useMemo(() => (rows ?? []).filter((r) => {
    const t = q.trim().toLowerCase()
    return !t || [r.vendor_name, r.origin, r.destination, r.equipment, r.charge_code].some((v) => (v ?? '').toLowerCase().includes(t))
  }), [rows, q])
  const today = todayIst()

  const template = async () => downloadBlob(await writeWorkbook([{ name: 'Buy rates', columns: [...BUY_SHEET_COLUMNS], rows: [{ level: 0, cells: ['MSC', 'Nhava Sheva', 'Jebel Ali', '20GP', 'Ocean freight', '450', 'USD', '01/01/2027', '31/01/2027'] }] }]), 'Buy rates template.xlsx')
  const pick = async (file: File | undefined) => {
    setMsg(''); setPending(null)
    if (!file) return
    try {
      const [sheet] = await readWorkbook(file)
      if (!sheet) { setMsg('The file has no sheet.'); return }
      const r = readBuySheet(sheet.columns, sheet.rows.map((x) => x.cells))
      setPending({ name: file.name, ...r })
    } catch { setMsg('That file could not be read. Save it as .xlsx and try again.') }
  }
  const upload = async () => {
    if (!pending?.rows.length) return
    setBusy(true)
    const { error } = await supabase.from('rate_cards').insert(pending.rows.map((r) => ({
      side: 'buy', vendor_name: r.vendor, mode: 'Sea FCL', origin: r.pol, destination: r.pod, equipment: r.box, charge_code: r.charge,
      rate: r.rate, currency: r.currency, valid_from: r.validFrom, valid_to: r.validTo, active: true,
    })))
    setBusy(false)
    if (error) { setMsg(error.message); return }
    setMsg(`${pending.rows.length} buy rate${pending.rows.length === 1 ? '' : 's'} added from ${pending.name}.`)
    setPending(null); void load()
  }
  const remove = async (r: BuyRate) => {
    if (!window.confirm(`Delete the ${r.vendor_name} rate ${r.origin} to ${r.destination}, ${r.equipment}?`)) return
    const { error } = await supabase.from('rate_cards').delete().eq('id', r.id)
    if (error) setMsg(error.message); else void load()
  }

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <p className="ops-cap mr-auto">Admin only. Reference for quotes; nothing is priced from these.</p>
        <button type="button" className="ops-btn ops-btn-sm" onClick={() => void template()}>Download template</button>
        <label className="ops-btn ops-btn-sm cursor-pointer"><Upload size={12} aria-hidden="true" />Upload Excel
          <input type="file" accept=".xlsx" className="hidden" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = '' }} /></label>
        <label className="relative"><Search size={13} className="ops-muted pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input className="ops-input w-56 pl-7" placeholder="Line, port, box type" aria-label="Search buy rates" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      </div>
      {pending && (
        <div className="space-y-1 border-b border-border px-3 py-2 text-[12px]">
          <p>{pending.name}: {pending.rows.length} rate{pending.rows.length === 1 ? '' : 's'} ready{pending.problems.length ? `, ${pending.problems.length} row${pending.problems.length === 1 ? '' : 's'} left out` : ''}.</p>
          {pending.problems.slice(0, 8).map((p) => <p key={p} className="ops-danger">{p}</p>)}
          <div className="flex gap-2"><button type="button" className="ops-btn ops-btn-sm" onClick={() => setPending(null)}>Cancel</button>
            <button type="button" className="ops-btn ops-btn-sm ops-btn-primary" disabled={busy || !pending.rows.length} onClick={() => void upload()}>{busy ? 'Adding…' : `Add ${pending.rows.length} rate${pending.rows.length === 1 ? '' : 's'}`}</button></div>
        </div>
      )}
      {(msg || err) && <p className={`px-3 py-2 text-[12px] ${err ? 'ops-danger' : 'ops-muted'}`} role="alert">{err || msg}</p>}
      {!rows && !err && <p className="ops-muted px-4 py-10 text-center text-[12px]">Reading the buy rates…</p>}
      {rows && shown.length === 0 && <p className="ops-muted px-4 py-10 text-center text-[12px]">{rows.length ? 'No rate matches.' : 'No buy rates yet. Download the template, fill it in and upload it.'}</p>}
      {rows && shown.length > 0 && (
        <div className="overflow-x-auto"><table className="ops-table">
          <thead><tr><th>Line or agent</th><th>POL</th><th>POD</th><th>Box</th><th>Charge</th><th className="text-right">Buy</th><th>Valid</th><th /></tr></thead>
          <tbody>{shown.map((r) => {
            const live = (!r.valid_from || r.valid_from <= today) && (!r.valid_to || r.valid_to >= today)
            return (
              <tr key={r.id} className={live ? '' : 'opacity-60'}>
                <td>{r.vendor_name}</td><td>{r.origin}</td><td>{r.destination}</td><td>{r.equipment}</td><td>{r.charge_code}</td>
                <td className="text-right tabular-nums">{r.currency} {new Intl.NumberFormat('en-IN').format(r.rate)}</td>
                <td className="whitespace-nowrap">{fmt(r.valid_from)} to {fmt(r.valid_to)}{!live && <span className="ops-cap"> (not valid today)</span>}</td>
                <td><button type="button" className="ops-btn ops-btn-sm" aria-label="Delete this rate" onClick={() => void remove(r)}><Trash2 size={12} aria-hidden="true" /></button></td>
              </tr>)
          })}</tbody>
        </table></div>
      )}
    </Card>
  )
}
