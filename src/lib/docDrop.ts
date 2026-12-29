import { supabase } from './supabaseClient'
import { useAccess } from './access'
import { useMdParts, useSimpleView } from './simpleView'
import { tenantKindIs } from './docDropGate'
import { useAuthStore } from '../store/useAuthStore'
import { useDataStore } from '../store/useDataStore'
import { listFiles, uploadFiles, type SlotKey } from './ffDocs'
import { ruleOf, dropNumbers, sortBooking, sortType, typeLabel, wrongSide, type DropType, type Hit, type Place, type Sorted, type Where } from './dropSort'
import type { Line } from './blParse'

/**
 * Doc Drop (kr/004, SQL 4001): a file dropped on Home is read in this browser, its type and booking worked out (dropSort.ts), and filed by the same doors as an upload on the
 * booking. In doubt it asks, and files nothing before the answer. It never makes an invoice: a purchase invoice is kept as a file only.
 */
export function useDocDrop(): boolean {
  const access = useAccess(), simple = useSimpleView(), parts = useMdParts(), ours = useAuthStore((s) => tenantKindIs(s.companies.find((x) => x.id === s.activeCompanyId)?.name))
  return ours && (simple ? parts.includes('docdrop') : access.loaded && access.can('home.doc_drop.use'))
}

export interface Dropped { file: File; lines: Line[]; method: 'text' | 'ocr'; kind: 'pdf' | 'image' | 'word' | 'excel'; mime: string }
const PAGES = 3
const bare = (l: Line[]) => l.map((x) => x.text).join('').replace(/\s/g, '').length

export async function readDropped(file: File, say: (m: string) => void): Promise<Dropped | { error: string }> {
  if (file.size > 15 * 1024 * 1024) return { error: 'A file can be at most 15 MB.' }
  const { sniff, readWord, readExcel, blockLines } = await import('./siFile')
  const real = await sniff(file)
  if (!real) return { error: 'Only PDF, JPG, PNG, Word (docx) and Excel (xlsx) files can be filed.' }
  const base = { file: file.type === real.mime ? file : new File([file], file.name, { type: real.mime }), kind: real.kind, mime: real.mime }
  try {
    if (real.kind === 'word' || real.kind === 'excel') return { ...base, method: 'text', lines: blockLines(real.kind === 'word' ? await readWord(file) : await readExcel(file)) }
    const { pdfLines, pdfPages, ocrLines } = await import('./blReader')
    // a scan that cannot be read (no connection for the reader) still has its name to go by
    const scan = async (get: () => Promise<(HTMLCanvasElement | Blob)[]>, typed: Line[]) => { try { return await ocrLines(await get(), say) } catch { return typed } }
    if (real.kind === 'pdf') {
      const buf = await file.arrayBuffer(), lines = await pdfLines(buf)
      if (bare(lines) >= 40) return { ...base, method: 'text', lines }
      return { ...base, method: 'ocr', lines: await scan(() => pdfPages(buf, PAGES), lines) }
    }
    return { ...base, method: 'ocr', lines: await scan(async () => [base.file], []) }
  } catch { return { error: 'This file could not be opened. It may be damaged or locked with a password.' } }
}

export async function findBookings(nos: string[]): Promise<Hit[]> {
  if (!nos.length) return []
  const { data, error } = await supabase.rpc('doc_drop_find', { p_nos: nos })
  if (error) throw new Error(error.message)
  return ((data as (Omit<Hit, 'no'> & { no: string })[] | null) ?? [])
}

export interface Verdict { sorted: Sorted; where: Where; /** what is asked; null = file it (when a booking and a type are sure) */ ask: string | null; /** nothing to go by */ lost: boolean }
/** Papers the customer sees on the portal as soon as they stand on an NVOCC booking: a person says yes first. */
const SEEN = new Set(['BL', 'BL draft', 'DO', 'CAN'])
/** What is asked before this kind of paper goes on this booking, whichever way the booking was found; null = nothing against it. */
export function doubtOn(place: Place, type: DropType | null): string | null {
  if (!place.live) return `${place.ref} is closed or cancelled. File it there?`
  if (type && wrongSide(type, place.direction)) return `${typeLabel(type)} is not a paper of an ${place.direction} booking, and ${place.ref} is one. What is it?`
  if (type && place.kind === 'nv' && SEEN.has(ruleOf(type).nv)) return `On ${place.ref} the customer can see the ${ruleOf(type).nv} on their portal. File it?`
  return null
}
export async function judge(d: Dropped): Promise<Verdict> {
  const nos = dropNumbers(d.file.name, d.lines), hits = await findBookings(nos.map((n) => n.no)), blNo = nos.find((n) => n.kind === 'bl')?.no ?? null
  const first = sortType(d.file.name, d.lines, { blNo }), at = sortBooking(nos, hits, first.sure)
  const known = [...at.sure, ...at.maybe]
  const sorted = known.length ? sortType(d.file.name, d.lines, { blNo: nos.filter((n) => n.kind === 'bl').map((n) => n.no).find((n) => hits.some((h) => h.no === n)) ?? blNo, mbl: known.map((p) => p.mbl), hbl: known.map((p) => p.hbl) }) : first
  const where = sorted.sure === first.sure ? at : sortBooking(nos, hits, sorted.sure)
  const place = where.sure[0], type = sorted.sure
  if (!place && !where.maybe.length) return { sorted, where, ask: null, lost: true }
  let ask = where.ask
  if (!ask && !type) ask = sorted.guesses.length > 1 ? `Is this the ${sorted.guesses.slice(0, 2).map((g) => typeLabel(g.type)).join(' or the ')}?` : 'What is this document?'
  if (!ask && place && type) {
    ask = doubtOn(place, type)
  }
  return { sorted, where, ask, lost: false }
}

export interface Filed { logId: string | null; ref: string; to: string; label: string; notes: string[]; at: number }
const folder = (t: string) => t.replace(/[^A-Za-z0-9]+/g, '_'), safe = (n: string) => n.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-120)
const BILLS = new Set<DropType>(['PURCHASE', 'LINE_FREIGHT_INV', 'LINE_LOCAL_INV'])

/** Files one document on one booking, by the same doors as the booking's own upload buttons, and notes it. */
export async function fileOn(d: Dropped, type: DropType, p: Place, how: 'auto' | 'picked', why: string, asked: unknown, say: (m: string) => void): Promise<Filed> {
  const { file } = d, notes: string[] = [], to = p.kind === 'ff' ? `/freight/${encodeURIComponent(p.ref)}` : `/nvocc/${encodeURIComponent(p.ref)}`
  let place: 'ff' | 'nv' | 'purchase', path: string, after: ((logged: string | null) => Promise<void>) | null = null
  if (BILLS.has(type) && (p.kind === 'nv' || type === 'PURCHASE')) {
    if (d.kind === 'word' || d.kind === 'excel') throw new Error('A purchase invoice must be a PDF, JPG or PNG.')
    const { readLineInvoice } = await import('./lineInvoice')
    const bill = (() => { try { return readLineInvoice(d.lines) } catch { return null } })()
    path = `${useAuthStore.getState().activeCompanyId}/purchase-bills/${p.id}/${Date.now()}-${safe(file.name)}`; place = 'purchase'
    const up = await supabase.storage.from('ff-doc-files').upload(path, file, { contentType: d.mime, upsert: false })
    if (up.error) throw new Error(up.error.message)
    const { error } = await supabase.rpc('purchase_doc_add', { p_invoice: null, p_ff: p.kind === 'ff' ? p.id : null, p_booking: p.kind === 'nv' ? p.id : null, p_path: path, p_file_name: file.name, p_vendor: bill?.vendor ?? null, p_vendor_no: bill?.no ?? null })
    if (error) { await supabase.storage.from('ff-doc-files').remove([path]); throw new Error(error.message) }
  } else if (p.kind === 'ff') {
    place = 'ff'
    const before = new Set((await listFiles(p.id)).map((f) => f.id)), err = await uploadFiles(p.id, type as SlotKey, [file], (n) => notes.push(...n))
    if (err) throw new Error(err.replace(`${file.name}: `, ''))
    const files = await listFiles(p.id), mine = files.find((f) => f.slot === type && !before.has(f.id))
    if (!mine) throw new Error('The file went up, but could not be found again. Look on the booking.')
    path = mine.storage_path
    if (type === 'HBL' || type === 'MBL') after = async () => {
      if (!useDataStore.getState().ffShipments.some((s) => s.dbId === p.id)) await useDataStore.getState().fetchFfShipments()
      const ship = useDataStore.getState().ffShipments.find((s) => s.dbId === p.id)
      if (!ship) return
      say('Checking it against the booking…')
      const [{ runBlCheck }, { blState, fillIfClean }, { outcomeText }] = await Promise.all([import('./blReader'), import('./blAuto'), import('./blSync')])
      const got = await runBlCheck(mine, ship, say)
      if (got.error) { notes.push('It could not be checked against the booking by itself.'); return }
      const st = await blState(ship, files), o = await fillIfClean(ship, st)
      if (o) notes.push(outcomeText(o))
      if (st.plan?.issues.length) notes.push(`${st.plan.issues.length} thing${st.plan.issues.length === 1 ? '' : 's'} differ${st.plan.issues.length === 1 ? 's' : ''} from the booking. Look on its Documents tab.`)
    }
  } else {
    place = 'nv'
    const doc = ruleOf(type).nv
    path = `${p.id}/${folder(doc)}/${Date.now()}_${safe(file.name)}`
    if (doc === 'TDS_LETTER') { // 28 Dec (SQL 4014): only a TDS letter goes under it
      const a = await (await import('./tdsLetter')).checkTdsLetter(file, path, { booking: p.id }, { say })
      if (!a.ok) throw new Error(a.why ?? 'This is not the TDS declaration.')
    }
    const up = await supabase.storage.from('booking-documents').upload(path, file, { contentType: d.mime, upsert: false })
    if (up.error) throw new Error(up.error.message)
    const { data, error } = await supabase.from('booking_documents').insert({ booking_id: p.id, doc_type: doc, status: 'uploaded', storage_path: path, uploaded_by: useAuthStore.getState().profile?.name ?? 'Staff', uploaded_at: new Date().toISOString() }).select('id').single()
    if (error) { await supabase.storage.from('booking-documents').remove([path]); throw new Error(error.message) }
    if (doc === 'Master BL') after = async () => {
      const { fillFromLineMbl } = await import('./nvBlFill')
      const got = await fillFromLineMbl((data as { id: string }).id, d.lines, d.method, p.mbl)
      if (got) notes.push(got)
    }
  }
  const { data: logged, error } = await supabase.rpc('doc_drop_log', { p_place: place, p_path: path, p_how: how, p_file: file.name, p_why: why, p_asked: asked ?? null })
  if (error) notes.push('It is filed, but Undo is not there for it. Take it off on the booking if it is wrong.')
  // the check and the fill never undo a filing that went through
  if (after) await after(logged as string | null).catch(() => { notes.push('It could not be checked against the booking by itself.') })
  return { logId: (logged as string | null) ?? null, ref: p.ref, to, label: p.kind === 'nv' && !BILLS.has(type) ? ruleOf(type).nv.replace('TDS_LETTER', 'TDS letter') : typeLabel(type), notes, at: Date.now() }
}

export async function undoFiled(id: string): Promise<{ error?: string; emptied: string[] }> {
  const { data, error } = await supabase.rpc('doc_drop_undo', { p_id: id })
  return error ? { error: error.message, emptied: [] } : { emptied: (data as { emptied?: string[] } | null)?.emptied ?? [] }
}

/** Which files of a booking came in by Doc Drop: row id to who dropped it. Quietly empty while SQL 4001 is not there. */
export async function droppedOn(col: 'ff_shipment_id' | 'booking_id', id: string): Promise<Map<string, string>> {
  const { data } = await supabase.from('doc_drops').select('row_id, how, user_name').eq(col, id).is('undone_at', null)
  return new Map(((data as { row_id: string; how: string; user_name: string }[] | null) ?? []).map((r) => [r.row_id, `${r.how === 'auto' ? 'Auto-filed' : 'Filed'} by Doc Drop, dropped by ${r.user_name}`]))
}
