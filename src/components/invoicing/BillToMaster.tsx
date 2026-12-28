import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import { useCompanyKind } from '../../lib/company'
import { gstinProblem } from '../../lib/gstin'
import { gstinOffline } from '../../lib/gstinAutofill'
import { gstStateCodeFromName } from '../../lib/invoiceCalc'
import { TextInput } from '../ui/Field'
import { CountrySelect, StateSelect } from '../ui/GeoPicker'
import { Button } from '../ui/Button'

/**
 * 17 Dec (Ameya): the invoice's "Bill to (Parties master)" box.
 *  - "Add to Master" when the typed name is not there. A GSTIN is needed first; the state (and PAN) come from it.
 *  - When the party has no GSTIN and/or no state, they can be filled in here, and they are saved on the party in the master,
 *    so the master, this invoice and every later invoice agree.
 * The database decides (SQL 1267: invoice_party_add, invoice_party_fill_tax); these hooks hide the options from anyone it refuses.
 */

/** 1267 invoice_party_add: customer add, booking add-to-master, a parties master tick, or Admin. RKS and Kinetic only. */
export function useCanAddBillTo(): boolean {
  const user = useCurrentUser()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const access = useAccess()
  const kind = useCompanyKind()
  if (kind === 'fedrex') return false
  if ((viewAs ?? user?.role) === 'admin') return true
  return ['cust.add.use', 'rb.shipment.add_master.use', 'master.parties.use', 'master.parties.add_branch_person.use', 'cust.profile.use', 'cust.documents.use'].some((k) => access.can(k))
}

/** 1267 invoice_party_fill_tax: anyone who may make or edit an invoice, a parties master tick, or Admin. */
export function useCanFillBillTo(canEditInvoice: boolean): boolean {
  const user = useCurrentUser()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const access = useAccess()
  const kind = useCompanyKind()
  if (kind === 'fedrex') return false
  if ((viewAs ?? user?.role) === 'admin' || canEditInvoice) return true
  return ['master.parties.use', 'master.parties.add_branch_person.use', 'cust.profile.use', 'cust.documents.use'].some((k) => access.can(k))
}

const box = 'rounded-btn border border-primary/40 bg-surface p-3 shadow-sm'
const lbl = 'block text-[11px] text-muted'

/** The state a GSTIN is registered in, or '' while it is incomplete or wrong. */
const stateOfGstin = (g: string) => gstinOffline(g)?.state ?? ''

export function BillToAddForm({ initialName, onAdded, onCancel }: { initialName: string; onAdded: (id: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(initialName)
  const [gstin, setGstin] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  useEffect(() => { setName(initialName) }, [initialName])
  const g = gstin.trim().toUpperCase()
  const problem = g ? gstinProblem(g) : null
  const state = stateOfGstin(g)
  const save = async () => {
    if (!name.trim()) return setMsg('Name is required.')
    if (!g) return setMsg('Enter the GSTIN first. A party is added from the invoice only with its GSTIN.')
    if (problem) return setMsg(problem)
    setBusy(true); setMsg('')
    const { data, error } = await supabase.rpc('invoice_party_add', { p_name: name.trim(), p_gstin: g, p_state: state || null })
    setBusy(false)
    if (error) return setMsg(/Could not find the function|schema cache/i.test(error.message) ? 'Adding a party from the invoice is not switched on yet (database update 1267).' : error.message)
    onAdded((data as { id: string }).id)
  }
  return (
    <div className={`${box} mt-2 space-y-2`} data-testid="bill-to-add">
      <p className="text-[12px] font-semibold text-heading">Add party to master</p>
      <p className="text-[11px] text-muted">Saved in the Parties master as a customer. The state is taken from the GSTIN; the address can be completed on the party later.</p>
      <label className={lbl}>Name *<TextInput className="mt-0.5" value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className={lbl}>GSTIN *<TextInput className="mt-0.5 font-mono uppercase" maxLength={15} value={gstin} placeholder="27AABCK1234F1Z5" onChange={(e) => setGstin(e.target.value.toUpperCase())} /></label>
      {g.length === 15 && problem && <p className="text-[11px] text-accent-coral">{problem}</p>}
      {state && <p className="text-[11px] text-muted">State: <span className="font-medium text-heading">{state}</span> · Country: India</p>}
      {msg && <p className="text-[11px] text-accent-coral">{msg}</p>}
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || !name.trim() || !g || !!problem} className="disabled:opacity-50" onClick={() => void save()}>{busy ? 'Saving…' : 'Save to master'}</Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  )
}

/**
 * 28 Dec (Siddharth): Bill to starts with the booking party. This is for a booking party that is typed text and not in the parties list:
 * its name stands in the box, and here it is put in the list in one go. A company in India needs its GSTIN, one abroad only its country.
 */
export function BillToBooked({ name, many, canAdd, onAdded }: { name: string; many: boolean; canAdd: boolean; onAdded: (id: string) => void }) {
  const [country, setCountry] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  if (many) return <p className="mt-1 text-[12px] text-muted" data-testid="bill-to-not-listed">The parties list holds more than one {name}. Pick the right one in the box.</p>
  if (!canAdd) return <p className="mt-1 text-[12px] text-muted" data-testid="bill-to-not-listed">{name} is not in the parties list yet, so the invoice cannot be saved on it. Ask an Admin to add it, or pick another customer in the box.</p>
  const india = country.trim().toLowerCase() === 'india'
  const save = async () => {
    setBusy(true); setMsg('')
    const { data, error } = await supabase.rpc('rks_master_add', { p_table: 'parties', p_values: { name, country: country.trim() } })
    setBusy(false)
    if (error) return setMsg(/duplicate|already exists/i.test(error.message) ? 'That party is already in the list. Pick it in the box.' : error.message)
    onAdded((data as { id: string }).id)
  }
  return (
    <div className={`${box} mt-2 space-y-2`} data-testid="bill-to-not-listed">
      <p className="text-[12px] text-body"><span className="font-semibold text-heading">{name}</span> is not in the parties list yet. Choose its country to add it, or pick another customer in the box.</p>
      <CountrySelect className="w-full" value={country} onChange={setCountry} ariaLabel={`Country of ${name}`} />
      {msg && <p className="text-[11px] text-accent-coral">{msg}</p>}
      {india ? <BillToAddForm initialName={name} onAdded={onAdded} onCancel={() => setCountry('')} />
        : <Button size="sm" disabled={busy || !country.trim()} className="disabled:opacity-50" onClick={() => void save()}>{busy ? 'Adding…' : 'Add and bill to it'}</Button>}
    </div>
  )
}

/**
 * The party is missing its GSTIN and/or state. `needed` is true when the tax type cannot be worked out without them (the
 * invoice cannot be created); otherwise the form starts folded behind a small "Add GSTIN" link.
 */
export function BillToFillTax({ party, needed, onSaved }: {
  party: { id: string; name: string; gstin: string | null; state: string | null; country: string | null }
  needed: boolean
  onSaved: () => void
}) {
  const hasG = !!(party.gstin ?? '').trim()
  const hasS = !!(party.state ?? '').trim()
  const [open, setOpen] = useState(needed)
  const [gstin, setGstin] = useState('')
  const [state, setState] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  useEffect(() => { setOpen(needed); setGstin(''); setState(''); setMsg('') }, [party.id, needed])
  const g = gstin.trim().toUpperCase()
  const problem = g ? gstinProblem(g) : null
  const gState = stateOfGstin(g)
  // a valid GSTIN sets the state; a state that does not match the GSTIN is pointed out before saving
  useEffect(() => { if (gState && !hasS) setState(gState) }, [gState, hasS])
  const clash = !!gState && (hasS ? gstStateCodeFromName(party.state) !== gstStateCodeFromName(gState) : !!state && gstStateCodeFromName(state) !== gstStateCodeFromName(gState))
  if (hasG && hasS) return null
  const missing = [!hasG && 'GSTIN', !hasS && 'state'].filter(Boolean).join(' and ')
  if (!open) {
    return <button type="button" className="text-[11px] font-medium text-link hover:underline" onClick={() => setOpen(true)}><Plus size={11} className="mr-0.5 inline" />Add {missing} to {party.name}</button>
  }
  const save = async () => {
    if (!g && !state) return setMsg(`Enter the ${missing}.`)
    if (problem) return setMsg(problem)
    if (clash) return setMsg(`This GSTIN is registered in ${gState}, which does not match the state${hasS ? ` saved on the party (${party.state})` : ' picked'}.`)
    setBusy(true); setMsg('')
    const { error } = await supabase.rpc('invoice_party_fill_tax', { p_party: party.id, p_gstin: g || null, p_state: state || null })
    setBusy(false)
    if (error) return setMsg(/Could not find the function|schema cache/i.test(error.message) ? 'Saving the GSTIN and state from the invoice is not switched on yet (database update 1267).' : error.message)
    onSaved()
  }
  return (
    <div className={`${box} space-y-2`} data-testid="bill-to-fill">
      <p className="text-[12px] font-semibold text-heading">{party.name} has no {missing} in the Parties master</p>
      <p className="text-[11px] text-muted">Fill {hasG || hasS ? 'it' : 'them'} in here. {hasG || hasS ? 'It is' : 'They are'} saved on the party in the master too, and the place of supply and tax type then work out.{!hasG ? ' No GSTIN (unregistered customer)? Pick just the state.' : ''}</p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {!hasG && <label className={lbl}>GSTIN<TextInput className="mt-0.5 font-mono uppercase" maxLength={15} value={gstin} placeholder="27AABCK1234F1Z5" onChange={(e) => setGstin(e.target.value.toUpperCase())} /></label>}
        {!hasS && <label className={lbl}>State<StateSelect className="mt-0.5" country="India" value={state} onChange={setState} /></label>}
      </div>
      {g.length === 15 && problem && <p className="text-[11px] text-accent-coral">{problem}</p>}
      {clash && <p className="text-[11px] text-accent-coral">This GSTIN is registered in {gState}, which does not match the state{hasS ? ` saved on the party (${party.state})` : ' picked'}.</p>}
      {msg && <p className="text-[11px] text-accent-coral">{msg}</p>}
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || (!g && !state) || (!!g && !!problem) || clash} className="disabled:opacity-50" onClick={() => void save()}>{busy ? 'Saving…' : 'Save to party'}</Button>
        {!needed && <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>}
      </div>
    </div>
  )
}

