import { useEffect, useState } from 'react'
import { Card } from '../ui/Card'
import { Loading } from '../ui/Loading'
import { supabase } from '../../lib/supabaseClient'

interface Row { id: string; user_name: string | null; kind: string; what: string; row_count: number | null; device: string | null; created_at: string }

/** Sweep 18 Dec: the saved browser string reads as "Chrome on Windows"; the full string stays on hover. */
function plainDevice(ua: string | null): string {
  if (!ua) return '—'
  const browser = /Edg\//.test(ua) ? 'Edge' : /HeadlessChrome/.test(ua) ? 'Automated test browser' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'A browser'
  const os = /iPhone|iPad/.test(ua) ? 'iPhone or iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : null
  return os ? `${browser} on ${os}` : browser
}

/** Every Excel, CSV and PDF export: who, what, when, on which device. Admin only (RLS); nobody can edit or delete a row. */
export function ExportLogTab() {
  const [rows, setRows] = useState<Row[] | null>(null)
  useEffect(() => {
    void Promise.resolve(supabase.from('export_log').select('id, user_name, kind, what, row_count, device, created_at').order('created_at', { ascending: false }).limit(200)).then(({ data }) => setRows((data as Row[]) ?? []))
  }, [])
  return (
    <Card className="space-y-3 p-5">
      <h3 className="text-[15px] font-semibold">Exports</h3>
      <p className="max-w-2xl text-xs text-muted">Every Excel, CSV and PDF that was downloaded or opened, newest first. Rows cannot be changed or deleted.</p>
      {!rows ? <Loading rows={3} what="the export log" /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
              <th className="px-3 py-2 font-medium">When</th><th className="px-3 py-2 font-medium">Who</th><th className="px-3 py-2 font-medium">Type</th><th className="px-3 py-2 font-medium">What</th><th className="px-3 py-2 font-medium">Rows</th><th className="px-3 py-2 font-medium">Device</th>
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-line align-top last:border-0">
                  <td className="whitespace-nowrap px-3 py-2 text-xs">{new Date(r.created_at).toLocaleString('en-GB')}</td>
                  <td className="px-3 py-2 text-xs">{r.user_name ?? '—'}</td>
                  <td className="px-3 py-2 text-xs uppercase">{r.kind}</td>
                  <td className="max-w-xs px-3 py-2 text-xs">{r.what}</td>
                  <td className="px-3 py-2 font-mono text-xs">{r.row_count ?? '—'}</td>
                  <td className="max-w-[14rem] truncate px-3 py-2 text-xs text-muted" title={r.device ?? ''}>{plainDevice(r.device)}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={6} className="px-3 py-8 text-center text-xs text-muted">No exports yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
