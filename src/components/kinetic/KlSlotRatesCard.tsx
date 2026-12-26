import { useCallback, useEffect, useState } from 'react'
import { Ship } from 'lucide-react'
import { Card, CardHeader } from '../ui/Card'
import { AdminOnlyTag } from '../ui/AdminOnlyTag'
import { Button } from '../ui/Button'
import { Select, TextInput } from '../ui/Field'
import { amount } from '../rks-booking/ui'
import { askWhy, hidingOn, RemovedFold } from '../../lib/removed'
import { deleteSlotRate, loadSlotRates, saveSlotRate, type KlSlotRate } from '../../pages/kinetic/klSlot'

const blank: Omit<KlSlotRate, 'id'> = { slotPartner: '', pol: '', pod: '', boxType: '20GP', rate: 0, currency: 'USD', validFrom: '', validTo: '', note: '', active: true }

/**
 * Slot rate sheet (SQL 2510), Admin only. What each carrier charges Kinetic per box on a lane. A booking's Slot cost card
 * takes its rate from here: same POL and POD first, then a partial match, then a rate with the lane left blank.
 */
export function KlSlotRatesCard() {
  const [rates, setRates] = useState<KlSlotRate[] | null>(null)
  const [missing, setMissing] = useState(false)
  const [form, setForm] = useState<(Omit<KlSlotRate, 'id'> & { id?: string }) | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const load = useCallback(async () => {
    const r = await loadSlotRates()
    setMissing(r.missing); setRates(r.rates); if (r.error) setMsg(r.error)
  }, [])
  useEffect(() => { void load() }, [load])

  const save = async () => {
    if (!form) return
    if (!form.slotPartner.trim()) { setMsg('Type the slot partner.'); return }
    const err = await saveSlotRate(form)
    setMsg(err ? `Could not save: ${err}` : 'Saved.')
    if (!err) { setForm(null); void load() }
  }

  const drop = async (r: KlSlotRate) => {
    const why = hidingOn() ? await askWhy(`the ${r.slotPartner} rate`) : window.confirm(`Delete the ${r.slotPartner} rate? Bookings keep the slot cost already saved.`) ? '' : null
    if (why === null) return
    const e = await deleteSlotRate(r.id, why)
    setMsg(e ? `Could not remove: ${e}` : hidingOn() ? 'Removed. Bookings keep the slot cost already saved.' : 'Deleted.'); void load()
  }
  return (
    <Card>
      <CardHeader tag={<AdminOnlyTag />} title={<span className="flex items-center gap-2"><Ship size={16} className="text-accent" />Slot rates</span>}
        action={!missing && !form ? <Button size="sm" variant="secondary" onClick={() => setForm({ ...blank })}>Add rate</Button> : undefined} />
      <div className="px-5 pb-5">
        <p className="mb-3 text-fs-body text-text-2">What each carrier charges Kinetic per box for a slot. Each NVOCC booking picks its slot rate from here, and an Admin can change it on the booking. Leave POL, POD or box type blank to mean any.</p>
        {missing ? <p className="text-fs-body text-text-muted">Not switched on yet. Slot rates start working once the slot cost database update (2510) is run.</p> : rates === null ? <p className="text-fs-body text-text-muted">Loading…</p> : (
          <>
            {form && (
              <div className="mb-3 grid grid-cols-2 gap-2 rounded-btn border border-border p-3 sm:grid-cols-4">
                <TextInput aria-label="Slot partner" placeholder="Slot partner (carrier)" value={form.slotPartner} onChange={(e) => setForm({ ...form, slotPartner: e.target.value })} />
                <TextInput aria-label="POL" placeholder="POL (blank = any)" value={form.pol ?? ''} onChange={(e) => setForm({ ...form, pol: e.target.value.toUpperCase() })} />
                <TextInput aria-label="POD" placeholder="POD (blank = any)" value={form.pod ?? ''} onChange={(e) => setForm({ ...form, pod: e.target.value.toUpperCase() })} />
                <TextInput aria-label="Box type" placeholder="Box type, e.g. 20GP" value={form.boxType ?? ''} onChange={(e) => setForm({ ...form, boxType: e.target.value.toUpperCase() })} />
                <TextInput aria-label="Rate per box" type="number" min={0} placeholder="Rate per box" value={form.rate || ''} onChange={(e) => setForm({ ...form, rate: Math.max(0, +e.target.value || 0) })} />
                <Select aria-label="Currency" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}><option>USD</option><option>INR</option></Select>
                <TextInput aria-label="Valid from" type="date" value={form.validFrom ?? ''} onChange={(e) => setForm({ ...form, validFrom: e.target.value })} />
                <TextInput aria-label="Valid to" type="date" value={form.validTo ?? ''} onChange={(e) => setForm({ ...form, validTo: e.target.value })} />
                <TextInput className="col-span-2" aria-label="Note" placeholder="Note" value={form.note ?? ''} onChange={(e) => setForm({ ...form, note: e.target.value })} />
                <label className="flex items-center gap-2 text-fs-body text-text"><input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />In use</label>
                <div className="flex gap-2"><Button size="sm" onClick={() => void save()}>Save</Button><Button size="sm" variant="secondary" onClick={() => setForm(null)}>Cancel</Button></div>
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-fs-body">
                <thead><tr className="text-left text-fs-caption text-text-muted"><th className="py-1 pr-3 font-medium">Slot partner</th><th className="py-1 pr-3 font-medium">Lane</th><th className="py-1 pr-3 font-medium">Box type</th><th className="py-1 pr-3 text-right font-medium">Rate per box</th><th className="py-1 pr-3 font-medium">Valid</th><th className="py-1"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {rates.map((r) => (
                    <tr key={r.id} className={`border-t border-border ${r.active ? '' : 'opacity-50'}`}>
                      <td className="py-1.5 pr-3 text-text">{r.slotPartner}</td>
                      <td className="py-1.5 pr-3 text-text-2">{r.pol || 'Any'} to {r.pod || 'Any'}</td>
                      <td className="py-1.5 pr-3 text-text-2">{r.boxType || 'Any'}</td>
                      <td className="py-1.5 pr-3 text-right font-mono text-text">{amount(r.rate, r.currency)}</td>
                      <td className="py-1.5 pr-3 text-text-2">{r.validFrom || r.validTo ? `${r.validFrom || '…'} to ${r.validTo || '…'}` : 'Always'}</td>
                      <td className="py-1.5 text-right">
                        <button type="button" className="mr-3 text-fs-caption text-accent" onClick={() => setForm({ ...r })}>Edit</button>
                        <button type="button" className="text-fs-caption text-text-muted hover:text-chip-hold-fg" onClick={() => void drop(r)}>{hidingOn() ? 'Remove' : 'Delete'}</button>
                      </td>
                    </tr>
                  ))}
                  {!rates.length && <tr><td colSpan={6} className="py-4 text-center text-text-muted">No slot rates yet.</td></tr>}
                </tbody>
              </table>
            </div>
            <RemovedFold kinds={['slot_rate']} parent={null} version={rates} onBack={() => void load()} />
          </>
        )}
        {msg && <p className="mt-2 text-fs-caption text-text-muted" role="status">{msg}</p>}
      </div>
    </Card>
  )
}
