import { useEffect, useState } from 'react'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Select, TextInput } from '../ui/Field'
import { CountrySelect } from '../ui/GeoPicker'
import { PartyIdClashHint } from './PartyIdClashHint'
import { gstinOffline, lookupGstin, type GstinDetails } from '../../lib/gstinAutofill'
import { useFfKind } from '../../lib/company'
import { PartyDuplicateHint } from '../master/PartyDuplicateHint'
import { gstinProblem } from '../../lib/gstin'
import { gstinNote, mailNote, panNote, phoneNote } from '../../lib/typedChecks'
import { Hint } from '../ui/Hint'
import { autoPartyType, nameHasAddress, partyTypeReason } from '../../lib/partyType'
import { supabase } from '../../lib/supabaseClient'
import { capsName } from '../../lib/partyName'

/**
 * "Add new" for the RKS Customers and Agents pages. An Admin's add is saved at once; a staff add (needs the Admin's tick) is saved but waits in
 * Approvals as a "New master entry", and only the person who added it can see it until an Admin approves (rks_add_customer_or_agent, 0530).
 * IEC and GSTIN stay optional here. 17 Dec (SQL 1275): no booking needs them any more; the GSTIN is checked when an invoice is made.
 */
export function AddCustomerAgentForm({ kind, onDone, onCancel }: { kind: 'customer' | 'agent'; isAdmin: boolean; onDone: (message: string) => void; onCancel: () => void }) {
  const customer = kind === 'customer'
  // Part E (final decisions, RKS only): an agent needs its country, main contact email and currency; a GSTIN fills the party's details
  const rks = useFfKind() === 'rks'
  const [f, setF] = useState({ name: '', code: '', country: '', city: '', gstin: '', pan: '', iec: '', email: '', phone: '', contact: '', currency: 'USD' })
  const [found, setFound] = useState<GstinDetails | null>(null)
  const [state, setState] = useState<string | null>(null)
  useEffect(() => {
    if (!customer || !rks) return
    const off = gstinOffline(f.gstin)
    setState(off?.state ?? null)
    if (!off) { setFound(null); return }
    setF((s) => ({ ...s, pan: s.pan || off.pan, country: s.country || off.country }))
    let live = true
    void lookupGstin(f.gstin).then((d) => {
      if (!live) return
      setFound(d)
      if (d) setF((s) => ({ ...s, name: s.name.trim() ? s.name : d.legal_name, city: s.city || d.city || '' }))
    })
    return () => { live = false }
  }, [f.gstin, customer, rks])
  const [err, setErr] = useState('')
  const [seen, setSeen] = useState<Record<string, boolean>>({}) // boxes the person has left
  const left = (k: string) => () => setSeen((s) => ({ ...s, [k]: true }))
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }))

  const save = async () => {
    setErr('')
    if (!f.name.trim()) { setErr(customer ? 'A customer needs a name.' : 'An agent needs a name.'); return }
    // 173: the address goes in its own box, not in the name
    const nameErr = nameHasAddress(f.name)
    if (nameErr) { setErr(nameErr); return }
    if (customer) {
      const g = gstinProblem(f.gstin, f.pan)
      if (g) { setErr(g); return }
    }
    if (!customer && rks) {
      if (!f.country.trim()) { setErr('Give the agent\'s country.'); return }
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) { setErr('Give the main contact\'s email.'); return }
      if (!/^[A-Z]{3}$/.test(f.currency)) { setErr('Pick the agent\'s currency.'); return }
    }
    setBusy(true)
    const values = customer
      ? { legal_name: capsName(f.name), party_type: autoPartyType(f.country, f.gstin), country: f.country, city: f.city, gstin: f.gstin, pan: f.pan, iec: f.iec, email: f.email, phone: f.phone }
      : { name: capsName(f.name), code: f.code, country: f.country, city: f.city }
    const { data, error } = await supabase.rpc('rks_add_customer_or_agent', { p_kind: kind, p_values: values })
    if (error) { setBusy(false); setErr(error.message); return }
    const newId = (data as { id?: string } | null)?.id
    let extra = ''
    if (newId && rks && !customer) {
      // 1180: currency and the main contact. Before 1180 is applied this call is missing; the agent is still added.
      const x = await supabase.rpc('rks_agent_add_extras', { p_agent: newId, p_currency: f.currency, p_contact_name: f.contact.trim() || null, p_email: f.email.trim(), p_tag: 'Operations' })
      if (x.error) extra = ` The currency and main contact were not saved (${x.error.message}); add them on the agent's page.`
    }
    if (newId && rks && customer && (state || found)) {
      // 1181: state, address, city and PIN from the GSTIN (empty columns only). Before 1181 is applied this is skipped quietly.
      await supabase.rpc('rks_party_fill_from_gstin', { p_party: newId, p_state: found?.state ?? state, p_address: found?.address ?? null, p_city: found?.city ?? null, p_postal: found?.postal_code ?? null })
    }
    setBusy(false)
    const pending = !!(data as { pending?: boolean } | null)?.pending
    const nice = customer ? 'customer' : 'agent'
    onDone(pending
      ? `${capsName(f.name)} was sent to Approvals. Until an Admin approves it, only you can see this ${nice}.`
      : `${capsName(f.name)} was added.${extra}`)
  }

  return (
    <Card className="space-y-3 p-4">
      <p className="text-sm font-semibold text-heading">{customer ? 'Add a new customer' : 'Add a new agent'}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="text-xs text-muted">{customer ? 'Customer name *' : 'Agent name *'}<TextInput className="mt-1" value={f.name} onChange={(e) => set('name')(e.target.value)} /></label>
        {customer
          ? <div className="text-xs text-muted">Type<p className="mt-1 rounded-input border border-border bg-surface-head px-3 py-2 text-sm text-text" title={partyTypeReason(f.country, f.gstin)}>{autoPartyType(f.country, f.gstin)}</p><p className="mt-0.5 text-[11px]">{partyTypeReason(f.country, f.gstin)}</p></div>
          : <label className="text-xs text-muted">Short code<TextInput className="mt-1" value={f.code} onChange={(e) => set('code')(e.target.value)} /></label>}
        <label className="text-xs text-muted">{!customer && rks ? 'Country *' : 'Country'}<CountrySelect className="mt-1" value={f.country} onChange={set('country')} /></label>
        <label className="text-xs text-muted">City<TextInput className="mt-1" value={f.city} onChange={(e) => set('city')(e.target.value)} /></label>
        {!customer && rks && <>
          <label className="text-xs text-muted">Main contact name<TextInput className="mt-1" value={f.contact} onChange={(e) => set('contact')(e.target.value)} /></label>
          <label className="text-xs text-muted">Main contact email *<TextInput className="mt-1" type="email" value={f.email} onChange={(e) => set('email')(e.target.value)} /></label>
          <label className="text-xs text-muted">Currency *<Select className="mt-1" value={f.currency} onChange={(e) => set('currency')(e.target.value)}>{['USD', 'EUR', 'GBP', 'AED', 'INR', 'SGD', 'CNY', 'JPY', 'AUD', 'CAD', 'SAR', 'HKD'].map((c) => <option key={c}>{c}</option>)}</Select></label>
        </>}
        {customer && <>
          <label className="text-xs text-muted">GSTIN (optional)<TextInput className="mt-1" value={f.gstin} onChange={(e) => set('gstin')(e.target.value.toUpperCase())} onBlur={left('gstin')} />
            {rks && state && <span className="mt-0.5 block text-[11px]">State: {state}{found ? ` · details filled from the GST record${found.status ? ` (${found.status})` : ''}` : ''}</span>}<Hint text={(seen.gstin && gstinProblem(f.gstin)) || gstinNote(f.gstin)} /></label>
          <label className="text-xs text-muted">PAN (optional)<TextInput className="mt-1" value={f.pan} onChange={(e) => set('pan')(e.target.value)} onBlur={left('pan')} /><Hint text={seen.pan ? panNote(f.pan, f.country) : null} /></label>
          <label className="text-xs text-muted">IEC (optional)<TextInput className="mt-1" value={f.iec} onChange={(e) => set('iec')(e.target.value)} /></label>
          <label className="text-xs text-muted">Email<TextInput className="mt-1" value={f.email} onChange={(e) => set('email')(e.target.value)} onBlur={left('email')} /><Hint text={seen.email ? mailNote(f.email) : null} /></label>
          <label className="text-xs text-muted">Phone<TextInput className="mt-1" value={f.phone} onChange={(e) => set('phone')(e.target.value)} onBlur={left('phone')} /><Hint text={seen.phone ? phoneNote(f.phone) : null} /></label>
        </>}
      </div>
      {customer && <PartyDuplicateHint name={f.name} gstin={f.gstin} />}
      {customer && rks && <PartyIdClashHint gstin={f.gstin} iec={f.iec} />}
      {/* staff sweep 12 Dec: RKS staff add customers and agents directly since 0837, so no "goes to an Admin" note; the result message still says so if the database ever answers pending */}
      {err && <p className="text-xs text-er">{err}</p>}
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </Card>
  )
}
