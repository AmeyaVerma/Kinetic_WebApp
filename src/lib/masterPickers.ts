import { oneVesselPerName } from './bookingChecks'
import { supabase } from './supabaseClient'
import { findPorts } from './ports'
import { useAuthStore } from '../store/useAuthStore'
import { ffRulesOn, companyKindOf } from './company'
import { dedupeByName, isoCodeOf, kineticBoxTypes } from '../components/nvocc/nvoccRules'

/** True while Kinetic Line is the open company (the non-hook form of useCompanyKind() === 'kinetic'). */
export function kineticOpen(): boolean {
  const s = useAuthStore.getState()
  const c = s.companies.find((x) => x.id === s.activeCompanyId)
  return !!c && companyKindOf(c.name) === 'kinetic'
}

/**
 * The masters a booking field can come from, and everything the one shared picker needs to know about each:
 * where to search, how to show a row, and (for "Add to master") the small form and the row it saves.
 * Adding a master to the picker is one entry here.
 */
export type MasterKey =
  | 'sea_port' | 'air_port' | 'icd' | 'vessel' | 'line' | 'agent'
  | 'surveyor' | 'empty_yard' | 'cfs' | 'cha' | 'package_type' | 'container_type' | 'currency'

export interface AddField {
  key: string
  label: string
  required?: boolean
  placeholder?: string
}
export interface MasterConfig {
  table: string
  /** What one row is called in prose: "port", "vessel". */
  noun: string
  /** Column shown and stored on the booking. */
  nameCol: string
  /** Columns searched (name first). */
  searchCols: string[]
  /** Columns shown after the name, for telling similar rows apart. */
  subCols: string[]
  /** Fields of the Add form; the first one is prefilled with what was typed. */
  addFields: AddField[]
}

export const MASTERS: Record<MasterKey, MasterConfig> = {
  sea_port: { table: 'sea_ports', noun: 'port', nameCol: 'name', searchCols: ['name', 'code'], subCols: ['code', 'country'],
    addFields: [{ key: 'name', label: 'Port name', required: true }, { key: 'code', label: 'UN/LOCODE', placeholder: 'e.g. INNSA' }, { key: 'country', label: 'Country' }] },
  air_port: { table: 'air_ports', noun: 'airport', nameCol: 'name', searchCols: ['name', 'code', 'city'], subCols: ['code', 'city'],
    addFields: [{ key: 'name', label: 'Airport name', required: true }, { key: 'code', label: 'IATA code' }, { key: 'city', label: 'City' }] },
  icd: { table: 'icds', noun: 'city or ICD', nameCol: 'name', searchCols: ['name', 'code', 'city'], subCols: ['code', 'city'],
    addFields: [{ key: 'name', label: 'Name', required: true }, { key: 'code', label: 'Code' }, { key: 'city', label: 'City' }] },
  vessel: { table: 'vessels', noun: 'vessel', nameCol: 'name', searchCols: ['name', 'imo_code', 'code'], subCols: ['imo_code'],
    addFields: [{ key: 'name', label: 'Vessel name', required: true }, { key: 'imo_code', label: 'IMO number' }] },
  line: { table: 'lines', noun: 'shipping line', nameCol: 'name', searchCols: ['name', 'code'], subCols: ['code'],
    addFields: [{ key: 'name', label: 'Line name', required: true }, { key: 'code', label: 'Short code' }, { key: 'website', label: 'Website' }] },
  agent: { table: 'agents', noun: 'agent', nameCol: 'name', searchCols: ['name', 'code'], subCols: ['country'],
    addFields: [{ key: 'name', label: 'Agent name', required: true }, { key: 'country', label: 'Country' }] },
  surveyor: { table: 'surveyors', noun: 'surveyor', nameCol: 'name', searchCols: ['name'], subCols: [],
    addFields: [{ key: 'name', label: 'Surveyor name', required: true }] },
  empty_yard: { table: 'empty_depots', noun: 'container yard', nameCol: 'name', searchCols: ['name'], subCols: [],
    addFields: [{ key: 'name', label: 'Yard name', required: true }] },
  cfs: { table: 'cfs', noun: 'CFS', nameCol: 'name', searchCols: ['name'], subCols: [],
    addFields: [{ key: 'name', label: 'CFS name', required: true }] },
  cha: { table: 'chas', noun: 'CHA', nameCol: 'name', searchCols: ['name'], subCols: [],
    addFields: [{ key: 'name', label: 'CHA name', required: true }] },
  package_type: { table: 'package_types', noun: 'package type', nameCol: 'code', searchCols: ['code', 'name'], subCols: [],
    addFields: [{ key: 'code', label: 'Package type', required: true, placeholder: 'e.g. CARTONS' }] },
  container_type: { table: 'container_types', noun: 'container type', nameCol: 'name', searchCols: ['name', 'iso_code'], subCols: ['iso_code'],
    addFields: [{ key: 'name', label: 'Container type', required: true, placeholder: "e.g. 20' Dry" }, { key: 'iso_code', label: 'ISO code' }] },
  currency: { table: 'currencies', noun: 'currency', nameCol: 'code', searchCols: ['code', 'name'], subCols: ['name'],
    addFields: [{ key: 'code', label: 'Code', required: true }, { key: 'name', label: 'Name', required: true }] },
}

/**
 * The Add form's fields. Kinetic container types are ISO codes only (audit K-F14), so its form asks for the code, not a name
 * like "20' Dry". Every other master (and RKS) keeps its own fields.
 */
export function addFieldsFor(key: MasterKey): AddField[] {
  if (key === 'container_type' && kineticOpen()) {
    return [{ key: 'name', label: 'ISO code', required: true, placeholder: 'e.g. 20GP, 40HC' }, { key: 'iso_code', label: 'ISO 6346 size and type', placeholder: 'e.g. 22G1' }]
  }
  return MASTERS[key].addFields
}

export interface MasterRow {
  id: string
  name: string
  sub: string
  raw: Record<string, unknown>
}

/** How close a row is to what was typed: exact, starts with, a word starts with, contains. Lower is closer. */
export function matchRank(text: string, q: string): number {
  const t = text.toLowerCase()
  const s = q.toLowerCase()
  if (t === s) return 0
  if (t.startsWith(s)) return 1
  if (t.split(/[\s\-/(),.]+/).some((w) => w.startsWith(s))) return 2
  if (t.includes(s)) return 3
  return 9
}

/** Edit distance, for a typo like "Hapag Loyd" or "Nhava Shev" when nothing contains the typed text. */
function distance(a: string, b: string): number {
  const m = a.length
  const n = b.length
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)] as number[])
  for (let j = 0; j <= n; j++) d[0][j] = j
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  return d[m][n]
}

const toRow = (cfg: MasterConfig, r: Record<string, unknown>): MasterRow => ({
  id: String(r.id),
  name: String(r[cfg.nameCol] ?? ''),
  sub: cfg.subCols.map((c) => r[c]).filter(Boolean).join(' · '),
  raw: r,
})

/** The same ship saved more than once shows as one line: the record the bookings use, then the one with an IMO number. The records themselves stay. */
async function oneLinePerVessel(rows: MasterRow[]): Promise<MasterRow[]> {
  const names = rows.map((r) => r.name.trim().toLowerCase())
  const twice = rows.filter((r, i) => r.id && names.filter((n) => n === names[i]).length > 1).map((r) => r.id as string)
  if (!twice.length) return rows
  const [ff, nv] = await Promise.all([supabase.from('ff_shipments').select('vessel_id').in('vessel_id', twice).limit(1000), supabase.from('bookings').select('vessel_id').in('vessel_id', twice).limit(1000)])
  const used = new Map<string, number>()
  for (const b of [...((ff.data as { vessel_id: string }[] | null) ?? []), ...((nv.data as { vessel_id: string }[] | null) ?? [])]) used.set(b.vessel_id, (used.get(b.vessel_id) ?? 0) + 1)
  return oneVesselPerName(rows, (r) => ({ name: r.name, imo: String(r.raw.imo_code ?? ''), used: used.get(r.id ?? '') ?? 0 }))
}

/**
 * Type-ahead search: close matches first (exact, then starts with, then a word starts with, then contains, then the
 * nearest by spelling when nothing contains the text), on name and code. An empty query lists the first rows alphabetically.
 */
export async function searchMaster(key: MasterKey, query: string, limit = 12, opts?: { includeInactive?: boolean }): Promise<MasterRow[]> {
  const cfg = MASTERS[key]
  // sea ports: the whole UN list, so the database ranks them (other spellings, and the big ports before the small ones)
  if (key === 'sea_port') { const { rows } = await findPorts(query, limit); if (rows.length || query.trim().length < 3) return rows.map((r) => toRow(cfg, r as unknown as Record<string, unknown>)) }
  const q = query.trim().replace(/[,%()]/g, ' ').trim()
  // Kinetic (audit K-F14): container types are ISO codes only, from Kinetic's own rows, never RKS's list or the old names
  const kinetic = kineticOpen()
  if (key === 'container_type' && kinetic) return kineticContainerTypes(q, limit)
  const cols = ['id', ...new Set([cfg.nameCol, ...cfg.searchCols, ...cfg.subCols])].join(',')
  let req = supabase.from(cfg.table).select(cols)
  // Package types: an inactive type is not offered for new bookings (old bookings keep showing it); with nothing typed the common types come first
  if (key === 'package_type') req = req.neq('active', false)
  // RKS: container types are each company's own list (RKS codes like 20GP), and every member can read every company's list,
  // so RKS picks only from its own active types (17 Dec: another company's "20 ft dry" was being picked on RKS bookings)
  const ownTenant = key === 'container_type' && ffRulesOn() ? useAuthStore.getState().activeCompanyId : null
  if (ownTenant) req = req.neq('active', false).eq('tenant_id', ownTenant)
  if (q) req = req.or(cfg.searchCols.map((c) => `${c}.ilike.%${q}%`).join(','))
  // RKS: an Inactive agent no longer appears when a new booking is made (its history stays)
  const hideInactive = !opts?.includeInactive && key === 'agent' && ffRulesOn()
  if (hideInactive) req = req.neq('status', 'Inactive')
  if (key === 'package_type' && !q) req = req.eq('common', true)
  // Kinetic (K-F15, K-F47): one active list of yards and surveyors; a yard merged into another is never offered
  if (kinetic && key === 'empty_yard') req = req.neq('status', 'Inactive').is('merged_into', null)
  if (kinetic && key === 'surveyor') req = req.eq('active', true)
  const { data } = await req.order(key === 'package_type' ? 'name' : cfg.nameCol, { ascending: true }).limit(q || key === 'vessel' ? 60 : key === 'package_type' ? 40 : limit)
  let rows = ((data as unknown as Record<string, unknown>[]) ?? []).map((r) => toRow(cfg, r))
  if (q) {
    rows = rows
      .map((r) => ({ r, rank: Math.min(matchRank(r.name, q), ...cfg.searchCols.map((c) => matchRank(String(r.raw[c] ?? ''), q))) }))
      .sort((a, b) => a.rank - b.rank || (key === 'container_type' ? usualFirst(a.r.name, b.r.name) : 0) || a.r.name.localeCompare(b.r.name))
      .map((x) => x.r)
      .slice(0, key === 'vessel' ? 60 : limit)
    if (rows.length === 0 && q.length >= 3) {
      // nothing contains it: look at rows that start the same three letters and keep the nearest spellings
      let nearReq = supabase.from(cfg.table).select(cols).ilike(cfg.nameCol, `${q.slice(0, 3)}%`)
      if (key === 'sea_port') nearReq = nearReq.order('minor').order('name')
      if (hideInactive) nearReq = nearReq.neq('status', 'Inactive')
      if (ownTenant) nearReq = nearReq.neq('active', false).eq('tenant_id', ownTenant)
      if (kinetic && key === 'empty_yard') nearReq = nearReq.neq('status', 'Inactive').is('merged_into', null)
      if (kinetic && key === 'surveyor') nearReq = nearReq.eq('active', true)
      const { data: near } = await nearReq.limit(key === 'sea_port' ? 600 : 80)
      rows = ((near as unknown as Record<string, unknown>[]) ?? [])
        .map((r) => toRow(cfg, r))
        .map((r) => ({ r, d: distance(r.name.toLowerCase(), q.toLowerCase()) }))
        .filter((x) => x.d <= Math.max(2, Math.floor(q.length / 3)))
        .sort((a, b) => a.d - b.d)
        .map((x) => x.r)
        .slice(0, limit)
    }
  }
  // Kinetic: the same yard typed twice ("Sai Marine" / "SAI MARINE") shows once; the real merge is done in the master
  if (kinetic && key === 'empty_yard') rows = dedupeByName(rows, (r) => r.name)
  if (key === 'vessel') rows = (await oneLinePerVessel(rows)).slice(0, limit)
  return rows
}

/** Typing 20 or 40 lists the everyday boxes first: 20GP, 40GP, 40HC, then the rest as before. */
const USUAL = ['20GP', '40GP', '40HC']
export const usualFirst = (a: string, b: string): number => { const at = (n: string) => { const i = USUAL.indexOf(n.toUpperCase().replace(/[^A-Z0-9]/g, '')); return i < 0 ? USUAL.length : i }; return at(a) - at(b) }

/** Kinetic's container types as ISO codes (20GP, 40HC...): its own active rows that carry an ISO code, else the standard ISO list. */
async function kineticContainerTypes(q: string, limit: number): Promise<MasterRow[]> {
  const tenant = useAuthStore.getState().activeCompanyId
  const { data } = tenant
    ? await supabase.from('container_types').select('name, iso_code, active').eq('tenant_id', tenant)
    : { data: [] }
  const all = kineticBoxTypes((data as { name: string | null; iso_code: string | null; active: boolean | null }[] | null) ?? [])
  const rows = all.map((t) => ({ id: `iso:${t.code}`, name: t.code, sub: t.iso, raw: { name: t.code, iso_code: t.iso } as Record<string, unknown> }))
  if (!q) return rows
  return rows
    .map((r) => ({ r, rank: Math.min(matchRank(r.name, q), matchRank(r.sub, q), matchRank(r.name.replace(/\s+/g, ''), q.replace(/\s+/g, ''))) }))
    .filter((x) => x.rank < 9)
    .sort((a, b) => a.rank - b.rank || usualFirst(a.r.name, b.r.name))
    .map((x) => x.r)
    .slice(0, limit)
}

export type AddResult =
  | { status: 'saved'; row: MasterRow; /** RKS: usable now, waiting for an Admin's approval */ pending?: boolean }
  | { status: 'pending' }
  | { status: 'duplicate'; message: string }
  | { status: 'error'; message: string }

/**
 * Add a value to a master from a booking. An Admin's insert is saved at once. For anyone else the database turns the
 * insert into a pending Approval (the master-change rule) and returns no row, which is reported as "pending".
 * The master's own duplicate checks apply.
 */
/** Masters that RKS staff can add to from a booking and use at once (0232 rks_master_add). */
export const RKS_ADD_NOW = ['lines', 'vessels', 'vessel_voyages', 'sea_ports', 'air_ports', 'package_types', 'container_types']

export async function addToMaster(key: MasterKey, values: Record<string, string>): Promise<AddResult> {
  const cfg = MASTERS[key]
  const row: Record<string, unknown> = {}
  for (const f of addFieldsFor(key)) {
    const v = (values[f.key] ?? '').trim()
    if (v) row[f.key] = v
  }
  if (key === 'container_type' && kineticOpen()) {
    // Kinetic: only an ISO code is added (20GP, 40HC...), saved in capitals with its ISO 6346 size and type
    const code = isoCodeOf(String(row.name ?? ''), String(row.iso_code ?? ''))
    if (!code) return { status: 'error', message: 'Use an ISO code such as 20GP, 40HC or 40RF.' }
    row.name = code
  }
  if (key === 'agent') {
    row.review_status = 'Needs review'
    if (ffRulesOn()) row.status = 'Active'
  }
  // File the entry under the company that is open, whatever the column's own default is.
  const tenant = useAuthStore.getState().activeCompanyId
  // 7 Dec (Phase 7): at RKS a new line, vessel, voyage, port, package type or container type is usable AT ONCE; an Admin approves it
  // afterwards (rks_master_add files the approval). If the Admin declines, the server removes it and flags the bookings that used it.
  const isRks = ffRulesOn(tenant)
  if (isRks && RKS_ADD_NOW.includes(cfg.table)) {
    const { data, error } = await supabase.rpc('rks_master_add', { p_table: cfg.table, p_values: row })
    if (error) {
      if (error.code === '23505' || /duplicate|already exists/i.test(error.message)) return { status: 'duplicate', message: `That ${cfg.noun} is already in the master. Pick it from the list.` }
      return { status: 'error', message: error.message }
    }
    const saved = data as Record<string, unknown>
    return { status: 'saved', row: toRow(cfg, saved), pending: saved.pending === true }
  }
  if (tenant) row.tenant_id = tenant
  const { data, error } = await supabase.from(cfg.table).insert(row).select()
  if (error) {
    if (error.code === '23505' || /duplicate|already exists/i.test(error.message)) {
      return { status: 'duplicate', message: `That ${cfg.noun} is already in the master. Pick it from the list.` }
    }
    return { status: 'error', message: error.message }
  }
  const saved = (data as unknown as Record<string, unknown>[] | null)?.[0]
  if (!saved) return { status: 'pending' }
  return { status: 'saved', row: toRow(cfg, saved) }
}
