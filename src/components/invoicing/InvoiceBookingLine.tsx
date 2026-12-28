import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { invContainers } from '../../lib/pdf/invoiceSnapshot'
import { groupTypes } from '../../lib/containerLabel'

/** At the top of an RKS invoice (audit F145): which booking it is for, with its containers, so a wrong booking is seen before anything is typed. */
export function InvoiceBookingLine({ ffId }: { ffId: string }) {
  const [t, setT] = useState<{ ref: string; rest: string; boxes: string[] } | null>(null)
  useEffect(() => {
    let live = true
    setT(null)
    void Promise.all([
      supabase.from('ff_shipments').select('ref, customer_name, booking_type, hbl_no, mbl_no, number_of_containers, size_of_container, container_type').eq('id', ffId).maybeSingle(),
      supabase.from('ff_containers').select('container_no, size_type').eq('ff_shipment_id', ffId).order('created_at').order('id'),
    ]).then(([{ data: s }, { data: c }]) => {
      if (!live || !s) return
      const rows = (c ?? []) as { container_no: string | null; size_type: string | null }[]
      const size = invContainers({ count: s.number_of_containers, types: groupTypes(rows.map((x) => x.size_type)), size: s.size_of_container, type: s.container_type })
      setT({ ref: s.ref, rest: [s.customer_name, s.booking_type, size, s.hbl_no ? `HBL ${s.hbl_no}` : s.mbl_no ? `MBL ${s.mbl_no}` : ''].filter(Boolean).join(' · '), boxes: rows.map((x) => x.container_no ?? '').filter(Boolean) })
    }, () => undefined)
    return () => { live = false }
  }, [ffId])
  if (!t) return null
  return (
    <p data-testid="invoice-booking-line" className="mt-1 text-[13px] leading-snug text-body"><b className="font-semibold text-heading">{t.ref}</b> · {t.rest}
      {t.boxes.length > 0 && <span className="block break-words text-xs text-muted" title={t.boxes.join(', ')}>{t.boxes.slice(0, 6).join(', ')}{t.boxes.length > 6 ? ` and ${t.boxes.length - 6} more` : ''}</span>}</p>
  )
}
