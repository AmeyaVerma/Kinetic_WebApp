import { useBackState } from '../../../lib/backState'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, Plus, Save, Search, Trash2, X } from 'lucide-react'
import { useAuthStore } from '../../../store/useAuthStore'
import {
  applyFilters, currentFyStart, DATE_BASIS, EMPTY_SETUP, FIELD, FIELDS, fmtNum, nBookings, fyLabel, fyRange, groupRows, lastMonths, MEASURES, monthLabel, totalsOf, valuesOf,
  type DateBasis, type FieldKey, type Measure, type OpsRow, type ReportSetup,
} from './opsReportData'
import { Panel, RankBars, VIZ } from './Charts'
import { ReportTable, type Col } from './ReportTable'
import { deleteSetup, listSetups, saveSetup, type SavedSetup, type SetupStore } from './savedSetups'

/**
 * Master report builder (change 28): filter on any field, choose the date the period applies to, group by up to two fields or list
 * the bookings one by one, and count bookings, containers and TEU. Sort on any column, download Excel, PDF or CSV, and save the setup
 * to run again. Operations only: there is no money measure here (money reports go to the Finance section).
 */

const inputCls = 'rounded-input border border-border bg-surface px-2 py-1.5 text-[12px] text-text focus:border-accent focus:outline-none'
const show = (key: FieldKey, v: string) => (key === 'month' ? monthLabel(v) : v)
const ensureEmpty = (s: ReportSetup, keys: FieldKey[]): ReportSetup => ({ ...s, filters: { ...Object.fromEntries(keys.map((k) => [k, []])), ...s.filters } })

/** Ready-made starting points for the three questions the team asks most. */
function presets(rows: OpsRow[]): { key: string; label: string; hint: string; setup: ReportSetup; open?: FieldKey }[] {
  const match = (key: FieldKey, re: RegExp) => valuesOf(rows, key).map((v) => v.value).filter((v) => re.test(v))
  const fy = fyRange(currentFyStart())
  const nitco = [...new Set([...match('customer', /nitco/i)])]
  const turkey = [...new Set([...match('polCountry', /turk|türk/i)])]
  return [
    {
      key: 'nitco', label: 'Nitco: Turkey imports by consignee', hint: 'Imports loaded in Turkey for Nitco, one line per consignee and month. Click a consignee to see its bookings.',
      setup: { ...EMPTY_SETUP, filters: { customer: nitco, direction: ['Import'], polCountry: turkey, consignee: [] }, groupBy: ['consignee', 'month'], sort: { col: 'g0', desc: false } },
      open: nitco.length ? undefined : 'customer',
    },
    {
      key: 'customer', label: 'All bookings of one customer', hint: 'Pick the customer; every booking is listed with its lane, containers and TEU.',
      setup: { ...EMPTY_SETUP, filters: { customer: [] }, groupBy: [], from: '', to: '', sort: { col: 'date', desc: true } }, open: 'customer',
    },
    {
      key: 'lane', label: 'One customer on a POL + POD', hint: 'Pick the customer, the POL and the POD; volumes come month by month for this financial year.',
      setup: { ...EMPTY_SETUP, filters: { customer: [], pol: [], pod: [] }, groupBy: ['month'], from: fy.from, to: fy.to, sort: { col: 'g0', desc: false } }, open: 'customer',
    },
  ]
}

/** A searchable tick list of the values a field takes (given the other filters), most used first. */
function ValuePicker({ field, options, picked, onChange, onClose }: { field: FieldKey; options: { value: string; n: number }[]; picked: string[]; onChange: (v: string[]) => void; onClose: () => void }) {
  const [q, setQ] = useBackState('report-builder.q', '')
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const away = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose() }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [onClose])
  const set = new Set(picked)
  const list = options.filter((o) => !q || show(field, o.value).toLowerCase().includes(q.toLowerCase())).slice(0, 300)
  const toggle = (v: string) => onChange(set.has(v) ? picked.filter((x) => x !== v) : [...picked, v])
  return (
    <div ref={ref} className="absolute left-0 top-full z-30 mt-1 w-72 rounded-card border border-border bg-surface p-2 shadow-lg">
      <div className="flex items-center gap-1 rounded-input border border-border px-2"><Search size={13} className="text-text-muted" />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Find a ${FIELD[field].label.toLowerCase()}`} className="w-full bg-transparent py-1.5 text-[12px] text-text outline-none" />
      </div>
      <div className="mt-1 flex gap-2 px-1 text-[11px]">
        <button type="button" className="text-accent hover:underline" onClick={() => onChange([...new Set([...picked, ...list.map((o) => o.value)])])}>Tick all shown</button>
        <button type="button" className="text-accent hover:underline" onClick={() => onChange([])}>Clear</button>
        <span className="ml-auto text-text-muted">{picked.length} ticked</span>
      </div>
      <ul className="mt-1 max-h-64 overflow-y-auto">
        {list.map((o) => (
          <li key={o.value}>
            <label className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[12px] text-text hover:bg-surface-head">
              <input type="checkbox" checked={set.has(o.value)} onChange={() => toggle(o.value)} className="accent-[var(--accent)]" />
              <span className="min-w-0 flex-1 truncate" title={show(field, o.value)}>{show(field, o.value)}</span>
              <span className="font-mono text-[10px] text-text-muted">{o.n}</span>
            </label>
          </li>
        ))}
        {list.length === 0 && <li className="px-2 py-3 text-center text-[12px] text-text-muted">No value matches.</li>}
      </ul>
    </div>
  )
}

export function ReportBuilder({ rows }: { rows: OpsRow[] }) {
  const tenantId = useAuthStore((s) => s.activeCompanyId) ?? ''
  const userId = useAuthStore((s) => s.session?.user.id) ?? ''
  const [setup, setSetupRaw] = useState<ReportSetup>(EMPTY_SETUP)
  const [history, setHistory] = useState<ReportSetup[]>([])
  const [open, setOpen] = useState<FieldKey | null>(null)
  const [adding, setAdding] = useState(false)
  const [saved, setSaved] = useState<{ store: SetupStore; list: SavedSetup[] } | null>(null)
  const [name, setName] = useState('')
  const [share, setShare] = useState(false)
  const [note, setNote] = useState('')

  useEffect(() => { if (tenantId && userId) void listSetups(tenantId, userId).then(setSaved) }, [tenantId, userId])

  const setSetup = (next: ReportSetup, remember = false) => { if (remember) setHistory((h) => [...h.slice(-19), setup]); setSetupRaw(next) }
  const patch = (p: Partial<ReportSetup>) => setSetup({ ...setup, ...p })
  const setFilter = (k: FieldKey, v: string[]) => patch({ filters: { ...setup.filters, [k]: v } })
  const dropFilter = (k: FieldKey) => { const f = { ...setup.filters }; delete f[k]; patch({ filters: f }) }

  const filtered = useMemo(() => applyFilters(rows, setup), [rows, setup])
  /** The values a field can take, given every other filter (so the lists only offer what still matches). */
  const optionsFor = (k: FieldKey) => { const others = { ...setup.filters }; delete others[k]; return valuesOf(applyFilters(rows, { ...setup, filters: others }), k) }
  const measures = MEASURES.filter((m) => setup.measures.includes(m.key))
  const totals = useMemo(() => totalsOf(filtered), [filtered])
  const filterKeys = Object.keys(setup.filters) as FieldKey[]
  const fy = currentFyStart()

  // ── the result table ──
  const grouped = setup.groupBy.length > 0
  const groups = useMemo(() => (grouped ? groupRows(filtered, setup.groupBy) : []), [grouped, filtered, setup.groupBy])
  const cols: Col[] = grouped
    ? [...setup.groupBy.map((k, i) => ({ key: `g${i}`, label: FIELD[k].label, render: k === 'month' ? (r: Record<string, string | number>) => monthLabel(String(r[`g${i}`])) : undefined })), ...measures.map((m) => ({ key: m.key, label: m.label, num: true }))]
    : [
      { key: 'ref', label: 'Booking' }, { key: 'date', label: DATE_BASIS[setup.dateBasis] }, { key: 'direction', label: 'I/E' }, { key: 'customer', label: 'Customer' },
      { key: 'consignee', label: 'Consignee' }, { key: 'shipper', label: 'Shipper' }, { key: 'agent', label: 'Agent' }, { key: 'pol', label: 'POL' }, { key: 'pod', label: 'POD' },
      { key: 'fpod', label: 'FPOD' }, { key: 'line', label: 'Line' }, { key: 'freightTerms', label: 'Freight terms' }, { key: 'status', label: 'Status' }, { key: 'handling', label: 'Handling' },
      ...measures.filter((m) => m.key !== 'bookings').map((m) => ({ key: m.key, label: m.label, num: true })),
    ]
  const tableRows: Record<string, string | number>[] = grouped
    ? groups.map((g) => ({ ...Object.fromEntries(g.keys.map((v, i) => [`g${i}`, v])), bookings: g.bookings, containers: g.containers, teu: g.teu }))
    : filtered.map((r) => ({ ref: r.ref, date: setup.dateBasis === 'etd' ? r.etd : setup.dateBasis === 'eta' ? r.eta : r.date, direction: r.direction, customer: r.customer, consignee: r.consignee, shipper: r.shipper, agent: r.agent, pol: r.pol, pod: r.pod, fpod: r.fpod, line: r.line, freightTerms: r.freightTerms, status: r.status, handling: r.handling, containers: r.containers, teu: r.teu }))
  const total: Record<string, string | number> = { [cols[0].key]: 'Total', bookings: totals.bookings, containers: totals.containers, teu: totals.teu }
  if (!grouped) total.ref = `Total (${nBookings(totals.bookings)})`
  const sort = cols.some((c) => c.key === setup.sort.col) ? setup.sort : { col: grouped ? 'teu' : 'date', desc: true }
  const drill = (r: Record<string, string | number>) => {
    if (!grouped) return
    const f = { ...setup.filters }
    setup.groupBy.forEach((k, i) => { f[k] = [String(r[`g${i}`])] })
    setSetup({ ...setup, filters: f, groupBy: [], sort: { col: 'date', desc: true } }, true)
  }

  const subtitle = [
    setup.from || setup.to ? `${DATE_BASIS[setup.dateBasis]}: ${setup.from || 'start'} to ${setup.to || 'today'}` : 'All dates',
    ...filterKeys.filter((k) => setup.filters[k]?.length).map((k) => `${FIELD[k].label}: ${setup.filters[k]!.map((v) => show(k, v)).join(', ')}`),
    ...(setup.search ? [`Search: ${setup.search}`] : []),
    grouped ? `Grouped by ${setup.groupBy.map((k) => FIELD[k].label).join(' and ')}` : 'One line per booking',
  ]

  const chart = grouped
    ? (setup.groupBy[0] === 'month' ? [] : groupRows(filtered, [setup.groupBy[0]]).sort((a, b) => b.teu - a.teu).map((g) => ({ label: g.label, value: g.teu, sub: `${nBookings(g.bookings)}` })))
    : []

  const doSave = async () => {
    if (!name.trim() || !saved) return
    const why = await saveSetup(saved.store, tenantId, userId, name.trim(), setup, share)
    setNote(why || `Saved "${name.trim()}".`)
    if (!why) { setName(''); setSaved(await listSetups(tenantId, userId)) }
  }
  const doDelete = async (s: SavedSetup) => {
    if (!saved) return
    const why = await deleteSetup(saved.store, tenantId, s.id)
    setNote(why || `Removed "${s.name}".`)
    setSaved(await listSetups(tenantId, userId))
  }
  const datePick = (from: string, to: string) => patch({ from, to })
  const last3 = lastMonths(3)

  return (
    <div className="space-y-3" data-testid="report-builder">
      {/* quick starts and saved setups */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">Quick start</span>
        {presets(rows).map((p, i) => (
          <button key={p.key} type="button" title={p.hint} onClick={() => { setSetup(ensureEmpty(p.setup, Object.keys(p.setup.filters) as FieldKey[]), true); setOpen(p.open ?? null) }}
            className="rounded-full border border-border bg-surface px-3 py-1 text-[12px] text-text hover:bg-surface-head">
            <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: VIZ[(i + 2) % VIZ.length] }} />{p.label}
          </button>
        ))}
        {(saved?.list ?? []).length > 0 && <span className="ml-2 text-[11px] font-semibold uppercase tracking-wide text-text-muted">Saved</span>}
        {(saved?.list ?? []).map((s) => (
          <span key={s.id} className="inline-flex items-center rounded-full border border-border bg-accent-tint text-[12px]">
            <button type="button" onClick={() => setSetup({ ...EMPTY_SETUP, ...s.setup }, true)} className="py-1 pl-3 pr-1 text-accent hover:underline" title={s.shared ? 'Shared with your company' : 'Only you see this'}>{s.name}{s.shared ? ' · shared' : ''}</button>
            {s.mine && <button type="button" aria-label={`Remove ${s.name}`} onClick={() => void doDelete(s)} className="px-1.5 py-1 text-text-muted hover:text-danger"><Trash2 size={12} /></button>}
          </span>
        ))}
      </div>

      {/* filters */}
      <Panel title="Filters" right={<>
        {history.length > 0 && <button type="button" onClick={() => { setSetupRaw(history[history.length - 1]); setHistory((h) => h.slice(0, -1)) }} className="inline-flex items-center gap-1 text-[12px] text-accent hover:underline"><ChevronLeft size={13} />Back</button>}
        <button type="button" onClick={() => { setSetup(EMPTY_SETUP, true); setOpen(null) }} className="text-[12px] text-text-muted hover:text-text">Start again</button>
      </>}>
        <div className="flex flex-wrap items-center gap-2">
          {filterKeys.map((k) => {
            const v = setup.filters[k] ?? []
            return (
              <span key={k} className="relative">
                <span className={`inline-flex items-center rounded-full border text-[12px] ${v.length ? 'border-accent bg-accent-tint text-text' : 'border-dashed border-border text-text-2'}`}>
                  <button type="button" onClick={() => setOpen(open === k ? null : k)} className="max-w-[22rem] truncate py-1 pl-3 pr-1">
                    <span className="text-text-muted">{FIELD[k].label}:</span> {v.length ? (v.length <= 2 ? v.map((x) => show(k, x)).join(', ') : `${show(k, v[0])} and ${v.length - 1} more`) : 'any (pick)'}
                  </button>
                  <button type="button" aria-label={`Remove the ${FIELD[k].label} filter`} onClick={() => dropFilter(k)} className="px-1.5 py-1 text-text-muted hover:text-danger"><X size={12} /></button>
                </span>
                {open === k && <ValuePicker field={k} options={optionsFor(k)} picked={v} onChange={(nv) => setFilter(k, nv)} onClose={() => setOpen(null)} />}
              </span>
            )
          })}
          <span className="relative">
            <button type="button" onClick={() => setAdding((a) => !a)} className="inline-flex items-center gap-1 rounded-full border border-border px-3 py-1 text-[12px] text-accent hover:bg-surface-head"><Plus size={12} />Add a filter</button>
            {adding && (
              <div className="absolute left-0 top-full z-30 mt-1 keep-grid grid w-80 max-w-[calc(100vw-2rem)] grid-cols-2 gap-0.5 rounded-card border border-border bg-surface p-2 shadow-lg">
                {FIELDS.filter((f) => !(f.key in setup.filters)).map((f) => (
                  <button key={f.key} type="button" onClick={() => { setAdding(false); patch({ filters: { ...setup.filters, [f.key]: [] } }); setOpen(f.key) }} className="rounded px-2 py-1 text-left text-[12px] text-text hover:bg-surface-head">{f.label}</button>
                ))}
              </div>
            )}
          </span>
          <span className="ml-auto inline-flex items-center gap-1 rounded-input border border-border px-2"><Search size={13} className="text-text-muted" />
            <input value={setup.search} onChange={(e) => patch({ search: e.target.value })} placeholder="Booking, name, port, BL" className="w-48 bg-transparent py-1.5 text-[12px] text-text outline-none" />
          </span>
        </div>

        <div className="mt-3 flex flex-wrap items-end gap-3 border-t border-border pt-3">
          <label className="text-[11px] text-text-muted">Period by
            <select value={setup.dateBasis} onChange={(e) => patch({ dateBasis: e.target.value as DateBasis })} className={`mt-1 block ${inputCls}`}>
              {(Object.keys(DATE_BASIS) as DateBasis[]).map((b) => <option key={b} value={b}>{DATE_BASIS[b]}</option>)}
            </select>
          </label>
          <label className="text-[11px] text-text-muted">From<input type="date" value={setup.from} onChange={(e) => patch({ from: e.target.value })} className={`mt-1 block ${inputCls}`} /></label>
          <label className="text-[11px] text-text-muted">To<input type="date" value={setup.to} onChange={(e) => patch({ to: e.target.value })} className={`mt-1 block ${inputCls}`} /></label>
          <div className="flex flex-wrap gap-1 pb-0.5">
            {[
              { l: fyLabel(fy), f: fyRange(fy).from, t: fyRange(fy).to },
              { l: fyLabel(fy - 1), f: fyRange(fy - 1).from, t: fyRange(fy - 1).to },
              { l: 'This month', f: `${last3[2]}-01`, t: `${last3[2]}-31` },
              { l: 'Last 3 months', f: `${last3[0]}-01`, t: `${last3[2]}-31` },
              { l: 'All dates', f: '', t: '' },
            ].map((d) => (
              <button key={d.l} type="button" onClick={() => datePick(d.f, d.t)} className={`rounded px-2 py-1 text-[11px] ${setup.from === d.f && setup.to === d.t ? 'bg-accent-tint text-accent' : 'text-text-2 hover:bg-surface-head'}`}>{d.l}</button>
            ))}
          </div>
          <label className="text-[11px] text-text-muted">Group by
            <select value={setup.groupBy[0] ?? ''} onChange={(e) => patch({ groupBy: e.target.value ? [e.target.value as FieldKey, ...setup.groupBy.slice(1).filter((k) => k !== e.target.value)] : [] })} className={`mt-1 block ${inputCls}`}>
              <option value="">One line per booking</option>
              {FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
            </select>
          </label>
          {setup.groupBy.length > 0 && (
            <label className="text-[11px] text-text-muted">Then by
              <select value={setup.groupBy[1] ?? ''} onChange={(e) => patch({ groupBy: e.target.value ? [setup.groupBy[0], e.target.value as FieldKey] : [setup.groupBy[0]] })} className={`mt-1 block ${inputCls}`}>
                <option value="">Nothing</option>
                {FIELDS.filter((f) => f.key !== setup.groupBy[0]).map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
              </select>
            </label>
          )}
          <fieldset className="text-[11px] text-text-muted"><legend>Count</legend>
            <div className="mt-1 flex gap-2">
              {MEASURES.map((m) => (
                <label key={m.key} className="inline-flex items-center gap-1 text-[12px] text-text">
                  <input type="checkbox" className="accent-[var(--accent)]" checked={setup.measures.includes(m.key)} disabled={setup.measures.length === 1 && setup.measures.includes(m.key)}
                    onChange={(e) => patch({ measures: e.target.checked ? MEASURES.map((x) => x.key).filter((k) => k === m.key || setup.measures.includes(k)) as Measure[] : setup.measures.filter((x) => x !== m.key) })} />{m.label}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      </Panel>

      {/* headline numbers */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          { l: 'Bookings', v: totals.bookings, c: VIZ[0], s: `${fmtNum(totals.imports)} import · ${fmtNum(totals.exports)} export` },
          { l: 'Containers', v: totals.containers, c: VIZ[2], s: totals.unsized ? `${fmtNum(totals.unsized)} with no size given` : 'all sized' },
          { l: 'TEU', v: totals.teu, c: VIZ[6], s: `${fmtNum(totals.importTeu)} import · ${fmtNum(totals.exportTeu)} export` },
          { l: grouped ? 'Lines' : 'Customers', v: grouped ? groups.length : new Set(filtered.map((r) => r.customer)).size, c: VIZ[3], s: grouped ? setup.groupBy.map((k) => FIELD[k].label).join(' and ') : 'in this choice' },
        ].map((t) => (
          <div key={t.l} className="relative overflow-hidden rounded-card border border-border bg-surface px-4 py-3">
            <span className="absolute inset-y-0 left-0 w-1" style={{ background: t.c }} />
            <div className="text-[11px] font-medium uppercase tracking-wide text-text-muted">{t.l}</div>
            <div className="mt-1 font-mono text-[22px] font-semibold text-text">{fmtNum(t.v)}</div>
            <div className="text-[11px] text-text-2">{t.s}</div>
          </div>
        ))}
      </div>

      {chart.length > 1 && (
        <Panel title={`Top ${Math.min(10, chart.length)} by TEU: ${FIELD[setup.groupBy[0]].label}`}>
          <RankBars items={chart} color={VIZ[0]} onPick={(label) => { setSetup({ ...setup, filters: { ...setup.filters, [setup.groupBy[0]]: [label] } }, true) }} />
        </Panel>
      )}

      <ReportTable
        key={`${setup.groupBy.join(',')}|${setup.measures.join(',')}`}
        title={grouped ? `Bookings by ${setup.groupBy.map((k) => FIELD[k].label).join(' and ')}` : 'Bookings list'}
        subtitle={subtitle}
        cols={cols} rows={tableRows} total={total} sort={sort}
        onRow={grouped ? drill : undefined}
        empty="No bookings match these filters."
        toolbar={grouped ? <span className="text-[11px] text-text-muted">Click a line to see its bookings.</span> : undefined}
      />

      {/* save this setup */}
      <div className="flex flex-wrap items-center gap-2 rounded-card border border-dashed border-border px-3 py-2">
        <Save size={14} className="text-text-muted" />
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name this report to run it again" className={`w-64 ${inputCls}`} />
        {saved?.store === 'database' && <label className="inline-flex items-center gap-1 text-[12px] text-text-2"><input type="checkbox" className="accent-[var(--accent)]" checked={share} onChange={(e) => setShare(e.target.checked)} />Share with my company</label>}
        <button type="button" disabled={!name.trim() || !saved} onClick={() => void doSave()} className="rounded-btn bg-primary px-3 py-1.5 text-[12px] font-medium text-primary-ink hover:bg-primary-hover disabled:opacity-50">Save report</button>
        {note && <span className="text-[12px] text-text-2">{note}</span>}
        {saved?.store === 'browser' && <span className="text-[11px] text-text-muted">Saved reports stay in this browser for now.</span>}
      </div>
    </div>
  )
}
