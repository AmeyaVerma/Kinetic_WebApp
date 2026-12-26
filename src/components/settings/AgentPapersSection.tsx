import { useEffect, useState } from 'react'
import { Building2 } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { Card, CardHeader } from '../ui/Card'
import { Chip } from '../ui/Chip'
import { Button } from '../ui/Button'
import { UploadButton } from '../ui/UploadButton'
import { AdminOnlyTag } from '../ui/AdminOnlyTag'
import { fmtDateTime } from '../../lib/dates'
import { loadAgentPapers, type AgentPapers, type AgentPapersState } from '../../lib/agentPapers'

const KEYS: (keyof AgentPapers)[] = ['legal_name', 'address', 'country', 'tax_no', 'phone', 'email', 'website', 'bank_name', 'bank_address', 'account_name', 'account_no', 'iban', 'swift', 'logo']
type Form = Record<keyof AgentPapers, string>
const formOf = (c: AgentPapers | null) => Object.fromEntries(KEYS.map((k) => [k, c?.[k] ?? ''])) as Form
const input = 'mt-1 w-full rounded-input border border-border bg-surface px-3 py-2 text-fs-body text-text focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent max-md:min-h-[40px]'
const label = 'block text-fs-caption font-medium text-text-2'

/**
 * Our Dubai company on papers to agents (SQL 3542, D7), typed once for RKS and Kinetic. Admins only. Nothing changes on any paper until name, address,
 * tax number, bank, account and SWIFT are all there; then new SOAs and debit notes to agents carry it, and notes raised before keep their name.
 */
export function AgentPapersSection() {
  const [s, setS] = useState<AgentPapersState | null>(null)
  const [f, setF] = useState<Form>(formOf(null))
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  useEffect(() => { let live = true; void loadAgentPapers().then((r) => { if (live && r.state) { setS(r.state); setF(formOf(r.state.company)) } }); return () => { live = false } }, [])
  if (!s) return null
  const set = (k: keyof AgentPapers) => (v: string) => setF((x) => ({ ...x, [k]: v }))
  const text = (k: keyof AgentPapers, l: string, o: { need?: boolean; hint?: string; wide?: boolean } = {}) => <label className={`${label} ${o.wide ? 'sm:col-span-2' : ''}`}>{l}{o.need && <span aria-hidden="true"> *</span>}<input className={input} required={o.need} value={f[k]} placeholder={o.hint} onChange={(e) => set(k)(e.target.value)} /></label>
  const pick = (file: File) => {
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 200 * 1024) { setMsg({ ok: false, text: 'The logo has to be a PNG or JPG under 200 KB.' }); return }
    const r = new FileReader(); r.onload = () => { set('logo')(String(r.result)); setMsg({ ok: true, text: 'Logo chosen. Press Save to keep it.' }) }; r.readAsDataURL(file)
  }
  const save = async () => {
    setMsg(null)
    const { data, error } = await supabase.rpc('agent_papers_company_set', { p: { ...f, seen: s.company?.updated_at ?? '' } })
    if (error) { setMsg({ ok: false, text: error.message }); return }
    const n = data as AgentPapersState; setS(n); setF(formOf(n.company))
    setMsg({ ok: true, text: n.ready ? 'Saved. New SOAs and debit notes to agents carry this company now, in RKS and Kinetic.' : `Saved. Still missing: ${n.missing.join(', ')}. Until then every paper keeps the name it has today.` })
  }
  const preview = async () => {
    try {
      const { openRebateInvoicePdf } = await import('../../lib/rksSoaFiles')
      await openRebateInvoicePdf({ id: '', invoice_no: 'SAMPLE', invoice_date: new Date().toISOString().slice(0, 10), bill_to_name: 'Sample agent', bill_to_address: 'Sample address', bill_to_country: 'Sample country', lut_number: '', amount: 100, fx_rate: 1, amount_inr: 100,
        amount_in_words: 'US Dollars One Hundred Only', created_by_name: null, currency: 'USD', lines: [{ what: 'Sample charge', ref: 'SAMPLE-1', mix: '1X20', amount: 100 }], issuer: f }, 'a sample month')
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'The preview could not be made.' }) }
  }
  const tap = 'max-md:min-h-[40px]'
  return (
    <Card data-testid="agent-papers">
      <CardHeader title={<span className="flex items-center gap-2"><Building2 size={16} aria-hidden="true" className="text-accent" /> Company on papers to agents</span>} tag={<><Chip variant={s.ready ? 'delivered' : 'customs'}>{s.ready ? 'In use' : 'Not in use yet'}</Chip><AdminOnlyTag /></>} />
      <form className="space-y-4 px-5 pb-5" onSubmit={(e) => { e.preventDefault(); void save() }} noValidate>
        <p className="text-fs-body text-text-2">Our Dubai company, for the agent SOA and the debit note to agents. One record for RKS and Kinetic. {s.ready ? 'Notes raised before it was filled keep their old name.' : `Until it is complete, every paper keeps the name it has today. Missing: ${s.missing.join(', ')}.`}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {text('legal_name', 'Full legal name', { need: true })}{text('tax_no', 'Tax number (TRN)', { need: true })}
          <label className={`${label} sm:col-span-2`}>Address<span aria-hidden="true"> *</span><textarea rows={2} required className={input} value={f.address} onChange={(e) => set('address')(e.target.value)} /></label>
          {text('country', 'Country')}{text('phone', 'Phone')}{text('email', 'Email')}{text('website', 'Website')}
          {text('bank_name', 'Bank', { need: true })}{text('bank_address', 'Bank address')}{text('account_name', 'Account name', { hint: 'Blank: the legal name' })}{text('account_no', 'Account number (this or the IBAN is needed)')}{text('iban', 'IBAN')}{text('swift', 'SWIFT', { need: true })}
        </div>
        <div className="flex flex-wrap items-center gap-3"><span className={label}>Logo</span>{f.logo ? <img src={f.logo} alt="Logo of the company" className="h-12 max-w-[180px] rounded border border-border bg-white object-contain p-1" /> : <span className="text-fs-body text-text-2">None: the name is printed alone.</span>}
          <UploadButton variant="secondary" accept=".png,.jpg,.jpeg" onFile={pick}>{f.logo ? 'Change the logo' : 'Upload a logo'}</UploadButton>{f.logo && <Button type="button" size="sm" variant="ghost" className={tap} onClick={() => set('logo')('')}>Remove the logo</Button>}</div>
        <div className="flex flex-wrap items-center gap-3"><Button type="button" className={tap} onClick={() => void save()}>Save</Button><Button type="button" variant="secondary" className={tap} onClick={() => void preview()}>See a sample note</Button>
          {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-fs-body ${msg.ok ? 'text-text' : 'text-danger'}`}>{msg.text}</p>}</div>
        {s.company?.updated_at && <p className="text-fs-caption text-text-2">Last saved by {s.company.updated_by_name ?? 'an Admin'}, {fmtDateTime(s.company.updated_at)}.</p>}
      </form>
    </Card>
  )
}
