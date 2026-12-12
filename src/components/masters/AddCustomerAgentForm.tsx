import { useState } from 'react'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { TextInput } from '../ui/Field'
import { PartyDuplicateHint } from '../master/PartyDuplicateHint'
import { gstinProblem } from '../../lib/gstin'
import { autoPartyType, nameHasAddress, partyTypeReason } from '../../lib/partyType'
import { supabase } from '../../lib/supabaseClient'

/**
 * "Add new" for the RKS Customers and Agents pages. An Admin's add is saved at once; a staff add (needs the Admin's tick) is saved but waits in
 * Approvals as a "New master entry", and only the person who added it can see it until an Admin approves (rks_add_customer_or_agent, 0530).
 * IEC and GSTIN stay optional here; the first-booking IEC/GSTIN rule is unchanged.
 */
export function AddCustomerAgentForm({ kind, onDone, onCancel }: { kind: 'customer' | 'agent'; isAdmin: boolean; onDone: (message: string) => void; onCancel: () => void }) {
  const customer = kind === 'customer'
  const [f, setF] = useState({ name: '', code: '', country: '', city: '', gstin: '', pan: '', iec: '', email: '', phone: '' })
  const [err, setErr] = useState('')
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
    setBusy(true)
    const values = customer
      ? { legal_name: f.name.trim(), party_type: autoPartyType(f.country, f.gstin), country: f.country, city: f.city, gstin: f.gstin, pan: f.pan, iec: f.iec, email: f.email, phone: f.phone }
      : { name: f.name.trim(), code: f.code, country: f.country, city: f.city }
    const { data, error } = await supabase.rpc('rks_add_customer_or_agent', { p_kind: kind, p_values: values })
    setBusy(false)
    if (error) { setErr(error.message); return }
    const pending = !!(data as { pending?: boolean } | null)?.pending
    const nice = customer ? 'customer' : 'agent'
    onDone(pending
      ? `${f.name.trim()} was sent to Approvals. Until an Admin approves it, only you can see this ${nice}.`
      : `${f.name.trim()} was added.`)
  }

  return (
    <Card className="space-y-3 p-4">
      <p className="text-sm font-semibold text-heading">{customer ? 'Add a new customer' : 'Add a new agent'}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="text-xs text-muted">{customer ? 'Customer name *' : 'Agent name *'}<TextInput className="mt-1" value={f.name} onChange={(e) => set('name')(e.target.value)} /></label>
        {customer
          ? <div className="text-xs text-muted">Type<p className="mt-1 rounded-input border border-border bg-surface-head px-3 py-2 text-sm text-text" title={partyTypeReason(f.country, f.gstin)}>{autoPartyType(f.country, f.gstin)}</p><p className="mt-0.5 text-[11px]">{partyTypeReason(f.country, f.gstin)}</p></div>
          : <label className="text-xs text-muted">Short code<TextInput className="mt-1" value={f.code} onChange={(e) => set('code')(e.target.value)} /></label>}
        <label className="text-xs text-muted">Country<TextInput className="mt-1" value={f.country} onChange={(e) => set('country')(e.target.value)} /></label>
        <label className="text-xs text-muted">City<TextInput className="mt-1" value={f.city} onChange={(e) => set('city')(e.target.value)} /></label>
        {customer && <>
          <label className="text-xs text-muted">GSTIN (optional)<TextInput className="mt-1" value={f.gstin} onChange={(e) => set('gstin')(e.target.value)} /></label>
          <label className="text-xs text-muted">PAN (optional)<TextInput className="mt-1" value={f.pan} onChange={(e) => set('pan')(e.target.value)} /></label>
          <label className="text-xs text-muted">IEC (optional)<TextInput className="mt-1" value={f.iec} onChange={(e) => set('iec')(e.target.value)} /></label>
          <label className="text-xs text-muted">Email<TextInput className="mt-1" value={f.email} onChange={(e) => set('email')(e.target.value)} /></label>
          <label className="text-xs text-muted">Phone<TextInput className="mt-1" value={f.phone} onChange={(e) => set('phone')(e.target.value)} /></label>
        </>}
      </div>
      {customer && <PartyDuplicateHint name={f.name} gstin={f.gstin} />}
      {/* staff sweep 12 Dec: RKS staff add customers and agents directly since 0837, so no "goes to an Admin" note; the result message still says so if the database ever answers pending */}
      {err && <p className="text-xs text-er">{err}</p>}
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </Card>
  )
}
