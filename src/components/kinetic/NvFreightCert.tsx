import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useFeature } from '../../lib/features'
import { fmtDate } from '../../lib/dates'
import type { Booking } from '../../lib/types'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'

/**
 * SQL 3674 (D12): the freight certificate of an NVOCC import, on our own House BL. Off (nv_freight_certificate) until the owner says that Kinetic gives these. The database says the amount, from our
 * freight invoice or else the typed ocean freight; where they differ, or neither is there, it says so and nothing is made.
 */
interface Answer { problem?: string; amount?: number; currency?: string; from?: string; terms?: string | null }

export function NvFreightCert({ booking, canMake, why }: { booking: Booking; canMake: boolean; why?: string }) {
  const on = useFeature('nv_freight_certificate') && booking.direction === 'Import' && !!booking.dbId
  const [a, setA] = useState<Answer | null>(null), [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  useEffect(() => { if (!on) return; let live = true; void supabase.rpc('kl_cert_freight', { p_booking: booking.dbId }).then(({ data, error }) => { if (live) setA(error ? { problem: error.message } : (data as Answer)) }); return () => { live = false } }, [on, booking.dbId])
  if (!on) return null
  const make = async () => {
    if (!a?.amount || !a.currency || !booking.dbId) return
    setBusy(true); setMsg(null)
    const tab = window.open('', '_blank')
    try {
      const [{ data: b }, { data: bl }, { data: boxes }, ff, { certificateWords, containersHeading }, { amountInWords }, { storeDocVersion }] = await Promise.all([
        supabase.from('bookings').select('shipper, consignee, vessel_name, voyage_no, pol, pod, commodity, hbl_date, shipped_on_board').eq('id', booking.dbId).maybeSingle(),
        supabase.from('bls').select('bl_number').eq('booking_id', booking.dbId).eq('role', 'House').in('status', ['Issued', 'Released']).order('created_at').limit(1).maybeSingle(),
        supabase.from('booking_containers').select('size_group, containers(container_no)').eq('booking_id', booking.dbId),
        import('../../lib/ffDocs'), import('../../lib/ffDocMath'), import('../../lib/invoiceCalc'), import('../../lib/pdf/docVersions'),
      ])
      const r = (b ?? {}) as Record<string, string | null>, h = (bl ?? {}) as Record<string, string | null>
      if (!h.bl_number) throw new Error('Issue the House BL first. The certificate stands on it.')
      const party = (t: string | null | undefined) => { const [name = '', ...rest] = String(t ?? '').split('\n').map((x) => x.trim()).filter(Boolean); return { name, address: rest.join(', ') } }
      const cs = ((boxes as unknown as { size_group: string | null; containers: { container_no: string | null } | null }[]) ?? []).map((c) => ({ no: c.containers?.container_no ?? '', size: c.size_group ?? '' }))
      const { count } = await supabase.from('document_versions').select('id', { count: 'exact', head: true }).eq('booking_id', booking.dbId).eq('doc_type', 'freight_cert')
      const co = await ff.loadCompany(), n = count ?? 0, amount = a.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), s = party(r.shipper), c = party(r.consignee)
      const on_ = r.shipped_on_board ?? r.hbl_date
      const payload = {
        ...ff.commonFields({ number: `FC-${booking.bookingRef ?? booking.id}`, revision: n, existing: n > 0 }, co.block), job_no: booking.bookingRef ?? booking.id,
        shipper_name: s.name, shipper_address: s.address, consignee_name: c.name, consignee_address: c.address, bl_no: h.bl_number, bl_date: on_ ? fmtDate(on_) : '', vessel_voyage: [r.vessel_name, r.voyage_no].filter(Boolean).join(' / '),
        pol: r.pol ?? '', pod: r.pod ?? '', goods: r.commodity ?? '', containers: cs, containers_heading: containersHeading(cs), terms: a.terms ?? '', total: amount, currency: a.currency, words: certificateWords(amountInWords(a.amount, a.currency)),
        freight: [{ description: `Ocean freight, ${r.pol ?? ''} to ${r.pod ?? ''}`, basis: 'Per shipment', qty: '1', currency: a.currency, rate: amount, amount }],
      }
      const blob = await ff.renderPdf('FREIGHT_CERT', payload, co.logoUrl)
      await storeDocVersion({ bookingId: booking.dbId, docType: 'freight_cert', group: '', version: n + 1, snapshot: payload, fileName: `${payload.number}.pdf`, blob })
      if (tab) tab.location.href = URL.createObjectURL(blob)
      setMsg({ ok: true, text: 'Made and kept with the booking.' })
    } catch (e) { tab?.close(); setMsg({ ok: false, text: e instanceof Error ? e.message : 'The certificate could not be made.' }) }
    setBusy(false)
  }
  return (
    <Card className="space-y-2 p-3" data-testid="nv-freight-cert">
      <p className="text-sm font-semibold text-heading">Freight Certificate</p>
      {a === null ? <p className="text-xs text-muted">Reading the freight</p> : a.problem ? <p className="text-xs text-accent-coral">{a.problem}</p>
        : <p className="text-xs text-muted">{a.currency} {Number(a.amount).toLocaleString('en-US', { minimumFractionDigits: 2 })}, from {a.from}.</p>}
      <Button size="sm" variant="secondary" disabled={!canMake || busy || !a?.amount} why={why ?? a?.problem} className="disabled:opacity-50" onClick={() => void make()}>{busy ? 'Making' : 'Make the certificate'}</Button>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-xs ${msg.ok ? 'text-ok' : 'text-accent-coral'}`}>{msg.text}</p>}
    </Card>
  )
}
