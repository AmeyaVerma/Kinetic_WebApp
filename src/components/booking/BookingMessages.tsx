import { useCallback, useEffect, useRef, useState } from 'react'
import { MessageSquare, Send, Lock } from 'lucide-react'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'

interface Message {
  id: string
  author_name: string | null
  from_portal: boolean
  internal: boolean
  body: string
  created_at: string
}

/**
 * The message thread on a booking.
 *
 * Staff and the portal account on the booking share one thread, so a question
 * stays with the shipment instead of going into email. Staff can also leave an
 * INTERNAL note: it is never returned to a portal account, because the database
 * policy filters it out, not because this component hides it.
 */
export function BookingMessages({
  bookingDbId,
  staff,
}: {
  bookingDbId: string | undefined
  staff: boolean
}) {
  const userId = useAuthStore((s) => s.session?.user.id)
  const [rows, setRows] = useState<Message[]>([])
  const [text, setText] = useState('')
  const [internal, setInternal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const endRef = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    if (!bookingDbId) return
    const { data } = await supabase
      .from('booking_messages')
      .select('id, author_name, from_portal, internal, body, created_at')
      .eq('booking_id', bookingDbId)
      .order('created_at', { ascending: true })
    setRows((data as Message[]) ?? [])
  }, [bookingDbId])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    // the newest message, inside the box of messages only: the page itself stays where it is (it used to open a booking half way down)
    const list = endRef.current?.parentElement
    if (list) list.scrollTop = list.scrollHeight
  }, [rows.length])

  const send = async () => {
    if (!bookingDbId || !userId || !text.trim()) return
    setError(null)
    setBusy(true)
    const { error: err } = await supabase.from('booking_messages').insert({
      booking_id: bookingDbId,
      author_user: userId,
      body: text.trim(),
      from_portal: !staff,
      internal: staff && internal,
    })
    setBusy(false)
    if (err) {
      setError(err.message)
      return
    }
    setText('')
    setInternal(false)
    await load()
  }

  if (!bookingDbId) return null

  return (
    <div className="space-y-3">
      <h3 className="flex items-center gap-2 text-[15px] font-semibold">
        <MessageSquare size={16} className="text-primary" /> Messages
      </h3>

      <div className="max-h-72 space-y-2 overflow-y-auto rounded-btn border border-line p-3">
        {rows.length === 0 && <p className="text-xs text-muted">No messages yet.</p>}
        {rows.map((m) => (
          <div
            key={m.id}
            className={`rounded-btn px-3 py-2 text-sm ${
              m.internal ? 'border border-amber-300 bg-amber-50 dark:bg-amber-950/20' : m.from_portal ? 'bg-surface-2' : 'bg-primary/5'
            }`}
          >
            <p className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
              <span className="font-medium text-heading">{m.author_name ?? 'User'}</span>
              {m.internal && <Badge tone="attention" label="Internal note" />}
              <span className="font-mono">{new Date(m.created_at).toLocaleString('en-GB')}</span>
            </p>
            <p className="mt-0.5 whitespace-pre-wrap">{m.body}</p>
          </div>
        ))}
        <div ref={endRef} />
      </div>

      <textarea
        className="w-full rounded-input border border-line bg-surface px-3 py-2 text-sm"
        rows={2}
        placeholder={staff ? 'Write a message to the customer or agent, or an internal note' : 'Write to Kinetic about this shipment'}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" disabled={busy || !text.trim()} onClick={() => void send()}>
          <Send size={13} /> {busy ? 'Sending…' : internal ? 'Save note' : 'Send'}
        </Button>
        {staff && (
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted">
            <input type="checkbox" className="accent-primary" checked={internal} onChange={(e) => setInternal(e.target.checked)} />
            <Lock size={11} /> Internal note, not shown to the customer or agent
          </label>
        )}
        {error && <span className="text-sm text-red-600">{error}</span>}
      </div>
    </div>
  )
}
