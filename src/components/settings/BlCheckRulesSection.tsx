import { useCallback, useEffect, useMemo, useState } from 'react'
import { FileCheck2 } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { defaultRulesFor, type BlRule, type RuleKind } from '../../lib/blCompare'
import { useCompanyKind } from '../../lib/company'
import { NEEDS_1140 } from '../../lib/blRules'
import { Card, CardHeader } from '../ui/Card'
import { Button } from '../ui/Button'
import { DeleteButton } from '../ui/DeleteButton'
import { removeRow } from '../../lib/removeRow'

/**
 * Final decisions (15 Dec): Settings > Documents > BL check rules. The short list of rules the BL reader holds every HBL and MBL to
 * (shown on the booking's Documents tab, BL check card). Admin only. Table bl_check_rules (SQL 1140); until it is applied the defaults
 * are shown read-only.
 */
const KINDS: { kind: RuleKind; label: string }[] = [
  { kind: 'party_contains', label: 'A party on the BL must contain' },
  { kind: 'matches_booking', label: 'A party on the BL matches the booking' },
  { kind: 'containers_match', label: 'Container numbers match Container info' },
  { kind: 'seals_match', label: 'Seal numbers match Container info' },
  { kind: 'hbl_mbl_agree', label: 'HBL and MBL agree' },
]
const FIELDS = [
  { key: 'delivery_agent', label: 'Delivery agent' }, { key: 'origin_agent', label: 'Origin agent' }, { key: 'consignee', label: 'Consignee' },
  { key: 'shipper', label: 'Shipper' }, { key: 'notify_party', label: 'Notify party' },
] as const
const needsField = (k: RuleKind) => k === 'party_contains' || k === 'matches_booking'

export function BlCheckRulesSection() {
  const kind = useCompanyKind()
  const defaults = useMemo(() => defaultRulesFor(kind), [kind])
  const example = kind === 'rks' ? 'RKS GLOBAL' : kind === 'kinetic' ? 'KINETIC' : 'COMPANY NAME'
  const [rows, setRows] = useState<BlRule[] | null>(null)
  const [stored, setStored] = useState(true)
  const [msg, setMsg] = useState('')
  const [draft, setDraft] = useState<BlRule>({ label: '', kind: 'party_contains', applies_to: 'HBL', booking_type: 'any', field: 'delivery_agent', value: '', active: true })

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('bl_check_rules').select('id, label, kind, applies_to, booking_type, field, value, active, sort').order('sort').order('label')
    if (error) { setStored(false); setRows(defaults); return }
    setStored(true); setRows((data as BlRule[]) ?? [])
  }, [defaults])
  useEffect(() => { void load() }, [load])

  const run = async (p: PromiseLike<{ error: { message: string } | null }>) => {
    const { error } = await p
    setMsg(error ? error.message : '')
    await load()
  }
  const tenant = async () => (await supabase.rpc('auth_tenant_id')).data as string | null
  const add = async () => {
    const label = draft.label.trim() || autoLabel(draft)
    const t = await tenant()
    if (!t) { setMsg('Could not tell which company this is. Sign in again and retry.'); return }
    await run(supabase.from('bl_check_rules').insert({ tenant_id: t, label, kind: draft.kind, applies_to: draft.applies_to, booking_type: draft.booking_type,
      field: needsField(draft.kind) ? draft.field : null, value: draft.kind === 'party_contains' ? (draft.value ?? '').trim().toUpperCase() : null, sort: ((rows?.length ?? 0) + 1) * 10 }))
    setDraft((d) => ({ ...d, label: '', value: '' }))
  }
  const reset = async () => {
    const t = await tenant()
    if (!t) return
    await run(supabase.from('bl_check_rules').insert(defaults.map((r) => ({ tenant_id: t, label: r.label, kind: r.kind, applies_to: r.applies_to, booking_type: r.booking_type, field: r.field ?? null, value: r.value ?? null, active: r.active, sort: r.sort }))))
  }

  const cls = 'rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading focus:border-primary focus:outline-none'
  const canAdd = !needsField(draft.kind) || (!!draft.field && (draft.kind !== 'party_contains' || !!(draft.value ?? '').trim()))
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><FileCheck2 size={16} className="text-primary" /> BL check rules</span>} />
      <div className="space-y-3 px-5 pb-5" data-testid="bl-check-rules">
        <p className="text-xs text-muted">Every HBL and MBL that is read is held to these rules. The result shows on the booking's Documents tab, in the BL check card.</p>
        {!stored && <p className="rounded-btn bg-was px-3 py-2 text-xs text-wa">{NEEDS_1140}</p>}
        <div className="divide-y divide-line rounded-btn border border-line">
          {(rows ?? []).map((r, i) => (
            <div key={r.id ?? i} className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs">
              <input defaultValue={r.label} disabled={!stored || !r.id} className={`${cls} min-w-[16rem] flex-1 disabled:opacity-70`}
                onBlur={(e) => r.id && e.target.value.trim() && e.target.value !== r.label && void run(supabase.from('bl_check_rules').update({ label: e.target.value.trim(), updated_at: new Date().toISOString() }).eq('id', r.id))} />
              <span className="text-muted">{r.applies_to === 'both' ? 'HBL and MBL' : r.applies_to} · {r.booking_type === 'any' ? 'any booking' : `${r.booking_type.toLowerCase()}s`}{r.kind === 'party_contains' ? ` · ${fieldLabel(r.field)} contains "${r.value}"` : ''}</span>
              <label className="flex items-center gap-1 text-muted">
                <input type="checkbox" checked={r.active} disabled={!stored || !r.id} onChange={(e) => r.id && void run(supabase.from('bl_check_rules').update({ active: e.target.checked, updated_at: new Date().toISOString() }).eq('id', r.id))} /> In use
              </label>
              {stored && r.id && <DeleteButton what={r.label} onConfirm={async () => { const bad = await removeRow('bl_check_rules', r.id!); if (!bad) await load(); return bad }} />}
            </div>
          ))}
          {rows && rows.length === 0 && (
            <div className="flex items-center gap-2 px-3 py-3 text-xs text-muted">No rules. <Button size="sm" variant="ghost" onClick={() => void reset()}>Add the default rules</Button></div>
          )}
        </div>
        {stored && (
          <div className="flex flex-wrap items-center gap-2">
            <select className={cls} value={draft.kind} onChange={(e) => setDraft((d) => ({ ...d, kind: e.target.value as RuleKind, applies_to: needsField(e.target.value as RuleKind) ? d.applies_to : 'both' }))}>
              {KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
            </select>
            {needsField(draft.kind) && (
              <select className={cls} value={draft.field ?? ''} onChange={(e) => setDraft((d) => ({ ...d, field: e.target.value as BlRule['field'] }))}>
                {FIELDS.filter((x) => draft.kind === 'party_contains' || !x.key.endsWith('agent')).map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
              </select>
            )}
            {draft.kind === 'party_contains' && <input className={`${cls} w-40`} placeholder={`Text, e.g. ${example}`} value={draft.value ?? ''} onChange={(e) => setDraft((d) => ({ ...d, value: e.target.value }))} />}
            <select className={cls} value={draft.applies_to} onChange={(e) => setDraft((d) => ({ ...d, applies_to: e.target.value as BlRule['applies_to'] }))}>
              <option value="HBL">on the HBL</option><option value="MBL">on the MBL</option><option value="both">on both</option>
            </select>
            <select className={cls} value={draft.booking_type} onChange={(e) => setDraft((d) => ({ ...d, booking_type: e.target.value as BlRule['booking_type'] }))}>
              <option value="any">any booking</option><option value="Import">imports</option><option value="Export">exports</option>
            </select>
            <input className={`${cls} min-w-[12rem] flex-1`} placeholder="Name (optional)" value={draft.label} onChange={(e) => setDraft((d) => ({ ...d, label: e.target.value }))} />
            <Button size="sm" disabled={!canAdd} className="disabled:opacity-50" onClick={() => void add()}>Add rule</Button>
          </div>
        )}
        {msg && <p className="text-xs text-red-600">{msg}</p>}
      </div>
    </Card>
  )
}

const fieldLabel = (f?: string | null) => FIELDS.find((x) => x.key === f)?.label.toLowerCase() ?? f ?? ''
function autoLabel(r: BlRule): string {
  const where = `${r.booking_type === 'any' ? '' : `${r.booking_type.toLowerCase()} `}${r.applies_to === 'both' ? 'HBLs and MBLs' : `${r.applies_to}s`}`
  if (r.kind === 'party_contains') return `${(r.value ?? '').trim().toUpperCase()} is the ${fieldLabel(r.field)} on ${where}`
  if (r.kind === 'matches_booking') return `${fieldLabel(r.field).replace(/^./, (c) => c.toUpperCase())} matches the booking on ${where}`
  return KINDS.find((k) => k.kind === r.kind)?.label ?? r.kind
}
