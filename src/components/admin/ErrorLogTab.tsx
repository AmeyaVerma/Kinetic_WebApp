import { useEffect, useState } from 'react'
import { Card } from '../ui/Card'
import { supabase } from '../../lib/supabaseClient'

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

/** Browser errors and failed requests captured by src/lib/errorTracking.ts. Admin only (RLS). */
export function ErrorLogTab() {
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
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
    <Card className="space-y-3 p-5">
      <h3 className="text-[15px] font-semibold">Errors</h3>
      <p className="max-w-2xl text-xs text-muted">
        Unhandled browser errors and failed server requests, newest first. Each is recorded once per page load.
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
                <td className="whitespace-nowrap px-3 py-2 text-xs">{r.kind.replace('_', ' ')}</td>
                <td className="px-3 py-2 font-mono text-xs">{r.url ?? '—'}</td>
                <td className="max-w-md px-3 py-2 text-xs" title={r.detail ?? ''}>{r.message}</td>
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
  )
}
