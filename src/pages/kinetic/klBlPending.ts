import { supabase } from '../../lib/supabaseClient'
import { saveTick } from '../../components/kinetic/klLifecycleSteps'
import { loadBookingStatuses } from './klBookings'
import {
  KL_BL_ACTION_LABEL, KL_BL_DONE_KEY, KL_BL_KIND_LABEL, KL_BL_READ_KEYS, klBlPendingRows,
  type KlBlAction, type KlBlpBl, type KlBlpBooking, type KlBlpRow,
} from './klBlPendingRules'

/**
 * BL pending (change 11, 19 Dec), Kinetic NVOCC side: the reads behind the list and the Home card, and the "mark done" save.
 * No money is read or written here, for anyone. Test bookings are left out, like on Home. No database change: the dates go to
 * booking_milestones (lc_ keys, the Lifecycle's own table), files to booking_documents (the booking's Document centre).
 */

const MARK_KEYS = ['vessel_sailed', 'vessel_arrived', 'discharge', 'delivery', 'empty_return']

/** One read in parts of 150 ids, so a long list never makes an address too long for the server. */
async function inParts<T>(ids: string[], read: (part: string[]) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await read(ids.slice(i, i + 150))
    if (!error) out.push(...((data ?? []) as T[]))
  }
  return out
}
const day = (v: string | null | undefined) => (v ? v.slice(0, 10) : null)
const norm = (v: string | null | undefined) => (v ?? '').trim().toUpperCase()

type RawBooking = {
  id: string; booking_ref: string | null; direction: string | null; booking_party_name: string | null; consignee: string | null
  eta: string | null; etd: string | null; vessel_legs: { etaDestination?: string | null }[] | null; hbl_no: string | null; mbl_no: string | null
  hbl_date: string | null; mbl_date: string | null; arrival_date: string | null; shipped_on_board: string | null
  cancelled: boolean | null; voided: boolean | null; container_details: { containerNo?: string | null }[] | null
}

/** Today in India (yyyy-mm-dd). */
export const blpToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())

/** Every NVOCC booking's BL facts, built for the rules. Cancelled, voided and test bookings are not read at all. */
export async function loadKlBlBookings(company: string | null): Promise<{ bookings: KlBlpBooking[]; error: string | null }> {
  let q = supabase.from('bookings')
    .select('id, booking_ref, direction, booking_party_name, consignee, eta, etd, vessel_legs, hbl_no, mbl_no, hbl_date, mbl_date, arrival_date, shipped_on_board, cancelled, voided, container_details')
    .eq('module', 'nvocc').eq('is_test', false).eq('cancelled', false).order('created_at', { ascending: false }).limit(5000)
  if (company) q = q.eq('tenant_id', company)
  const { data, error } = await q
  if (error) return { bookings: [], error: error.message }
  const raw = ((data ?? []) as RawBooking[]).filter((r) => !r.voided)
  const ids = raw.map((r) => r.id)
  if (!ids.length) return { bookings: [], error: null }

  type Bl = { booking_id: string; role: string; bl_number: string | null; bl_type: string | null; status: string | null; issued_at: string | null }
  type Ms = { booking_id: string; key: string; completed_at: string | null }
  type Chk = { booking_id: string; hbl_surrendered_at: string | null; line_do_received_at: string | null }
  type Do = { booking_id: string; voided_at: string | null }
  type Mark = { booking_id: string; key: string; container_no: string; completed_at: string | null }
  type Bc = { booking_id: string; container_id: string; released_at: string | null }
  const [st, bls, ms, chk, dos, marks, bcs] = await Promise.all([
    loadBookingStatuses(ids),
    inParts<Bl>(ids, (p) => supabase.from('bls').select('booking_id, role, bl_number, bl_type, status, issued_at').in('booking_id', p)),
    inParts<Ms>(ids, (p) => supabase.from('booking_milestones').select('booking_id, key, completed_at').in('key', KL_BL_READ_KEYS).in('booking_id', p)),
    inParts<Chk>(ids, (p) => supabase.from('kl_do_checks').select('booking_id, hbl_surrendered_at, line_do_received_at').in('booking_id', p)),
    inParts<Do>(ids, (p) => supabase.from('kl_delivery_orders').select('booking_id, voided_at').in('booking_id', p)),
    inParts<Mark>(ids, (p) => supabase.from('container_activity_marks').select('booking_id, key, container_no, completed_at').in('key', MARK_KEYS).in('booking_id', p)),
    inParts<Bc>(ids, (p) => supabase.from('booking_containers').select('booking_id, container_id, released_at').in('booking_id', p)),
  ])
  const cids = [...new Set(bcs.filter((r) => !r.released_at).map((r) => r.container_id))]
  const cs = await inParts<{ id: string; container_no: string }>(cids, (p) => supabase.from('containers').select('id, container_no').in('id', p))
  const noOf = new Map(cs.map((c) => [c.id, norm(c.container_no)]))

  const group = <T extends { booking_id: string }>(l: T[]) => { const m = new Map<string, T[]>(); for (const r of l) m.set(r.booking_id, [...(m.get(r.booking_id) ?? []), r]); return m }
  const blsBy = group(bls), msBy = group(ms), marksBy = group(marks), bcsBy = group(bcs.filter((r) => !r.released_at))
  const chkBy = new Map(chk.map((c) => [c.booking_id, c]))
  const doBy = new Set(dos.filter((d) => !d.voided_at).map((d) => d.booking_id))

  const bookings = raw.map((r): KlBlpBooking => {
    const direction = r.direction === 'Import' ? 'Import' : 'Export'
    const ticks: Record<string, string> = {}
    for (const m of msBy.get(r.id) ?? []) if (m.completed_at) ticks[m.key] = m.completed_at.slice(0, 10)
    const bm = marksBy.get(r.id) ?? []
    const first = (keys: string[]) => bm.filter((m) => keys.includes(m.key) && m.completed_at).map((m) => m.completed_at!.slice(0, 10)).sort()[0] ?? null
    // the boxes on the booking: allocated (not released) and typed in the container list
    const boxes = [...new Set([
      ...(bcsBy.get(r.id) ?? []).map((x) => noOf.get(x.container_id) ?? ''),
      ...(Array.isArray(r.container_details) ? r.container_details : []).map((c) => norm(c?.containerNo)),
    ].filter((n) => !!n && n !== '—'))]
    const finished = new Set(bm.filter((m) => (m.key === 'delivery' || m.key === 'empty_return') && m.completed_at).map((m) => norm(m.container_no)))
    const legs = Array.isArray(r.vessel_legs) ? r.vessel_legs : []
    const c = chkBy.get(r.id)
    return {
      id: r.id, ref: r.booking_ref ?? '', direction,
      customer: (direction === 'Import' ? r.consignee || r.booking_party_name : r.booking_party_name) ?? '',
      status: st.map.get(r.id)?.status ?? '', cancelled: !!r.cancelled || !!r.voided,
      eta: r.eta, legEta: legs.length ? legs[legs.length - 1]?.etaDestination ?? null : null, etd: r.etd,
      hblNo: r.hbl_no, mblNo: r.mbl_no, hblDate: r.hbl_date, mblDate: r.mbl_date, arrivalDate: r.arrival_date, shippedOnBoard: day(r.shipped_on_board),
      bls: (blsBy.get(r.id) ?? []).map((x): KlBlpBl => ({ role: x.role, blNumber: x.bl_number, blType: x.bl_type, status: x.status, issuedAt: x.issued_at })),
      ticks, doHblOk: !!c?.hbl_surrendered_at, doLineOk: !!c?.line_do_received_at, doIssued: doBy.has(r.id),
      sailedOn: first(['vessel_sailed']), arrivedOn: first(['vessel_arrived', 'discharge']),
      boxesDone: boxes.length > 0 && boxes.every((n) => finished.has(n)),
    }
  })
  return { bookings, error: null }
}

/** The BL pending list for today. */
export async function loadKlBlPending(company: string | null): Promise<{ rows: KlBlpRow[]; error: string | null }> {
  const r = await loadKlBlBookings(company)
  return { rows: r.error ? [] : klBlPendingRows(r.bookings, blpToday()), error: r.error }
}

/** The file kind an upload is filed under on the booking (Document centre). */
export const blpDocType = (action: KlBlAction): string => (action === 'obl_received' ? 'OBL scan' : action === 'line_released' ? 'Line MBL release copy' : 'BL surrender copy')

/**
 * Mark one row done: the optional file first (so a failed upload saves nothing), then the date on the Lifecycle step. Then, best
 * effort: on an import OBL the DO desk's own "HBL surrendered" tick (only for people the DO desk lets tick it), and a note on the
 * booking's Comments saying how it was let go, since the Lifecycle keeps only the date.
 */
export async function markKlBlDone(p: {
  row: KlBlpRow; action: KlBlAction; day: string; by: string | null; file: File | null; doDesk: boolean
}): Promise<{ error: string | null; warning: string | null }> {
  const { row, action, day: d, by, file } = p
  let filed = false
  if (file) {
    const docType = blpDocType(action)
    const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
    const path = `${row.bookingId}/${docType.replace(/\s+/g, '_')}/${Date.now()}_${safe}`
    const up = await supabase.storage.from('booking-documents').upload(path, file, { contentType: file.type || undefined })
    if (up.error) return { error: `The file did not upload, so nothing was saved: ${up.error.message}`, warning: null }
    const ins = await supabase.from('booking_documents').insert({ booking_id: row.bookingId, doc_type: docType, status: 'uploaded', storage_path: path, uploaded_by: by, uploaded_at: new Date().toISOString() })
    if (ins.error) {
      await supabase.storage.from('booking-documents').remove([path])
      return { error: `The file could not be filed on the booking, so nothing was saved: ${ins.error.message}`, warning: null }
    }
    filed = true
  }
  const err = await saveTick(row.bookingId, KL_BL_DONE_KEY[row.kind], d, by)
  if (err) return { error: filed ? `The file is on the booking, but the date was not saved: ${err}` : err, warning: null }

  const warnings: string[] = []
  if (action === 'obl_received' && p.doDesk) {
    const r = await supabase.rpc('kl_set_do_check', { p_booking: row.bookingId, p_check: 'hbl_surrendered', p_done: true })
    if (r.error) warnings.push('The DO desk tick "HBL surrendered" was not set; tick it on the DO desk.')
  }
  const what = `${KL_BL_KIND_LABEL[row.kind]}${row.blNos.length ? ` ${row.blNos.join(', ')}` : ''}`
  const [y, m, dd] = d.split('-')
  const note = `BL pending: ${what} marked "${KL_BL_ACTION_LABEL[action]}" on ${dd}/${m}/${y}.${filed ? ` ${blpDocType(action)} attached.` : ''}`
  const c = await supabase.rpc('add_record_comment', { p_table: 'bookings', p_record: row.bookingId, p_body: note, p_mentions: [] })
  if (c.error) warnings.push('The note on Comments was not added.')
  return { error: null, warning: warnings.length ? warnings.join(' ') : null }
}
