import { useCallback, useEffect, useState } from 'react'
import { Link2 } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { useRksLook } from '../../lib/company'

interface Hit {
  contact_id: string
  contact_name: string
  gst_no?: string
}

/**
 * A customer's Zoho contact for the company you are working in (REQ-175). Before the Zoho connection exists, type the
 * contact id by hand; once it is connected, search Zoho by name or GSTIN and pick. A party with no contact keeps the
 * "Link this customer first" block on the invoice. Finance and Admin only.
 */
export function ZohoContactLink({ partyId, partyName, gstin }: { partyId: string; partyName: string; gstin?: string | null }) {
  const [current, setCurrent] = useState<string | null>(null)
  const [value, setValue] = useState('')
  const [hits, setHits] = useState<Hit[]>([])
  const [msg, setMsg] = useState('')
  const rks = useRksLook() // RKS and Kinetic
  const [same, setSame] = useState<Hit[]>([])

  const load = useCallback(async () => {
    const { data } = await supabase.from('party_zoho_links').select('zoho_contact_id').eq('party_id', partyId).order('linked_at', { ascending: false }).limit(1) // a party may have one link for each GSTIN
    const now = (data?.[0]?.zoho_contact_id as string) ?? null
    setCurrent(now)
    // F158 (SQL 3401): the contact with this customer's own GSTIN, offered for one press
    const same = rks && !now ? await supabase.rpc('party_zoho_same_gstin', { p_party: partyId }) : null
    setSame((same?.data as Hit[] | null) ?? [])
  }, [partyId, rks])
  useEffect(() => { void load() }, [load])

  const save = async (id: string) => {
    const { error } = await supabase.rpc('link_party_zoho', { p_party: partyId, p_contact: id })
    setMsg(error ? error.message : id ? 'Linked.' : 'Unlinked.')
    if (!error) { setValue(''); setHits([]); await load() }
  }
  const search = async () => {
    setMsg('')
    const { data, error } = await supabase.functions.invoke('zoho-invoice', { body: { action: 'contacts', name: partyName, gstin: gstin ?? '' } })
    if (error) return setMsg('Searching Zoho needs the connection. Until then, type the contact id by hand.')
    setHits(((data as { contacts?: Hit[] })?.contacts) ?? [])
    if (!((data as { contacts?: Hit[] })?.contacts ?? []).length) setMsg('No Zoho contact matched this name or GSTIN.')
  }

  const cls = 'rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading focus:border-primary focus:outline-none'
  return (
    <section className="rounded-card border border-line bg-surface p-5 shadow-card">
      <h3 className="flex items-center gap-2 text-[15px] font-semibold text-heading"><Link2 size={16} /> Zoho contact</h3>
      <p className="mt-1 text-xs text-muted">{current ? <>Linked to Zoho contact <span className="font-mono text-heading">{current}</span>.</> : 'Not linked. An invoice for this customer cannot be saved in Zoho until it is.'}</p>
      {same.map((h) => (
        <div key={h.contact_id} className="mt-3 flex flex-wrap items-center gap-2 rounded-btn border border-line bg-ins px-3 py-2 text-xs text-body" data-testid="zoho-same-gstin">
          <span className="min-w-0 flex-1 basis-52"><b className="text-heading">{h.contact_name}</b> in Zoho has the same GSTIN ({h.gst_no}).</span>
          <Button size="sm" className="max-sm:min-h-10" onClick={() => void save(h.contact_id)}>Link this contact</Button>
        </div>
      ))}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="Zoho contact id" className={`${cls} w-56 font-mono`} />
        <Button size="sm" disabled={!value.trim()} className="disabled:opacity-50" onClick={() => void save(value)}>Link</Button>
        <Button size="sm" variant="secondary" onClick={() => void search()}>Search Zoho</Button>
        {current && <Button size="sm" variant="ghost" onClick={() => void save('')}>Unlink</Button>}
      </div>
      {hits.length > 0 && (
        <div className="mt-2 space-y-1">
          {hits.map((h) => (
            <button key={h.contact_id} className="block w-full rounded-btn border border-line px-3 py-1.5 text-left text-xs hover:bg-surface-2" onClick={() => void save(h.contact_id)}>
              {h.contact_name} <span className="text-muted">{h.gst_no ? `· ${h.gst_no} ` : ''}· {h.contact_id}</span>
            </button>
          ))}
        </div>
      )}
      {msg && <p className="mt-2 text-xs text-muted">{msg}</p>}
    </section>
  )
}
