import { useCallback, useEffect, useRef, useState } from 'react'
import { Paperclip } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { fmtDate } from '../../lib/dates'
import { openInTab } from '../../lib/openFile'
import { useAuthStore } from '../../store/useAuthStore'
import { Button } from '../ui/Button'

/** Siddharth, 23 Dec (SQL 2980): the DIT certificate or proof kept with a sales invoice. Optional, any number, at any time: it does not change the invoice, so nothing goes back for approval. */
export interface DitFile { id: string; path: string; file_name: string; uploaded_by: string; uploaded_by_name: string | null; created_at: string }
export const readDitFiles = async (invoiceId: string) => {
  const { data, error } = await supabase.from('invoice_dit_files').select('id, path, file_name, uploaded_by, uploaded_by_name, created_at').eq('invoice_id', invoiceId).order('created_at')
  return { files: (data as DitFile[] | null) ?? [], failed: !!error }
}
const TYPES = ['application/pdf', 'image/jpeg', 'image/png']

export function DitFiles({ invoiceId, saveFirst }: { invoiceId: string | null; /** saves a new draft first and gives its id */ saveFirst?: () => Promise<string | null> }) {
  const access = useAccess()
  const me = useAuthStore((s) => s.profile)
  const mayAdd = access.can('acc.invoice.create.use') || access.can('acc.invoice.edit.use')
  const [files, setFiles] = useState<DitFile[]>([])
  const [busy, setBusy] = useState(false)
  const [sure, setSure] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const pick = useRef<HTMLInputElement>(null)
  const load = useCallback(async (id: string | null) => {
    if (!id) { setFiles([]); return }
    const r = await readDitFiles(id)
    setFiles(r.files)
    if (r.failed) setMsg({ ok: false, text: 'The DIT certificates could not be read. Open the invoice again.' })
  }, [])
  useEffect(() => { void load(invoiceId) }, [invoiceId, load])
  if (!mayAdd && !files.length) return null

  const add = async (list: File[]) => {
    if (pick.current) pick.current.value = ''
    if (!list.length) return
    const bad = list.some((f) => !TYPES.includes(f.type)) ? 'Only a PDF, JPG or PNG can be uploaded.' : list.some((f) => f.size > 15 * 1024 * 1024) ? 'A file can be at most 15 MB.' : ''
    if (bad) { setMsg({ ok: false, text: bad }); return }
    setBusy(true); setMsg(null)
    const id = invoiceId ?? (await saveFirst?.()) ?? null
    if (!id) { setBusy(false); setMsg({ ok: false, text: 'The draft could not be saved, so the file is not uploaded. See the message at the top.' }); return }
    let failed = ''
    for (const f of list) {
      const path = `${useAuthStore.getState().activeCompanyId}/dit-certificates/${id}/${Date.now()}-${f.name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-120)}`
      const up = await supabase.storage.from('ff-doc-files').upload(path, f, { contentType: f.type, upsert: false })
      const error = up.error ?? (await supabase.rpc('invoice_dit_add', { p_invoice: id, p_path: path, p_file_name: f.name })).error
      if (error) { failed = `${f.name}: ${error.message}`; break }
    }
    await load(id)
    setBusy(false)
    setMsg(failed ? { ok: false, text: failed } : { ok: true, text: list.length > 1 ? `${list.length} files added.` : 'DIT certificate added.' })
  }
  const open = async (f: DitFile) => {
    const ok = await openInTab(async () => (await supabase.storage.from('ff-doc-files').createSignedUrl(f.path, 120)).data?.signedUrl ?? null)
    if (!ok) setMsg({ ok: false, text: 'The file could not be opened.' })
  }
  const remove = async (f: DitFile) => {
    setSure('')
    const { error } = await supabase.rpc('invoice_dit_remove', { p_id: f.id })
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: 'Removed.' })
    await load(invoiceId)
  }
  const link = 'min-h-9 shrink-0 font-semibold text-link hover:underline'
  return (
    <section className="space-y-3 rounded-card border border-line bg-surface p-4" aria-label="DIT certificate" data-testid="dit-files">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-heading">DIT certificate / proof</h3>
        {mayAdd && <Button size="sm" variant="secondary" disabled={busy} onClick={() => pick.current?.click()} data-testid="dit-add">{busy ? 'Uploading…' : files.length ? 'Add another' : 'Add file'}</Button>}
        <input ref={pick} type="file" multiple accept={TYPES.join(',')} className="hidden" aria-label="DIT certificate files" onChange={(e) => void add(Array.from(e.target.files ?? []))} />
      </div>
      {files.length === 0 ? <p className="text-[13px] text-muted">None added. It is optional, and can be added after approval too.</p> : (
        <ul className="divide-y divide-line">
          {files.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-[13px]">
              <button type="button" className="flex min-h-9 min-w-0 max-w-full items-center gap-1.5 text-left font-semibold text-link hover:underline" onClick={() => void open(f)}><Paperclip size={14} className="shrink-0" aria-hidden="true" /><span className="truncate">{f.file_name}</span></button>
              <span className="text-muted">{f.uploaded_by_name ?? 'Staff'}, {fmtDate(f.created_at)}</span>
              {(f.uploaded_by === me?.id || me?.role === 'admin') && <span className="ml-auto flex gap-3">{sure === f.id
                ? <><button type="button" className="min-h-9 font-semibold text-er hover:underline" onClick={() => void remove(f)}>Yes, remove</button><button type="button" className={link} onClick={() => setSure('')}>Keep</button></>
                : <button type="button" className={link} onClick={() => setSure(f.id)}>Remove</button>}</span>}
            </li>
          ))}
        </ul>
      )}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-[13px] ${msg.ok ? 'text-ok' : 'text-er'}`}>{msg.text}</p>}
    </section>
  )
}
