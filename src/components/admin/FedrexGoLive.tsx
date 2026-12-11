import { useState } from 'react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'

/* Spec page 43 (Fedrex People): two go-live cards. 1) switch off the test logins (the @fedrex-test.example ones), 2) the people still to invite.
   Nothing happens until an Admin presses a button; an invite sends the invite email through the existing invite-member function. */

export const TO_INVITE = ['Akshay Mokal', 'Capt. Khurana', 'Prafful Thakur', 'Sandesh Dapolkar']
const isTest = (email: string) => /@fedrex-test\.example$/i.test(email)

export function FedrexGoLive({ onChanged }: { onChanged?: () => void }) {
  const users = useAuthStore((s) => s.users)
  const [msg, setMsg] = useState<string | null>(null)
  const [emails, setEmails] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const tests = users.filter((u) => isTest(u.email) && u.status !== 'Suspended')
  const invitedAlready = (n: string) => users.some((u) => u.name.toLowerCase().includes(n.split(' ').pop()!.toLowerCase()))
  const todo = TO_INVITE.filter((n) => !invitedAlready(n))

  const switchOff = async () => {
    setBusy(true)
    const { error } = await supabase.from('profiles').update({ status: 'Suspended' }).in('id', tests.map((u) => u.id))
    setMsg(error ? error.message : `${tests.length} test login${tests.length === 1 ? '' : 's'} switched off.`)
    setBusy(false); onChanged?.()
  }
  const invite = async (name: string) => {
    const email = (emails[name] ?? '').trim()
    if (!email) { setMsg(`Type ${name}'s email first.`); return }
    setBusy(true)
    const { error } = await supabase.functions.invoke('invite-member', { body: { name, email, role: 'staff', redirectTo: window.location.origin } })
    setMsg(error ? 'The invite was not sent (the invite function may not be switched on yet).' : `Invite sent to ${name}.`)
    setBusy(false); onChanged?.()
  }

  if (!tests.length && !todo.length) return null
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {tests.length > 0 && (
        <Card className="space-y-2 border-warning/40 p-4">
          <p className="text-sm font-semibold text-heading">Before go-live: switch off {tests.length} test login{tests.length === 1 ? '' : 's'}</p>
          <p className="text-xs text-muted">{tests.map((u) => u.email).join(', ')}</p>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void switchOff()}>Switch off the test logins</Button>
        </Card>
      )}
      {todo.length > 0 && (
        <Card className="space-y-2 p-4">
          <p className="text-sm font-semibold text-heading">To invite ({todo.length})</p>
          {todo.map((n) => (
            <div key={n} className="flex items-center gap-2">
              <span className="w-36 text-sm">{n}</span>
              <input value={emails[n] ?? ''} onChange={(e) => setEmails({ ...emails, [n]: e.target.value })} placeholder="email" className="min-w-0 flex-1 rounded border border-line px-2 py-1 text-xs" />
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => void invite(n)}>Invite</Button>
            </div>
          ))}
        </Card>
      )}
      {msg && <p className="text-xs text-muted md:col-span-2">{msg}</p>}
    </div>
  )
}
