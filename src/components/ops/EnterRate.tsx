import { useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { Button } from '../ui/Button'
import { UploadButton } from '../ui/UploadButton'
import { fmtDay, todayIso } from './format'
import { Hint } from '../ui/Hint'
import { fxJump } from '../../lib/typedChecks'

const SOURCES = ['Bank rate', 'RBI reference rate', 'Other']
const CURRENCIES = ['USD', 'EUR', 'AED', 'GBP', 'SGD']
const PROOF_TYPES = ['application/pdf', 'image/png', 'image/jpeg']

/** Siddharth, 23 Dec: Sudarshan sir enters today's rate from the $ card. The rule is the Exchange rates page's: a rate and its proof; it saves for RKS and
 *  Kinetic together, and the database lets only the listed people write (fx_rate_editors, SQL 2803). */
export function EnterRate({ current, last, onSaved, onCancel }: { current: (currency: string) => number | null; /** the newest rate up to today */ last: (currency: string) => { rate: number; day: string } | null; onSaved: (line: string) => void; onCancel: () => void }) {
  const tenant = useAuthStore((s) => s.activeCompanyId)
  const [cur, setCur] = useState('USD')
  const [rate, setRate] = useState('')
  const [source, setSource] = useState(SOURCES[0])
  const [proof, setProof] = useState<File | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const have = current(cur)
  // a rate far from the last one (9.55 for 95.59) needs a second press; another figure or currency asks again
  const [sure, setSure] = useState('')
  const was = last(cur)
  const jump = fxJump(was && { rate: was.rate, day: fmtDay(was.day) }, Number(rate))
  const asked = !!jump && sure === `${cur} ${rate}`

  const save = async () => {
    setMsg('')
    if (!(Number(rate) > 0)) { setMsg(`Type the ${cur} rate.`); return }
    if (!proof) { setMsg('Attach the proof of the rate.'); return }
    if (!PROOF_TYPES.includes(proof.type)) { setMsg('The proof must be a PDF, JPG or PNG.'); return }
    if (proof.size > 10 * 1024 * 1024) { setMsg('The proof must be under 10 MB.'); return }
    if (jump && !asked) { setSure(`${cur} ${rate}`); return }
    setBusy(true)
    const today = todayIso()
    const ext = proof.name.split('.').pop()?.toLowerCase() ?? 'pdf'
    const proof_path = `${tenant}/fx/${today}-${cur}-${Date.now().toString(36)}.${ext}`
    const up = await supabase.storage.from('ff-doc-files').upload(proof_path, proof, { contentType: proof.type, upsert: false })
    const error = up.error ?? (await supabase.from('fx_rates').upsert({ rate_date: today, currency: cur, rate_inr: Number(rate), proof_path, proof_name: proof.name, source }, { onConflict: 'tenant_id,rate_date,currency' })).error
    setBusy(false)
    if (error) { setMsg(error.message); return }
    onSaved(`${cur} rate saved: ₹${Number(rate).toFixed(2)}`)
  }
  // 16 px text: an iPhone zooms the page into any smaller box
  const box = 'mt-0.5 block w-full rounded-input border border-border bg-surface px-2.5 py-2 text-[16px] text-text focus:border-accent focus:outline-none sm:text-fs-body'
  return (
    <div className="space-y-2.5 border-t border-border px-4 py-3 text-fs-caption text-text-muted" data-testid="fx-enter">
      <div className="grid grid-cols-[5.5rem_1fr] gap-2">
        <label>Currency<select value={cur} onChange={(e) => setCur(e.target.value)} className={box}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label>INR for 1 {cur}<input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value.replace(/[^\d.]/g, ''))} className={`${box} tabular-nums`} placeholder={have ? have.toFixed(2) : '0.00'} data-testid="fx-enter-rate" /></label>
      </div>
      <label className="block">Source<select value={source} onChange={(e) => setSource(e.target.value)} className={box}>{SOURCES.map((x) => <option key={x}>{x}</option>)}</select></label>
      <div className="flex min-w-0 items-center gap-2"><UploadButton variant="secondary" onFile={setProof} testId="fx-enter-proof">{proof ? 'Change proof' : 'Attach proof'}</UploadButton><span className="min-w-0 truncate">{proof ? proof.name : 'PDF, JPG or PNG'}</span></div>
      {have !== null && <p>Today's {cur} is ₹{have.toFixed(2)}. Saving replaces it; the old one stays in the history.</p>}
      {asked ? <Hint text={`${jump} Save ${rate}? It goes to both companies.`} /> : <Hint text={jump} />}
      {msg && <p role="alert" className="font-medium text-danger">{msg}</p>}
      <div className="flex gap-2"><Button size="sm" disabled={busy} onClick={() => void save()} data-testid="fx-enter-save">{busy ? 'Saving…' : asked ? `Yes, save ${rate}` : 'Save rate'}</Button><Button size="sm" variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button></div>
    </div>
  )
}
