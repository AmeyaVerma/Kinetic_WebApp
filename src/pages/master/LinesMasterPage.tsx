import { useBackState } from '../../lib/backState'
import { HeroTitle } from '../../components/ui/HeroTitle'
import { ExternalLink } from 'lucide-react'
import { Fragment, useCallback, useEffect, useState } from 'react'
import { MasterDeleteButton } from '../../components/masters/MasterDeleteButton'
import { ArrowLeft, Plus } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { TextInput } from '../../components/ui/Field'
import { SaveScope, savedRows } from '../../components/ui/SaveScope'
import { StagedInput } from '../../components/ui/Staged'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { useFfKind } from '../../lib/company'
import { MasterExcelButton } from '../../components/masters/MasterExcelButton'
import { BackLink } from '../../components/ui/BackLink'
import { capsName } from '../../lib/partyName'

interface LineRow { id: string; name: string; code: string | null; website: string | null; active: boolean }

/**
 * Lines master: the shipping lines (MSC, Maersk, CMA CGM ...) a booking is made on. One list per company. An Admin adds and
 * edits directly; anyone else's change goes to Approvals (the master-change rule), so the list changes only once approved.
 */
type Extra = { local_agent_name: string | null; local_agent_phone: string | null; local_agent_email: string | null; tracking_url_template: string | null; credit_days: number | null }
const XF: { k: keyof Extra; label: string; ph?: string }[] = [
  { k: 'local_agent_name', label: 'Local agent contact' }, { k: 'local_agent_phone', label: 'Phone' }, { k: 'local_agent_email', label: 'Email' },
  { k: 'tracking_url_template', label: 'Tracking link (use <BL_NO> where the number goes)', ph: 'https://line.example/track?bl=<BL_NO>' }, { k: 'credit_days', label: 'Credit days' },
]
/** G5: the extra line fields (needs migration 0552). Changes wait for the Save bar (Dec 17); the panel stays hidden until the columns exist. */
function LineExtras({ id, name, canEdit }: { id: string; name: string; canEdit: boolean }) {
  const [x, setX] = useState<Extra | null>(null)
  useEffect(() => { void supabase.from('lines').select('local_agent_name, local_agent_phone, local_agent_email, tracking_url_template, credit_days').eq('id', id).maybeSingle().then(({ data, error }) => { if (!error && data) setX(data as Extra) }) }, [id])
  // MNR M2 (SQL 1220): export free days at POL, blank = no clock. Hidden until the column exists.
  const [pol, setPol] = useState<number | null | undefined>(undefined)
  useEffect(() => { void supabase.from('lines').select('export_free_days_pol').eq('id', id).maybeSingle().then(({ data, error }) => { if (!error && data) setPol((data as { export_free_days_pol: number | null }).export_free_days_pol) }) }, [id])
  const savePol = async (v: string) => {
    const val = v.trim() === '' ? null : Math.max(0, Math.min(365, Math.round(Number(v))))
    if (val !== null && Number.isNaN(val)) throw new Error('use a number of days.')
    savedRows(await supabase.from('lines').update({ export_free_days_pol: val }).eq('id', id).select('id'))
    setPol(val)
  }
  if (!x) return null
  const save = async (k: keyof Extra, v: string) => {
    const val = k === 'credit_days' ? (v.trim() === '' ? null : Number(v)) : (v.trim() || null)
    if (typeof val === 'number' && Number.isNaN(val)) throw new Error('type a number.')
    savedRows(await supabase.from('lines').update({ [k]: val }).eq('id', id).select('id'))
    setX((cur) => (cur ? { ...cur, [k]: val } : cur))
  }
  return (
    <div className="grid gap-2 sm:grid-cols-3">
      {XF.map((f) => <label key={f.k} className="text-xs text-muted">{f.label}<StagedInput className="mt-1" disabled={!canEdit} placeholder={f.ph} value={String(x[f.k] ?? '')} label={`${f.label}, ${name}`} persistKey={`line-${id}-${f.k}`} onSave={(v) => save(f.k, v)} /></label>)}
      {pol !== undefined && <label className="text-xs text-muted">Export free days at POL (blank = no clock)<StagedInput className="mt-1" disabled={!canEdit} inputMode="numeric" value={pol === null ? '' : String(pol)} label={`Export free days at POL, ${name}`} persistKey={`line-${id}-pol`} onSave={savePol} /></label>}
    </div>
  )
}

export function LinesMasterPage() {
  const user = useCurrentUser()
  const brand = useCompanyBrand()
  const isAdmin = user?.role === 'admin'
  const [rows, setRows] = useState<LineRow[]>([])
  const [query, setQuery] = useBackState('lines-master-page.query', '')
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [form, setForm] = useState({ name: '', code: '', website: '' })
  const [msg, setMsg] = useState('')
  const [loading, setLoading] = useState(true)
  // Part E (final decisions): free days per line (SQL 1184). A booking copies them when the line is set and can change them.
  // Until 1184 is applied the read fails and the column stays hidden.
  const rksFinal = useFfKind() === 'rks' // KR4
  const [freeDays, setFreeDays] = useState<Map<string, number | null> | null>(null)

  const load = useCallback(async () => {
    const { data } = await supabase.from('lines').select('id, name, code, website, active').order('name')
    setRows((data as LineRow[]) ?? [])
    setLoading(false)
    const fd = await supabase.from('lines').select('id, free_days')
    setFreeDays(fd.error ? null : new Map(((fd.data as { id: string; free_days: number | null }[]) ?? []).map((r) => [r.id, r.free_days])))
  }, [])
  const showFree = rksFinal && freeDays !== null
  const saveFree = async (r: LineRow, v: string) => {
    const n = v.trim() === '' ? null : Math.round(Number(v))
    if (n !== null && (!Number.isFinite(n) || n < 0 || n > 365)) throw new Error('free days must be a number from 0 to 365.')
    if ((freeDays?.get(r.id) ?? null) === n) return
    savedRows(await supabase.from('lines').update({ free_days: n }).eq('id', r.id).select('id'))
    setFreeDays((m) => { const next = new Map(m ?? []); next.set(r.id, n); return next })
  }
  useEffect(() => { void load() }, [load])

  const add = async () => {
    if (!form.name.trim()) { setMsg('A line needs a name.'); return }
    const { data, error } = await supabase.from('lines').insert({ name: capsName(form.name), code: form.code.trim() || null, website: form.website.trim() || null }).select()
    if (error) { setMsg(error.code === '23505' ? 'That line is already in the master.' : error.message); return }
    setMsg(data && data.length > 0 ? 'Added.' : 'Sent to Approvals; it joins the list once approved.')
    setForm({ name: '', code: '', website: '' })
    setAdding(false)
    await load()
  }
  const toggle = async (r: LineRow) => {
    const { error } = await supabase.from('lines').update({ active: !r.active }).eq('id', r.id)
    setMsg(error ? error.message : isAdmin ? 'Saved.' : 'Sent to Approvals.')
    await load()
  }

  const shown = rows.filter((r) => !query.trim() || `${r.name} ${r.code ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <SaveScope className="space-y-5">
      <HeroTitle><div>
        <BackLink to="/master" className="inline-flex items-center gap-1.5 text-xs font-medium text-link hover:underline"><ArrowLeft size={13} /> Master Data</BackLink>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">Lines ({rows.length})</h1>
            <p className="mt-1 text-sm text-muted">The shipping lines bookings are made on. This list belongs to {brand.shortName} alone.</p>
          </div>
          <div className="flex items-center gap-2">
            {rksFinal && <MasterExcelButton title="Lines" headers={['Line', 'Code', 'Website', ...(showFree ? ['Free days'] : []), 'Status']}
              rows={() => shown.map((r) => [r.name, r.code ?? '', r.website ?? '', ...(showFree ? [freeDays?.get(r.id) ?? ''] : []), r.active ? 'Active' : 'Inactive'])} disabled={shown.length === 0} />}
            <Button onClick={() => setAdding((v) => !v)}><Plus size={15} /> Add line</Button>
          </div>
        </div>
      </div></HeroTitle>

      {adding && (
        <Card className="space-y-3 p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="text-xs text-muted">Line name *<TextInput className="mt-1" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></label>
            <label className="text-xs text-muted">Short code<TextInput className="mt-1" value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} /></label>
            <label className="text-xs text-muted">Website<TextInput className="mt-1" value={form.website} onChange={(e) => setForm((f) => ({ ...f, website: e.target.value }))} /></label>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={() => void add()}>{isAdmin ? 'Save to master' : 'Send for approval'}</Button>
            <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>Cancel</Button>
          </div>
        </Card>
      )}
      {msg && <p className="text-xs text-muted">{msg}</p>}

      <Card className="overflow-hidden">
        <div className="border-b border-line px-4 py-3">
          <TextInput placeholder="Search a line or its code" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
              <th className="px-5 py-3 font-medium">Line</th>
              <th className="px-3 py-3 font-medium">Code</th>
              <th className="px-3 py-3 font-medium">Website</th>
              {showFree && <th className="px-3 py-3 font-medium" title="Detention free days a booking on this line starts with">Free days</th>}
              <th className="px-3 py-3 font-medium">Status</th>
              <th className="px-5 py-3" />
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (<Fragment key={r.id}>
              <tr className="border-b border-line last:border-0">
                <td className="px-5 py-3 font-medium text-heading"><button type="button" className="text-left hover:underline" onClick={() => setOpen(open === r.id ? null : r.id)}>{r.name}</button></td>
                <td className="px-3 py-3 font-mono text-xs text-muted">{r.code ?? '—'}</td>
                <td className="px-3 py-3 text-xs text-muted">{r.website ? <a href={/^https?:\/\//i.test(r.website) ? r.website : `https://${r.website}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-link hover:underline" title="Open the line's website">{r.website} <ExternalLink size={11} /></a> : '—'}</td>
                {showFree && <td className="px-3 py-2 text-xs">{isAdmin
                  ? <StagedInput className="w-20" inputMode="numeric" value={String(freeDays?.get(r.id) ?? '')} placeholder="—" aria-label={`Free days for ${r.name}`} label={`Free days, ${r.name}`} persistKey={`line-${r.id}-free`} onSave={(v) => saveFree(r, v)} />
                  : <span className="font-mono">{freeDays?.get(r.id) ?? '—'}</span>}</td>}
                <td className="px-3 py-3 text-xs">{r.active ? 'Active' : 'Inactive'}</td>
                <td className="whitespace-nowrap px-5 py-3 text-right"><Button size="sm" variant="ghost" onClick={() => void toggle(r)}>{r.active ? 'Deactivate' : 'Activate'}</Button><MasterDeleteButton table="lines" id={r.id} name={r.name} onDone={() => void load()} /></td>
              </tr>
              {open === r.id && <tr className="border-b border-line bg-surface-2/40"><td colSpan={showFree ? 6 : 5} className="px-5 py-3"><LineExtras id={r.id} name={r.name} canEdit={isAdmin} /></td></tr>}
            </Fragment>))}
            {!loading && shown.length === 0 && <tr><td colSpan={showFree ? 6 : 5} className="px-5 py-8 text-center text-sm text-muted">No line matches.</td></tr>}
          </tbody>
        </table>
      </Card>
    </SaveScope>
  )
}
