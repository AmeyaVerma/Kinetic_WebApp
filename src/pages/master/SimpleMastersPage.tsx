import { useCallback, useEffect, useMemo, useState } from 'react'
import { HeroTitle } from '../../components/ui/HeroTitle'
import { MasterDeleteButton } from '../../components/masters/MasterDeleteButton'
import { ArrowLeft, Pencil, Plus } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { TextInput } from '../../components/ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import { useCompanyKind, rksLook } from '../../lib/company'
import { MasterTableExcel } from '../../components/masters/MasterTableExcel'
import { BackLink } from '../../components/ui/BackLink'

/**
 * RKS Phase 8 (I13): the Banks, Payment terms and Incoterms masters. A new or changed record is checked against what is already there
 * first ("did you mean"), then an Admin's change is saved at once and anyone else's goes to Admin approval (the same route as every
 * other master). The database refuses a repeat as well, so this check is only a courtesy.
 */
interface Col { key: string; label: string; type?: 'text' | 'number'; required?: boolean; wide?: boolean }
interface Config { table: string; title: string; blurb: string; nameKey: string; cols: Col[] }

const CONFIGS: Record<string, Config> = {
  banks: {
    table: 'master_banks', title: 'Banks', nameKey: 'name',
    blurb: 'Bank details per company, printed in the footer of invoices and documents. One bank can be the default.',
    cols: [
      { key: 'name', label: 'Bank', required: true }, { key: 'account_name', label: 'Account name' }, { key: 'account_no', label: 'Account no.' },
      { key: 'ifsc', label: 'IFSC' }, { key: 'swift', label: 'SWIFT' }, { key: 'branch', label: 'Branch' }, { key: 'currency', label: 'Currency', required: true },
      { key: 'usd_bank_name', label: 'USD bank' }, { key: 'usd_account_no', label: 'USD account no.' }, { key: 'usd_swift', label: 'USD SWIFT' },
    ],
  },
  'payment-terms': {
    table: 'master_payment_terms', title: 'Payment terms', nameKey: 'name',
    blurb: 'The terms a quote, booking or invoice can carry: a name and the number of days to pay.',
    cols: [{ key: 'name', label: 'Term', required: true }, { key: 'days', label: 'Days', type: 'number', required: true }, { key: 'description', label: 'Description', wide: true }],
  },
  incoterms: {
    table: 'master_incoterms', title: 'Incoterms', nameKey: 'code',
    blurb: 'The Incoterms used by quotes, bookings and invoices.',
    cols: [{ key: 'code', label: 'Code', required: true }, { key: 'name', label: 'Name', required: true }, { key: 'description', label: 'Description', wide: true }],
  },
}

type Row = Record<string, string | number | boolean | null> & { id: string; active: boolean }
const norm = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '')

export function SimpleMasterPage({ which }: { which: 'banks' | 'payment-terms' | 'incoterms' }) {
  const cfg = CONFIGS[which]
  const user = useCurrentUser()
  const tenantId = useAuthStore((s) => s.activeCompanyId)
  const isAdmin = user?.role === 'admin'
  const access = useAccess()
  const kind = useCompanyKind()
  // staff sweep 12 Dec: at RKS a staff change to banks, payment terms or incoterms applies at once (0837), so no "sent for approval" wording
  const direct = isAdmin || rksLook(kind)
  // A7: at RKS the master's own Use key decides; Kinetic keeps the old role list.
  const canWrite = rksLook(kind) ? access.can('master.' + (which === 'payment-terms' ? 'payment_terms' : which) + '.use') : ['admin', 'staff', 'ops', 'finance', 'sales', 'documentation'].includes(String(user?.role))
  const [rows, setRows] = useState<Row[]>([])
  const [edit, setEdit] = useState<Row | 'new' | null>(null)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    // 131: payment terms are listed shortest credit first, the order every picker uses
    const base = supabase.from(cfg.table).select('*')
    const { data } = await (which === 'payment-terms' ? base.order('days', { ascending: true, nullsFirst: false }).order('name') : base.order(cfg.nameKey))
    setRows((data as Row[]) ?? [])
  }, [cfg.table, cfg.nameKey, which])
  useEffect(() => { void load(); setEdit(null); setMsg('') }, [load])

  const open = (r: Row | 'new') => {
    setEdit(r); setMsg('')
    setDraft(r === 'new' ? Object.fromEntries(cfg.cols.map((c) => [c.key, c.key === 'currency' ? 'INR' : c.key === 'days' ? '0' : ''])) : Object.fromEntries(cfg.cols.map((c) => [c.key, String(r[c.key] ?? '')])))
  }
  const missing = cfg.cols.filter((c) => c.required && !String(draft[c.key] ?? '').trim()).map((c) => c.label)
  const similar = useMemo(() => {
    const n = norm(draft[cfg.nameKey])
    if (!edit || n.length < 3) return []
    return rows.filter((r) => (edit === 'new' || r.id !== (edit as Row).id) && (norm(r[cfg.nameKey]) === n || norm(r[cfg.nameKey]).startsWith(n) || n.startsWith(norm(r[cfg.nameKey]))))
  }, [draft, rows, edit, cfg.nameKey])

  const save = async () => {
    if (!edit || missing.length) return
    const exact = similar.find((r) => norm(r[cfg.nameKey]) === norm(draft[cfg.nameKey]) && (which !== 'banks' || norm(r.account_no) === norm(draft.account_no)))
    if (exact) { setMsg(`"${exact[cfg.nameKey]}" is already in this master. Open that record instead.`); return }
    if (which === 'payment-terms' && !/^\d+$/.test(String(draft.days ?? '').trim())) { setMsg('Days must be a whole number, 0 or more. For payment before sailing use 0 days.'); return }
    setBusy(true); setMsg('')
    const body: Record<string, unknown> = {}
    for (const c of cfg.cols) { const v = String(draft[c.key] ?? '').trim(); body[c.key] = c.type === 'number' ? Number(v || 0) : v === '' ? null : v }
    if (which === 'incoterms') body.code = String(body.code ?? '').toUpperCase()
    const res = edit === 'new' ? await supabase.from(cfg.table).insert({ ...body, tenant_id: tenantId }) : await supabase.from(cfg.table).update(body).eq('id', (edit as Row).id)
    setBusy(false)
    if (res.error) { setMsg(res.error.message); return }
    setMsg(direct ? 'Saved.' : 'Sent to an Admin for approval. It shows here once approved.')
    setEdit(null)
    await load()
  }
  const toggle = async (r: Row) => {
    const res = await supabase.from(cfg.table).update({ active: !r.active }).eq('id', r.id)
    setMsg(res.error ? res.error.message : direct ? 'Saved.' : 'Sent to an Admin for approval.')
    await load()
  }

  return (
    <div className="space-y-4">
      <HeroTitle><BackLink to="/master" className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline"><ArrowLeft size={13} /> Master Data</BackLink>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{cfg.title} <span className="font-mono text-sm text-muted">({rows.length})</span></h1>
          <MasterTableExcel title={cfg.title} table={cfg.table} className="mt-2" />
          <p className="mt-1 max-w-2xl text-sm text-muted">{cfg.blurb}</p>
        </div>
        {canWrite && <Button size="sm" onClick={() => open('new')}><Plus size={14} /> Add</Button>}
      </div></HeroTitle>
      {msg && <p className="rounded-btn bg-surface-2 px-3 py-2 text-xs text-body">{msg}</p>}

      {edit && (
        <Card className="space-y-3 p-4">
          <p className="text-sm font-semibold text-heading">{edit === 'new' ? `New ${cfg.title.toLowerCase().replace(/s$/, '')}` : 'Change record'}</p>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
            {cfg.cols.map((c) => (
              <label key={c.key} className={`block text-[11px] text-muted ${c.wide ? 'col-span-2 md:col-span-3' : ''}`}>{c.label}{c.required ? ' *' : ''}
                <TextInput className="mt-0.5" type={c.type ?? 'text'} value={draft[c.key] ?? ''} onChange={(e) => setDraft({ ...draft, [c.key]: e.target.value })} />
              </label>
            ))}
          </div>
          {similar.length > 0 && <p className="text-xs text-wa">Did you mean: {similar.map((r) => String(r[cfg.nameKey])).join(', ')}? Check before adding another.</p>}
          {!direct && <p className="text-[11px] text-muted">Your change goes to an Admin for approval first.</p>}
          <div className="flex items-center gap-2">
            <Button size="sm" disabled={busy || missing.length > 0} className="disabled:opacity-50" onClick={() => void save()}>{busy ? 'Saving…' : direct ? 'Save' : 'Send for approval'}</Button>
            <Button size="sm" variant="ghost" onClick={() => setEdit(null)}>Cancel</Button>
            {missing.length > 0 && <span className="text-[11px] text-muted">Needs: {missing.join(', ')}</span>}
          </div>
        </Card>
      )}

      <Card className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
            {cfg.cols.filter((c) => !c.wide).map((c) => <th key={c.key} className="px-4 py-3 font-medium">{c.label}</th>)}
            <th className="px-4 py-3 font-medium">Status</th><th />
          </tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-line last:border-0">
                {cfg.cols.filter((c) => !c.wide).map((c) => <td key={c.key} className="px-4 py-2.5 text-[13px] text-body">{String(r[c.key] ?? '—')}</td>)}
                <td className="px-4 py-2.5 text-xs">{r.active ? <span className="text-primary">Active</span> : <span className="text-muted">Inactive</span>}</td>
                <td className="px-4 py-2.5 text-right">
                  {canWrite && <><button type="button" onClick={() => open(r)} className="mr-3 text-muted hover:text-heading" title="Change"><Pencil size={13} /></button>
                    <button type="button" onClick={() => void toggle(r)} className="text-xs text-link hover:underline">{r.active ? 'Deactivate' : 'Activate'}</button></>}
                  <MasterDeleteButton table={cfg.table} id={r.id} name={String(r[cfg.nameKey] ?? 'this entry')} onDone={() => void load()} />
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={9} className="px-4 py-6 text-center text-sm text-muted">Nothing here yet.</td></tr>}
          </tbody>
        </table>
      </Card>
    </div>
  )
}
export const BanksMasterPage = () => <SimpleMasterPage which="banks" />
export const PaymentTermsMasterPage = () => <SimpleMasterPage which="payment-terms" />
export const IncotermsMasterPage = () => <SimpleMasterPage which="incoterms" />
