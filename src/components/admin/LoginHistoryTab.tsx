import { useEffect, useState } from 'react'
import { Card } from '../ui/Card'
import { testBrowser } from '../../lib/historyWho'
import { supabase } from '../../lib/supabaseClient'

interface Row {
  id: string
  user_id: string | null
  signed_in_at: string
  ip: string | null
  event: string
  email_attempted: string | null
  user_agent: string | null
  profiles?: { name: string | null; email: string | null } | null
}

const EVENT_LABEL: Record<string, string> = {
  sign_in: 'Signed in',
  failed_attempt: 'Wrong password',
  locked_out: 'Locked out',
  sign_out_everywhere: 'Logged out everywhere',
  logout: 'Logged out',
  device_forgotten: 'Logged out and forgot this device',
  otp_sent: 'Sign-in code sent',
  otp_failed: 'Wrong sign-in code',
  otp_locked: 'Sign-in code locked',
  otp_verified: 'Sign-in code accepted',
}

/**
 * Who signed in, when, and from where. The address and browser are read by the
 * server from the request, not reported by the page. Admins see their whole
 * company's sign-ins; everyone else's rows are not readable.
 */
export function LoginHistoryTab() {
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    void (async () => {
      const { data } = await supabase
        .from('login_history')
        .select('id, user_id, signed_in_at, ip, event, email_attempted, user_agent, profiles:user_id(name, email)')
        .order('signed_in_at', { ascending: false })
        .limit(200)
      setRows((data as unknown as Row[]) ?? [])
      setLoading(false)
    })()
  }, [])

  return (
    <Card className="space-y-3 p-5">
      <h3 className="text-[15px] font-semibold">Login history</h3>
      <p className="max-w-2xl text-xs text-muted">
        Each sign-in is recorded once. The address and browser are read by the server. Sign-ins before this was switched on are
        not listed.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
              <th className="px-3 py-2 font-medium">When</th>
              <th className="px-3 py-2 font-medium">Who</th>
              <th className="px-3 py-2 font-medium">Event</th>
              <th className="px-3 py-2 font-medium">Address</th>
              <th className="px-3 py-2 font-medium">Browser</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-line last:border-0">
                <td className="whitespace-nowrap px-3 py-2 text-xs">{new Date(r.signed_in_at).toLocaleString('en-GB')}</td>
                <td className="px-3 py-2 text-xs">
                  {r.profiles?.name ?? (r.email_attempted ? 'Unknown account' : '—')} <span className="text-muted">{r.profiles?.email ?? r.email_attempted}</span>
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-xs">{EVENT_LABEL[r.event] ?? r.event}</td>
                <td className="px-3 py-2 font-mono text-xs">{r.ip ?? '—'}</td>
                <td className="max-w-xs truncate px-3 py-2 text-[11px] text-muted" title={r.user_agent ?? ''}>
                  {testBrowser(r.user_agent) && <b className="font-semibold text-text">Test run · </b>}{r.user_agent ?? '—'}
                </td>
              </tr>
            ))}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-8 text-center text-sm text-muted">
                  No sign-ins recorded yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
