import { useBackState } from '../../lib/backState'
import { HeroTitle } from '../../components/ui/HeroTitle'
import { useEffect, useState } from 'react'
import { MasterDeleteButton } from '../../components/masters/MasterDeleteButton'
import { ArrowLeft, Plus } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { TextInput } from '../../components/ui/Field'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { supabase } from '../../lib/supabaseClient'
import type { PackageTypeRecord } from '../../lib/types'
import { Loading } from '../../components/ui/Loading'
import { MasterTableExcel } from '../../components/masters/MasterTableExcel'
import { BackLink } from '../../components/ui/BackLink'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowToPackageType(row: any): PackageTypeRecord {
  return { id: row.id, code: row.code, createdAt: row.created_at, name: row.name ?? row.code, active: row.active !== false, isCustom: !!row.is_custom, common: !!row.common, mapsTo: row.maps_to ?? null }
}
interface CheckRow { used_value: string; bookings: number; suggestion: string | null }

/** Master Data → Miscellaneous → Package types. The only place a package
    type code can be added or removed — booking flows read from here, never
    free text/inline-add. Add/delete are Admin-only (also enforced by RLS). */
export function PackageTypesMasterPage() {
  const user = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const isAdmin = (viewAsRole ?? user?.role) === 'admin'

  const [types, setTypes] = useState<PackageTypeRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useBackState('package-types-master-page.query', '')
  const [newCode, setNewCode] = useState('')
  const [newName, setNewName] = useState('')
  const [check, setCheck] = useState<CheckRow[]>([])
  const [showInactive, setShowInactive] = useBackState('package-types-master-page.showInactive', false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = () => {
    supabase
      .from('package_types')
      .select('*')
      .order('name', { ascending: true })
      .then(({ data }) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (data) setTypes((data as any[]).map(rowToPackageType))
        setLoading(false)
      })
  }

  useEffect(load, [])
  useEffect(() => { if (isAdmin) void supabase.rpc('package_type_check').then(({ data }) => setCheck((data as CheckRow[] | null) ?? [])) }, [isAdmin, types.length])

  const handleAdd = async () => {
    const code = newCode.trim().toUpperCase()
    if (!code) return
    setSaving(true)
    setError(null)
    const { error: err } = await supabase.from('package_types').insert({ code, name: newName.trim() || code, is_custom: true, common: true, source: 'custom' })
    setSaving(false)
    if (err) {
      setError(err.message)
      return
    }
    setNewCode('')
    setNewName('')
    load()
  }

  /** Types are never deleted: an unwanted type is made inactive (gone from the dropdown, still shown on old bookings). */
  const handleActive = async (t: PackageTypeRecord) => {
    setError(null)
    const { error: err } = await supabase.from('package_types').update({ active: !t.active }).eq('id', t.id)
    if (err) { setError(err.message); return }
    setTypes((all) => all.map((x) => (x.id === t.id ? { ...x, active: !t.active } : x)))
  }

  const q = query.trim().toLowerCase()
  const visible = showInactive ? types : types.filter((t) => t.active)
  const filtered = q ? visible.filter((t) => t.code.toLowerCase().includes(q) || t.name.toLowerCase().includes(q)) : visible

  return (
    <div className="space-y-5">
      <HeroTitle><div>
        <BackLink to="/master/misc" className="inline-flex items-center gap-1.5 text-xs font-medium text-link hover:underline">
          <ArrowLeft size={13} /> Miscellaneous
        </BackLink>
        <h1 className="mt-2 text-2xl font-bold">Package types</h1>
          <MasterTableExcel title={"Package types"} table={'package_types'} className="mt-2" />
        <p className="mt-1 text-sm text-muted">
          The package types used on bookings and documents: the official international list (UN/ECE Recommendation 21) plus our own Custom types. To stop a type being picked, make it inactive: it leaves the dropdown, while old bookings keep showing it.
          {!isAdmin && ' Only an Admin can add types or switch them off.'}
        </p>
      </div></HeroTitle>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-2.5">
          <div className="w-full max-w-xs">
            <TextInput placeholder="Search name or code…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          {isAdmin && (
            <div className="flex items-end gap-2">
              <div className="w-32">
                <TextInput placeholder="Name, e.g. Slabs" value={newName} onChange={(e) => setNewName(e.target.value)} />
              </div>
              <div className="w-28">
                <TextInput
                  placeholder="Code, e.g. SLB"
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value)}
                />
              </div>
              <Button size="sm" onClick={handleAdd} disabled={saving || !newCode.trim()}>
                <Plus size={13} /> {saving ? 'Adding…' : 'Add'}
              </Button>
            </div>
          )}
        </div>
        {isAdmin && check.length > 0 && (
          <div className="border-b border-line bg-surface-2 px-4 py-2.5 text-xs text-body">
            <b>To check:</b> these values on existing bookings are not an active type. They are unchanged.
            <ul className="mt-1 list-disc pl-5">{check.map((c) => <li key={c.used_value}>“{c.used_value}” on {c.bookings} booking{c.bookings === 1 ? '' : 's'}{c.suggestion ? <> · nearest type: <b>{c.suggestion}</b></> : ' · no obvious match'}</li>)}</ul>
          </div>
        )}
        {error && <p className="border-b border-line px-4 py-2 text-sm text-er">{error}</p>}
        <div className="grid grid-cols-1 gap-px bg-line sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
          {filtered.map((t) => (
            <div key={t.id} className={`flex items-center justify-between gap-2 bg-surface px-4 py-2.5 ${t.active ? '' : 'opacity-60'}`}>
              <span className="text-sm text-heading">{t.name} <span className="font-mono text-xs text-muted">({t.code})</span>
                {t.isCustom && <span className="ml-1 rounded-full bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold text-muted">Custom</span>}
                {!t.active && <span className="ml-1 text-[10px] text-muted">inactive{t.mapsTo ? ` · use ${t.mapsTo}` : ''}</span>}</span>
              {isAdmin && (
                <button type="button" onClick={() => void handleActive(t)} className="text-[11px] text-link hover:underline">{t.active ? 'Deactivate' : 'Activate'}</button>
              )}
              <MasterDeleteButton table="package_types" id={t.id} name={t.name} onDone={() => load()} />
            </div>
          ))}
        </div>
        {filtered.length === 0 && (
          <div className="px-5 py-8 text-center text-sm text-muted">
            {loading ? <Loading rows={2} /> : 'No package types yet.'}
          </div>
        )}
        <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-xs text-muted">
          <span>{filtered.length} type{filtered.length === 1 ? '' : 's'}</span>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Show inactive</label>
        </div>
      </Card>
    </div>
  )
}
