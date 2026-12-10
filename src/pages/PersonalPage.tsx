import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { PageHeader } from '../components/ui/PageHeader'
import { Card } from '../components/ui/Card'
import { SheetGrid, type SheetData } from '../components/sheets/SheetGrid'
import { supabase } from '../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../store/useAuthStore'

type Link = { title: string; url: string }

/** A5: personal page. Notes, saved links and a small table. Only the person and Admin can see it (database rule, not just this screen). */
export function PersonalPage() {
  const me = useCurrentUser()
  const tenantId = useAuthStore((s) => s.activeCompanyId)
  const { id } = useParams()
  const uid = id ?? me?.id ?? ''
  const mine = !id || id === me?.id
  const [who, setWho] = useState<string>('')
  const [notes, setNotes] = useState('')
  const [links, setLinks] = useState<Link[]>([])
  const [sheet, setSheet] = useState<SheetData>({ columns: ['Column 1', 'Column 2'], rows: [['', '']] })
  const [sheetId, setSheetId] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const load = useCallback(async () => {
    if (!uid) return
    const [p, s, n] = await Promise.all([
      supabase.from('rks_personal').select('notes,links').eq('user_id', uid).maybeSingle(),
      supabase.from('rks_sheets').select('id,columns,rows').eq('scope', 'personal').eq('owner_id', uid).order('created_at').limit(1).maybeSingle(),
      mine ? Promise.resolve({ data: null }) : supabase.from('profiles').select('full_name,email').eq('id', uid).maybeSingle(),
    ])
    const pd = p.data as { notes: string; links: Link[] } | null
    setNotes(pd?.notes ?? ''); setLinks(Array.isArray(pd?.links) ? pd.links : [])
    const sd = s.data as { id: string; columns: string[]; rows: string[][] } | null
    if (sd) { setSheetId(sd.id); setSheet({ columns: sd.columns, rows: sd.rows }) }
    const nd = n.data as { full_name?: string; email?: string } | null
    setWho(nd?.full_name || nd?.email || ''); setDirty(false)
  }, [uid, mine])
  useEffect(() => { void load() }, [load])
  const save = async () => {
    if (!tenantId) return
    const a = await supabase.from('rks_personal').upsert({ user_id: uid, tenant_id: tenantId, notes, links, updated_at: new Date().toISOString() })
    const b = sheetId
      ? await supabase.from('rks_sheets').update({ columns: sheet.columns, rows: sheet.rows, updated_at: new Date().toISOString() }).eq('id', sheetId)
      : await supabase.from('rks_sheets').insert({ tenant_id: tenantId, owner_id: uid, scope: 'personal', name: 'My table', columns: sheet.columns, rows: sheet.rows }).select('id').single()
    const err = a.error ?? b.error
    setMsg(err ? err.message : 'Saved.')
    if (!err) { setDirty(false); if (!sheetId) void load() }
  }
  return (
    <div className="max-w-5xl">
      <PageHeader title={mine ? 'My page' : `${who || 'Person'}\u2019s page`} subtitle={mine ? 'Only you and Admin can see this page.' : 'You are looking at this page as Admin.'} actions={<button type="button" disabled={!dirty} onClick={() => void save()} className="rounded-btn bg-acc px-3 py-1.5 text-[13px] font-semibold text-white disabled:opacity-40">Save</button>} />
      {msg && <p className="mb-3 rounded-btn bg-surface-2 px-3 py-2 text-[13px]">{msg}</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <h2 className="mb-2 text-sm font-semibold text-heading">Notes</h2>
          <textarea value={notes} onChange={(e) => { setNotes(e.target.value); setDirty(true) }} rows={10} className="w-full rounded-btn border border-line bg-surface p-2 text-[13px]" placeholder="Write anything you want to keep." />
        </Card>
        <Card className="p-4">
          <h2 className="mb-2 text-sm font-semibold text-heading">Saved links</h2>
          <ul className="space-y-2">
            {links.map((l, i) => (
              <li key={i} className="flex gap-2">
                <input value={l.title} placeholder="Title" onChange={(e) => { setLinks(links.map((x, j) => (j === i ? { ...x, title: e.target.value } : x))); setDirty(true) }} className="w-1/3 rounded-btn border border-line bg-surface px-2 py-1 text-[13px]" />
                <input value={l.url} placeholder="https://" onChange={(e) => { setLinks(links.map((x, j) => (j === i ? { ...x, url: e.target.value } : x))); setDirty(true) }} className="min-w-0 flex-1 rounded-btn border border-line bg-surface px-2 py-1 text-[13px]" />
                {/^https?:\/\//i.test(l.url) && <a href={l.url} target="_blank" rel="noreferrer" className="self-center text-[12px] text-link">Open</a>}
                <button type="button" onClick={() => { setLinks(links.filter((_, j) => j !== i)); setDirty(true) }} className="text-[12px] text-muted hover:text-er">Remove</button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => { setLinks([...links, { title: '', url: '' }]); setDirty(true) }} className="mt-2 text-[12px] font-medium text-link">+ Add a link</button>
        </Card>
      </div>
      <Card className="mt-4 p-4">
        <h2 className="mb-2 text-sm font-semibold text-heading">My table</h2>
        <SheetGrid value={sheet} onChange={(v) => { setSheet(v); setDirty(true) }} />
      </Card>
    </div>
  )
}
