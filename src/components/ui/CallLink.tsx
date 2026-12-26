import { useEffect, useState } from 'react'
import { Phone } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'

/** F195: a phone icon that calls the saved number. Nothing shows when there is none. */
export function CallLink({ phone, name }: { phone: string | null | undefined; name: string }) {
  const no = (phone ?? '').trim()
  if (no.replace(/\D/g, '').length < 6) return null
  return (
    <a href={`tel:${no.split(/[,/;]/)[0].replace(/[^\d+]/g, '')}`} title={`Call ${name}: ${no}`} aria-label={`Call ${name} on ${no}`} data-testid="call-link"
      className="-my-2 inline-flex h-10 w-10 items-center justify-center rounded-full align-middle text-link hover:bg-surface-2 md:h-7 md:w-7"><Phone size={14} aria-hidden="true" /></a>
  )
}

/** The same for one customer or other party, by the number in Master data. */
export function PartyCall({ partyId, name }: { partyId: string; name: string }) {
  const [phone, setPhone] = useState<string | null>(null)
  useEffect(() => {
    let on = true
    setPhone(null)
    void supabase.from('parties').select('phone').eq('id', partyId).maybeSingle().then(({ data }) => { if (on) setPhone((data as { phone: string | null } | null)?.phone ?? null) })
    return () => { on = false }
  }, [partyId])
  return <CallLink phone={phone} name={name} />
}
