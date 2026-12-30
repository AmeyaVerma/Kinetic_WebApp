import { useEffect, useState } from 'react'
import type { FfShipment } from '../../lib/types'
import { supabase } from '../../lib/supabaseClient'
import { signedUrl } from '../../lib/ffDocs'
import { openInTab } from '../../lib/openFile'
import { useDataStore } from '../../store/useDataStore'
import { toastError } from '../ui/Toast'

/**
 * Siddharth, 30 Dec: the MBL and the HBL are scanned for Prepaid or Collect and held against the booking; a difference shows on every tab of the booking until one
 * of the two is put right. The BLs are read when they are uploaded; the database compares (SQL 4055). Quiet when they agree or a BL could not be read.
 */
interface Row { bl: 'MBL' | 'HBL'; draft: boolean; file: string; says: 'Prepaid' | 'Collect'; booked: string | null }

export function BlTermsWarning({ shipment: f, canEdit, actor, className = '' }: { shipment: FfShipment; canEdit: boolean; actor: string; className?: string }) {
  const [rows, setRows] = useState<Row[]>([])
  const mbl = f.mblFreightTerms ?? '', hbl = f.hblFreightTerms ?? ''
  useEffect(() => {
    if (!f.dbId) return
    let live = true
    const read = () => void supabase.rpc('bl_terms_check', { p_ff: f.dbId }).then(({ data, error }) => { if (live && !error) setRows((data as Row[] | null) ?? []) })
    read()
    // a BL uploaded while the booking is open is read within a minute
    const t = window.setInterval(() => { if (!document.hidden) read() }, 60_000)
    return () => { live = false; window.clearInterval(t) }
  }, [f.dbId, mbl, hbl])
  const own = (r: Row) => (r.bl === 'MBL' ? mbl : hbl)
  const shown = rows.filter((r) => own(r) !== r.says)
  if (!shown.length) return null
  const wrong = shown.some((r) => r.booked)
  const open = async (r: Row) => {
    const ok = await openInTab(async () => {
      const { data } = await supabase.from('ff_doc_files').select('storage_path').eq('id', r.file).maybeSingle()
      return data?.storage_path ? signedUrl(data.storage_path as string) : null
    }).catch(() => false)
    if (!ok) toastError('The file could not be opened.')
  }
  const use = (r: Row) => useDataStore.getState().updateFfField(f.id, r.bl === 'MBL' ? 'mblFreightTerms' : 'hblFreightTerms', r.says, actor)
  return (
    <div className={`bk-note ${wrong ? 'bk-note-danger' : 'bk-note-warn'} space-y-1 ${className}`} role="alert" data-testid="bl-terms-warning">
      {shown.map((r) => (
        <p key={r.bl} className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>The {r.bl}{r.draft ? ' draft' : ''} says <b>{r.says}</b>, {r.booked ? <>the booking says <b>{r.booked}</b>.</> : <>the booking has no {r.bl} freight terms.</>}</span>
          <button type="button" className="font-semibold underline" onClick={() => void open(r)}>Open the {r.bl}</button>
          {canEdit && <button type="button" className="font-semibold underline" onClick={() => use(r)}>{r.booked ? `Change the booking to ${r.says}` : `Set ${r.says}`}</button>}
        </p>
      ))}
    </div>
  )
}
