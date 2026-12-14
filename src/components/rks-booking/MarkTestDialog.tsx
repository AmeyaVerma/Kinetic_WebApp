import { useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useDataStore } from '../../store/useDataStore'
import type { FfShipment } from '../../lib/types'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { Field, TextInput } from '../ui/Field'

/**
 * Bug list 13 Dec #4: an Admin marks a booking made for testing as TEST data. A booking is never deleted (0229), so it is
 * flagged instead: Reports, Customers and the Bin test-data check leave it out or count it, and the go-live "Clear test data"
 * removes it. Needs SQL 0943 (mark_booking_test); before that the dialog says so and changes nothing.
 */
export function MarkTestDialog({ shipment: f, open, onClose }: { shipment: FfShipment; open: boolean; onClose: () => void }) {
  const [reason, setReason] = useState('')
  const [partyToo, setPartyToo] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const marking = !f.isTest
  const run = async () => {
    if (!f.dbId || !reason.trim()) return
    setBusy(true); setMsg('')
    const { error } = await supabase.rpc('mark_booking_test', { p_id: f.dbId, p_test: marking, p_reason: reason.trim(), p_party_too: marking && partyToo })
    setBusy(false)
    if (error) {
      setMsg(/mark_booking_test|function|schema cache/i.test(error.message) ? 'This needs database file 0943 first. Nothing was changed.' : error.message)
      return
    }
    void useDataStore.getState().fetchFfShipments()
    setReason('')
    onClose()
  }
  return (
    <Modal open={open} onClose={onClose} title={marking ? 'Mark as test booking' : 'Remove the test mark'}
      subtitle={marking ? 'Reports and customer counts leave it out, and the go-live Clear test data removes it. Nothing is deleted now.' : 'The booking counts as a real booking again.'}
      footer={<>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button disabled={busy || !reason.trim()} onClick={() => void run()}>{busy ? 'Saving…' : marking ? 'Mark as test' : 'Remove test mark'}</Button>
      </>}>
      <div className="space-y-3">
        <Field label="Reason" required><TextInput value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. made while testing the site" /></Field>
        {marking && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={partyToo} onChange={(e) => setPartyToo(e.target.checked)} />
            Also mark the booking party as test, if no real booking uses it
          </label>
        )}
        {msg && <p className="text-sm text-er" role="alert">{msg}</p>}
      </div>
    </Modal>
  )
}
