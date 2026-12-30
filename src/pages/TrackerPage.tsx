import { useShowAll } from '../lib/exportAll'
import { HeroTitle } from '../components/ui/HeroTitle'
import { FilterChips } from '../components/ui/FilterChips'
import { MiniShip } from '../components/ff/ShipLine'
import { TrackerMilestones } from '../components/ff/TrackerMilestones'
import { useDataStore } from '../store/useDataStore'
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { Download, Search, AlertTriangle } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { supabase } from '../lib/supabaseClient'
import { downloadCsv } from '../lib/csv'
import { fmtDate } from '../lib/dates'
import { useAuthStore } from '../store/useAuthStore'
import { useRksLook } from '../lib/company'
import { SavedFilters } from '../components/list/SavedFilters'
import { useLineTracking } from '../lib/lineTracking'
import { useSavedColumns } from '../components/list/useSavedColumns'
import { ColumnChooser } from '../components/list/ColumnChooser'
import { useBackState } from '../lib/backState'

/**
 * Tracker (REQ-148, 149, 047): every live booking (Kinetic) or shipment (RKS)
 * of the active company in one list, with the stage and next action worked out
 * in the database (tracker_view, migration 0133). Filtering, counting and
 * paging all happen on the server, so every row is reachable and the CSV is
 * exactly the filtered rows.
 */

interface Row {
  kind: 'booking' | 'ff'
  id: string
  ref: string
  customer: string | null
  mode_or_direction: string | null
  pol: string | null
  pod: string | null
  carrier: string | null
  cargo_ref: string | null
  etd: string | null
  eta: string | null
  stage: string
  next_action: string | null
  last_update_at: string | null
  last_update_by: string | null
  flag_cutoff: boolean
  flag_free_days: boolean
  flag_credit_hold: boolean
  flag_vendor_bill: boolean
  sales_owner_id: string | null
  sales_owner_name: string | null
}

interface Filter {
  q: string
  stages: string[]
  mode: string
  customer: string
  pol: string
  pod: string
  carrier: string
  dateField: 'etd' | 'eta'
  from: string
  to: string
  atRisk: boolean
  showCancelled: boolean
  showTest: boolean
  salesOwner: string
}

const EMPTY: Filter = {
  q: '', stages: [], mode: '', customer: '', pol: '', pod: '', carrier: '',
  dateField: 'etd', from: '', to: '', atRisk: false, showCancelled: false, showTest: false, salesOwner: '',
}

const PAGE = 50
const dmy = (v: string | null) => fmtDate(v)

/** Near-duplicate step names show once (F5, K15). The table still shows the raw name; the filter matches every variant. */
const STAGE_ALIASES: Record<string, string[]> = {
  'Sailed (on board)': ['Sailed on board'],
  'Empty returned': ['Empty container returned'],
  'Pre-alert received': ['Pre-alert received from the overseas agent'],
  'DO issued': ['DO released'],
}
const CANON_OF = new Map<string, string>(Object.entries(STAGE_ALIASES).flatMap(([c, v]) => v.map((x) => [x, c] as [string, string])))
const canonStage = (n: string) => CANON_OF.get(n) ?? n
const stageVariants = (c: string) => [c, ...(STAGE_ALIASES[c] ?? [])]

/** 7 Dec (Phase 19A): the few grouped stages that replace the RKS chip wall. Worked out from each lifecycle list's own order. */
const GROUPS = ['Booked', 'At origin', 'Sailed', 'Arrived', 'Delivered/Closed'] as const
type Group = (typeof GROUPS)[number]
function groupSteps(steps: { direction: string; mode: string | null; seq: number; name: string; code?: string | null }[]): Map<string, Group> {
  const out = new Map<string, Group>([['Not started', 'Booked']])
  const lists = new Map<string, typeof steps>()
  for (const st of steps) { const k = `${st.direction}|${st.mode ?? ''}`; lists.set(k, [...(lists.get(k) ?? []), st]) }
  for (const [k, list] of lists) {
    const imp = k.startsWith('Import')
    const sorted = [...list].sort((a, b) => a.seq - b.seq)
    // R5f: the new Sea lists are read by step code; the older lists (Air, Road) still by name
    const idx = (re: RegExp, codes: string[]) => { const i = sorted.findIndex((x) => (x.code ? codes.includes(x.code) : re.test(x.name))); return i < 0 ? Infinity : i }
    const sail = imp ? 0 : idx(/sailed|flight departed|on board/i, ['exp_sailed'])
    const arr = idx(/vessel arrived|flight arrived|arrived at|arrived and delivered|discharged at/i, ['imp_discharged'])
    const del = idx(/delivered|empty (container )?returned|job closed|^closed$|empty return|close shipment/i, ['imp_empty_drop', 'exp_empty_return', 'imp_close', 'exp_close'])
    sorted.forEach((x, i) => {
      const g: Group = i >= del ? 'Delivered/Closed' : i >= arr ? 'Arrived' : i >= sail ? 'Sailed' : !imp && i < 2 ? 'Booked' : 'At origin'
      const c = canonStage(x.name)
      if (!out.has(c)) out.set(c, g)
    })
  }
  return out
}

/**
 * K3: at Kinetic the Tracker shows both booking types, picked with a Type switch (NVOCC bookings or Freight forwarding shipments, each with its own columns and stages).
 * At RKS it is the one Freight forwarding tracker as before.
 */
/**
 * Final decisions 14 Dec (Siddharth): the RKS Tracker page is removed. It listed the same bookings as Bookings, which shows the next step and
 * progress. An old link or bookmark to /tracker opens the Bookings list instead; "Not updated in 7 days" and "On hold" are options in its
 * Show list. Kinetic shares the RKS screens (P0 parity), so KLF follows. Any other company keeps the legacy page below.
 */
export function TrackerPage() {
  return useRksLook() ? <TrackerToBookings /> : <LegacyTrackerPage />
}

function TrackerToBookings() {
  const [params] = useSearchParams()
  const v = params.get('view')
  const to = v === 'stale' ? 'stale' : v === 'hold' ? 'hold' : v === 'closed' ? 'closed' : 'open'
  return <Navigate to={`/freight?view=${to}`} replace />
}

function LegacyTrackerPage() {
  const company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId))
  const [type, setType] = useBackState<'NVOCC' | 'Freight forwarding'>('tracker.type', 'NVOCC')
  if (/rks/i.test(company?.name ?? '')) return <TrackerInner />
  return (
    <div className="space-y-4">
      <FilterChips options={['NVOCC', 'Freight forwarding'] as const} value={type} onChange={setType} />
      <TrackerInner key={type} forceFf={type === 'Freight forwarding'} />
    </div>
  )
}

function TrackerInner({ forceFf = false }: { forceFf?: boolean }) {
  const [more, setMore] = useShowAll()
  const lineTrack = useLineTracking()
  const ffAll = useDataStore((st) => st.ffShipments)
  const fetchFfAll = useDataStore((st) => st.fetchFfShipments)
  useEffect(() => { fetchFfAll() }, [fetchFfAll])
  const company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId))
  const isRks = /rks/i.test(company?.name ?? '') || forceFf
  const kind = isRks ? 'ff' : 'booking'
  const noOwner = useRksLook() // F4: RKS has no sales owners; Kinetic keeps the column and the filter
  const screen = `tracker:${kind}`
  const modeLabel = isRks ? 'Mode' : 'Direction'
  const modes = isRks ? ['Sea FCL', 'Sea LCL', 'Air', 'Road'] : ['Export', 'Import']
  // RKS stages are the lifecycle steps themselves (Export and Import lists), loaded from the step master.
  const [rksSteps, setRksSteps] = useState<{ direction: string; mode: string | null; seq: number; name: string; code?: string | null }[]>([])
  const [group, setGroup] = useBackState<Group | ''>('tracker.group', '')
  const [tracking, setTracking] = useState<string | null>(null)
  // F5 (K15): the stage chips follow the direction chosen, and near-duplicate names show once.
  const [dir, setDir] = useBackState<'' | 'Export' | 'Import'>('tracker.dir', '')
  useEffect(() => {
    if (!isRks) return
    void supabase.from('lifecycle_steps').select('direction, mode, seq, name, code').eq('active', true).order('direction').order('seq').then(({ data }) => {
      setRksSteps((data as { direction: string; mode: string | null; seq: number; name: string; code?: string | null }[]) ?? [])
    })
  }, [isRks])
  const rksStages = useMemo(() => {
    const names = new Set<string>(['Not started'])
    for (const r of rksSteps) if (!dir || r.direction === dir) names.add(canonStage(r.name))
    names.add('Cancelled')
    return Array.from(names)
  }, [rksSteps, dir])
  const groupOf = useMemo(() => groupSteps(rksSteps), [rksSteps])
  const stagesOfGroup = (g: Group) => rksStages.filter((x) => groupOf.get(x) === g)
  const stageList = isRks
    ? rksStages
    : ['Booked', 'Container allocated', 'Documentation', 'Awaiting BL approval', 'Ready to sail', 'Sailed', 'Arrived', 'Under clearance', 'Delivered', 'Financial closure', 'Closed', 'Cancelled', 'Void']

  const COLUMNS = useMemo(
    () => [
      { key: 'ref', label: 'Reference' },
      { key: 'customer', label: 'Customer' },
      { key: 'mode', label: modeLabel },
      { key: 'lane', label: 'Lane' },
      ...(isRks ? [] : [{ key: 'carrier', label: 'Vessel + voyage' }]),
      { key: 'cargo', label: isRks ? 'Container / AWB / LR' : 'Container numbers' },
      { key: 'etd', label: 'ETD' },
      { key: 'eta', label: 'ETA' },
      { key: 'stage', label: 'Stage' },
      { key: 'next', label: 'Next action' },
      { key: 'last', label: 'Last update' },
      ...(noOwner ? [] : [{ key: 'owner', label: 'Sales owner' }]),
      { key: 'flags', label: 'Flags' },
    ],
    [isRks, modeLabel, noOwner],
  )
  const allKeys = COLUMNS.map((c) => c.key)
  const [visible, setVisible] = useSavedColumns(screen, allKeys, allKeys.filter((k) => !['cargo', 'last', 'carrier', 'owner'].includes(k))) // SF: the columns that fit at 1366 show first, the rest sit behind Columns

  const [f, setF] = useBackState<Filter>('tracker.f', EMPTY)
  const [applied, setApplied] = useBackState<Filter>('tracker.applied', EMPTY)
  const [page, setPage] = useBackState('tracker.page', 0)
  const [rows, setRows] = useState<Row[]>([])
  const [total, setTotal] = useState(0)
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [owners, setOwners] = useState<{ id: string; name: string }[]>([])
  useEffect(() => {
    void (async () => {
      const { data } = await supabase.rpc('sales_owners')
      setOwners((data as { id: string; name: string }[]) ?? [])
    })()
  }, [])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())

  // Search and filters apply a moment after typing stops.
  // (Back brings the search back already applied, on the page it was on: nothing to re-apply then)
  useEffect(() => {
    if (JSON.stringify(f) === JSON.stringify(applied)) return
    const t = window.setTimeout(() => {
      setApplied(f)
      setPage(0)
    }, 250)
    return () => window.clearTimeout(t)
  }, [f]) // eslint-disable-line react-hooks/exhaustive-deps

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const build = useCallback((q: any, flt: Filter, withStages: boolean) => {
    let b = q.eq('kind', kind)
    // a container number typed with a space or dash ("CSQU 3054383") still finds the booking (spec A11)
    const typed = flt.q.trim().replace(/^([A-Za-z]{4})[\s-]+(\d{7})$/, '$1$2')
    if (typed) b = b.ilike('search_text', `%${typed.toLowerCase().replace(/[%_,()]/g, ' ')}%`)
    if (withStages && flt.stages.length) b = b.in('stage', flt.stages.flatMap((x) => stageVariants(x)))
    if (flt.mode) b = b.eq('mode_or_direction', flt.mode)
    if (flt.customer.trim()) b = b.ilike('customer', `%${flt.customer.trim().replace(/[%_,()]/g, ' ')}%`)
    if (flt.pol.trim()) b = b.ilike('pol', `%${flt.pol.trim().replace(/[%_,()]/g, ' ')}%`)
    if (flt.pod.trim()) b = b.ilike('pod', `%${flt.pod.trim().replace(/[%_,()]/g, ' ')}%`)
    if (flt.carrier.trim()) b = b.ilike('carrier', `%${flt.carrier.trim().replace(/[%_,()]/g, ' ')}%`)
    if (flt.from) b = b.gte(flt.dateField, flt.from)
    if (flt.to) b = b.lte(flt.dateField, `${flt.to}T23:59:59`)
    if (flt.atRisk) b = b.or('flag_cutoff.eq.true,flag_free_days.eq.true,flag_credit_hold.eq.true,flag_vendor_bill.eq.true')
    if (!noOwner && flt.salesOwner) b = b.eq('sales_owner_id', flt.salesOwner)
    if (!flt.showCancelled) b = b.not('stage', 'in', '(Cancelled,Void)')
    // Test data stays out of every count and list unless asked for (Phase 8).
    if (!flt.showTest) b = b.eq('is_test', false)
    return b
  }, [kind])

  useEffect(() => {
    let live = true
    void (async () => {
      setLoading(true)
      setError('')
      const from = page * PAGE
      const q = build(supabase.from('tracker_view').select('*', { count: 'exact' }), applied, true)
        .order('created_at', { ascending: false })
        .range(from, from + PAGE - 1)
      const { data, count, error: err } = await q
      if (!live) return
      if (err) setError(err.message)
      setRows((data as Row[]) ?? [])
      setTotal(count ?? 0)
      setLoading(false)
    })()
    return () => {
      live = false
    }
  }, [applied, page, build, kind])

  // Count chips: stage counts under every filter except the stage filter itself.
  useEffect(() => {
    let live = true
    void (async () => {
      const { data } = await build(supabase.from('tracker_view').select('stage'), applied, false).limit(10000)
      if (!live) return
      const c: Record<string, number> = {}
      for (const r of (data as { stage: string }[]) ?? []) { const k = canonStage(r.stage); c[k] = (c[k] ?? 0) + 1 }
      setCounts(c)
    })()
    return () => {
      live = false
    }
  }, [applied, build, kind])

  const set = <K extends keyof Filter>(k: K, v: Filter[K]) => setF((p) => ({ ...p, [k]: v }))
  const pages = Math.max(1, Math.ceil(total / PAGE))
  const show = (k: string) => visible.includes(k)

  const csvRow = (r: Row) => {
    const out: Record<string, unknown> = {}
    if (show('ref')) out['Reference'] = r.ref
    if (show('customer')) out['Customer'] = r.customer ?? ''
    if (show('mode')) out[modeLabel] = r.mode_or_direction ?? ''
    if (show('lane')) out['Lane'] = `${r.pol ?? ''} → ${r.pod ?? ''}`
    if (show('carrier')) out['Carrier'] = r.carrier ?? ''
    if (show('cargo')) out['Cargo reference'] = r.cargo_ref ?? ''
    if (show('etd')) out['ETD'] = dmy(r.etd)
    if (show('eta')) out['ETA'] = dmy(r.eta)
    if (show('stage')) out['Stage'] = r.stage
    if (show('next')) out['Next action'] = r.next_action ?? ''
    if (show('last')) out['Last update'] = r.last_update_at ? `${dmy(r.last_update_at)} ${r.last_update_by ?? ''}`.trim() : ''
    if (!noOwner && show('owner')) out['Sales owner'] = r.sales_owner_name ?? ''
    if (show('flags')) out['Flags'] = flagsOf(r).join('; ')
    return out
  }

  /** Every row of the current filter, not just the page on screen. */
  const exportAll = async () => {
    const all: Row[] = []
    for (let from = 0; ; from += 1000) {
      const { data } = await build(supabase.from('tracker_view').select('*'), applied, true)
        .order('created_at', { ascending: false })
        .range(from, from + 999)
      const chunk = (data as Row[]) ?? []
      all.push(...chunk)
      if (chunk.length < 1000) break
    }
    downloadCsv(`tracker-${kind}`, all.map(csvRow))
  }

  const exportSelected = () => downloadCsv(`tracker-${kind}-selected`, rows.filter((r) => selected.has(r.id)).map(csvRow))

  const flagsOf = (r: Row): string[] => [
    ...(r.flag_cutoff ? ['Cut-off within 3 days'] : []),
    ...(r.flag_free_days ? ['Free days end within 3 days'] : []),
    ...(r.flag_credit_hold ? ['Credit hold'] : []),
    ...(r.flag_vendor_bill ? ['Vendor bill waiting'] : []),
  ]

  const inputCls = 'rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading placeholder:text-muted focus:border-primary focus:outline-none'

  return (
    <div className="space-y-4">
      <HeroTitle><div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Tracker</h1>
          <p className="mt-1 text-sm text-muted">
            {company?.name ?? ''} · every {isRks ? 'shipment' : 'booking'} with its stage and next action.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">

          {isRks && <Link to="/detention" className="rounded-btn border border-line px-3 py-1.5 text-xs font-medium text-heading hover:bg-surface-2">Free days and detention →</Link>}
          <SavedFilters<Filter> screen={screen} current={f} onApply={(x) => setF({ ...EMPTY, ...x })} />
          <ColumnChooser columns={COLUMNS} visible={visible} onChange={setVisible} />
          <Button size="sm" variant="secondary" disabled={selected.size === 0} className="disabled:opacity-50" onClick={exportSelected}>
            <Download size={13} /> Export selected ({selected.size})
          </Button>
          <Button size="sm" variant="secondary" disabled={total === 0} className="disabled:opacity-50" onClick={() => void exportAll()}>
            <Download size={13} /> CSV ({total})
          </Button>
        </div>
      </div></HeroTitle>

      <Card className="space-y-3 p-4">
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            value={f.q}
            onChange={(e) => set('q', e.target.value)}
            placeholder="Search reference, container, customer, vessel or any BL number (house or master)"
            className={`${inputCls} w-full pl-8`}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isRks && (
            <select value={dir} onChange={(e) => setDir(e.target.value as '' | 'Export' | 'Import')} className={inputCls} aria-label="Direction">
              <option value="">Direction: all</option>
              <option>Export</option>
              <option>Import</option>
            </select>
          )}
          <select value={f.mode} onChange={(e) => set('mode', e.target.value)} className={inputCls}>
            <option value="">{modeLabel}: all</option>
            {modes.map((m) => <option key={m}>{m}</option>)}
          </select>
          <input value={f.customer} onChange={(e) => set('customer', e.target.value)} placeholder="Customer" className={`${inputCls} w-36`} />
          <input value={f.pol} onChange={(e) => set('pol', e.target.value)} placeholder="POL / origin" className={`${inputCls} w-32`} />
          <input value={f.pod} onChange={(e) => set('pod', e.target.value)} placeholder="POD / destination" className={`${inputCls} w-32`} />
          {!isRks && <input value={f.carrier} onChange={(e) => set('carrier', e.target.value)} placeholder={isRks ? 'Carrier / airline' : 'Vessel'} className={`${inputCls} w-32`} />}
          <select value={f.dateField} onChange={(e) => set('dateField', e.target.value as 'etd' | 'eta')} className={inputCls}>
            <option value="etd">ETD</option>
            <option value="eta">ETA</option>
          </select>
          <input type="date" value={f.from} onChange={(e) => set('from', e.target.value)} className={inputCls} aria-label="From date" />
          <input type="date" value={f.to} onChange={(e) => set('to', e.target.value)} className={inputCls} aria-label="To date" />
          {!noOwner && <select value={f.salesOwner} onChange={(e) => set('salesOwner', e.target.value)} className={inputCls}>
            <option value="">Sales owner: all</option>
            {owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>}
          <label className="flex items-center gap-1.5 text-xs text-body">
            <input type="checkbox" checked={f.atRisk} onChange={(e) => set('atRisk', e.target.checked)} className="h-3.5 w-3.5 accent-acc" />
            At risk
          </label>
          <label className="flex items-center gap-1.5 text-xs text-body">
            <input type="checkbox" checked={f.showCancelled} onChange={(e) => set('showCancelled', e.target.checked)} className="h-3.5 w-3.5 accent-acc" />
            Show cancelled and void
          </label>
          <label className="flex items-center gap-1.5 text-xs text-body">
            <input type="checkbox" checked={f.showTest} onChange={(e) => set('showTest', e.target.checked)} className="h-3.5 w-3.5 accent-acc" />
            Show test data
          </label>
          <button className="text-xs text-link hover:underline" onClick={() => { setF(EMPTY); setGroup('') }}>Clear</button>
        </div>
        {isRks && (
          <div className="flex flex-wrap items-center gap-1.5" data-testid="tracker-groups">
            {GROUPS.map((g) => {
              const on = group === g
              const n = stagesOfGroup(g).reduce((a, x) => a + (counts[x] ?? 0), 0)
              return (
                <button key={g} onClick={() => { setGroup(on ? '' : g); set('stages', on ? [] : stagesOfGroup(g)) }}
                  className={`flex items-center gap-1.5 rounded-badge border px-3 py-1 text-xs font-semibold ${on ? 'border-primary bg-primary text-white' : 'border-line bg-surface text-body hover:bg-surface-2'}`}>
                  {g}<span className={`rounded-badge px-1.5 text-[10px] font-bold ${on ? 'bg-white/25' : 'bg-surface-2 text-heading'}`}>{n}</span>
                </button>
              )
            })}
            <select aria-label="Detailed stage" className={`${inputCls} ml-1`} value={!group && f.stages.length === 1 ? f.stages[0] : ''} onChange={(e) => { setGroup(''); set('stages', e.target.value ? [e.target.value] : []) }}>
              <option value="">Detailed stage: all</option>
              {stageList.filter((x) => f.showCancelled || (x !== 'Cancelled' && x !== 'Void')).map((x) => <option key={x} value={x}>{x} ({counts[x] ?? 0})</option>)}
            </select>
          </div>
        )}
        {!isRks && <div className="flex flex-wrap gap-1.5">
          {stageList
            .filter((s) => f.showCancelled || (s !== 'Cancelled' && s !== 'Void'))
            .map((s) => {
              const on = f.stages.includes(s)
              return (
                <button
                  key={s}
                  onClick={() => set('stages', on ? f.stages.filter((x) => x !== s) : [...f.stages, s])}
                  className={`flex items-center gap-1.5 rounded-badge border px-2.5 py-1 text-[11px] font-medium ${
                    on ? 'border-primary bg-primary text-white' : 'border-line bg-surface text-body hover:bg-surface-2'
                  }`}
                >
                  {s}
                  <span className={`rounded-badge px-1.5 text-[10px] font-bold ${on ? 'bg-white/25' : 'bg-surface-2 text-heading'}`}>{counts[s] ?? 0}</span>
                </button>
              )
            })}
        </div>}
      </Card>

      {error && <p className="text-sm text-accent-coral">{error}</p>}

      <Card className="p-0 md:hidden">
        <ul className="divide-y divide-line">
          {rows.slice(0, more ? rows.length : 15).map((r) => (
            <li key={r.id}>
              <Link to={`${r.kind === 'ff' ? '/freight' : '/nvocc'}/${r.ref}`} className="block px-4 py-3">
                <div className="flex items-center justify-between gap-2"><span className="font-mono text-[13px] font-semibold text-ink">{r.ref}</span><span className="text-xs font-medium text-ink">{r.stage}</span></div>
                <p className="mt-0.5 truncate text-sm text-ink">{r.customer ?? '—'}</p>
                <p className="truncate text-xs text-mut">{r.pol ?? '—'} → {r.pod ?? '—'} · ETA {dmy(r.eta) || '—'}</p>
              </Link>
            </li>
          ))}
          {rows.length === 0 && <li className="px-4 py-8 text-center text-sm text-mut">Nothing matches these filters.</li>}
        </ul>
        {!more && rows.length > 15 && <button type="button" className="w-full border-t border-line py-3 text-sm font-semibold text-acc" onClick={() => setMore(true)}>Show more ({rows.length - 15})</button>}
      </Card>

      <Card className="overflow-x-auto p-0 max-md:hidden">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead>
            <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
              <th className="w-8 px-3 py-2.5">
                <input
                  type="checkbox"
                  checked={rows.length > 0 && rows.every((r) => selected.has(r.id))}
                  onChange={(e) => setSelected(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())}
                  className="h-3.5 w-3.5 accent-acc"
                  aria-label="Select all on this page"
                />
              </th>
              {COLUMNS.filter((c) => show(c.key)).map((c) => (
                <th key={c.key} className="px-3 py-2.5 font-medium">{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <Fragment key={r.id}>
              <tr className="border-b border-line last:border-0 hover:bg-surface-2/50">
                <td className="px-3 py-2.5">
                  <input
                    type="checkbox"
                    checked={selected.has(r.id)}
                    onChange={(e) => {
                      const n = new Set(selected)
                      if (e.target.checked) n.add(r.id)
                      else n.delete(r.id)
                      setSelected(n)
                    }}
                    className="h-3.5 w-3.5 accent-acc"
                  />
                </td>
                {show('ref') && (
                  <td className="px-3 py-2.5 font-mono text-xs font-medium">
                    <Link to={`${r.kind === 'ff' ? '/freight' : '/nvocc'}/${r.ref}`} className="text-link hover:underline">{r.ref}</Link>
                    {r.kind === 'ff' && (() => { const sh = ffAll.find((x) => x.ref === r.ref); const u = lineTrack(r.carrier ?? sh?.lineName, sh?.mblNo); return u ? <a href={u} target="_blank" rel="noopener noreferrer" className="ml-2 rounded border border-line px-1.5 py-px text-[10px] font-semibold text-link hover:bg-surface-2">Track</a> : null })()}
                  </td>
                )}
                {show('customer') && <td className="px-3 py-2.5 text-xs">{r.customer ?? '—'}</td>}
                {show('mode') && <td className="px-3 py-2.5 text-xs">{r.mode_or_direction ?? '—'}</td>}
                {show('lane') && <td className="whitespace-nowrap px-3 py-2.5 text-xs">{r.pol ?? '—'} → {r.pod ?? '—'}</td>}
                {show('carrier') && <td className="px-3 py-2.5 text-xs">{r.carrier ?? '—'}</td>}
                {show('cargo') && <td className="max-w-[12rem] truncate px-3 py-2.5 font-mono text-[11px]" title={r.cargo_ref ?? ''}>{r.cargo_ref ?? '—'}</td>}
                {show('etd') && <td className="whitespace-nowrap px-3 py-2.5 text-xs">{dmy(r.etd) || '—'}</td>}
                {show('eta') && <td className="whitespace-nowrap px-3 py-2.5 text-xs">{dmy(r.eta) || '—'}</td>}
                {show('stage') && <td className="px-3 py-2.5 text-xs font-medium">{r.stage}{(() => { const f = r.kind === 'ff' ? ffAll.find((x) => x.ref === r.ref) : undefined; return f && f.lcTotal ? <MiniShip done={f.lcDone ?? 0} total={f.lcTotal} hold={!!f.onHold} /> : null })()}
                  {r.kind === 'ff' && ffAll.some((x) => x.ref === r.ref) && <button type="button" className="ml-2 text-[11px] font-semibold text-link hover:underline" aria-expanded={tracking === r.id} onClick={() => setTracking(tracking === r.id ? null : r.id)}>{tracking === r.id ? 'Hide' : 'Track'}</button>}</td>}
                {show('next') && <td className="px-3 py-2.5 text-xs text-muted">{r.next_action ?? '—'}</td>}
                {show('last') && (
                  <td className="whitespace-nowrap px-3 py-2.5 text-[11px] text-muted">
                    {r.last_update_at ? `${dmy(r.last_update_at)}${r.last_update_by ? ` · ${r.last_update_by}` : ''}` : '—'}
                  </td>
                )}
                {!noOwner && show('owner') && <td className="px-3 py-2.5 text-xs">{r.sales_owner_name ?? '—'}</td>}
                {show('flags') && (
                  <td className="px-3 py-2.5">
                    {flagsOf(r).map((x) => (
                      <span key={x} className="mr-1 inline-flex items-center gap-1 rounded-badge bg-was px-1.5 py-0.5 text-[10px] font-semibold text-wa">
                        <AlertTriangle size={10} /> {x}
                      </span>
                    ))}
                  </td>
                )}
              </tr>
              {tracking === r.id && (() => { const sh = ffAll.find((x) => x.ref === r.ref); return sh ? <tr className="border-b border-line bg-surface-2/30"><td colSpan={COLUMNS.length + 1} className="p-0"><TrackerMilestones shipment={sh} /></td></tr> : null })()}
              </Fragment>
            ))}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={COLUMNS.length + 1} className="px-3 py-10 text-center text-sm text-muted">Nothing matches these filters.</td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>

      <div className="flex items-center justify-between text-xs text-muted">
        <span>
          {total === 0 ? '0' : `${page * PAGE + 1}–${Math.min(total, (page + 1) * PAGE)}`} of {total}
          {loading ? ' · loading…' : ''}
        </span>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" disabled={page === 0} className="disabled:opacity-50" onClick={() => setPage((p) => Math.max(0, p - 1))}>Previous</Button>
          <span>Page {page + 1} of {pages}</span>
          <Button size="sm" variant="secondary" disabled={page + 1 >= pages} className="disabled:opacity-50" onClick={() => setPage((p) => p + 1)}>Next</Button>
        </div>
      </div>
    </div>
  )
}
