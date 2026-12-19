/**
 * Feature 10 (19 Dec): what Kinetic's side of the top-bar search reads from the database. The matching rules are in klSearch.ts.
 *
 * NVOCC bookings, parties and agents are small lists, so each is read once (columns without any money) and kept for a short
 * while; matching them in the browser is what lets a box number inside a booking's container list, a vessel and voyage typed
 * together, or a party name with a typing slip be found. BLs, invoices and fleet boxes are looked up by the longest word typed.
 * Every read is kept to the open company (tenant), and row security still applies on top.
 */
import { supabase } from '../../lib/supabaseClient'
import { klCompact, klMatchAgents, klMatchBookings, klMatchParties, klNumberNeedle, klWords, type KlAgentRow, type KlBookingRow, type KlHit, type KlPartyRow } from './klSearch'

const BOOKING_COLUMNS =
  'id, booking_ref, direction, workflow_status, booking_party_name, shipper, consignee, pol, pod, vessel_name, voyage_no, mbl_no, hbl_no, igm_no, do_number, sb_number, customer_reference, container_nos, container_details, voided, cancelled, created_at, booking_containers(containers(container_no))'

type Cached<T> = { key: string; at: number; rows: Promise<T[]> }
const BOOKINGS_TTL = 60_000
const LISTS_TTL = 5 * 60_000
let bookingCache: Cached<KlBookingRow> | null = null
let partyCache: Cached<KlPartyRow> | null = null
let agentCache: Cached<KlAgentRow> | null = null

function cached<T>(c: Cached<T> | null, key: string, ttl: number, load: () => Promise<T[]>): Cached<T> {
  if (c && c.key === key && Date.now() - c.at < ttl) return c
  const next: Cached<T> = { key, at: Date.now(), rows: Promise.resolve([] as T[]) }
  // A failed read is not kept: the next search asks again.
  next.rows = load().catch(() => { next.at = 0; return [] as T[] })
  return next
}

/** Read up to 5,000 rows in pages of 1,000 (the database hands out 1,000 at a time). */
async function paged<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; from < 5000; from += 1000) {
    const { data, error } = await page(from, from + 999)
    if (error) throw error
    const rows = (data as T[]) ?? []
    out.push(...rows)
    if (rows.length < 1000) break
  }
  return out
}

function bookingIndex(tenant: string): Promise<KlBookingRow[]> {
  bookingCache = cached(bookingCache, tenant, BOOKINGS_TTL, () =>
    paged<KlBookingRow>((a, b) =>
      supabase.from('bookings').select(BOOKING_COLUMNS).eq('tenant_id', tenant).eq('module', 'nvocc').not('is_test', 'is', true).order('created_at', { ascending: false }).range(a, b),
    ),
  )
  return bookingCache.rows
}

function partyIndex(tenant: string): Promise<KlPartyRow[]> {
  partyCache = cached(partyCache, tenant, LISTS_TTL, () =>
    paged<KlPartyRow>((a, b) =>
      supabase.from('parties').select('id, code, display_name, legal_name, city, gstin, aliases_text').eq('tenant_id', tenant).is('merged_into', null).order('display_name').range(a, b),
    ),
  )
  return partyCache.rows
}

function agentIndex(tenant: string): Promise<KlAgentRow[]> {
  agentCache = cached(agentCache, tenant, LISTS_TTL, () =>
    paged<KlAgentRow>((a, b) => supabase.from('agents').select('id, code, name, legal_name, country, city').not('is_test', 'is', true).order('name').range(a, b)),
  )
  return agentCache.rows
}

/** Forget the cached lists (after a company switch, or when a test wants fresh reads). */
export function klSearchForget(): void {
  bookingCache = null
  partyCache = null
  agentCache = null
}

/* eslint-disable @typescript-eslint/no-explicit-any */
async function blHits(word: string, tenant: string, cap: number): Promise<KlHit[]> {
  const { data } = await supabase
    .from('bls')
    .select('booking_id, bl_number, mbl_number, carrier_booking_no, lifecycle, role, bookings(booking_ref)')
    .eq('tenant_id', tenant)
    .or(`bl_number.ilike.%${word}%,mbl_number.ilike.%${word}%,carrier_booking_no.ilike.%${word}%`)
    .limit(cap)
  return ((data as any[]) ?? []).map((r) => {
    const via = klCompact(r.bl_number).includes(word) ? '' : klCompact(r.mbl_number).includes(word) ? `MBL ${r.mbl_number}` : klCompact(r.carrier_booking_no).includes(word) ? `Carrier booking no. ${r.carrier_booking_no}` : ''
    return {
      id: `${r.booking_id}-${r.bl_number}`,
      group: 'Bills of Lading' as const,
      title: r.bl_number ?? r.mbl_number ?? 'BL',
      subtitle: [r.bookings?.booking_ref, r.role, r.lifecycle, via].filter(Boolean).join(' · '),
      to: `/nvocc/${r.bookings?.booking_ref ?? r.booking_id}?tab=documents`,
    }
  })
}

async function invoiceHits(word: string, tenant: string, cap: number): Promise<KlHit[]> {
  const { data } = await supabase
    .from('invoices')
    .select('id, invoice_no, proforma_no, erp_ref, type, status, party_name, booking_id, ff_shipment_id, customer_po_number, bookings(booking_ref), ff_shipments(ref)')
    .eq('tenant_id', tenant)
    .is('deleted_at', null)
    .or(`invoice_no.ilike.%${word}%,proforma_no.ilike.%${word}%,erp_ref.ilike.%${word}%,customer_po_number.ilike.%${word}%`)
    .order('created_at', { ascending: false })
    .limit(cap)
  return ((data as any[]) ?? []).map((r) => {
    const title = r.invoice_no || r.proforma_no || r.erp_ref || 'Invoice'
    const also = r.invoice_no && r.proforma_no && klCompact(r.proforma_no).includes(word) && !klCompact(r.invoice_no).includes(word) ? `Proforma ${r.proforma_no}` : ''
    return {
      id: r.id,
      group: 'Invoices' as const,
      title,
      subtitle: [r.type, r.status, also, r.bookings?.booking_ref ?? r.ff_shipments?.ref, r.party_name, r.customer_po_number && klCompact(r.customer_po_number).includes(word) ? `PO ${r.customer_po_number}` : ''].filter(Boolean).join(' · '),
      to: r.ff_shipment_id ? `/freight/${r.ff_shipments?.ref ?? r.ff_shipment_id}?tab=invoicing` : r.booking_id ? `/nvocc/${r.bookings?.booking_ref ?? r.booking_id}?tab=invoicing` : '/accounts',
    }
  })
}

async function fleetHits(word: string, tenant: string, cap: number): Promise<KlHit[]> {
  const { data } = await supabase.from('containers').select('id, container_no, fleet_status, current_port, port').eq('tenant_id', tenant).ilike('container_no', `%${word}%`).limit(cap)
  return ((data as any[]) ?? []).map((r) => ({
    id: r.id,
    group: 'Containers' as const,
    title: r.container_no,
    subtitle: ['Kinetic box', r.fleet_status, r.current_port ?? r.port].filter(Boolean).join(' · '),
    to: `/fleet/${r.container_no}`,
  }))
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export type KlSearchResult = { bookings: KlHit[]; boxes: KlHit[]; fleet: KlHit[]; bls: KlHit[]; invoices: KlHit[]; parties: KlHit[]; agents: KlHit[] }

/**
 * Everything Kinetic's own records give for a search. One failed read leaves its group empty and the rest still show.
 * Invoices are asked for only when the user may see invoices (the same tick the rest of the ERP uses).
 */
export async function klSearchAll(q: string, tenant: string, cap: number, canSeeInvoices: boolean): Promise<KlSearchResult> {
  const words = klWords(q)
  const empty: KlSearchResult = { bookings: [], boxes: [], fleet: [], bls: [], invoices: [], parties: [], agents: [] }
  if (!tenant || words.length === 0) return empty
  // Numbers are looked up by the whole number typed (spaces and dashes taken out), else by the longest word; only letters and
  // digits reach the database filter.
  const word = klNumberNeedle(q) ?? words[0].replace(/[^A-Z0-9]/g, '')
  const numberish = word.length >= 3
  const safe = <T,>(p: Promise<T>, fallback: T): Promise<T> => p.catch(() => fallback)
  const [bookingRows, partyRows, agentRows, bls, invoices, fleet] = await Promise.all([
    safe(bookingIndex(tenant), [] as KlBookingRow[]),
    safe(partyIndex(tenant), [] as KlPartyRow[]),
    safe(agentIndex(tenant), [] as KlAgentRow[]),
    numberish ? safe(blHits(word, tenant, cap), []) : Promise.resolve([] as KlHit[]),
    numberish && canSeeInvoices ? safe(invoiceHits(word, tenant, cap), []) : Promise.resolve([] as KlHit[]),
    numberish && /\d/.test(word) ? safe(fleetHits(word, tenant, cap), []) : Promise.resolve([] as KlHit[]),
  ])
  const nv = klMatchBookings(bookingRows, q, cap)
  return { ...nv, fleet, bls, invoices, parties: klMatchParties(partyRows, q, cap), agents: klMatchAgents(agentRows, q, cap) }
}
