import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, CardHeader } from '../ui/Card'
import { Chip } from '../ui/Chip'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { NotSwitchedOn } from '../../pages/kinetic/KlState'
import { klRpc } from '../../pages/kinetic/klRelease'

/**
 * K07 on a Kinetic NVOCC booking's Invoicing tab. The invoices themselves are the RKS chain (Invoicing panel, series
 * KLPF / KLINV / KLCN / KLDN). This adds what the mockup shows around it: the chain stepper, the Zoho sync card and the
 * rules. It reads only kl_invoice_status (1007), which carries no amounts, so it is safe for every reader of the booking.
 * When `listOnly` is set (staff without the amounts tick) it also lists the invoices by status, with no amounts.
 */
interface StatusRow { id: string; number: string | null; doc_kind: string | null; status: string | null; locked_at: string | null; created_at: string; zoho_stage: string; zoho_number: string | null; paid: boolean }

const STEPS = ['Proforma KLPF', 'Tax invoice KLINV (locked)', 'Pushed to Zoho as draft', 'Issued in Zoho by Accounts', 'Payment read back'] as const

function isTax(r: StatusRow) {
  return (r.doc_kind ?? '').toLowerCase().includes('tax') || (r.number ?? '').startsWith('KLINV')
}

export function KlInvoiceChain({ bookingId, listOnly }: { bookingId: string; listOnly: boolean }) {
  const [rows, setRows] = useState<StatusRow[] | null>(null)
  const [missing, setMissing] = useState(false)
  const [zoho, setZoho] = useState<{ connected: boolean; lastRead: string | null } | null>(null)
  const [err, setErr] = useState('')

  const load = useCallback(async () => {
    const [s, z] = await Promise.all([klRpc('kl_invoice_status', { p_booking: bookingId }), klRpc('kl_zoho_state', {})])
    if (s.missing) { setMissing(true); return }
    setErr(s.error ?? '')
    setRows((s.data ?? []) as StatusRow[])
    const zr = ((z.data ?? []) as { connected: boolean; last_status_read_at: string | null }[])[0]
    setZoho(zr ? { connected: !!zr.connected, lastRead: zr.last_status_read_at } : { connected: false, lastRead: null })
  }, [bookingId])
  useEffect(() => { void load() }, [load])

  const view = useMemo(() => {
    const list = rows ?? []
    const tax = list.filter(isTax)
    const latest = tax[0] ?? null
    let reached = list.length > 0 ? 0 : -1
    if (latest) {
      reached = 1
      if (latest.zoho_stage === 'Pushed as draft') reached = 2
      if (latest.zoho_stage === 'Issued in Zoho') reached = 3
      if (tax.length > 0 && tax.every((t) => t.paid)) reached = 4
    }
    return { list, latest, reached }
  }, [rows])

  if (missing) return <NotSwitchedOn what="The Kinetic invoice chain" file="1007" />
  if (!rows) return null

  const { list, latest, reached } = view
  return (
    <div className="space-y-4">
      {err && <p className="text-fs-caption text-chip-hold-fg">{err}</p>}

      {/* Chain stepper */}
      <div className="overflow-x-auto">
        <ol className="flex min-w-[36rem] items-start">
          {STEPS.map((s, i) => (
            <li key={s} className="flex flex-1 flex-col items-start">
              <div className="flex w-full items-center">
                <span className={`h-2.5 w-2.5 shrink-0 rounded-full border ${i <= reached ? 'border-primary bg-primary' : 'border-border bg-surface'}`} />
                {i < STEPS.length - 1 && <span className={`h-0.5 flex-1 ${i < reached ? 'bg-primary' : 'bg-border'}`} />}
              </div>
              <span className={`mt-2 pr-2 text-fs-caption ${i <= reached ? 'text-text' : 'text-text-muted'}`}>{s}</span>
            </li>
          ))}
        </ol>
      </div>

      {listOnly && (
        <Card>
          <CardHeader title="Invoices on this booking" />
          <p className="px-5 pb-2 text-fs-caption text-text-muted">You see the status only. Amounts need the Kinetic amounts tick on Users &amp; roles.</p>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-fs-body">
              <thead>
                <tr className="border-b border-border bg-surface-head text-fs-caption uppercase tracking-wide text-text-muted">
                  <th className="px-4 py-2 font-medium">Invoice</th>
                  <th className="px-3 py-2 font-medium">Kind</th>
                  <th className="px-3 py-2 font-medium">Made</th>
                  <th className="px-3 py-2 font-medium">Zoho</th>
                  <th className="px-3 py-2 font-medium">Paid</th>
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id} className="border-b border-border last:border-0">
                    <td className="px-4 py-2 font-mono text-text">{r.number ?? 'Draft'}{r.locked_at ? ' · locked' : ''}</td>
                    <td className="px-3 py-2 text-text-2">{r.doc_kind ?? '—'}</td>
                    <td className="px-3 py-2 text-text-2">{fmtDate(r.created_at)}</td>
                    <td className="px-3 py-2 text-text-2">{r.zoho_stage}{r.zoho_number ? ` · ${r.zoho_number}` : ''}</td>
                    <td className="px-3 py-2"><Chip variant={r.paid ? 'delivered' : 'hold'}>{r.paid ? 'Paid' : 'Not paid'}</Chip></td>
                  </tr>
                ))}
                {list.length === 0 && (
                  <tr><td colSpan={5} className="px-4 py-6 text-center text-text-muted">No invoices on this booking yet</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Zoho sync" />
          <div className="px-5 pb-4">
            <p className="mb-3 text-fs-caption text-text-muted">Zoho is the GST master. Once connected, the ERP sends each invoice once and only reads after that.</p>
            {zoho && !zoho.connected ? (
              <p className="rounded-btn border border-border bg-surface-head px-3 py-2 text-fs-body text-text-2">
                Zoho for Kinetic is not connected yet. Invoices are made and locked here; nothing is sent to Zoho until an Admin connects Kinetic's Zoho in Settings.
              </p>
            ) : (
              <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-fs-body">
                <dt className="text-text-muted">Pushed</dt>
                <dd className="text-text">{latest ? (latest.zoho_stage === 'Not pushed' ? 'Not yet' : latest.zoho_stage) : 'No tax invoice yet'}</dd>
                <dt className="text-text-muted">Zoho number</dt>
                <dd className="font-mono text-text">{latest?.zoho_number ?? '—'}</dd>
                <dt className="text-text-muted">Payment</dt>
                <dd className="text-text">{latest ? (latest.paid ? 'Received' : 'Not received') : '—'}{zoho?.lastRead ? ` · last read ${fmtDateTime(zoho.lastRead)}` : ''}</dd>
                <dt className="text-text-muted">Changes</dt>
                <dd className="text-text">Only by credit or debit note</dd>
              </dl>
            )}
          </div>
        </Card>
        <Card>
          <CardHeader title="Rules on this tab" />
          <ul className="list-disc space-y-2 px-8 pb-4 text-fs-body text-text-2">
            <li>INR or USD only. An invoice in USD carries no GST; a USD line on an INR invoice does.</li>
            <li>FX is typed on each invoice, not pulled from a feed.</li>
            <li>A locked invoice can't be edited. Raise KLCN or KLDN.</li>
            <li>Detention lines come from Free days &amp; D&amp;D, not typed by hand.</li>
            <li>Accounts see this tab without profit. Operations see status only.</li>
          </ul>
        </Card>
      </div>
    </div>
  )
}
