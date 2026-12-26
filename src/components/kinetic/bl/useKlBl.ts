import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { COMPANY_PUBLIC_COLS } from '../../../lib/identity'
import type { Booking } from '../../../lib/types'
import { buildBlSnapshot, type CompanySettingsLite } from '../../../lib/pdf/buildBlSnapshot'
import type { BlSnapshot, KlBacksideFile } from '../../../lib/pdf/blSnapshot'
import { consigneeBox, notifyBox } from '../../../lib/pdf/blRoute'
import { blLane, portLocode, type PortRow } from '../../../lib/pdf/klBlNumber'
import { KL_SELF_DELIVERY_AGENT } from '../../../lib/pdf/klBlCargo'
import { agentBoxText } from '../../../lib/pdf/docVersions'
import type { BlEdits } from '../../../lib/pdf/klBlEdits'
import type { BlType } from '../../../lib/pdf/strings/bl'
import { ownPortAt, type OwnPort } from '../../../lib/klOwnPorts'
import { todayIst } from '../../../pages/kinetic/klHomeData'
import { loadOwnPorts } from '../useOwnPorts'
import { useDataStore } from '../../../store/useDataStore'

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

/** Gives a new BL its permanent number and creates the draft (Kinetic: KL + POL + POD + 6 digits; the database gives the running number). */
export async function addKlBl(booking: Booking, role: 'House' | 'Master', by: string | null): Promise<{ id: string } | { error: string }> {
  if (!booking.dbId) return { error: 'This booking is not saved yet.' }
  const { data: ports } = await supabase.from('sea_ports').select('id, name, code')
  // A port without a code stops here: no guess.
  const lane = blLane(booking, (ports as PortRow[] | null) ?? [])
  if ('problem' in lane) return { error: lane.problem }
  const { data: no, error: noErr } = await supabase.rpc('next_kl_bl_number', { p_pol: lane.pol, p_pod: lane.pod })
  if (noErr || typeof no !== 'string') return { error: noErr?.message ?? 'Could not get a BL number.' }
  const { data, error } = await supabase.from('bls')
    .insert({ booking_id: booking.dbId, role, lifecycle: 'Draft', current_fields: {}, bl_number: no, bl_type: 'Draft', status: 'Draft', created_by: by })
    .select('id').single()
  // The database refuses a Master BL with no House to cover; its message is the one worth showing.
  if (error) return { error: error.message }
  if (role === 'House' && !booking.hblNo) await supabase.from('bookings').update({ hbl_no: no }).eq('id', booking.dbId)
  return data as { id: string }
}

/** What the BL prints from besides the BL's own text, read in one go. */
export interface Source { booking: Booking; company: CompanySettingsLite; backside?: KlBacksideFile; hsLines: { code: string; cargo: string }[]; agent: string; ownPorts: OwnPort[]; lookups: { partyAddresses: Record<string, string>; fleetTypes: Record<string, string> } }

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
    const size = (r.size ?? '').replace(/\D/g, '')
    if (size && r.container_type) fleetTypes[r.container_no.toUpperCase()] = size + r.container_type.toUpperCase()
  }
  return { partyAddresses, fleetTypes }
}
export async function readSource(booking: Booking): Promise<Source> {
  const [co, own, hs, agent, lookups, ours] = await Promise.all([
    supabase.from('company_settings').select(COMPANY_PUBLIC_COLS).limit(1).maybeSingle(),
    supabase.from('company_settings').select('kl_bl_backside_path, kl_bl_backside_sha256').limit(1).maybeSingle(),
    supabase.from('booking_hs_lines').select('cargo_description, hs_code').eq('booking_id', booking.dbId!).order('sort_order').order('created_at'),
    agentBoxText(booking.podAgentId), readLookups(booking), loadOwnPorts(),
  ])
  if (co.error || !co.data || own.error || hs.error || ours.error) throw new Error('source')
  const b = own.data as { kl_bl_backside_path: string | null; kl_bl_backside_sha256: string | null } | null
  return {
    booking, company: co.data as unknown as CompanySettingsLite, agent, lookups, ownPorts: ours.rows,
    ...(b?.kl_bl_backside_path && b.kl_bl_backside_sha256 ? { backside: { path: b.kl_bl_backside_path, sha256: b.kl_bl_backside_sha256 } } : {}),
    hsLines: ((hs.data as { cargo_description: string | null; hs_code: string | null }[] | null) ?? []).map((r) => ({ code: (r.hs_code ?? '').replace(/\./g, ''), cargo: r.cargo_description ?? '' })),
  }
}

const weDeliver = (s: Source) => !!ownPortAt(s.ownPorts, s.booking.pod, s.booking.bookingDate?.slice(0, 10) || todayIst())

/** The values one BL prints; without `edits`, from the booking alone. */
export function buildKlBl(row: KlBlRow, s: Source, ports: (PortRow & { id: string })[], o: { edits?: BlEdits | null; issuedAt?: string | null } = {}): BlSnapshot {
  const b = s.booking, inIndia = (portLocode(b.pod, ports) ?? '').startsWith('IN')
  const snap = buildBlSnapshot({
    booking: b, company: s.company, blNumber: row.bl_number ?? '', blType: row.bl_type, printMode: 'Original', useContainerSheet: false, issuedAt: o.issuedAt ?? null,
    deliveryAgent: weDeliver(s) ? KL_SELF_DELIVERY_AGENT : s.agent || (!b.podAgentId && inIndia ? KL_SELF_DELIVERY_AGENT : ''), hsLines: s.hsLines, portNames: Object.fromEntries(ports.map((p) => [p.id, p.name])), kinetic: s.lookups, edits: o.edits ?? null,
  })
  return s.backside ? { ...snap, backside: s.backside } : snap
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

  const reload = useCallback(async () => {
    if (!dbId) return
    const [l, v, c] = await Promise.all([
      supabase.from('bls').select('*').eq('booking_id', dbId).order('role').order('created_at'),
      supabase.from('document_versions').select('id, equipment_group, version, file_name, storage_path, generated_at').eq('booking_id', dbId).eq('doc_type', 'bl').order('version', { ascending: false }),
      supabase.rpc('kl_bl_checks', { p_booking: dbId }),
    ])
    if (l.data) setBls(l.data as KlBlRow[])
    if (v.data) setVersions(v.data as BlVersion[])
    setChecksError(!!c.error)
    if (c.data) setChecks(c.data as BlChecks)
  }, [dbId])
  useEffect(() => { void reload() }, [reload])
  useEffect(() => {
    let live = true
    void supabase.from('sea_ports').select('id, name, code').then(({ data }) => { if (live) setPorts((data as (PortRow & { id: string })[] | null) ?? []) })
    return () => { live = false }
  }, [])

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

  return { ready, failed, bls, versions, checks, checksError, ports: ports ?? [], podInIndia, podIsOurs, reload, refresh, build }
}
export type KlBlData = ReturnType<typeof useKlBl>
