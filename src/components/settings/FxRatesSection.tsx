import { useCallback, useEffect, useState } from 'react'
import { Landmark } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { useAuthStore } from '../../store/useAuthStore'
import { useFfKind } from '../../lib/company'
import { useAccess } from '../../lib/access'
import { DateBox } from '../ui/DateInput'
import { fxSisterName } from '../../lib/fxShared'
// RKS motion 71: a replaced rate rolls to its new figure
import { RollFigure } from '../ff/RollFigure'

interface Rate {
  id: string
  rate_date: string
  currency: string
  rate_inr: number | string
  entered_by: string | null
  proof_path: string | null
  proof_name: string | null
  proof_uploaded_by?: string | null
  proof_uploaded_at?: string | null
}
interface Change { id: string; rate_date: string; currency: string; old_rate: number | null; new_rate: number | null; old_proof_path: string | null; old_proof_name: string | null; changed_by: string | null; changed_at: string }

const inputCls = 'rounded-input border border-[#E5E7EB] dark:border-line bg-surface px-3 py-2 text-sm text-heading focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary'
const PROOF_TYPES = ['application/pdf', 'image/png', 'image/jpeg']

/**
 * Daily exchange rates to INR (REQ-050). The latest rate on or before a date is the one used for INR equivalents.
 * 7 Dec (Phase 22), RKS: it lives in Accounts; only Finance and Admin enter a rate, a proof file (PDF/JPG/PNG of the RBI or bank rate) is
 * required, and everyone can read the history and open the proofs. A corrected rate keeps the old one (fx_rate_changes). The server
 * refuses a rate without a proof and refuses anyone else (0233).
 */
export function FxRatesSection() {
  const rks = useFfKind() === 'rks'
  const tenant = useAuthStore((s) => s.activeCompanyId)
  // 1380: RKS and Kinetic share one set of rates and proofs, so Kinetic gets the same proof + history screen as RKS.
  const sister = fxSisterName(tenant)
  const proofs = rks || !!sister
  const access = useAccess()
  // 22 Dec: at RKS every staff login can enter a rate and its proof (SQL 1101), so no tick is needed there
  const canEdit = rks || access.can('acc.fx_rate_k.use')
  const [rows, setRows] = useState<Rate[]>([])
  const [changes, setChanges] = useState<Change[]>([])
  const [date, setDate] = useState(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }))
  const [currency, setCurrency] = useState('USD')
  const [rate, setRate] = useState('')
  const [proof, setProof] = useState<File | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [fCur, setFCur] = useState('')
  const [fMonth, setFMonth] = useState('')

  const load = useCallback(async () => {
    let q = supabase.from('fx_rates').select(proofs ? 'id, rate_date, currency, rate_inr, entered_by, proof_path, proof_name, proof_uploaded_by, proof_uploaded_at' : 'id, rate_date, currency, rate_inr, entered_by').order('rate_date', { ascending: false }).limit(proofs ? 400 : 15)
    if (fCur) q = q.eq('currency', fCur)
    if (fMonth) {
      const [y, m] = fMonth.split('-').map(Number)
      q = q.gte('rate_date', `${fMonth}-01`).lt('rate_date', m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`)
    }
    const { data } = await q
    setRows(((data as unknown as Rate[]) ?? []))
    if (proofs) {
      const { data: ch } = await supabase.from('fx_rate_changes').select('id, rate_date, currency, old_rate, new_rate, old_proof_path, old_proof_name, changed_by, changed_at').order('changed_at', { ascending: false }).limit(200)
      setChanges((ch as Change[]) ?? [])
    }
  }, [proofs, fCur, fMonth])
  useEffect(() => { void load() }, [load])

  const openProof = async (path: string, name: string | null) => {
    const { data, error } = await supabase.storage.from('ff-doc-files').createSignedUrl(path, 120, name ? { download: name } : undefined)
    if (error || !data) { setMsg(error?.message ?? 'Could not open the proof.'); return }
    window.open(data.signedUrl, '_blank')
  }

  const save = async () => {
    setMsg('')
    if (!(Number(rate) > 0)) { setMsg('Type the rate (INR for 1 unit).'); return }
    let proof_path: string | null = null
    let proof_name: string | null = null
    if (proofs) {
      if (!proof) { setMsg('Attach the proof of the rate (PDF, JPG or PNG).'); return }
      if (!PROOF_TYPES.includes(proof.type)) { setMsg('The proof must be a PDF, JPG or PNG.'); return }
      if (proof.size > 10 * 1024 * 1024) { setMsg('The proof must be under 10 MB.'); return }
      setBusy(true)
      const ext = proof.name.split('.').pop()?.toLowerCase() ?? 'pdf'
      proof_path = `${tenant}/fx/${date}-${currency}-${Date.now().toString(36)}.${ext}`
      proof_name = proof.name
      const up = await supabase.storage.from('ff-doc-files').upload(proof_path, proof, { contentType: proof.type, upsert: false })
      if (up.error) { setBusy(false); setMsg(up.error.message); return }
    }
    setBusy(true)
    const existing = rows.find((r) => r.rate_date === date && r.currency === currency)
    if (existing && proofs && !window.confirm(`A ${currency} rate for ${fmtDate(date)} already exists (${Number(existing.rate_inr)}). Replace it? The old rate and proof stay in the history.`)) { setBusy(false); return }
    const { error } = await supabase
      .from('fx_rates')
      .upsert({ rate_date: date, currency, rate_inr: Number(rate), entered_by: 'staff', ...(proofs ? { proof_path, proof_name } : {}) }, { onConflict: 'tenant_id,rate_date,currency' })
    setBusy(false)
    setMsg(error ? error.message : 'Saved.')
    if (!error) {
      setRate('')
      setProof(null)
      await load()
    }
  }

  return (
    <div className="rounded-card border border-line bg-surface p-5 shadow-card" data-testid="fx-rates">
      <h2 className="flex items-center gap-2 text-[15px] font-semibold text-heading">
        <Landmark size={16} className="text-primary" /> Exchange rates to INR
      </h2>
      <p className="mt-1 text-xs text-muted">
        {proofs ? 'Finance and Admin enter the day’s rate with its proof (stored privately). Admin, Finance and anyone an Admin has ticked for “Daily exchange rate on Home” can see the rates and open the proofs.' : 'Admin, Finance and Operations enter the day’s rate.'} The latest rate on or before a date is used.
        {sister && <> Shared with {sister}: a rate saved here, with its proof and history, shows the same in {sister}, and theirs shows here.</>}
      </p>
      {canEdit && (
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <DateBox value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
          <select value={currency} onChange={(e) => setCurrency(e.target.value)} className={inputCls}>
            {['USD', 'EUR', 'AED', 'GBP', 'SGD'].map((c) => <option key={c}>{c}</option>)}
          </select>
          <input type="number" step="any" placeholder="Rate" value={rate} onChange={(e) => setRate(e.target.value)} className={`${inputCls} w-28`} />
          {proofs && (
            <label className="text-xs text-muted">
              Proof (PDF, JPG, PNG) *
              <input type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" className="mt-1 block text-xs" onChange={(e) => setProof(e.target.files?.[0] ?? null)} />
            </label>
          )}
          <Button type="button" onClick={() => void save()} disabled={!rate || busy || (proofs && !proof)} className="disabled:opacity-50">{busy ? 'Saving…' : 'Save rate'}</Button>
        </div>
      )}
      {msg && <p className="mt-2 text-xs text-heading">{msg}</p>}
      {proofs && (
        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted">History:</span>
          <select value={fCur} onChange={(e) => setFCur(e.target.value)} className={inputCls}><option value="">All currencies</option>{['USD', 'EUR', 'AED', 'GBP', 'SGD'].map((c) => <option key={c}>{c}</option>)}</select>
          <input type="month" value={fMonth} onChange={(e) => setFMonth(e.target.value)} className={inputCls} />
          {(fCur || fMonth) && <button className="text-link hover:underline" onClick={() => { setFCur(''); setFMonth('') }}>Clear</button>}
        </div>
      )}
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted"><th className="py-1.5 pr-4 font-medium">Date</th><th className="pr-4 font-medium">Currency</th><th className="pr-4 font-medium">Rate</th><th className="pr-4 font-medium">Entered by</th>{proofs && <th className="font-medium">Proof</th>}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-line last:border-0">
                <td className="py-1.5 pr-4 text-muted">{fmtDate(r.rate_date)}</td>
                <td className="pr-4 font-medium text-heading">{r.currency}</td>
                <td className="pr-4 font-mono"><RollFigure value={Number(r.rate_inr)} /></td>
                <td className="pr-4 text-muted">{r.entered_by ?? '—'}{r.proof_uploaded_at ? <span className="block text-[10px]">proof {r.proof_uploaded_by ?? ''} · {fmtDateTime(r.proof_uploaded_at)}</span> : null}</td>
                {proofs && <td>{r.proof_path ? <button className="text-link hover:underline" onClick={() => void openProof(r.proof_path as string, r.proof_name)}>View proof</button> : <span className="text-muted">none (before 7 Dec)</span>}</td>}
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={5} className="py-2 text-muted">No rates entered yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {proofs && changes.length > 0 && (
        <details className="mt-3 text-xs">
          <summary className="cursor-pointer text-muted">Corrected rates ({changes.length})</summary>
          <ul className="mt-2 space-y-1">
            {changes.map((c) => (
              <li key={c.id}>{fmtDate(c.rate_date)} {c.currency}: {c.old_rate ?? '—'} → {c.new_rate ?? '—'} <span className="text-muted">· {c.changed_by ?? '—'} · {fmtDateTime(c.changed_at)}</span>
                {c.old_proof_path && <button className="ml-2 text-link hover:underline" onClick={() => void openProof(c.old_proof_path as string, c.old_proof_name)}>old proof</button>}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
