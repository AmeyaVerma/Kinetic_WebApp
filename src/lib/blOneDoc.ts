/**
 * 19 Dec (Ameya: "yes i meant containers on both bls only, if a container is just on one bl Flag it"): only containers printed on both the
 * HBL and the MBL (or the HBL and the SI when there is no MBL) are added to Container info (blPair.ts). A container printed on one of them
 * only is not added; this finds those, from the latest reads, so the booking can flag them (BL check card and Container info).
 */
import { supabase } from './supabaseClient'
import { listBlChecks } from './blReader'
import { containersOnBoth, oneDocOnly, type OneDocBox } from './blPair'
import type { BlRead } from './blParse'
import { shownNo } from './containerSlots'

export interface OneDocResult { second: 'MBL' | 'SI'; boxes: OneDocBox[]; have: string[] }

/** Container numbers in Container info, without blank rows or stand-in numbers. */
export async function containerNos(ffId: string): Promise<string[]> {
  const { data } = await supabase.from('ff_containers').select('container_no').eq('ff_shipment_id', ffId)
  return ((data as { container_no: string | null }[] | null) ?? []).map((r) => shownNo(r.container_no)).filter((n): n is string => !!n).map((n) => n.replace(/\s+/g, '').toUpperCase())
}

/**
 * The containers on one document only, from the latest HBL read and the latest MBL read (or, with an SI and no MBL, the SI read the
 * server saved). Null when there is no pair of readable documents yet.
 */
export async function oneDocContainers(ffId: string): Promise<OneDocResult | null> {
  const [checks, have] = await Promise.all([listBlChecks(ffId), containerNos(ffId)])
  const h = checks.find((c) => c.slot === 'HBL')?.read
  if (!h || h._scanned) return null
  let second: BlRead | null = checks.find((c) => c.slot === 'MBL')?.read ?? null
  let name: 'MBL' | 'SI' = 'MBL'
  if (!second) {
    const { data: files } = await supabase.from('ff_doc_files').select('id, slot, version').eq('ff_shipment_id', ffId).in('slot', ['MBL', 'SI']).is('deleted_at', null).neq('status', 'Superseded')
    const fs = (files as { id: string; slot: string; version: number }[] | null) ?? []
    const si = fs.some((x) => x.slot === 'MBL') ? undefined : fs.filter((x) => x.slot === 'SI').sort((a, b) => b.version - a.version)[0]
    if (!si) return null
    const { data: r } = await supabase.from('bl_auto_reads').select('read').eq('doc_file_id', si.id).eq('outcome', 'read').order('reader_version', { ascending: false }).limit(1).maybeSingle()
    second = (r as { read: BlRead | null } | null)?.read ?? null
    name = 'SI'
  }
  if (!second || second._scanned) return null
  return { second: name, boxes: oneDocOnly(containersOnBoth(h, second), name), have }
}
