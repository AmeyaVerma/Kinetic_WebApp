import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card } from '../ui/Card'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'

interface Row {
  id: string
  kind: string
  message: string
  detail: string | null
  url: string | null
  status: number | null
  created_at: string
  profiles?: { name: string | null } | null
}

/** SQL 3412: the same refusal three times or more in 14 days. */
interface Repeat { message: string; times: number; people: string; last_at: string; page: string | null }

const KIND: Record<string, string> = { error: 'Screen error', unhandled_rejection: 'Screen error', request_failed: 'Request failed', refused: 'Refused by a rule' }

/** Browser errors and failed requests captured by src/lib/errorTracking.ts. Admin only (RLS). */
export function ErrorLogTab() {
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)
  const [repeats, setRepeats] = useState<Repeat[]>([])

  useEffect(() => {
    // before SQL 3412 is on the database there is no such list
    void Promise.resolve(supabase.rpc('repeated_refusals', { p_days: 14 })).then(({ data }) => setRepeats((data as Repeat[] | null) ?? []), () => undefined)
    void (async () => {
      // No embedded join: user_id has no relationship to profiles in the schema cache, so asking for one is a 400.
      // The names are read in a second, plain request instead.
      const { data } = await supabase
        .from('client_errors')
        .select('id, kind, message, detail, url, status, created_at, user_id')
        .order('created_at', { ascending: false })
        .limit(200)
      const list = (data as unknown as (Row & { user_id: string | null })[]) ?? []
      const ids = Array.from(new Set(list.map((r) => r.user_id).filter((x): x is string => !!x)))
      const names = new Map<string, string | null>()
      if (ids.length > 0) {
        const { data: ps } = await supabase.from('profiles').select('id, name').in('id', ids)
        for (const p of (ps as { id: string; name: string | null }[]) ?? []) names.set(p.id, p.name)
      }
      setRows(list.map((r) => ({ ...r, profiles: r.user_id ? { name: names.get(r.user_id) ?? null } : null })))
      setLoading(false)
    })()
  }, [])

  return (
    <div className="space-y-4">
    {repeats.length > 0 && (
      <Card className="p-5" data-testid="repeated-refusals">
        <h3 className="text-[15px] font-semibold">Refused three times or more</h3>
        <p className="mt-1 max-w-2xl text-xs text-muted">What the ERP kept answering in the last 14 days when someone tried a step. The person may need help, or the rule may need a look.</p>
        <ul className="mt-3 divide-y divide-line">
          {repeats.map((r) => (
            <li key={`${r.message}${r.last_at}`} className="flex items-start gap-3 py-2.5 text-sm">
              <b className="w-12 shrink-0 text-right font-semibold tabular-nums text-heading">{r.times} ×</b>
              <span className="min-w-0"><span className="block break-words text-body">{r.message}</span>
                <span className="block text-xs text-muted">{r.people} · last {fmtDateTime(r.last_at)}{r.page ? <> · <Link className="text-link hover:underline" to={r.page}>Open the page</Link></> : null}</span></span>
            </li>
          ))}
        </ul>
      </Card>
    )}
    <Card className="space-y-3 p-5">
      <h3 className="text-[15px] font-semibold">Errors</h3>
      <p className="max-w-2xl text-xs text-muted">
        Screens that failed, requests that failed and steps the ERP refused, newest first, with the reason the person saw.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
              <th className="px-3 py-2 font-medium">When</th>
              <th className="px-3 py-2 font-medium">Who</th>
              <th className="px-3 py-2 font-medium">Kind</th>
              <th className="px-3 py-2 font-medium">Page</th>
              <th className="px-3 py-2 font-medium">What</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-line align-top last:border-0">
                <td className="whitespace-nowrap px-3 py-2 text-xs">{new Date(r.created_at).toLocaleString('en-GB')}</td>
                <td className="px-3 py-2 text-xs">{r.profiles?.name ?? '—'}</td>
                <td className="whitespace-nowrap px-3 py-2 text-xs">{KIND[r.kind] ?? r.kind}</td>
                <td className="px-3 py-2 font-mono text-xs">{r.url ?? '—'}</td>
                <td className="min-w-[240px] max-w-md px-3 py-2 text-xs">
                  {r.detail && r.status !== null ? <><span className="block break-words text-body">{r.detail}</span><span className="block break-all text-[11px] text-muted">{r.message}</span></>
                    : <span className="break-words" title={r.detail ?? ''}>{r.message}</span>}
                </td>
              </tr>
            ))}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-8 text-center text-sm text-muted">No errors recorded.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>
    </div>
  )
}
