import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { useCompanyKind } from '../../../lib/company'
import { useFeature } from '../../../lib/features'
import { compareSi, markOf, SI_READER, siSum, type BlSide, type SiMark, type SiRead } from '../../../lib/siRead'

/** One SI on the booking: put up by us, or sent by the customer through the portal (SQL 3741). */
export interface SiFile { id: string; source: 'staff' | 'customer'; path: string; name: string; by: string; at: string | null; /** the one House BL it is for; null: all of them */ bl_id: string | null; read: SiRead | null; reader: number | null; method: 'text' | 'ocr' | null }

/** Kinetic, once the switch is on. RKS counts every switch as on, so the company is asked too. */
export function useSiOn(): boolean { const on = useFeature('bl_si_compare'); return useCompanyKind() === 'kinetic' && on }

export async function siBlob(path: string): Promise<Blob | null> {
  const { data, error } = await supabase.storage.from('booking-documents').download(path)
  return error ? null : data
}

/** The SI that counts for one BL: the newest that is for it or for all BLs. It is read once by itself, and the reading is kept for everybody. */
export function useSi(bookingId: string | undefined, blId: string, canWrite: boolean) {
  const on = useSiOn()
  const [got, setGot] = useState<{ files: SiFile[]; marks: SiMark[] } | null>(null), [failed, setFailed] = useState(false), [reading, setReading] = useState(''), [err, setErr] = useState('')
  const tried = useRef(''), live = useRef(true)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const reload = useCallback(async () => {
    if (!on || !bookingId) return null
    const { data, error } = await supabase.rpc('kl_si_list', { p_booking: bookingId })
    if (!live.current) return null
    setFailed(!!error)
    if (error) return null
    const x = (data as { files: SiFile[]; marks: SiMark[] } | null) ?? { files: [], marks: [] }
    // a reading made here and not kept (a person who may only look) is not lost by reading the list again
    setGot((old) => ({ marks: x.marks, files: x.files.map((f) => (f.read ? f : { ...f, ...(({ read, reader, method }) => ({ read, reader, method }))(old?.files.find((o) => o.id === f.id) ?? f) })) }))
    return x
  }, [on, bookingId])
  useEffect(() => { void reload() }, [reload])
  const mine = useMemo(() => (got?.files ?? []).filter((f) => !f.bl_id || f.bl_id === blId), [got, blId]), file = mine[0] ?? null
  const read = useCallback(async (f: SiFile) => {
    setErr(''); setReading('Reading the SI…')
    const blob = await siBlob(f.path), { readSiBlob } = await import('../../../lib/siFile')
    const r = blob ? await readSiBlob(blob, (m) => { if (live.current) setReading(m) }) : { error: 'The SI could not be opened just now.' }
    if (!live.current) return
    setReading('')
    if ('error' in r) { setErr(r.error); return }
    setGot((old) => old && { ...old, files: old.files.map((x) => (x.id === f.id ? { ...x, read: r.read, reader: SI_READER, method: r.method } : x)) })
    if (canWrite) await supabase.rpc('kl_si_read_save', { p_file: f.id, p_reader: SI_READER, p_read: r.read, p_method: r.method })
  }, [canWrite])
  useEffect(() => { if (file && (!file.read || (file.reader ?? 0) < SI_READER) && tried.current !== file.id) { tried.current = file.id; void read(file) } }, [file, read])
  const again = useCallback(() => { if (file) void read(file) }, [file, read])
  return { on, ready: !!got, failed, file, older: mine.length - 1, marks: got?.marks ?? [], reading, err, reload, again }
}
export type SiData = ReturnType<typeof useSi>

/** What differs, for one BL as it stands now. null: no SI, or it is not read yet. */
export function siAgainst(si: SiData, blId: string, side: BlSide | null) {
  if (!si.file?.read || !side) return null
  const items = compareSi(si.file.read, side)
  return { items, sum: siSum(items, blId, si.marks), markOf: (i: (typeof items)[number]) => markOf(i, blId, si.marks) }
}
export type SiCompare = NonNullable<ReturnType<typeof siAgainst>>
