import { askWhy, hidingOn } from '../../lib/removed'
import { useEffect, useMemo, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Button } from '../ui/Button'
import { Select, TextInput } from '../ui/Field'
import { InvoiceRecords } from './InvoiceRecords'
import { PortCostsCard } from '../kinetic/port/PortCostsCard'
import { ReeferLocals } from '../invoicing/ReeferLocals'
import { reeferBoxes } from '../../lib/reeferLocals'
import { BookingInvoicingTab } from '../finance/BookingInvoicingTab'
import { useFeature } from '../../lib/features'
import { InvoicingPanel } from '../invoicing/InvoicingPanel'
import { ItemPickField } from '../invoicing/ItemSearch'
import { useDataStore } from '../../store/useDataStore'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import type { Booking, MilestoneDef, MilestoneEntry } from '../../lib/types'
import { useCompanyKind } from '../../lib/company'
import { KlDetentionToInvoice } from '../kinetic/KlDetentionToInvoice'
import { KlInvoiceChain } from '../kinetic/KlInvoiceChain'
import { TdsLetterStrip, useTdsLetter } from '../invoicing/TdsLetterStrip'
import { KlMnrToInvoice } from '../kinetic/KlMnrToInvoice'
import { useKlMoney } from '../../lib/klMoney'
import { supabase } from '../../lib/supabaseClient'

/**
 * A booking's Invoicing tab. The invoices themselves (list, editor, Tax Invoice, Zoho, release) are the Invoicing
 * panel (mockup screens 1 and 2). Under it: the charge sheet, whose selected lines can prefill a new sales invoice,
 * and the payment and portal actions for invoices already created. Charge items come from the Invoice Items master.
 */
export function InvoicingTab({
  booking,
  hideSheet,
  prefillIn,
}: {
  booking: Booking
  /** Kinetic NVOCC (17 Dec): the charge sheet lives on the Rates tab, like RKS, so Invoicing shows invoices only */
  hideSheet?: boolean
  /** Lines picked on the Rates tab, opened in the invoice editor here */
  prefillIn?: { lines: { name: string; chargeCodeId: string | null; amount: number; currency: string }[]; nonce: number }
  /** Kept so existing callers still compile; the old invoice milestones are no longer shown here. */
  milestones?: { defs: MilestoneDef[]; entries: MilestoneEntry[]; onMark: (key: string, completedAt: string) => void; onEditDate: (key: string, completedAt: string) => void }
}) {
  const { charges, approvals, addCharge, requestChargeApproval, removeCharge, fetchCharges } = useDataStore()

  // The booking's own charge lines live in the database; without this the tab
  // showed only the seeded ones and a real booking looked like it had none.
  useEffect(() => {
    void fetchCharges()
  }, [fetchCharges])

  const currentUser = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const access = useAccess()
  const kineticNvocc = useCompanyKind() === 'kinetic' && booking.module === 'nvocc'
  const sends = useFeature('portal_rules') && kineticNvocc // "Send to customer", what the customer says they paid
  const isAdmin = (viewAsRole ?? currentUser?.role) === 'admin'
  const actor = currentUser?.name ?? 'Ops'
  // Invoices are for Finance and Admin (Management reads); Operations and Documentation do not see them.
  const seesRks = ['admin', 'finance', 'management'].includes(String(viewAsRole ?? currentUser?.role)) || (String(viewAsRole ?? currentUser?.role) === 'staff' && access.can('acc.invoices.view'))
  // Kinetic NVOCC (P6, 1007): invoice amounts need Admin or the amounts tick as well; everyone else sees status only.
  const { seesAmounts } = useKlMoney()
  const sees = kineticNvocc ? seesRks && seesAmounts : seesRks
  // Kinetic NVOCC: the charge sheet is sell rates, so it is Admin only (staff never see sell).
  const showSheet = !hideSheet && (!kineticNvocc || isAdmin)
  const bookingCharges = charges.filter((c) => c.bookingId === booking.id && c.type === 'sell')
  const pendingCosting = approvals.filter(
    (a) => a.bookingId === booking.id && a.entityType === 'booking_costing' && a.status === 'Pending',
  )

  const [selected, setSelected] = useState<string[]>([])
  const [adding, setAdding] = useState(false)
  const [newItem, setNewItem] = useState<{ id: string; name: string } | null>(null)
  const [newAmount, setNewAmount] = useState(0)
  const [newCurrency, setNewCurrency] = useState<'USD' | 'INR'>('USD')
  const [prefill, setPrefill] = useState<{ lines: { name: string; chargeCodeId: string | null; amount: number; currency: string }[]; nonce: number } | undefined>(prefillIn)
  useEffect(() => { if (prefillIn) setPrefill(prefillIn) }, [prefillIn])

  // sweep item 10: rupee lines turn into dollars at the latest saved USD rate (Finance > FX rates), not a fixed 84
  const [usdRate, setUsdRate] = useState<number | null>(null)
  useEffect(() => {
    if (!showSheet) return
    let live = true
    void Promise.resolve(supabase.from('fx_rates').select('rate_inr, rate_date').eq('currency', 'USD').order('rate_date', { ascending: false }).limit(1).maybeSingle())
      .then(({ data }) => { const r = data as { rate_inr: number | null } | null; if (live && r && Number(r.rate_inr) > 0) setUsdRate(Number(r.rate_inr)) }, () => undefined)
    return () => { live = false }
  }, [showSheet])
  const totals = useMemo(() => {
    const inrLeft = !usdRate && bookingCharges.some((c) => c.currency === 'INR')
    const fx = (amount: number, cur: string) => (cur === 'INR' ? (usdRate ? amount / usdRate : 0) : amount)
    const rate = bookingCharges.reduce((a, c) => a + fx(c.amount, c.currency), 0)
    return { rate, inrLeft }
  }, [bookingCharges, usdRate])

  // the invoice list and the payments below it show the same invoices: a change in one is read again by the other
  const [listN, setListN] = useState(0), [paidN, setPaidN] = useState(0)
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))

  const reefers = kineticNvocc ? reeferBoxes({ pol: booking.pol, importing: booking.direction === 'Import', type: booking.containerType, size: booking.sizeOfContainer, count: booking.containerQty }) : 0

  return (
    <div className="space-y-6">
      {/* Kinetic K07: chain stepper, Zoho sync and rules; a status-only list for those who may not see amounts */}
      {kineticNvocc && booking.dbId && <KlInvoiceChain bookingId={booking.dbId} listOnly={!sees} />}
      {/* Change 2 at Kinetic (19 Dec): people who see the status only still see "Waiting for TDS letter" and, with the documents
          tick, can upload it; no amounts (the Invoicing panel below carries the full strip for those who see amounts) */}
      {kineticNvocc && booking.dbId && !sees && <KlTdsLetterNoAmounts bookingId={booking.dbId} />}

      {booking.dbId && sees && <InvoicingPanel again={listN} onChanged={() => setPaidN((n) => n + 1)} onHold={booking.workflowStatus === 'Hold'} booking={{ id: booking.dbId, ref: booking.bookingRef }} partyId={booking.bookingPartyId || null} prefill={prefill} lane={{ mode: 'Sea FCL', origin: booking.pol, destination: booking.pod }} />}

      {/* 27 Dec: local charges of a 40' reefer export from Nhava Sheva, standard or changed for this booking */}
      {reefers > 0 && booking.dbId && sees && <ReeferLocals on={{ booking: booking.dbId, ref: booking.bookingRef, boxes: reefers }} />}

      {/* 26 Dec (D9): our share of the surveyor's port invoices on this booking */}
      {kineticNvocc && booking.dbId && sees && <PortCostsCard bookingId={booking.dbId} />}

      {/* Kinetic P4: detention bills raised on Free days and D&D, waiting to go on a KLINV */}
      {kineticNvocc && booking.dbId && sees && <KlDetentionToInvoice bookingId={booking.dbId} onPrefill={(lines) => setPrefill({ lines, nonce: Date.now() })} />}
      {/* Kinetic P7: repairs the user caused, waiting for a KLDN */}
      {kineticNvocc && booking.dbId && sees && <KlMnrToInvoice bookingId={booking.dbId} onPrefill={(lines) => setPrefill({ lines, nonce: Date.now() })} />}

      {/* Payment, receipts and the portal, for invoices already created */}
      {sends && sees && booking.dbId && <BookingInvoicingTab paymentOnly again={paidN} onChanged={() => setListN((n) => n + 1)} booking={{ id: booking.dbId, ref: booking.bookingRef }} partyId={booking.bookingPartyId || null} />}
      {(!kineticNvocc || sees) && <InvoiceRecords booking={booking} hideAdd oldOnly={sends} again={paidN} onChanged={() => setListN((n) => n + 1)} />}

      {showSheet && (<>
      {/* KPI row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-card border border-line bg-surface p-4 shadow-card">
          <p className="text-xs text-muted">Rate total (USD eq.)</p>
          <p className="mt-1 font-mono text-xl font-bold text-[#10B981]">${Math.round(totals.rate).toLocaleString()}</p>
          <p className="mt-1 text-[11px] text-muted">{totals.inrLeft ? 'Rupee lines left out: no USD rate saved in FX rates' : usdRate ? `Rupee lines at ₹${usdRate} to the dollar (latest saved rate)` : ''}</p>
        </div>
      </div>

      {/* The old "Invoice shared / Payment received / Tax invoice sent" milestones are gone: the Invoicing panel above
          (Proforma, Tax Invoice, Zoho status, paid) is the one record of an invoice's progress. */}

      {/* Rates / charge sheet (doc §8 "Rates tab") */}
      <div>
        <div className="mb-3 flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Charge sheet — select lines, then prefill an invoice</p>
          <Button size="sm" variant="secondary" onClick={() => setAdding((v) => !v)}>
            <Plus size={13} /> Add line
          </Button>
        </div>

        {adding && (
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-btn border border-line bg-surface-2/50 p-3">
            <div className="min-w-[16rem] flex-1">
              <ItemPickField value={newItem?.name ?? ''} placeholder="Search the Invoice Items master…" onPick={(it) => { setNewItem({ id: it.id, name: it.name }); if (!newAmount) setNewAmount(Number(it.default_rate) || 0) }} />
            </div>
            <TextInput type="number" placeholder="Amount" value={newAmount || ''} onChange={(e) => setNewAmount(+e.target.value)} />
            <Select value={newCurrency} onChange={(e) => setNewCurrency(e.target.value as 'USD' | 'INR')}>
              <option>USD</option>
              <option>INR</option>
            </Select>
            <Button
              size="sm"
              disabled={!newItem || !newAmount}
              className="disabled:opacity-50"
              onClick={() => {
                if (!newItem || !newAmount) return
                const charge = { bookingId: booking.id, chargeCodeId: newItem.id, chargeName: newItem.name, type: 'sell' as const, amount: newAmount, currency: newCurrency, vendorId: null }
                if (isAdmin) addCharge(charge)
                else requestChargeApproval(booking.id, [charge], `Costing added on ${booking.bookingRef}: ${newItem.name} ${newCurrency} ${newAmount.toLocaleString()}`, actor)
                setNewAmount(0)
                setNewItem(null)
                setAdding(false)
              }}
            >
              {isAdmin ? 'Add' : 'Submit for approval'}
            </Button>
          </div>
        )}
        {!isAdmin && pendingCosting.length > 0 && (
          <div className="mb-3 rounded-btn border border-accent-orange/30 bg-accent-orange/5 px-3 py-2">
            <p className="text-xs text-accent-orange">
              {pendingCosting.length} costing {pendingCosting.length === 1 ? 'line is' : 'batch is'} pending Admin approval and not yet on the charge sheet below.
            </p>
          </div>
        )}

        <div className="overflow-x-auto rounded-card border border-line">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-line bg-surface-2/60 text-[11px] uppercase tracking-wide text-muted">
                <th className="w-10 px-4 py-2.5" />
                <th className="px-3 py-2.5 font-medium">Charge</th>
                <th className="px-3 py-2.5 font-medium">Amount</th>
                <th className="px-3 py-2.5 font-medium">Currency</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {bookingCharges.map((c) => (
                <tr key={c.id} className="border-b border-line bg-surface last:border-0">
                  <td className="px-4 py-2.5">
                    <input type="checkbox" checked={selected.includes(c.id)} onChange={() => toggle(c.id)} className="h-4 w-4 accent-acc" />
                  </td>
                  <td className="px-3 py-2.5 text-[13px] text-heading">{c.chargeName}</td>
                  <td className="px-3 py-2.5 font-mono text-[13px] text-heading">{c.amount.toLocaleString()}</td>
                  <td className="px-3 py-2.5 font-mono text-xs text-body">{c.currency}</td>
                  <td className="px-4 py-2.5 text-right">
                    <button type="button" aria-label={`Remove ${c.chargeName}`} onClick={() => void (async () => { const why = hidingOn() ? await askWhy(c.chargeName) : undefined; if (why !== null) { const bad = await removeCharge(c.id, why); if (bad) window.alert(bad) } })()} className="text-muted transition-colors hover:text-accent-coral">
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              ))}
              {bookingCharges.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-sm text-muted">No charges on this booking yet</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            disabled={selected.length === 0}
            className="disabled:opacity-50"
            onClick={() => {
              const chosen = bookingCharges.filter((c) => selected.includes(c.id))
              setPrefill({ lines: chosen.map((c) => ({ name: c.chargeName, chargeCodeId: c.chargeCodeId || null, amount: c.amount, currency: c.currency })), nonce: Date.now() })
              setSelected([])
            }}
          >
            Prefill a sales invoice from the selected lines
          </Button>
          <p className="text-xs text-muted">Opens the invoice editor with these lines. Nothing is saved until you press Save draft.</p>
        </div>
      </div>
      </>)}
    </div>
  )
}

/** Kinetic NVOCC, status-only readers: the TDS letter strip with the amounts and invoice numbers left out. */
function KlTdsLetterNoAmounts({ bookingId }: { bookingId: string }) {
  const { state, reload } = useTdsLetter(null, bookingId)
  return <TdsLetterStrip booking={{ id: bookingId }} state={state ? { ...state, receipts: null } : null} onChanged={() => void reload()} noView />
}
