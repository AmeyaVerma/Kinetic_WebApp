import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { COMPANY_PUBLIC_COLS } from '../../../lib/identity'
import type { Booking } from '../../../lib/types'
import { buildBlSnapshot, type CompanySettingsLite } from '../../../lib/pdf/buildBlSnapshot'
import type { BlSnapshot } from '../../../lib/pdf/blSnapshot'
import { consigneeBox, notifyBox } from '../../../lib/pdf/blRoute'
import { blLane, portLocode, type PortRow } from '../../../lib/pdf/klBlNumber'
import { KL_SELF_DELIVERY_AGENT } from '../../../lib/pdf/klBlCargo'
import { agentBoxText } from '../../../lib/pdf/docVersions'
import type { BlEdits } from '../../../lib/pdf/klBlEdits'
import type { BlType } from '../../../lib/pdf/strings/bl'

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
  paid: { problem: string | null; paid_on: string | null; passed: Stamp | null; asked: (Stamp & { id: string }) | null }
  mto: { problem: string | null; certificate: string | null; insurance: string | null }
  booking: string[]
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

/** Everything the BL maker prints from: the booking's BLs, the company, the ports, the agent, the party addresses and the fleet's types. */
export function useKlBl(booking: Booking) {
  const dbId = booking.dbId
  const [bls, setBls] = useState<KlBlRow[] | null>(null)
  const [versions, setVersions] = useState<BlVersion[]>([])
  const [checks, setChecks] = useState<BlChecks | null>(null)
  const [checksError, setChecksError] = useState(false)
  const [company, setCompany] = useState<CompanySettingsLite | null>(null)
  const [ports, setPorts] = useState<(PortRow & { id: string })[] | null>(null)
  const [hsLines, setHsLines] = useState<{ code: string; cargo: string }[] | null>(null)
  const [agent, setAgent] = useState<string | null>(null)
  const [lookups, setLookups] = useState<{ partyAddresses: Record<string, string>; fleetTypes: Record<string, string> } | null>(null)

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
    if (!dbId) return
    let live = true
    void supabase.from('company_settings').select(COMPANY_PUBLIC_COLS).limit(1).maybeSingle().then(({ data }) => { if (live) setCompany(data as unknown as CompanySettingsLite | null) })
    void supabase.from('sea_ports').select('id, name, code').then(({ data }) => { if (live) setPorts((data as (PortRow & { id: string })[] | null) ?? []) })
    void supabase.from('booking_hs_lines').select('cargo_description, hs_code').eq('booking_id', dbId).order('sort_order').order('created_at').then(({ data }) => {
      if (live) setHsLines(((data as { cargo_description: string | null; hs_code: string | null }[] | null) ?? []).map((r) => ({ code: (r.hs_code ?? '').replace(/\./g, ''), cargo: r.cargo_description ?? '' })))
    })
    return () => { live = false }
  }, [dbId])
  useEffect(() => {
    let live = true
    void agentBoxText(booking.podAgentId).then((t) => { if (live) setAgent(t) })
    return () => { live = false }
  }, [booking.podAgentId])

  /* Each party prints with its address from the Parties master, and each container with the fleet's size-type ("20HD"). */
  const names = [booking.shipper, consigneeBox(booking), notifyBox(booking)].map((n) => (n ?? '').trim()).filter(Boolean).join('|')
  const nos = [...new Set([...(booking.containerDetails ?? []).map((d) => d.containerNo ?? ''), ...(booking.containerNos ?? [])].map((n) => n.trim().toUpperCase()).filter(Boolean))].join('|')
  useEffect(() => {
    let live = true
    void (async () => {
      const [pr, cr] = await Promise.all([
        names ? supabase.from('parties').select('legal_name, display_name, address_raw').or(names.split('|').map((n) => 'legal_name.ilike.' + JSON.stringify(n) + ',display_name.ilike.' + JSON.stringify(n)).join(',')) : { data: [] },
        nos ? supabase.from('containers').select('container_no, size, container_type').in('container_no', nos.split('|')) : { data: [] },
      ])
      if (!live) return
      const partyAddresses: Record<string, string> = {}, fleetTypes: Record<string, string> = {}
      for (const r of (pr.data as { legal_name: string | null; display_name: string | null; address_raw: string | null }[] | null) ?? []) {
        if (r.address_raw) for (const n of [r.legal_name, r.display_name]) if (n) partyAddresses[n.trim().toUpperCase()] ??= r.address_raw
      }
      for (const r of (cr.data as { container_no: string; size: string | null; container_type: string | null }[] | null) ?? []) {
        const size = (r.size ?? '').replace(/\D/g, '')
        if (size && r.container_type) fleetTypes[r.container_no.toUpperCase()] = size + r.container_type.toUpperCase()
      }
      setLookups({ partyAddresses, fleetTypes })
    })()
    return () => { live = false }
  }, [names, nos])

  const portNames = useMemo(() => Object.fromEntries((ports ?? []).map((p) => [p.id, p.name])), [ports])
  // Goods delivered in India with no POD agent chosen: Kinetic itself is the delivery agent, as on its import BLs.
  const podInIndia = (portLocode(booking.pod, ports ?? []) ?? '').startsWith('IN')
  const ready = !!(company && ports && hsLines && lookups && agent !== null && bls)

  /** The values the BL prints; without `edits`, from the booking alone. */
  const build = useCallback((row: KlBlRow, o: { edits?: BlEdits | null; type?: BlType; issuedAt?: string | null; printMode?: 'Original' | 'Scan'; booking?: Booking; agent?: string } = {}): BlSnapshot | null => {
    if (!company || !hsLines || !lookups || agent === null) return null
    const b = o.booking ?? booking
    return buildBlSnapshot({
      booking: b, company, blNumber: row.bl_number ?? '', blType: o.type ?? row.bl_type, printMode: o.printMode ?? 'Original', useContainerSheet: false, issuedAt: o.issuedAt ?? null,
      deliveryAgent: (o.agent ?? agent) || (!b.podAgentId && podInIndia ? KL_SELF_DELIVERY_AGENT : ''), hsLines, portNames, kinetic: lookups, edits: o.edits ?? null,
    })
  }, [company, hsLines, lookups, agent, booking, podInIndia, portNames])

  return { ready, bls, versions, checks, checksError, ports: ports ?? [], podInIndia, reload, build }
}
export type KlBlData = ReturnType<typeof useKlBl>
