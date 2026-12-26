import { useBackState } from '../../lib/backState'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Download, FolderClosed, Pencil, Plus, Search, Trash2, Upload, X } from 'lucide-react'
import { PageHeader } from '../ui/PageHeader'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { toast } from '../ui/Toast'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { fmtDateTime } from '../../lib/dates'
import { readWorkbook, writeWorkbook, downloadBlob, type BookSheet } from '../../lib/xlsxBook'
import { insertSheets, listSheets, listWorkbooks, loadRows, readWholeWorkbook, searchAll, touchWorkbook, type SearchHit, type WbSheet, type Workbook } from './api'
import { SheetView } from './SheetView'

type Pending = { fileName: string; sheets: BookSheet[] }
type OldTable = { id: string; name: string; columns: string[]; rows: string[][] }
const NO_FOLDER = 'No folder'
const fileBase = (n: string) => n.replace(/\.xlsx$/i, '').trim() || 'Workbook'
const safeFile = (n: string) => n.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Workbook'

/**
 * #36 Admin workbook library: Siddharth's own workbooks, Workbook > Sheets > rows. The left list shows workbooks by folder (and tags);
 * opening one shows its sheets as tabs, like Excel. A whole .xlsx imports in one go (every sheet, header, row order and row grouping).
 * Search runs across every workbook and sheet. Each sheet sorts, filters and edits in place. A newer version of the file replaces or merges.
 * Any sheet, or the whole workbook, downloads as .xlsx. Admin only (the database refuses everyone else, SQL 0795).
 */
export function WorkbookLibrary({ onLegacy, embedded = false }: { onLegacy?: () => void; embedded?: boolean }) {
  const tenantId = useAuthStore((s) => s.activeCompanyId)
  const [books, setBooks] = useState<Workbook[] | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [sheets, setSheets] = useState<WbSheet[]>([])
  const [sheetId, setSheetId] = useState<string | null>(null)
  const [jumpFilter, setJumpFilter] = useState<string | undefined>(undefined)
  const [folder, setFolder] = useState<string | null>(null)
  const [tag, setTag] = useState<string | null>(null)
  const [q, setQ] = useBackState('workbook-library.q', '')
  const [hits, setHits] = useState<SearchHit[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [olds, setOlds] = useState<OldTable[]>([])
  const fileNew = useRef<HTMLInputElement>(null)
  const fileVer = useRef<HTMLInputElement>(null)

  const loadBooks = useCallback(async () => {
    const { data, error } = await listWorkbooks()
    if (error) { toast(error.message); setBooks([]); return }
    setBooks((data ?? []) as Workbook[])
  }, [])
  const loadOlds = useCallback(async () => {
    const { data } = await supabase.from('rks_sheets').select('id, name, columns, rows').eq('scope', 'admin_db').order('created_at')
    setOlds((data ?? []) as OldTable[])
  }, [])
  useEffect(() => { void loadBooks(); void loadOlds() }, [loadBooks, loadOlds])

  const loadSheets = useCallback(async (wbId: string, keep?: string | null) => {
    const { data, error } = await listSheets(wbId)
    if (error) { toast(error.message); return }
    const list = (data ?? []) as WbSheet[]
    setSheets(list)
    setSheetId((cur) => (keep && list.some((s) => s.id === keep) ? keep : cur && list.some((s) => s.id === cur) ? cur : list[0]?.id ?? null))
  }, [])
  useEffect(() => { if (openId) void loadSheets(openId); else { setSheets([]); setSheetId(null) } }, [openId, loadSheets])

  // search across every workbook and sheet (rows by the database, names here), after a short pause in typing
  useEffect(() => {
    const t = q.trim()
    if (t.length < 2) { setHits(null); return }
    const h = setTimeout(async () => {
      const { data, error } = await searchAll(t)
      setHits(error ? [] : ((data ?? []) as SearchHit[]))
    }, 350)
    return () => clearTimeout(h)
  }, [q])

  const book = books?.find((b) => b.id === openId) ?? null
  const sheet = sheets.find((s) => s.id === sheetId) ?? null
  const folders = useMemo(() => Array.from(new Set((books ?? []).map((b) => b.folder?.trim() || NO_FOLDER))).sort((a, b) => (a === NO_FOLDER ? 1 : b === NO_FOLDER ? -1 : a.localeCompare(b))), [books])
  const tags = useMemo(() => Array.from(new Set((books ?? []).flatMap((b) => b.tags ?? []))).sort(), [books])
  const nameHits = useMemo(() => {
    const t = q.trim().toLowerCase()
    return t.length < 2 ? [] : (books ?? []).filter((b) => b.name.toLowerCase().includes(t) || (b.folder ?? '').toLowerCase().includes(t) || (b.tags ?? []).some((x) => x.toLowerCase().includes(t)))
  }, [q, books])
  const visible = (books ?? []).filter((b) => (!folder || (b.folder?.trim() || NO_FOLDER) === folder) && (!tag || (b.tags ?? []).includes(tag)))

  const open = (id: string, sheet?: string, filter?: string) => {
    setJumpFilter(filter)
    if (id === openId) { if (sheet) setSheetId(sheet) } else { setOpenId(id); setSheetId(sheet ?? null) }
  }

  // ---- import a new workbook ----
  const importNew = async (f: File | undefined) => {
    if (!f || !tenantId) return
    let parsed: BookSheet[]
    try { parsed = await readWorkbook(f) } catch { toast('That file could not be read. Please use an Excel .xlsx file.'); return }
    setBusy(`Importing ${f.name}…`)
    const { data, error } = await supabase.from('admin_workbooks').insert({ tenant_id: tenantId, name: fileBase(f.name), folder: folder && folder !== NO_FOLDER ? folder : null, tags: tag ? [tag] : [], file_name: f.name }).select('id').single()
    if (error) { setBusy(null); toast(error.message); return }
    const id = (data as { id: string }).id
    const e = await insertSheets(id, tenantId, parsed, 0, (d, t) => setBusy(`Importing ${f.name}: ${d.toLocaleString('en-IN')} of ${t.toLocaleString('en-IN')} rows`))
    setBusy(null)
    if (e) { toast(`Import stopped: ${e}. The workbook was not kept.`); await supabase.from('admin_workbooks').delete().eq('id', id); return }
    const total = parsed.reduce((n, s) => n + s.rows.length, 0)
    toast(`Imported ${f.name}: ${parsed.length} sheet${parsed.length === 1 ? '' : 's'}, ${total.toLocaleString('en-IN')} rows`)
    await loadBooks(); open(id)
  }

  // ---- re-upload a newer version ----
  const pickVersion = async (f: File | undefined) => {
    if (!f) return
    try { setPending({ fileName: f.name, sheets: await readWorkbook(f) }) } catch { toast('That file could not be read. Please use an Excel .xlsx file.') }
  }
  const applyVersion = async (mode: 'replace' | 'merge') => {
    if (!pending || !book || !tenantId) return
    const incoming = new Set(pending.sheets.map((s) => s.name.trim().toLowerCase()))
    const drop = mode === 'replace' ? sheets : sheets.filter((s) => incoming.has(s.name.trim().toLowerCase()))
    const keep = sheets.filter((s) => !drop.includes(s))
    setBusy(`Uploading ${pending.fileName}…`)
    // new sheets go in first; the old ones go only once every new row is in, so a failed upload leaves the workbook as it was
    const start = Math.max(0, ...sheets.map((s) => s.position)) + 1
    const e = await insertSheets(book.id, tenantId, pending.sheets, start, (d, t) => setBusy(`Uploading ${pending.fileName}: ${d.toLocaleString('en-IN')} of ${t.toLocaleString('en-IN')} rows`))
    if (e) {
      const { data: fresh } = await listSheets(book.id)
      const added = ((fresh ?? []) as WbSheet[]).filter((s) => s.position >= start).map((s) => s.id)
      if (added.length) await supabase.from('admin_workbook_sheets').delete().in('id', added)
      setBusy(null); toast(`Upload stopped: ${e}. The workbook is unchanged.`); return
    }
    if (drop.length) await supabase.from('admin_workbook_sheets').delete().in('id', drop.map((s) => s.id))
    // put the sheets back in a clean order: in a merge, the kept sheets first in their old order, then the file's sheets in the file's order
    const { data: fresh } = await listSheets(book.id)
    const list = ((fresh ?? []) as WbSheet[]).sort((a, b) => a.position - b.position)
    const ordered = [...list.filter((s) => keep.some((k) => k.id === s.id)), ...list.filter((s) => !keep.some((k) => k.id === s.id))]
    await Promise.all(ordered.map((s, i) => (s.position === i ? null : supabase.from('admin_workbook_sheets').update({ position: i }).eq('id', s.id))))
    await touchWorkbook(book.id, { file_name: pending.fileName, version: book.version + 1 })
    setBusy(null); setPending(null)
    toast(mode === 'replace' ? `Replaced with ${pending.fileName}` : `Merged ${pending.fileName}: ${drop.length} sheet${drop.length === 1 ? '' : 's'} replaced, ${pending.sheets.length - drop.length} added, ${keep.length} kept`)
    await loadBooks(); await loadSheets(book.id)
  }

  // ---- workbook details ----
  const editBook = async (patch: Partial<Pick<Workbook, 'name' | 'folder' | 'tags'>>) => {
    if (!book) return
    const { error } = await touchWorkbook(book.id, patch)
    if (error) { toast(error.message); return }
    await loadBooks()
  }
  const rename = () => { const n = window.prompt('Workbook name', book?.name)?.trim(); if (n && n !== book?.name) void editBook({ name: n }) }
  const setBookFolder = () => {
    const n = window.prompt(`Folder for this workbook (for example Kinetic BD, RKS, Rates). Folders now: ${folders.filter((f) => f !== NO_FOLDER).join(', ') || 'none'}. Leave empty for no folder.`, book?.folder ?? '')
    if (n !== null && n !== undefined) void editBook({ folder: n.trim() || null })
  }
  const setBookTags = () => {
    const n = window.prompt('Tags, separated by commas', (book?.tags ?? []).join(', '))
    if (n !== null && n !== undefined) void editBook({ tags: Array.from(new Set(n.split(',').map((x) => x.trim()).filter(Boolean))) })
  }
  const delBook = async () => {
    if (!book || !window.confirm(`Delete the workbook "${book.name}" with all its sheets and rows? This cannot be undone. Download it first if you may need it.`)) return
    const { error } = await supabase.from('admin_workbooks').delete().eq('id', book.id)
    if (error) { toast(error.message); return }
    setOpenId(null); toast('Workbook deleted'); await loadBooks()
  }

  // ---- sheets ----
  const addSheet = async () => {
    if (!book || !tenantId) return
    const n = window.prompt('Name of the new sheet', `Sheet${sheets.length + 1}`)?.trim()
    if (!n) return
    const e = await insertSheets(book.id, tenantId, [{ name: n, columns: ['Column 1', 'Column 2', 'Column 3'], rows: [] }], Math.max(-1, ...sheets.map((s) => s.position)) + 1)
    if (e) { toast(e); return }
    await touchWorkbook(book.id)
    const { data } = await listSheets(book.id)
    const list = (data ?? []) as WbSheet[]
    setSheets(list)
    const made = [...list].reverse().find((s) => s.name === n)
    if (made) setSheetId(made.id)
  }
  const renameSheet = async (s: WbSheet) => {
    const n = window.prompt('Sheet name', s.name)?.trim()
    if (!n || n === s.name) return
    const { error } = await supabase.from('admin_workbook_sheets').update({ name: n }).eq('id', s.id)
    if (error) { toast(error.message); return }
    if (book) await touchWorkbook(book.id)
    setSheets((l) => l.map((x) => (x.id === s.id ? { ...x, name: n } : x)))
  }
  const delSheet = async (s: WbSheet) => {
    if (!window.confirm(`Delete the sheet "${s.name}" and all its rows? This cannot be undone.`)) return
    const { error } = await supabase.from('admin_workbook_sheets').delete().eq('id', s.id)
    if (error) { toast(error.message); return }
    if (book) { await touchWorkbook(book.id); await loadSheets(book.id) }
  }

  // ---- downloads ----
  const downloadBook = async () => {
    if (!book) return
    setBusy('Preparing the workbook…')
    const { sheets: all, error } = await readWholeWorkbook(book.id)
    if (error) { setBusy(null); toast(error); return }
    downloadBlob(await writeWorkbook(all), `${safeFile(book.name)}.xlsx`)
    setBusy(null)
  }
  const downloadSheet = async () => {
    if (!book || !sheet) return
    setBusy('Preparing the sheet…')
    const { rows, error } = await loadRows(sheet.id)
    if (error) { setBusy(null); toast(error); return }
    downloadBlob(await writeWorkbook([{ name: sheet.name, columns: sheet.columns, rows: rows.map((r) => ({ level: r.level, cells: r.cells })) }]), `${safeFile(`${book.name} - ${sheet.name}`)}.xlsx`)
    setBusy(null)
  }

  // ---- the older single tables ----
  const moveOld = async (t: OldTable) => {
    if (!tenantId) return
    const { data, error } = await supabase.from('admin_workbooks').insert({ tenant_id: tenantId, name: t.name, file_name: null }).select('id').single()
    if (error) { toast(error.message); return }
    const id = (data as { id: string }).id
    const e = await insertSheets(id, tenantId, [{ name: 'Sheet1', columns: t.columns, rows: t.rows.map((cells) => ({ level: 0, cells })) }], 0)
    if (e) { await supabase.from('admin_workbooks').delete().eq('id', id); toast(e); return }
    await loadBooks()
    if (window.confirm(`"${t.name}" is now a workbook in the library. Remove the old copy?`)) { await supabase.from('rks_sheets').delete().eq('id', t.id); await loadOlds() }
    open(id)
  }

  const listPane = (
    <Card className={`p-2 ${book ? 'hidden lg:block' : ''}`}>
      <div className="mb-2 flex flex-wrap gap-1 px-1">
        <button type="button" onClick={() => setFolder(null)} className={`rounded-badge px-2 py-0.5 text-[11px] ${!folder ? 'bg-acc text-white' : 'bg-surface-2 text-body'}`}>All</button>
        {folders.map((f) => <button key={f} type="button" onClick={() => setFolder(f === folder ? null : f)} className={`rounded-badge px-2 py-0.5 text-[11px] ${folder === f ? 'bg-acc text-white' : 'bg-surface-2 text-body'}`}>{f}</button>)}
      </div>
      {tags.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1 px-1">
          {tags.map((t) => <button key={t} type="button" onClick={() => setTag(t === tag ? null : t)} className={`rounded-badge border px-2 py-0.5 text-[10px] ${tag === t ? 'border-acc text-acc' : 'border-line text-muted'}`}>#{t}</button>)}
        </div>
      )}
      {books === null ? <p className="p-3 text-[13px] text-muted">Loading…</p>
        : books.length === 0 ? <p className="p-3 text-[13px] text-muted">No workbooks yet. Import an Excel workbook (.xlsx) to start: every sheet comes in as a tab.</p>
          : visible.length === 0 ? <p className="p-3 text-[13px] text-muted">No workbook in this folder or tag.</p>
            : (folder ? [folder] : folders).map((f) => {
              const inF = visible.filter((b) => (b.folder?.trim() || NO_FOLDER) === f)
              if (!inF.length) return null
              return (
                <div key={f} className="mb-1">
                  {!folder && folders.length > 1 && <p className="flex items-center gap-1 px-2 pb-0.5 pt-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted"><FolderClosed size={11} /> {f}</p>}
                  {inF.map((b) => (
                    <button key={b.id} type="button" onClick={() => open(b.id)} className={`block w-full rounded-btn px-3 py-2 text-left text-[13px] ${b.id === openId ? 'bg-surface-2 font-semibold text-heading' : 'text-body hover:bg-surface-2'}`}>
                      {b.name}
                      <span className="block text-[11px] font-normal text-muted">Updated {fmtDateTime(b.updated_at)}{b.version > 1 ? ` · version ${b.version}` : ''}{(b.tags ?? []).length ? ` · ${(b.tags ?? []).map((t) => `#${t}`).join(' ')}` : ''}</span>
                    </button>
                  ))}
                </div>
              )
            })}
      {olds.length > 0 && (
        <div className="mt-3 border-t border-line px-2 pt-2">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">Older single tables ({olds.length})</p>
          {olds.map((t) => (
            <div key={t.id} className="flex items-center gap-2 py-1 text-[12px]">
              <span className="min-w-0 flex-1 truncate" title={t.name}>{t.name}</span>
              <button type="button" onClick={() => void moveOld(t)} className="whitespace-nowrap text-[11px] font-semibold text-link">Move into library</button>
            </div>
          ))}
          {onLegacy && <button type="button" onClick={onLegacy} className="mt-1 text-[11px] text-link">Open them as before</button>}
        </div>
      )}
    </Card>
  )

  const searchPane = hits !== null || nameHits.length > 0 ? (
    <Card className="mb-4 p-3">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-[12px] font-semibold text-heading">Results for “{q.trim()}”</p>
        <button type="button" onClick={() => setQ('')} className="text-muted" aria-label="Close search"><X size={14} /></button>
      </div>
      {nameHits.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {nameHits.map((b) => <button key={b.id} type="button" onClick={() => { open(b.id); setQ('') }} className="rounded-btn border border-line px-2 py-1 text-[12px] text-link hover:bg-surface-2">Workbook: {b.name}</button>)}
        </div>
      )}
      {hits === null ? <p className="text-[12px] text-muted">Searching…</p>
        : hits.length === 0 ? <p className="text-[12px] text-muted">No row in any sheet contains it.</p>
          : (
            <div className="max-h-72 space-y-1 overflow-auto">
              {hits.map((h) => (
                <button key={h.row_id} type="button" onClick={() => { open(h.workbook_id, h.sheet_id, q.trim()); setQ('') }} className="block w-full rounded-btn px-2 py-1.5 text-left hover:bg-surface-2">
                  <span className="block text-[11px] text-muted">{h.workbook} › {h.sheet}</span>
                  <span className="block truncate text-[12px] text-body">{h.cells.filter((c) => (c ?? '').trim() !== '').slice(0, 6).join(' · ')}</span>
                </button>
              ))}
              {hits.length >= 200 && <p className="px-2 text-[11px] text-muted">Showing the first 200 rows. Type more to narrow it.</p>}
            </div>
          )}
    </Card>
  ) : null

  return (
    <div>
      {embedded
        ? <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><p className="text-fs-body text-text-muted">Your workbooks, sheets and rows, as in Excel. Only Admins of this company can see them.</p><Button size="sm" onClick={() => fileNew.current?.click()} disabled={!!busy}><Upload size={13} /> Import Excel workbook</Button></div>
        : <PageHeader title="Workbook library" subtitle="Your workbooks, sheets and rows, as in Excel. Only Admins of this company can see them."
            actions={<Button size="sm" onClick={() => fileNew.current?.click()} disabled={!!busy}><Upload size={13} /> Import Excel workbook</Button>} />}
      <input ref={fileNew} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(e) => { void importNew(e.target.files?.[0]); e.target.value = '' }} />
      <input ref={fileVer} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(e) => { void pickVersion(e.target.files?.[0]); e.target.value = '' }} />

      <div className="relative mb-3">
        <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search every workbook and sheet" className="w-full rounded-input border border-line bg-surface py-2 pl-8 pr-3 text-[13px] text-heading outline-none focus:border-acc" />
      </div>
      {busy && <p className="mb-3 rounded-btn bg-surface-2 px-3 py-2 text-[13px] text-body">{busy}</p>}
      {searchPane}

      <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
        {listPane}
        <Card className={`min-w-0 p-3 ${book ? '' : 'hidden lg:block'}`}>
          {!book ? <p className="p-6 text-center text-sm text-muted">Pick a workbook, or import one.</p> : (
            <>
              <button type="button" onClick={() => setOpenId(null)} className="mb-2 flex items-center gap-1 text-[12px] text-link lg:hidden"><ArrowLeft size={12} /> Workbooks</button>
              <div className="mb-2 flex flex-wrap items-start gap-2">
                <div className="min-w-0 flex-1">
                  <h2 className="flex items-center gap-1.5 text-base font-semibold text-heading">{book.name}<button type="button" onClick={rename} className="text-muted hover:text-heading" aria-label="Rename workbook"><Pencil size={12} /></button></h2>
                  <p className="text-[11px] text-muted">
                    <button type="button" onClick={setBookFolder} className="text-link">{book.folder ? `Folder: ${book.folder}` : 'Set folder'}</button>
                    {' · '}<button type="button" onClick={setBookTags} className="text-link">{(book.tags ?? []).length ? (book.tags ?? []).map((t) => `#${t}`).join(' ') : 'Add tags'}</button>
                    {' · '}Version {book.version}{book.file_name ? ` from ${book.file_name}` : ''} · updated {fmtDateTime(book.updated_at)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" variant="secondary" onClick={() => fileVer.current?.click()} disabled={!!busy}><Upload size={12} /> Upload newer version</Button>
                  <Button size="sm" variant="secondary" onClick={() => void downloadBook()} disabled={!!busy}><Download size={12} /> Workbook</Button>
                  <Button size="sm" variant="secondary" onClick={() => void downloadSheet()} disabled={!!busy || !sheet}><Download size={12} /> This sheet</Button>
                  <button type="button" onClick={() => void delBook()} className="rounded-btn px-2 text-muted hover:text-er" aria-label="Delete workbook" title="Delete workbook"><Trash2 size={14} /></button>
                </div>
              </div>

              {pending && (
                <div className="mb-3 rounded-btn border border-line bg-surface-2/60 p-3 text-[12px] text-body">
                  <p className="font-semibold text-heading">Newer version: {pending.fileName}</p>
                  <p className="mt-1">It has {pending.sheets.length} sheet{pending.sheets.length === 1 ? '' : 's'}: {pending.sheets.map((s) => `${s.name} (${s.rows.length.toLocaleString('en-IN')} rows)`).join(', ')}.</p>
                  {(() => {
                    const inc = new Set(pending.sheets.map((s) => s.name.trim().toLowerCase()))
                    const same = sheets.filter((s) => inc.has(s.name.trim().toLowerCase()))
                    const other = sheets.filter((s) => !inc.has(s.name.trim().toLowerCase()))
                    return (
                      <ul className="mt-1 list-disc pl-5">
                        <li><b>Replace</b>: every sheet now in this workbook goes, and the file's sheets take their place.</li>
                        <li><b>Merge</b>: sheets with the same name are replaced{same.length ? ` (${same.map((s) => s.name).join(', ')})` : ' (none match)'}, the file's other sheets are added{other.length ? `, and ${other.map((s) => s.name).join(', ')} stay${other.length === 1 ? 's' : ''} as they are` : ''}.</li>
                      </ul>
                    )
                  })()}
                  <p className="mt-1 text-muted">Edits made here to a sheet that is replaced are lost. Download the workbook first if you need them.</p>
                  <div className="mt-2 flex flex-wrap justify-end gap-2">
                    <Button size="sm" variant="secondary" onClick={() => setPending(null)} disabled={!!busy}>Cancel</Button>
                    <Button size="sm" variant="secondary" onClick={() => void applyVersion('merge')} disabled={!!busy}>Merge</Button>
                    <Button size="sm" onClick={() => void applyVersion('replace')} disabled={!!busy}>Replace</Button>
                  </div>
                </div>
              )}

              <div className="mb-3 flex items-end gap-1 overflow-x-auto border-b border-line">
                {sheets.map((s) => (
                  <div key={s.id} className={`group flex shrink-0 items-center gap-1 rounded-t-btn border border-b-0 px-3 py-1.5 text-[12px] ${s.id === sheetId ? 'border-line bg-surface font-semibold text-heading' : 'border-transparent text-muted hover:text-heading'}`}>
                    <button type="button" onClick={() => { setSheetId(s.id); setJumpFilter(undefined) }} onDoubleClick={() => void renameSheet(s)} title="Double-click to rename">{s.name}</button>
                    {s.id === sheetId && (
                      <>
                        <button type="button" onClick={() => void renameSheet(s)} className="text-muted hover:text-heading" aria-label={`Rename ${s.name}`}><Pencil size={10} /></button>
                        <button type="button" onClick={() => void delSheet(s)} className="text-muted hover:text-er" aria-label={`Delete ${s.name}`}><Trash2 size={10} /></button>
                      </>
                    )}
                  </div>
                ))}
                <button type="button" onClick={() => void addSheet()} className="mb-1 ml-1 flex shrink-0 items-center gap-0.5 text-[12px] font-semibold text-link"><Plus size={12} /> Sheet</button>
              </div>

              {sheet ? (
                <SheetView key={sheet.id} sheet={sheet} initialFilter={jumpFilter}
                  onColumns={(cols) => setSheets((l) => l.map((x) => (x.id === sheet.id ? { ...x, columns: cols } : x)))}
                  onEdited={() => { void touchWorkbook(book.id) }} />
              ) : <p className="p-6 text-center text-sm text-muted">This workbook has no sheets. Add one, or upload a newer version.</p>}
            </>
          )}
        </Card>
      </div>
    </div>
  )
}
