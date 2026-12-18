import { useCallback, useEffect, useState } from 'react'
import { Plug } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { Card, CardHeader } from '../ui/Card'
import { Button } from '../ui/Button'
import { fmtDateTime } from '../../lib/dates'
import { zohoFunctionError } from '../../lib/zohoErrors'
import { useCompanyKind } from '../../lib/company'
import { KlZohoItemLinkCheck } from '../kinetic/KlZohoItemLinkCheck'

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
interface Result {
  connected?: boolean
  organisation?: string
  data_centre?: string
  message?: string
  taxes?: number
  currencies?: number
  itemsMatched?: number
  itemsTotal?: number
  contactsMatched?: number
  contactsUnmatched?: number
  choose?: { id: string; name: string }[]
}

/**
 * Settings > Zoho (Admin, one card per company). Connecting is ONE step: paste the Client ID, the Client secret and the
 * Zoho grant code (valid for about 10 minutes) and press Connect. The Zoho function exchanges the code at once, keeps the
 * credentials in Supabase Vault (server side only: they are never sent back to this page or logged), then loads taxes,
 * currencies, items and contacts and reports the result. These values are typed only here, never in chat or the repo.
 */
export function ZohoConnectionSection() {
  // Part 8 (18 Dec), Kinetic only: the status shows once (Test connection saves "Not connected." as the last error, which repeated the
  // badge), the connect step says what Accounts does in Zoho for Kinetic's own organisation, and the item link check shows once connected.
  const kinetic = useCompanyKind() === 'kinetic'
  const [company, setCompany] = useState('')
  const [conn, setConn] = useState<Conn | null>(null)
  const [mappings, setMappings] = useState(0)
  const [clientId, setClientId] = useState('')
  const [secret, setSecret] = useState('')
  const [code, setCode] = useState('')
  const [dc, setDc] = useState('in')
  const [orgId, setOrgId] = useState('')
  const [replacing, setReplacing] = useState(false)
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const [result, setResult] = useState<Result | null>(null)

  const load = useCallback(async () => {
    const [{ data: cs }, { data: c }, { count }] = await Promise.all([
      supabase.from('company_settings').select('legal_name').maybeSingle(),
      supabase.from('zoho_connections').select('connected, data_centre, org_name, last_check_at, last_error, last_status_read_at, items_matched, items_unmatched').maybeSingle(),
      supabase.from('zoho_mappings').select('*', { count: 'exact', head: true }),
    ])
    setCompany(/^rks/i.test(String(cs?.legal_name ?? '')) ? 'RKS' : 'Kinetic')
    setConn((c as Conn | null) ?? null)
    setMappings(count ?? 0)
  }, [])
  useEffect(() => { void load() }, [load])

  const call = async (action: string, body: Record<string, unknown> = {}) => {
    setBusy(action)
    setMsg('')
    setResult(null)
    const { data, error } = await supabase.functions.invoke('zoho-invoice', { body: { action, ...body } })
    setBusy('')
    if (error) {
      setMsg(await zohoFunctionError(error))
    } else {
      const r = data as Result
      setResult(r)
      setMsg(r.message ?? 'Done.')
      if (action === 'connect' && r.connected) { setReplacing(false); setClientId(''); setSecret(''); setCode('') } // the typed secrets are not kept
      if (r.choose) setOrgId(r.choose[0]?.id ?? '')
    }
    await load()
  }

  const connect = () => void call('connect', { client_id: clientId, client_secret: secret, grant_code: code, dc, org_id: orgId })
  const cls = 'w-full rounded-input border border-line bg-surface px-3 py-2 text-sm text-heading focus:border-primary focus:outline-none'
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><Plug size={16} className="text-primary" /> Zoho{company ? ` for ${company}` : ''}</span>} />
      <div className="space-y-4 px-5 pb-5 text-sm">
        <p className="flex flex-wrap items-center gap-2">
          <span className={`rounded-badge px-2.5 py-0.5 text-xs font-semibold ${conn?.connected ? 'bg-oks text-ok' : 'bg-[#F3F4F6] text-[#6B7280]'}`}>{conn?.connected ? 'Connected' : 'Not connected'}</span>
          {conn?.org_name && <span className="text-xs text-muted">Organisation: {conn.org_name}</span>}
          {conn?.data_centre && <span className="text-xs text-muted">Data centre: zoho.{conn.data_centre}</span>}
          <span className="text-xs text-muted">Last check: {conn?.last_check_at ? fmtDateTime(conn.last_check_at) : 'never'}</span>
        </p>
        {conn?.connected && (
          <p className="text-xs text-muted">
            Tax and currency matches: {mappings}. Items: {conn.items_matched ?? 0} matched, {conn.items_unmatched ?? 0} not matched (see Master data &gt; Invoicing and filter by Not matched in Zoho).
            Invoice statuses last read from Zoho: {conn.last_status_read_at ? fmtDateTime(conn.last_status_read_at) : 'never'}.
          </p>
        )}
        {conn?.connected && (
          <p className="text-xs text-muted">
            {/* Zoho data: Zoho is read, not copied whole. This says where each part shows. */}
            What shows from Zoho: tax, currency and item matches (above); contact links waiting for approval (below); open Zoho invoices in Reports &gt; Collections (Zoho)
            and the Zoho check on Home, both filled by Check now on Home or the nightly run; bank lines in Invoicing. Old invoices made only in Zoho are not copied into ShippingDesk.
          </p>
        )}
        {conn?.last_error && !conn.connected && !(kinetic && /^not connected\.?$/i.test(conn.last_error.trim())) && <p className="text-xs text-red-600">{conn.last_error}</p>}

        {conn?.connected && (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-xs text-muted" data-testid="zoho-saved">
            <span>Client ID: <b className="font-mono text-heading">●●●●●●●● saved</b></span>
            <span>Client secret: <b className="font-mono text-heading">●●●●●●●● saved</b></span>
            <button className="text-link hover:underline" onClick={() => setReplacing((v) => !v)}>{replacing ? 'Cancel' : 'Replace credentials'}</button>
            <span>Kept safely and never shown again, not even to an Admin.</span>
          </div>
        )}

        {(!conn?.connected || replacing) && (
          <div className="space-y-3 rounded-btn border border-line p-4">
            {kinetic && !conn?.connected && (
              <div className="space-y-1 rounded-btn bg-surface-2 px-3 py-2 text-xs text-muted" data-testid="kl-zoho-steps">
                <p className="font-semibold text-heading">Connect Kinetic Line's own Zoho Books (RKS's connection stays separate)</p>
                <p>1. Accounts signs in to Zoho with the login that opens Kinetic Line's books, then opens the Zoho API Console (api-console.zoho.in for India).</p>
                <p>2. Self Client, then Generate Code: scope <span className="font-mono text-heading">ZohoBooks.fullaccess.all</span>, time 10 minutes. Copy the code, the Client ID and the Client secret.</p>
                <p>3. An Admin of Kinetic, signed in here, pastes the three below and presses Connect within the 10 minutes. If Zoho lists more than one organisation, pick Kinetic Line's.</p>
                <p>Nothing is sent to Zoho by connecting. Taxes, currencies, items and contacts are then read from Kinetic's Zoho.</p>
              </div>
            )}
            <p className="text-xs text-muted">
              In the Zoho API Console, open <b>Self Client</b> and press <b>Generate Code</b>. Copy the Client ID, Client secret and the code into the boxes below and press Connect <b>within 10 minutes</b>, before the code stops working.
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs text-muted">Client ID<input value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off" className={`${cls} mt-1 font-mono`} /></label>
              <label className="block text-xs text-muted">Client secret<input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="new-password" className={`${cls} mt-1 font-mono`} /></label>
              <label className="block text-xs text-muted">Code from Generate Code (works for about 10 minutes)<input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" className={`${cls} mt-1 font-mono`} /></label>
              <label className="block text-xs text-muted">Data centre
                <select value={dc} onChange={(e) => setDc(e.target.value)} className={`${cls} mt-1`}>
                  <option value="in">India (zoho.in)</option>
                  <option value="com">Global (zoho.com)</option>
                  <option value="both">Try both</option>
                </select>
              </label>
            </div>
            {result?.choose && (
              <label className="block text-xs text-muted">Zoho organisation
                <select value={orgId} onChange={(e) => setOrgId(e.target.value)} className={`${cls} mt-1`}>{result.choose.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
              </label>
            )}
            <Button size="sm" disabled={!!busy || !clientId.trim() || !secret.trim() || !code.trim()} className="disabled:opacity-50" onClick={connect}>{busy === 'connect' ? 'Connecting…' : 'Connect'}</Button>
          </div>
        )}

        {conn?.connected && (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={!!busy} onClick={() => void call('test')}>{busy === 'test' ? 'Testing…' : 'Test connection'}</Button>
            <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => void call('sync')}>{busy === 'sync' ? 'Reloading…' : 'Reload from Zoho'}</Button>
            <Button size="sm" variant="ghost" className="text-accent-coral" disabled={!!busy} onClick={() => { if (window.confirm(`Disconnect Zoho for ${company || 'this company'}? The saved Client ID and secret are deleted, and you will need a new code to connect again.`)) void call('disconnect') }}>Disconnect</Button>
          </div>
        )}
        {!conn?.connected && <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void call('test')}>Test connection</Button>}
        {kinetic && <KlZohoItemLinkCheck connected={!!conn?.connected} />}

        {msg && (
          <div className={`rounded-btn px-3 py-2 text-xs ${result?.connected ? 'bg-oks text-ok' : 'bg-surface-2 text-muted'}`}>
            {result?.connected && <p className="font-semibold">Connected · {result.organisation}{result.itemsTotal !== undefined ? ` · items matched ${result.itemsMatched}/${result.itemsTotal}` : ''}{result.contactsMatched !== undefined ? ` · contacts read ${result.contactsMatched}` : ''}{result.taxes !== undefined ? ` · tax mappings ${result.taxes}` : ''}</p>}
            <p>{msg}</p>
          </div>
        )}
      </div>
    </Card>
  )
}
