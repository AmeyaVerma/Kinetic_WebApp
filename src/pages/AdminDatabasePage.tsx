import { useCallback, useEffect, useRef, useState } from 'react'
import { PageHeader } from '../components/ui/PageHeader'
import { Card } from '../components/ui/Card'
import { SheetGrid, readXlsx, type SheetData } from '../components/sheets/SheetGrid'
import { supabase } from '../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../store/useAuthStore'

type Sheet = { id: string; name: string; columns: string[]; rows: string[][]; updated_at: string }

/** A5: Admin database. Each Admin keeps their own tables, imported from Excel (.xlsx), editable, re-importable. Nobody else sees them, not even another Admin. */
export function AdminDatabasePage() {
  const me = useCurrentUser()
  const tenantId = useAuthStore((s) => s.activeCompanyId)
  const [sheets, setSheets] = useState<Sheet[]>([])
  const [openId, setOpenId] = useState<string | null>(null)
  const [draft, setDraft] = useState<SheetData | null>(null)
  const [dirty, setDirty] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const reimport = useRef(false)
  const load = useCallback(async () => {
    const { data } = await supabase.from('rks_sheets').select('id,name,columns,rows,updated_at').eq('scope', 'admin_db').order('created_at')
    setSheets((data ?? []) as Sheet[])
  }, [])
  useEffect(() => { void load() }, [load])
  const cur = sheets.find((s) => s.id === openId) ?? null
  useEffect(() => { setDraft(cur ? { columns: cur.columns, rows: cur.rows } : null); setDirty(false) }, [cur?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (re: boolean) => { reimport.current = re; file.current?.click() }
  const onFile = async (f: File | undefined) => {
    if (!f || !me || !tenantId) return
    setMsg(null)
    try {
      const d = await readXlsx(f)
      if (reimport.current && cur) {
        if (!window.confirm(`Replace the ${cur.rows.length} rows in "${cur.name}" with ${d.rows.length} rows from ${f.name}?`)) return
        setDraft(d); setDirty(true); setMsg('Imported into the grid. Press Save to keep it.')
      } else {
        const name = f.name.replace(/\.xlsx$/i, '')
        const { data, error } = await supabase.from('rks_sheets').insert({ tenant_id: tenantId, owner_id: me.id, scope: 'admin_db', name, columns: d.columns, rows: d.rows }).select('id').single()
        if (error) { setMsg(error.message); return }
        await load(); setOpenId((data as { id: string }).id); setMsg(`Imported ${d.rows.length} rows from ${f.name}.`)
      }
    } catch { setMsg('That file could not be read. Please use an Excel .xlsx file.') }
  }
  const save = async () => {
    if (!cur || !draft) return
    const { error } = await supabase.from('rks_sheets').update({ columns: draft.columns, rows: draft.rows, updated_at: new Date().toISOString() }).eq('id', cur.id)
    setMsg(error ? error.message : 'Saved.'); if (!error) { setDirty(false); await load() }
  }
  const rename = async () => {
    if (!cur) return
    const n = window.prompt('Table name', cur.name)?.trim()
    if (n) { await supabase.from('rks_sheets').update({ name: n }).eq('id', cur.id); await load() }
  }
  return (
    <div>
      <PageHeader title="Admin database" subtitle="Your own tables. Import from Excel, edit, add rows and columns. Only you can see them." actions={<button type="button" onClick={() => pick(false)} className="rounded-btn bg-acc px-3 py-1.5 text-[13px] font-semibold text-white">Import Excel as a new table</button>} />
      <input ref={file} type="file" accept=".xlsx" className="hidden" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = '' }} />
      {msg && <p className="mb-3 rounded-btn bg-surface-2 px-3 py-2 text-[13px]">{msg}</p>}
      <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
        <Card className="p-2">
          {sheets.length === 0 && <p className="p-3 text-[13px] text-muted">No tables yet. Import an Excel file to start.</p>}
          {sheets.map((s) => (
            <button key={s.id} type="button" onClick={() => setOpenId(s.id)} className={`block w-full rounded-btn px-3 py-2 text-left text-[13px] ${s.id === openId ? 'bg-surface-2 font-semibold' : 'hover:bg-surface-2'}`}>
              {s.name}<span className="block text-[11px] font-normal text-muted">{s.rows.length} rows · {s.columns.length} columns</span>
            </button>
          ))}
        </Card>
        <Card className="p-3">
          {!cur || !draft ? <p className="p-6 text-center text-sm text-muted">Pick a table, or import one.</p> : (
            <>
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-heading">{cur.name}</h2>
                <button type="button" onClick={() => void rename()} className="text-[12px] text-link">Rename</button>
                <span className="flex-1" />
                <button type="button" onClick={() => pick(true)} className="rounded-btn border border-line px-2.5 py-1 text-[12px] font-medium hover:bg-surface-2">Re-import from Excel</button>
                <button type="button" disabled={!dirty} onClick={() => void save()} className="rounded-btn bg-acc px-3 py-1 text-[12px] font-semibold text-white disabled:opacity-40">Save</button>
              </div>
              <SheetGrid value={draft} onChange={(v) => { setDraft(v); setDirty(true) }} />
            </>
          )}
        </Card>
      </div>
    </div>
  )
}
