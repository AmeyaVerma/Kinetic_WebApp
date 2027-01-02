import { supabase } from './supabaseClient'
import { knownPorts } from './ports'
import { shownNo } from './containerText'
import { listBlChecks } from './blReader'
import { fillXls } from './xlsFill'
import { rowsOf, sheetOf, type Sheet, type Typed } from './odexHbl'

/** The booking's ODeX sheet as its HBL reads now, and what was typed over it. `sheet` is null while no HBL has been read. */
export interface OdexBooking { sheet: Sheet | null; typed: Typed; why: string | null }

export async function loadOdex(ffId: string): Promise<OdexBooking> {
  const [checks, s, c, d] = await Promise.all([
    listBlChecks(ffId),
    supabase.from('ff_shipments').select('mbl_no, mbl_date, hbl_no, hbl_date, port_of_loading, origin, destination, fpod, mode').eq('id', ffId).maybeSingle(),
    supabase.from('ff_containers').select('container_no').eq('ff_shipment_id', ffId),
    supabase.from('ff_doc_drafts').select('payload').eq('ff_shipment_id', ffId).eq('slot', 'ODEX_HBL').maybeSingle(),
  ])
  const f = s.data as Record<string, string | null> | null, p = await knownPorts([f?.port_of_loading, f?.origin, f?.destination, f?.fpod])
  const bad = s.error ?? c.error ?? p.error ?? d.error
  if (bad || !s.data) return { sheet: null, typed: {}, why: bad?.message ?? 'The booking could not be read. Try again.' }
  const typed = ((d.data as { payload: { typed?: Typed } } | null)?.payload.typed) ?? {}
  const read = checks.find((x) => x.slot === 'HBL')?.read
  if (!read) return { sheet: null, typed, why: 'Upload the HBL first. The sheet is filled from it.' }
  const b = s.data as Record<string, string | null>
  const sheet = sheetOf(read, { mblNo: b.mbl_no, mblDate: b.mbl_date || (checks.find((x) => x.slot === 'MBL')?.read?.bl_date ?? null), hblNo: b.hbl_no, hblDate: b.hbl_date, pol: b.port_of_loading || b.origin, pod: b.destination, fpod: b.fpod, mode: b.mode,
    boxes: ((c.data as { container_no: string | null }[] | null) ?? []).map((x) => shownNo(x.container_no)) }, p.data)
  return sheet.boxes.length ? { sheet, typed, why: null } : { sheet: null, typed, why: 'No container could be read on the HBL. Check it under BL check, or upload a clearer copy.' }
}

export async function saveOdexTyped(ffId: string, typed: Typed): Promise<string | null> {
  const { error } = await supabase.rpc('save_ff_doc_draft', { p_ff: ffId, p_kind: 'ODEX_HBL', p_payload: { typed } })
  return error?.message ?? null
}

/** ODeX's own template with this booking's rows in it: the .xls that is uploaded on ODeX. */
export async function odexFile(sheet: Sheet): Promise<Blob> {
  const r = await fetch('/odex/hbl-upload.xls')
  if (!r.ok) throw new Error('The ODeX template did not load. Try again.')
  return new Blob([fillXls(new Uint8Array(await r.arrayBuffer()), 2, rowsOf(sheet)) as BlobPart], { type: 'application/vnd.ms-excel' })
}
