import { useMelts } from '../../ui/useTouches'
import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { useFeature } from '../../../lib/features'
import { READER_VERSION } from '../../../lib/blParse'
import type { Booking } from '../../../lib/types'
import type { BlRead, BlResult } from '../../../lib/blReader'
import { toastOk } from '../../ui/Toast'
import { CheckRow } from './parts'

/**
 * SQL 3678 (D14): the line's own MBL, filed on the booking as "Master BL", against our House BLs together. It reads the newest file by itself, once; Check again compares it with the BLs as they
 * stand now. It only says what differs: nothing waits for it, and nothing on our BL changes.
 */
interface Doc { id: string; storage_path: string; uploaded_at: string | null }
interface Kept { document_id: string; read: BlRead; results: BlResult[]; mismatches: number; status: string }
const say = (r: BlResult) => (r.detail ? `${r.label}: ${r.detail}` : `${r.label}: MBL ${r.bl ?? 'blank'}, ours ${r.booking || 'blank'}`)

export function LineMblCheck({ booking, canWrite }: { booking: Booking; canWrite: boolean }) {
  const on = useFeature('bl_check'), id = booking.dbId
  const [doc, setDoc] = useState<Doc | null>(null), [kept, setKept] = useState<Kept | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState(''), tried = useRef('')
  const load = useCallback(async () => {
    if (!on || !id) return null
    const { data: d } = await supabase.from('booking_documents').select('id, storage_path, uploaded_at').eq('booking_id', id).eq('doc_type', 'Master BL').not('storage_path', 'is', null).order('uploaded_at', { ascending: false }).limit(1).maybeSingle()
    const file = d as Doc | null
    const { data: k } = file ? await supabase.from('nv_bl_checks').select('document_id, read, results, mismatches, status').eq('document_id', file.id).order('created_at', { ascending: false }).limit(1).maybeSingle() : { data: null }
    setDoc(file); setKept(k as Kept | null)
    return { file, kept: k as Kept | null }
  }, [on, id])
  const check = useCallback(async (file: Doc, old: Kept | null) => {
    setBusy(true); setErr('')
    try {
      let read = old?.read && (old.read._v ?? 0) >= READER_VERSION ? old.read : null, method = old?.read?._method ?? 'text'
      if (!read) {
        const { data: link } = await supabase.storage.from('booking-documents').createSignedUrl(file.storage_path, 300)
        if (!link) throw new Error('The MBL file could not be opened.')
        const { readBlFile } = await import('../../../lib/blReader')
        const got = await readBlFile({ slot: 'MBL', storage_path: file.storage_path, file_name: file.storage_path, content_type: null }, { lineName: undefined, carrierName: booking.shippingLine ?? '', hblNo: undefined, mblNo: booking.mblNo ?? undefined, bookingType: booking.direction === 'Import' ? 'Import' : 'Export' }, undefined, link.signedUrl)
        if ('error' in got) throw new Error(got.error)
        read = got.read; method = got.method
      }
      if (method === 'text') { // SQL 4001: the booking's empty fields are filled from it, noted before and after
        const { fillFromRead } = await import('../../../lib/nvBlFill')
        const got = await fillFromRead(file.id, read).catch(() => null)
        if (got) toastOk(got)
      }
      const { error } = await supabase.rpc('save_nv_bl_check', { p_doc: file.id, p_read: read, p_method: method })
      if (error) throw new Error(error.message)
      await load()
    } catch (e) { setErr(e instanceof Error ? e.message : 'The MBL could not be read just now.') }
    setBusy(false)
  }, [booking.shippingLine, booking.mblNo, booking.direction, load])
  useEffect(() => { void load().then((x) => { if (x?.file && !x.kept && canWrite && tried.current !== x.file.id) { tried.current = x.file.id; void check(x.file, null) } }) }, [load, canWrite, check])
  const row = useRef<HTMLDivElement>(null)
  useMelts(row, kept && !busy ? kept.results.filter((r) => r.status === 'differs').map((r) => r.label) : null, id)
  if (!on || !doc) return null
  const wrong = kept?.results.filter((r) => r.status === 'differs') ?? [], unread = kept?.results.filter((r) => r.status === 'unreadable') ?? []
  const text = err || (busy ? 'Reading the MBL…' : !kept ? 'Not checked yet' : wrong.length ? `${wrong.length === 1 ? 'One thing differs' : `${wrong.length} things differ`}. ${wrong.map(say).join('. ')}.`
    : unread.length ? `Nothing differs. Could not be read, please look: ${unread.map((r) => r.label).join(', ')}.` : 'Agrees with our House BLs')
  return <div ref={row}><CheckRow id="line-mbl" mark={kept && !wrong.length && !unread.length && !err ? 'ok' : 'note'} fold={false} title="The line's MBL" text={text}
    action={canWrite && !busy ? <button type="button" className="blm-btn" aria-label="Check the line's MBL again" onClick={() => void check(doc, kept)}>{kept ? 'Check again' : 'Check'}</button> : undefined} /></div>
}
