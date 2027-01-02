import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { portsOfBooking } from '../../../lib/ports'
import { COMPANY_PUBLIC_COLS } from '../../../lib/identity'
import type { Booking } from '../../../lib/types'
import { buildBlSnapshot, type CompanySettingsLite } from '../../../lib/pdf/buildBlSnapshot'
import type { BlSnapshot } from '../../../lib/pdf/blSnapshot'
import { consigneeBox, notifyBox } from '../../../lib/pdf/blRoute'
import { blLane, blNumberLaneProblem, portLocode, type PortRow } from '../../../lib/pdf/klBlNumber'
import { KL_SELF_DELIVERY_AGENT } from '../../../lib/pdf/klBlCargo'
import { agentBoxText } from '../../../lib/pdf/docVersions'
import type { BlEdits } from '../../../lib/pdf/klBlEdits'
import type { BlType } from '../../../lib/pdf/strings/bl'
import { ownPortAt, type OwnPort } from '../../../lib/klOwnPorts'
import { todayIst } from '../../../pages/kinetic/klHomeData'
import { loadOwnPorts } from '../useOwnPorts'
import { useDataStore } from '../../../store/useDataStore'
import { readKlBoxes } from '../../../lib/klBoxesRead'
import type { BoxDays } from '../../../lib/blWarn'
import { fleetType } from '../../../lib/pdf/klBlCargo'

export interface KlBlRow {
  id: string; role: 'House' | 'Master'; bl_number: string | null; bl_type: BlType; print_mode: 'Original' | 'Scan'
  status: 'Draft' | 'Issued' | 'Released' | 'Cancelled'; issued_at: string | null; version: number
  mbl_number: string | null; carrier_name: string | null; carrier_booking_no: string | null; master_bl_id: string | null
  current_fields: Record<string, unknown> | null
}
export interface BlVersion { id: string; equipment_group: string; version: number; file_name: string | null; storage_path: string | null; generated_at: string }

interface Stamp { by: string | null; at: string | null; reason?: string | null }
/** What the server says is still open on the booking's BLs (kl_bl_checks). */
export interface BlChecks {
  /** changes when anything the BLs take from the booking changes */ booking_stamp?: string
  paid: { problem: string | null; paid_on: string | null; passed: Stamp | null; asked: (Stamp & { id: string }) | null }
  mto: { problem: string | null; certificate: string | null; insurance: string | null }
  booking: string[]
  /** the containers of the booking do not add up to its weight (SQL 3562): said, never a stop, because the BL may say it right */ weight?: string | null
  bls: { bl_id: string; sob: string | null; sob_problem: string | null; mto_pass: Stamp | null; sign: { state: 'none' | 'waiting' | 'approved' | 'changed' | 'rejected'; approval_id: string | null; asked_by: string | null; asked_at: string | null; by: string | null; at: string | null; reason: string | null } | null }[]
}

/**
 * Creates the draft with its permanent number (Kinetic: KL + POL + POD + 6 digits). `number`: the House BL number the booking already has, used instead of the next one;
 * without it the database gives the running number. `seen`: how many House BLs the screen showed when it was pressed, so that two people never make one each.
 */
export async function addKlBl(booking: Booking, role: 'House' | 'Master', by: string | null, o: { number?: string | null; seen?: number } = {}): Promise<{ id: string } | { error: string }> {
  if (!booking.dbId) return { error: 'This booking is not saved yet.' }
  const { data: ports, error: portErr } = await portsOfBooking(booking)
  if (portErr) return { error: 'The ports of this booking could not be read just now. Nothing was made. Try again.' }
  // A port without a code stops here: no guess.
  const lane = blLane(booking, ports)
  if ('problem' in lane) return { error: lane.problem }
  if (role === 'House' && o.seen !== undefined) {
    const { data: there, error: e } = await supabase.from('bls').select('bl_number').eq('booking_id', booking.dbId).eq('role', 'House').neq('status', 'Cancelled')
    if (e) return { error: 'The BLs of this booking could not be read just now. Nothing was made. Try again.' }
    if (there.length > o.seen) return { error: `Somebody made House BL ${there.map((x) => (x as { bl_number: string | null }).bl_number).filter(Boolean).join(', ')} on this booking just now. Reload the page and look at it first.` }
  }
  let no = role === 'House' ? o.number : null
  if (no) {
    const wrong = blNumberLaneProblem(no, booking, ports)
    if (wrong) return { error: `${no} is for another port of loading or discharge than this booking. Correct the ports or the House BL number on the booking first.` }
  } else {
    const { data: next, error: noErr } = await supabase.rpc('next_kl_bl_number', { p_pol: lane.pol, p_pod: lane.pod })
    if (noErr || typeof next !== 'string') return { error: noErr?.message ?? 'Could not get a BL number.' }
    no = next
  }
  const { data, error } = await supabase.from('bls')
    .insert({ booking_id: booking.dbId, role, lifecycle: 'Draft', current_fields: {}, bl_number: no, bl_type: 'Draft', status: 'Draft', created_by: by })
    .select('id').single()
  // The database refuses a Master BL with no House to cover; its message is the one worth showing.
  if (error) return { error: error.message }
  if (role === 'House' && !booking.hblNo) await supabase.from('bookings').update({ hbl_no: no }).eq('id', booking.dbId)
  return data as { id: string }
}

/** What the BL prints from besides the BL's own text, read in one go. */
export interface Source { booking: Booking; company: CompanySettingsLite; hsLines: { code: string; cargo: string }[]; agent: string; ownPorts: OwnPort[]; lookups: { partyAddresses: Record<string, string>; fleetTypes: Record<string, string> } }

/** Each party prints with its address from the Parties master, and each container with the fleet's size-type ("20HD"). */
async function readLookups(booking: Booking): Promise<Source['lookups']> {
  const names = [booking.shipper, consigneeBox(booking), notifyBox(booking)].map((n) => (n ?? '').trim()).filter(Boolean)
  const nos = [...new Set([...(booking.containerDetails ?? []).map((d) => d.containerNo ?? ''), ...(booking.containerNos ?? [])].map((n) => n.trim().toUpperCase()).filter(Boolean))]
  const [pr, cr] = await Promise.all([
    names.length ? supabase.from('parties').select('legal_name, display_name, address_raw').or(names.map((n) => 'legal_name.ilike.' + JSON.stringify(n) + ',display_name.ilike.' + JSON.stringify(n)).join(',')) : { data: [], error: null },
    nos.length ? supabase.from('containers').select('container_no, size, container_type').in('container_no', nos) : { data: [], error: null },
  ])
  if (pr.error || cr.error) throw new Error('lookups')
  const partyAddresses: Record<string, string> = {}, fleetTypes: Record<string, string> = {}
  for (const r of (pr.data as { legal_name: string | null; display_name: string | null; address_raw: string | null }[] | null) ?? []) {
    if (r.address_raw) for (const n of [r.legal_name, r.display_name]) if (n) partyAddresses[n.trim().toUpperCase()] ??= r.address_raw
  }
  for (const r of (cr.data as { container_no: string; size: string | null; container_type: string | null }[] | null) ?? []) {
    const t = fleetType(r.size, r.container_type)
    if (t) fleetTypes[r.container_no.toUpperCase()] = t
  }
  return { partyAddresses, fleetTypes }
}
export async function readSource(booking: Booking): Promise<Source> {
  const [co, hs, agent, lookups, ours] = await Promise.all([
    supabase.from('company_settings').select(COMPANY_PUBLIC_COLS).limit(1).maybeSingle(),
    supabase.from('booking_hs_lines').select('cargo_description, hs_code').eq('booking_id', booking.dbId!).order('sort_order').order('created_at'),
    agentBoxText(booking.podAgentId), readLookups(booking), loadOwnPorts(),
  ])
  if (co.error || !co.data || hs.error || ours.error) throw new Error('source')
  return {
    booking, company: co.data as unknown as CompanySettingsLite, agent, lookups, ownPorts: ours.rows,
    hsLines: ((hs.data as { cargo_description: string | null; hs_code: string | null }[] | null) ?? []).map((r) => ({ code: (r.hs_code ?? '').replace(/\./g, ''), cargo: r.cargo_description ?? '' })),
  }
}

const weDeliver = (s: Source) => !!ownPortAt(s.ownPorts, s.booking.pod, s.booking.bookingDate?.slice(0, 10) || todayIst())

/** The values one BL prints; without `edits`, from the booking alone. */
export function buildKlBl(row: KlBlRow, s: Source, ports: (PortRow & { id: string })[], o: { edits?: BlEdits | null; issuedAt?: string | null } = {}): BlSnapshot {
  const b = s.booking, inIndia = (portLocode(b.pod, ports) ?? '').startsWith('IN')
  return buildBlSnapshot({
    booking: b, company: s.company, blNumber: row.bl_number ?? '', blType: row.bl_type, printMode: 'Original', useContainerSheet: false, issuedAt: o.issuedAt ?? null,
    deliveryAgent: weDeliver(s) ? KL_SELF_DELIVERY_AGENT : s.agent || (!b.podAgentId && inIndia ? KL_SELF_DELIVERY_AGENT : ''), hsLines: s.hsLines, portNames: Object.fromEntries(ports.map((p) => [p.id, p.name])), kinetic: { ...s.lookups, polInIndia: (portLocode(b.pol, ports) ?? '').startsWith('IN') }, edits: o.edits ?? null,
  })
}

/** Everything the BL maker prints from: the booking's BLs, the company, the ports, the agent, the party addresses and the fleet's types. */
export function useKlBl(booking: Booking) {
  const dbId = booking.dbId
  const [bls, setBls] = useState<KlBlRow[] | null>(null)
  const [versions, setVersions] = useState<BlVersion[]>([])
  const [checks, setChecks] = useState<BlChecks | null>(null)
  const [checksError, setChecksError] = useState(false)
  const [ports, setPorts] = useState<(PortRow & { id: string })[] | null>(null)
  const [source, setSource] = useState<Source | null>(null)
  const [failed, setFailed] = useState(false)
  // the days the containers moved: the shipped on board date is compared with them. Not read: nothing is said
  const [days, setDays] = useState<BoxDays[]>([])
  useEffect(() => {
    let live = true
    if (dbId) void readKlBoxes(dbId).then((r) => { if (live) setDays(r.rows ?? []) }, () => {})
    return () => { live = false }
  }, [dbId])

  const reload = useCallback(async () => {
    if (!dbId) return
    const [l, v, c] = await Promise.all([
      supabase.from('bls').select('*').eq('booking_id', dbId).order('role').order('created_at').order('bl_number'),
      supabase.from('document_versions').select('id, equipment_group, version, file_name, storage_path, generated_at').eq('booking_id', dbId).eq('doc_type', 'bl').order('version', { ascending: false }),
      supabase.rpc('kl_bl_checks', { p_booking: dbId }),
    ])
    if (l.data) setBls(l.data as KlBlRow[])
    if (v.data) setVersions(v.data as BlVersion[])
    setChecksError(!!c.error)
    if (c.data) setChecks(c.data as BlChecks)
  }, [dbId])
  useEffect(() => { void reload() }, [reload])
  const portKey = JSON.stringify([booking.pol, booking.pod, booking.portOfReceipt, booking.finalPlaceOfDischarge, (booking.vesselLegs ?? []).map((l) => l.portId)])
  useEffect(() => {
    let live = true
    void portsOfBooking(booking).then(({ data, error }) => { if (live) setPorts((was) => (error ? was ?? [] : data)) })
    return () => { live = false }
  }, [portKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // the booking as this screen has it, and again whenever the server says that something the BL takes from it has changed
  const newest = useRef(booking), turn = useRef(0)
  newest.current = booking
  const key = JSON.stringify(booking)
  useEffect(() => {
    if (!dbId) return
    const mine = ++turn.current
    readSource(newest.current).then((s) => { if (mine === turn.current) { setSource(s); setFailed(false) } }, () => { if (mine === turn.current) setFailed(true) })
  }, [dbId, key])
  useEffect(() => () => { turn.current++ }, [])
  /** Reads the booking and everything around it once more; null when it could not be read. */
  const refresh = useCallback(async (): Promise<Source | null> => {
    await useDataStore.getState().fetchBookings()
    const b = useDataStore.getState().bookings.find((x) => x.dbId === dbId)
    if (!b) return null
    const mine = ++turn.current, s = await readSource(b).catch(() => null)
    if (s && mine === turn.current) { setSource(s); setFailed(false) }
    return s
  }, [dbId])
  const stamp = checks?.booking_stamp, seen = useRef<string | undefined>(undefined)
  useEffect(() => { if (stamp && seen.current && stamp !== seen.current) void refresh(); if (stamp) seen.current = stamp }, [stamp, refresh])

  // Goods delivered in India with no POD agent chosen: Kinetic itself is the delivery agent, as on its import BLs.
  const podInIndia = (portLocode(booking.pod, ports ?? []) ?? '').startsWith('IN')
  // At a port of ours (Nhava Sheva, Mundra) Kinetic itself is the delivery agent, also when an agent is still saved on the booking.
  const podIsOurs = !!source && weDeliver(source)
  const ready = !!(source && ports && bls)

  /** The values the BL prints; without `edits`, from the booking alone. */
  const build = useCallback((row: KlBlRow, o: { edits?: BlEdits | null; issuedAt?: string | null; source?: Source } = {}): BlSnapshot | null => {
    const s = o.source ?? source
    return s ? buildKlBl(row, s, ports ?? [], o) : null
  }, [source, ports])

  return { ready, failed, bls, versions, checks, checksError, ports: ports ?? [], podInIndia, podIsOurs, days, reload, refresh, build }
}
export type KlBlData = ReturnType<typeof useKlBl>
