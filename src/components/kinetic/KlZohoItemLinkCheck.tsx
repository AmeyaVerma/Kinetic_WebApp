import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'

interface Item { id: string; item_code: string | null; name: string }

/**
 * Part 8 (18 Dec): Kinetic's item link check, like RKS's: which of Kinetic's invoice items are linked to an item in Kinetic's own Zoho
 * (invoice_items.zoho_item_id_kinetic, set by Reload from Zoho). An item with no link cannot be sent to Zoho on an invoice.
 * Read only; shown once Zoho is connected. Fixing a link is done in Zoho and then Reload from Zoho, or on Master data > Invoicing.
 */
export function KlZohoItemLinkCheck({ connected }: { connected: boolean }) {
  const [total, setTotal] = useState<number | null>(null)
  const [open, setOpen] = useState<Item[] | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!connected) return
    let live = true
    void Promise.all([
      supabase.from('invoice_items').select('id', { count: 'exact', head: true }).eq('active', true),
      supabase.from('invoice_items').select('id, item_code, name').eq('active', true).is('zoho_item_id_kinetic', null).order('name').limit(200),
    ]).then(([t, u]) => {
      if (!live) return
      if (t.error || u.error) { setErr((t.error ?? u.error)?.message ?? 'Could not read the items.'); return }
      setTotal(t.count ?? 0); setOpen((u.data as Item[] | null) ?? [])
    })
    return () => { live = false }
  }, [connected])
  if (!connected) return <p className="text-xs text-muted">Item link check: shows here once Kinetic's Zoho is connected, listing any invoice item that is not linked to a Zoho item.</p>
  if (err) return <p className="text-xs text-accent-coral">Item link check could not be read: {err}</p>
  if (total === null || open === null) return <p className="text-xs text-muted">Item link check: loading…</p>
  const linked = Math.max(0, total - open.length)
  return (
    <div className="space-y-2 rounded-btn border border-line p-3 text-xs" data-testid="kl-item-link-check">
      <p className="font-semibold text-heading">Item link check</p>
      <p className="text-muted">{linked} of {total} active invoice items are linked to an item in Kinetic's Zoho. {open.length === 0 ? 'Every item is linked.' : `${open.length}${open.length === 200 ? ' or more' : ''} are not linked: an invoice line with one of these cannot be sent to Zoho until the item is made in Zoho and Reload from Zoho is pressed.`}</p>
      {open.length > 0 && (
        <ul className="max-h-56 divide-y divide-line overflow-y-auto rounded-btn border border-line">
          {open.map((i) => <li key={i.id} className="px-3 py-1.5"><span className="text-heading">{i.name}</span>{i.item_code ? <span className="ml-1.5 font-mono text-muted">{i.item_code}</span> : null}</li>)}
        </ul>
      )}
      <Link to="/master/invoicing" className="text-link hover:underline">Open Master data &gt; Invoicing (filter: Not from Zoho)</Link>
    </div>
  )
}
