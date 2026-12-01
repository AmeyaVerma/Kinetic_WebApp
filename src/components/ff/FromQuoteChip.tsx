import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'

/** "From quote RKSQ…": the booking was made from an accepted quotation, and the two are linked (I1.6). Shows the terms that were copied. */
export function FromQuoteChip({ shipmentId }: { shipmentId: string | null }) {
  const [q, setQ] = useState<{ quote_no: string | null; payment_terms: string | null; detention_terms: string | null } | null>(null)
  useEffect(() => {
    if (!shipmentId) return
    void supabase.from('ff_shipments').select('quote_no, payment_terms, detention_terms').eq('id', shipmentId).maybeSingle().then(({ data }) => {
      const d = data as { quote_no: string | null; payment_terms: string | null; detention_terms: string | null } | null
      setQ(d?.quote_no ? d : null)
    })
  }, [shipmentId])
  if (!q) return null
  const terms = [q.payment_terms && `Payment: ${q.payment_terms}`, q.detention_terms && `Detention: ${q.detention_terms}`].filter(Boolean).join(' · ')
  return (
    <Link to="/freight/quotations" title={terms || 'Open quotations'} className="rounded-badge bg-surface-2 px-2 py-0.5 text-xs font-semibold text-heading hover:underline">
      From quote {q.quote_no}
    </Link>
  )
}
