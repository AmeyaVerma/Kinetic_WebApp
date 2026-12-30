import { useBackState } from '../../lib/backState'
import { useCallback, useEffect, useState } from 'react'
import { Card } from '../ui/Card'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { supabase } from '../../lib/supabaseClient'
import { OUTBOX_TONE as TONE } from '../../lib/statusTone'
import { fmtDateTime } from '../../lib/dates'
import { useIsAdmin } from '../finance/shared'
import { useRksLook } from '../../lib/company'

interface OutboxRow {
  id: string
  event_type: string
  channel: string
  recipient: string | null
  subject: string
  body: string
  status: 'Queued' | 'Sending' | 'Sent' | 'Failed' | 'Skipped' | 'Expired'
  attempts: number
  last_error: string | null
  created_at: string
  sent_at: string | null
}

/**
 * The notification outbox, read-only.
 *
 * Events that should reach a person are written as rows by the database at
 * the moment they happen. No email or WhatsApp provider is connected, so
 * nothing here has been SENT: a row says Queued until a sender exists, and
 * this screen says so instead of implying delivery. A row with no recipient
 * address reads Skipped.
 */
export function OutboxTab() {
  const [rows, setRows] = useState<OutboxRow[]>([])
  const [loading, setLoading] = useState(true)
  const [showOld, setShowOld] = useBackState('outbox-tab.showOld', false)
  const [msg, setMsg] = useState('')
  const isAdmin = useIsAdmin()
  const rks = useRksLook()

  const load = useCallback(async () => {
    setLoading(true)
    const { data } = await supabase
      .from('notification_outbox')
      .select('id, event_type, channel, recipient, subject, body, status, attempts, last_error, created_at, sent_at')
      .order('created_at', { ascending: false })
      .limit(200)
    setRows((data as OutboxRow[]) ?? [])
    setLoading(false)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const queued = rows.filter((r) => r.status === 'Queued').length
  const expired = rows.filter((r) => r.status === 'Expired').length
  // 144: expired rows are kept for the record but hidden unless asked for
  const shown = showOld ? rows : rows.filter((r) => r.status !== 'Expired')
  const expireNow = async () => {
    setMsg('')
    const { data, error } = await supabase.rpc('expire_outbox_queue')
    if (error) { setMsg(/function|does not exist|schema cache/i.test(error.message) ? 'This cannot be done yet: a database update is still to be run. Ask Siddharth or Ameya.' : error.message); return }
    setMsg(`${Number(data ?? 0)} old message${Number(data) === 1 ? '' : 's'} expired.`)
    void load()
  }

  return (
    <Card className="space-y-3 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-[15px] font-semibold">Notification outbox</h3>
          <p className="mt-1 max-w-2xl text-xs text-muted">
            Messages the system has decided to send. No email or WhatsApp provider is connected yet, so
            nothing has actually been delivered: {queued} waiting.{rks ? ' A message that waits too long expires instead of going out late (sign-in codes after 10 minutes, anything else after 7 days), so switching a sender on never sends old news.' : ' They will go out once a sender is added.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {expired > 0 && <label className="flex items-center gap-1.5 text-xs text-text-2"><input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} />Show expired ({expired})</label>}
          {rks && isAdmin && <Button size="sm" variant="secondary" onClick={() => void expireNow()}>Expire old messages</Button>}
          <Button size="sm" variant="secondary" onClick={() => void load()}>
            Refresh
          </Button>
        </div>
      </div>
      {msg && <p className="text-xs text-muted">{msg}</p>}

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
              <th className="px-3 py-2 font-medium">When</th>
              <th className="px-3 py-2 font-medium">Event</th>
              <th className="px-3 py-2 font-medium">To</th>
              <th className="px-3 py-2 font-medium">Message</th>
              <th className="px-3 py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} className="border-b border-line align-top last:border-0">
                <td className="whitespace-nowrap px-3 py-2.5 text-xs text-muted">
                  {rks ? fmtDateTime(r.created_at) : new Date(r.created_at).toLocaleString('en-IN')}
                </td>
                <td className="px-3 py-2.5 font-mono text-[11px]">{r.event_type}</td>
                <td className="px-3 py-2.5 text-xs">{r.recipient ?? <span className="text-muted">no address</span>}</td>
                <td className="px-3 py-2.5 text-xs">
                  <p className="font-medium">{r.subject}</p>
                  {/* a sign-in code is never shown on screen, even to an Admin */}
                  <p className="text-muted">{rks && r.event_type === 'otp' ? 'Sign-in code (hidden)' : r.body}</p>
                  {r.last_error && <p className="text-danger">{r.last_error}</p>}
                </td>
                <td className="px-3 py-2.5">
                  <Badge tone={TONE[r.status]} label={r.status} />
                </td>
              </tr>
            ))}
            {!loading && shown.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-8 text-center text-sm text-muted">
                  Nothing has been queued yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
