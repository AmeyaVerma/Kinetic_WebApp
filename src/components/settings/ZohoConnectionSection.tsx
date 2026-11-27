import { useCallback, useEffect, useState } from 'react'
import { Plug } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { Card, CardHeader } from '../ui/Card'
import { Button } from '../ui/Button'
import { fmtDateTime } from '../../lib/dates'

interface Conn {
  connected: boolean
  data_centre: string | null
  org_name: string | null
  last_check_at: string | null
  last_error: string | null
  last_status_read_at: string | null
  items_matched: number | null
  items_unmatched: number | null
}

/** The suffix of the Supabase secret names for this company (ZOHO_RKS_..., ZOHO_KINETIC_...). */
export const zohoKey = (legalName: string) => (/^rks/i.test(legalName.trim()) ? 'RKS' : 'KINETIC')

/**
 * Settings > Zoho connection (Admin, per company). It shows whether the connection works; it never shows or asks for a
 * secret. The secrets are set by the user in Supabase (docs/ZOHO_CONNECT.md lists the exact names). "Test connection" and
 * "Sync" call the Zoho edge function, which is deployed on connect day.
 */
export function ZohoConnectionSection() {
  const [key, setKey] = useState('KINETIC')
  const [conn, setConn] = useState<Conn | null>(null)
  const [mappings, setMappings] = useState(0)
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    const [{ data: cs }, { data: c }, { count }] = await Promise.all([
      supabase.from('company_settings').select('legal_name').maybeSingle(),
      supabase.from('zoho_connections').select('connected, data_centre, org_name, last_check_at, last_error, last_status_read_at, items_matched, items_unmatched').maybeSingle(),
      supabase.from('zoho_mappings').select('*', { count: 'exact', head: true }),
    ])
    if (cs?.legal_name) setKey(zohoKey(String(cs.legal_name)))
    setConn((c as Conn | null) ?? null)
    setMappings(count ?? 0)
  }, [])
  useEffect(() => { void load() }, [load])

  const call = async (action: 'test' | 'sync') => {
    setBusy(action)
    setMsg('')
    const { data, error } = await supabase.functions.invoke('zoho-invoice', { body: { action } })
    setBusy('')
    if (error) {
      let text = error.message
      try { const b = await (error as unknown as { context?: Response }).context?.json(); if (b?.error) text = b.error } catch { /* keep */ }
      setMsg(/not found|failed to send|404/i.test(text) ? 'The Zoho function is not deployed yet. Follow docs/ZOHO_CONNECT.md on connect day.' : text)
    } else setMsg((data as { message?: string })?.message ?? 'Done.')
    await load()
  }

  const names = ['CLIENT_ID', 'CLIENT_SECRET', 'REFRESH_TOKEN', 'ORG_ID', 'DC'].map((n) => `ZOHO_${key}_${n}`)
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><Plug size={16} className="text-primary" /> Zoho connection ({key === 'RKS' ? 'RKS' : 'Kinetic'})</span>} />
      <div className="space-y-3 px-5 pb-5 text-sm">
        <p className="flex flex-wrap items-center gap-2">
          <span className={`rounded-badge px-2.5 py-0.5 text-xs font-semibold ${conn?.connected ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#F3F4F6] text-[#6B7280]'}`}>{conn?.connected ? 'Connected' : 'Not connected'}</span>
          {conn?.data_centre && <span className="text-xs text-muted">Data centre: {conn.data_centre}</span>}
          {conn?.org_name && <span className="text-xs text-muted">Organisation: {conn.org_name}</span>}
          <span className="text-xs text-muted">Last check: {conn?.last_check_at ? fmtDateTime(conn.last_check_at) : 'never'}</span>
        </p>
        {conn?.last_error && <p className="text-xs text-red-600">{conn.last_error}</p>}
        {conn?.connected && <p className="text-xs text-muted">Tax and currency ids mapped: {mappings}. Items matched by name: {conn.items_matched ?? 0}, not matched: {conn.items_unmatched ?? 0} (see the unmatched filter in Master Data &gt; Invoicing). Last status read: {conn.last_status_read_at ? fmtDateTime(conn.last_status_read_at) : 'never'}.</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={!!busy} onClick={() => void call('test')}>{busy === 'test' ? 'Testing…' : 'Test connection'}</Button>
          <Button size="sm" variant="secondary" disabled={!!busy || !conn?.connected} className="disabled:opacity-50" onClick={() => void call('sync')}>{busy === 'sync' ? 'Syncing…' : 'Sync taxes, currencies and items'}</Button>
        </div>
        {msg && <p className="text-xs text-muted">{msg}</p>}
        <div className="rounded-btn border border-line bg-surface-2/50 p-3 text-xs text-muted">
          <p className="font-semibold text-heading">Secrets to set in Supabase (you set them; nobody pastes them here or in chat)</p>
          <p className="mt-1 font-mono">{names.join('  ·  ')}</p>
          <p className="mt-1">Step by step: docs/ZOHO_CONNECT.md.</p>
        </div>
      </div>
    </Card>
  )
}
