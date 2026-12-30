import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { PageHeader } from '../../components/ui/PageHeader'
import { Tabs } from '../../components/ui/Tabs'
import { Button } from '../../components/ui/Button'
import { toast } from '../../components/ui/Toast'
import { useAccess } from '../../lib/access'
import { useCfsTenant, useConfig, usePartners, useRows, type Partner } from '../../lib/cfs/core'
import { Card, Chip, ErrorLine, Input, Lab, Area, Note, NoAccess, Select } from '../../components/cfs/ui'
import { CfsZohoPanel } from './CfsZoho'
import { SERIES, seriesKey } from '../../lib/cfs/numbers'
import { gstinProblem } from '../../lib/gstin'
import { gstinNote, mailNote } from '../../lib/typedChecks'
import { Hint } from '../../components/ui/Hint'
import { CfsReadinessPanel } from './CfsF9'
import { useUrlParam } from '../../lib/useUrlState'
import { useInTab } from '../../components/ui/inTab'
import { useCurrentUser } from '../../store/useAuthStore'
import { StaffTermsTab } from '../../components/admin/StaffTermsTab'
import { DataRequests } from '../../components/admin/DataRequests'

/** Company paper numbers live ONLY here (cfs_config rows typed by an Admin): never in code, documents or test data (build plan rule 7). */
const COMPANY_FIELDS: { key: string; label: string; area?: boolean; secret?: boolean }[] = [
  { key: 'legal_name', label: 'Legal name' },
  { key: 'gst_address', label: 'GST address (Kalamboli)', area: true },
  { key: 'head_office', label: 'Head office (Saki Naka)', area: true },
  { key: 'phone', label: 'Phone on invoices' },
  { key: 'email_accounts', label: 'Accounts email' },
  { key: 'email_sales', label: 'Sales email' },
  { key: 'gstin', label: 'GSTIN' }, { key: 'pan', label: 'PAN' }, { key: 'tan', label: 'TAN' }, { key: 'udyam_no', label: 'Udyam number' },
  { key: 'bank_name', label: 'Bank' }, { key: 'bank_ifsc', label: 'IFSC' }, { key: 'bank_account', label: 'Account number (shown masked)', secret: true },
]
const SWITCHES: { key: string; label: string; help: string }[] = [
  { key: 'port_pendency_red_days', label: 'Port pendency turns red after (days)', help: 'Cargo in port and not yet CFS IN' },
  { key: 'free_days_alert_days', label: 'Free days ending alert (days before)', help: 'Home tile and daily list' },
  { key: 'long_outstanding_days', label: 'Long outstanding after (days)', help: 'Home tile and CFS pendency summary' },
  { key: 'pipeline_days_ahead', label: 'Arriving-this-week window (days)', help: 'Pipeline count' },
  { key: 'out_backdate_days', label: 'CFS OUT may be backdated by (days)', help: 'Staff; an Admin can go further with a reason' },
  { key: 'test_mail_to', label: 'Test mail address', help: 'While sending is off, a test send goes only here' },
]

const YES: Record<string, [string, string]> = { proforma_approval: ['A proforma is approved before it goes to the customer', 'By one of the approvers below. Off: it can be sent at once'], out_payment_check: ['Stop CFS OUT until the invoice is paid', 'An Admin can let a box out with a reason'], out_credit_customers: ['Customers with credit days may go out unpaid', 'Off: payment first for everybody. On: uses the credit days on the customer'] }
const SERIES_KEYS = ['MSWC', 'DRT'].flatMap((c) => SERIES.map((s) => ({ key: seriesKey(s.key, c), label: `${s.label}, ${c}`, tax: ['inv', 'cn', 'dn'].includes(s.key) })))

interface Who { approvers: { id: string; name: string }[]; admins: { id: string; name: string }[] }
/** SQL 3916: who approves proformas. Any one of them is enough. Admins only change it. */
function Approvers() {
  const [d, setD] = useState<Who | null>(null)
  const [v, setV] = useState<string[]>(['', '']); const [err, setErr] = useState<string | null>(null)
  const load = async () => { const { data } = await supabase.rpc('cfs_approvers_info'); const x = data as Who | null; if (x) { setD(x); const ids = x.approvers.map((p) => p.id); setV([...ids, '', ''].slice(0, Math.max(2, ids.length))) } }
  useEffect(() => { void load() }, [])
  if (!d) return null
  const ids = [...new Set(v.filter(Boolean))]
  const save = async () => { const { error } = await supabase.rpc('cfs_approvers_set', { p_users: ids }); if (error) setErr(error.message); else { setErr(null); toast('Approvers saved'); void load() } }
  return (
    <Card title="Who approves proformas" className="mt-5">
      <ErrorLine msg={err} />
      <p className="mb-4 text-[13px] text-mut">A proforma goes to all of them. The first yes or no counts. An approver is an Admin of Fedrex.</p>
      {d.admins.length === 0 ? <p className="text-[14px]">{d.approvers.map((p) => p.name).join(', ') || 'Nobody is set.'}</p> : <>
        <div className="grid gap-4 sm:grid-cols-2">{v.map((id, i) => <Lab key={i} label={`Approver ${i + 1}`}><Select value={id} onChange={(e) => setV(v.map((x, k) => (k === i ? e.target.value : x)))}><option value="">Nobody</option>{d.admins.filter((p) => p.id === id || !v.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Lab>)}</div>
        <div className="mt-4"><Button disabled={!ids.length} onClick={() => void save()}>Save approvers</Button></div></>}
    </Card>
  )
}

function Company({ canEdit }: { canEdit: boolean }) {
  const tenant = useCfsTenant()
  const cfg = useConfig()
  const [v, setV] = useState<Record<string, string>>({})
  const [err, setErr] = useState<string | null>(null)
  const priv = useRows<{ id: string; key: string; value: string | null }>('cfs_private')
  useEffect(() => { setV({ ...cfg.map, ...Object.fromEntries(priv.rows.map((x) => [x.key, x.value ?? ''])) }) }, [cfg.map, priv.rows])
  const long = SERIES_KEYS.filter((s) => s.tax && (v[s.key] ?? '').length > 16)
  const save = async () => {
    const g = (v.gstin ?? '').trim(); const bad = g ? gstinProblem(g, v.pan) : null; if (bad) { setErr(bad); return }
    if ((v.bank_ifsc ?? '').trim() && !/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(v.bank_ifsc.trim())) { setErr('An IFSC is 11 characters, the fifth is a zero.'); return }
    const noNum = SERIES_KEYS.find((s) => (v[s.key] ?? '').trim() && !/\d$/.test(v[s.key].trim())); if (noNum) { setErr(`${noNum.label}: the number must end in digits, like 0001.`); return }
    const pk = ['bank_account']
    const prow = pk.filter((k) => (v[k] ?? '') !== (priv.rows.find((x) => x.key === k)?.value ?? '')).map((key) => ({ tenant_id: tenant, key, value: v[key] ?? '', updated_at: new Date().toISOString() }))
    if (prow.length) { const r = await supabase.from('cfs_private').upsert(prow, { onConflict: 'tenant_id,key' }); if (r.error) { setErr(r.error.message); return }; priv.reload() }
    const rows = [...COMPANY_FIELDS.filter((f) => !pk.includes(f.key)).map((f) => f.key), ...SWITCHES.map((s) => s.key), ...Object.keys(YES), ...SERIES_KEYS.map((s) => s.key)].filter((k) => (v[k] ?? '') !== (cfg.map[k] ?? '')).map((key) => ({ tenant_id: tenant, key, value: v[key] ?? '', updated_at: new Date().toISOString() }))
    if (!rows.length) { toast(prow.length ? 'Saved' : 'Nothing changed'); return }
    const { error } = await supabase.from('cfs_config').upsert(rows, { onConflict: 'tenant_id,key' })
    if (error) setErr(error.message); else { setErr(null); toast('Saved'); cfg.reload() }
  }
  const mask = (s: string) => (s.length > 4 ? '•'.repeat(s.length - 4) + s.slice(-4) : s)
  return (
    <>
      <ErrorLine msg={err} />
      <Note>Fedrex Terminals is a firm: there is no CIN field. These values are typed by an Admin and kept in settings only.</Note>
      <Card title="Company">
        <div className="grid gap-4 sm:grid-cols-2">
          {COMPANY_FIELDS.map((f) => (
            <Lab key={f.key} label={f.label} wide={f.area}>
              {f.area ? <Area rows={2} disabled={!canEdit} value={v[f.key] ?? ''} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} />
                : f.secret && !canEdit ? <Input disabled value={mask(v[f.key] ?? '')} readOnly />
                : <Input disabled={!canEdit} type={f.secret ? 'password' : 'text'} autoComplete="off" value={v[f.key] ?? ''} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} />}
              {f.key === 'gstin' && <Hint text={gstinNote(v.gstin, '27')} />}{f.key.startsWith('email_') && <Hint text={mailNote(v[f.key])} />}
            </Lab>
          ))}
        </div>
      </Card>
      <Card title="Document numbers" className="mt-5">
        <p className="mb-4 text-[13px] text-mut">The first number of each series. The next one is filled in by itself, the year moves on 1 April and the count starts again at 1.</p>
        {long.length > 0 && <Note tone="amber">GST allows 16 characters at most on a tax invoice, credit note or debit note. Too long: {long.map((s) => s.label).join('; ')}.</Note>}
        <div className="grid gap-4 sm:grid-cols-2">{SERIES_KEYS.map((s) => <Lab key={s.key} label={s.label}><Input disabled={!canEdit} value={v[s.key] ?? ''} onChange={(e) => setV({ ...v, [s.key]: e.target.value })} /></Lab>)}</div>
        <p className="mt-3 text-[12.5px] text-mut">Each CFS has its own tax invoice series; credit notes and debit notes have one series each. Both CFS are one GSTIN, so a number is never given twice even if two series are typed the same.</p>
      </Card>
      <Card title="Gate, alerts and test mail" className="mt-5">
        <div className="mb-4 grid gap-4 sm:grid-cols-2">{Object.entries(YES).map(([k, [l, h]]) => <Lab key={k} label={l}><Select disabled={!canEdit} value={v[k] ?? 'on'} onChange={(e) => setV({ ...v, [k]: e.target.value })}><option value="on">Yes</option><option value="off">No</option></Select><span className="mt-1 block text-[11.5px] text-mut">{h}</span></Lab>)}</div>
        <div className="grid gap-4 sm:grid-cols-2">
          {SWITCHES.map((s) => <Lab key={s.key} label={`${s.label}`}><Input disabled={!canEdit} value={v[s.key] ?? ''} onChange={(e) => setV({ ...v, [s.key]: e.target.value })} /><span className="mt-1 block text-[11.5px] text-mut">{s.help}</span></Lab>)}
        </div>
        <p className="mt-4 text-[13px] text-mut">Mail sending: <Chip tone={cfg.map.mail_sending === 'on' ? 'red' : 'gray'}>{cfg.map.mail_sending === 'on' ? 'ON' : 'OFF (configured later)'}</Chip> Sending is switched on by Ameya only; the screen, log and rules are already built.</p>
        {canEdit && <div className="mt-4"><Button onClick={save}>Save</Button></div>}
      </Card>
      <Approvers />
    </>
  )
}

function PartnerCard({ p, canEdit, onSaved }: { p: Partner; canEdit: boolean; onSaved: () => void }) {
  const [f, setF] = useState({ name: p.name, operator: p.operator ?? '', address: p.address ?? '', edi_code: p.edi_code ?? '', noc_note: p.noc_note ?? '', mail_to: p.mail_to.join('\n'), mail_cc: p.mail_cc.join('\n') })
  const [err, setErr] = useState<string | null>(null)
  const list = (s: string) => s.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean)
  const bad = [...list(f.mail_to), ...list(f.mail_cc)].filter((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e))
  const save = async () => {
    if (bad.length) { setErr(`Not an email address: ${bad.join(', ')}`); return }
    const { error } = await supabase.from('cfs_partners').update({ name: f.name, operator: f.operator, address: f.address, edi_code: f.edi_code || null, noc_note: f.noc_note, mail_to: list(f.mail_to), mail_cc: list(f.mail_cc), updated_at: new Date().toISOString() }).eq('id', p.id)
    if (error) setErr(error.message); else { setErr(null); toast(`${p.code} saved`); onSaved() }
  }
  return (
    <Card title={`${p.code} CFS`} right={p.edi_code ? `EDI code ${p.edi_code}` : 'No EDI code'}>
      <ErrorLine msg={err} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Lab label="Name"><Input disabled={!canEdit} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Lab>
        <Lab label="Operator"><Input disabled={!canEdit} value={f.operator} onChange={(e) => setF({ ...f, operator: e.target.value })} /></Lab>
        <Lab label="Address" wide><Input disabled={!canEdit} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Lab>
        <Lab label="EDI / IGM code"><Input disabled={!canEdit} value={f.edi_code} onChange={(e) => setF({ ...f, edi_code: e.target.value })} /></Lab>
        <Lab label="NOC for gate pass note"><Input disabled={!canEdit} value={f.noc_note} onChange={(e) => setF({ ...f, noc_note: e.target.value })} /></Lab>
        <Lab label="Mail to (one per line)"><Area rows={5} disabled={!canEdit} value={f.mail_to} onChange={(e) => setF({ ...f, mail_to: e.target.value })} /></Lab>
        <Lab label="Copy to (one per line)"><Area rows={5} disabled={!canEdit} value={f.mail_cc} onChange={(e) => setF({ ...f, mail_cc: e.target.value })} /></Lab>
      </div>
      {canEdit && <div className="mt-4"><Button onClick={save}>Save {p.code}</Button></div>}
    </Card>
  )
}

export function CfsSettingsPage() {
  const a = useAccess()
  const admin = String(useCurrentUser()?.role) === 'admin'
  const partners = usePartners()
  // Ameya (19 Dec): the open tab stays in the address, so a reload keeps it (?sub= when shown inside a merged page's own ?tab=)
  const [tab, setTab] = useUrlParam(useInTab() ? 'sub' : 'tab', 'company')
  const tabs = [
    ...(a.can('cfs.settings.view') ? [{ key: 'company', label: 'Company' }, { key: 'partners', label: 'CFS partners' }] : []),
    ...(a.can('cfs.zoho.view') ? [{ key: 'zoho', label: 'Zoho' }] : []),
    ...(a.can('cfs.readiness.view') ? [{ key: 'readiness', label: 'Go-live readiness' }] : []),
    ...(admin ? [{ key: 'terms', label: 'Staff terms' }, { key: 'requests', label: 'Data requests' }] : []),
  ]
  const active = tabs.some((t) => t.key === tab) ? tab : tabs[0]?.key
  if (!tabs.length) return <NoAccess what="settings" />
  return (
    <>
      <PageHeader title="Settings" subtitle="Company, CFS partners, Zoho, go-live, staff terms and data requests. Admin only." />
      <div className="mb-5"><Tabs tabs={tabs} active={active} onChange={setTab} /></div>
      {active === 'company' && <Company canEdit={a.can('cfs.settings.use')} />}
      {active === 'partners' && <div className="space-y-5">{partners.rows.map((p) => <PartnerCard key={p.id + p.code} p={p} canEdit={a.can('cfs.settings.use')} onSaved={partners.reload} />)}</div>}
      {active === 'zoho' && <CfsZohoPanel />}
      {active === 'readiness' && <CfsReadinessPanel />}
      {active === 'terms' && <StaffTermsTab />}
      {active === 'requests' && <DataRequests />}
    </>
  )
}
