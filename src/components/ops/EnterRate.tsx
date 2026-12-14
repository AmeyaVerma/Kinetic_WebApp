import { useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { todayIso } from './format'

const SOURCES = ['RBI reference rate', 'Bank rate', 'Other']
const PROOF_TYPES = ['application/pdf', 'image/png', 'image/jpeg']

/**
 * Final decisions (Home): "Enter rate" on the USD rate tile when today's rate is missing. Everyone at RKS can use it, not only Admin
 * (SQL 1101 opens the rate and its proof folder to every RKS staff member). The rule is the Exchange rates page's: a rate and its proof.
 */
export function EnterRateButton({ onSaved }: { onSaved?: () => void }) {
  const tenant = useAuthStore((s) => s.activeCompanyId)
  const [open, setOpen] = useState(false)
  const [rate, setRate] = useState('')
  const [source, setSource] = useState(SOURCES[0])
  const [proof, setProof] = useState<File | null>(null)
  const [msg, setMsg] = useState('')

  const save = async () => {
    setMsg('')
    if (!(Number(rate) > 0)) { setMsg('Type the USD rate (INR for 1 USD).'); return }
    if (!proof) { setMsg('Attach the proof of the rate (PDF, JPG or PNG).'); return }
    if (!PROOF_TYPES.includes(proof.type)) { setMsg('The proof must be a PDF, JPG or PNG.'); return }
    if (proof.size > 10 * 1024 * 1024) { setMsg('The proof must be under 10 MB.'); return }
    const today = todayIso()
    const ext = proof.name.split('.').pop()?.toLowerCase() ?? 'pdf'
    const proof_path = `${tenant}/fx/${today}-USD-${Date.now().toString(36)}.${ext}`
    const up = await supabase.storage.from('ff-doc-files').upload(proof_path, proof, { contentType: proof.type, upsert: false })
    if (up.error) { setMsg(up.error.message); return }
    const row = { rate_date: today, currency: 'USD', rate_inr: Number(rate), proof_path, proof_name: proof.name, source }
    let { error } = await supabase.from('fx_rates').upsert(row, { onConflict: 'tenant_id,rate_date,currency' })
    if (error && /source/i.test(error.message)) {
      const { source: _s, ...rest } = row; void _s
      ;({ error } = await supabase.from('fx_rates').upsert(rest, { onConflict: 'tenant_id,rate_date,currency' }))
    }
    if (error) { setMsg(error.message); return }
    setOpen(false); setRate(''); setProof(null)
    onSaved?.()
  }

  return (
    <>
      <button type="button" className="ops-btn ops-btn-primary ops-btn-sm" onClick={() => setOpen(true)} data-testid="enter-rate">Enter rate</button>
      <Modal open={open} onClose={() => setOpen(false)} title="Today's USD rate" subtitle="INR for 1 USD, with its proof"
        footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={save}>Save rate</Button></div>}>
        <div className="space-y-3 text-fs-body">
          <label className="block"><span className="mb-1 block text-fs-caption font-semibold text-text-muted">Rate (INR)</span>
            <input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} className="w-40 rounded-input border border-border bg-surface px-3 py-2 font-mono" placeholder="83.25" /></label>
          <label className="block"><span className="mb-1 block text-fs-caption font-semibold text-text-muted">Source</span>
            <select value={source} onChange={(e) => setSource(e.target.value)} className="rounded-input border border-border bg-surface px-3 py-2">{SOURCES.map((x) => <option key={x}>{x}</option>)}</select></label>
          <label className="block"><span className="mb-1 block text-fs-caption font-semibold text-text-muted">Proof (PDF, JPG or PNG)</span>
            <input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => setProof(e.target.files?.[0] ?? null)} /></label>
          {msg && <p className="text-xs text-danger">{msg}</p>}
        </div>
      </Modal>
    </>
  )
}
