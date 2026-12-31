import { SlidersHorizontal } from 'lucide-react'
import { MultiPick, TypeToggle } from './OpsFilterBar'
import { SIMPLE_PICKS, SIMPLE_SORTS, countFilters, filterOptions, type Pickable, type SimpleFilters, type SimplePick, type SimpleSort } from '../../lib/simpleBookings'

const LABEL: Record<SimplePick, string> = { party: 'Customer', shipper: 'Shipper', pol: 'POL', pod: 'POD' }

/** Phone only: the button beside the search that opens the filters, with how many are on. */
export function FiltersButton({ open, n, onClick }: { open: boolean; n: number; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-expanded={open} aria-label={n ? `Filters, ${n} on` : 'Filters'} data-testid="simple-filters-button"
      className={`flex h-12 shrink-0 items-center gap-1.5 rounded-card border bg-surface px-3.5 text-[14px] font-semibold shadow-card md:hidden ${n || open ? 'border-accent text-accent' : 'border-border text-text'}`}>
      <SlidersHorizontal size={16} aria-hidden="true" />{n ? n : 'Filters'}
    </button>
  )
}

/** "Rates missing" on the MD view (Siddharth, 31 Dec): one press leaves only the bookings where a rate still has to be put in, with how many. */
export function RatesMissingButton({ on, n, set, className = '' }: { on: boolean; n: number | null; set: (v: boolean) => void; className?: string }) {
  return (
    <button type="button" aria-pressed={on} data-testid="rates-missing" onClick={() => set(!on)}
      className={`ops-btn whitespace-nowrap ${on ? '!border-accent !text-accent' : ''} ${className}`}>Rates missing{n === null ? '' : ` (${n})`}</button>
  )
}

/**
 * Sort, Import or export, Customer, Shipper, POL and POD over the simple bookings list, the full list's own controls. One line on a computer; on a
 * phone two even rows that open from the button beside the search, so the list stays near the top.
 */
export function SimpleBookingFilters({ rows, value, onChange, onClear, missing, sort, onSort, open }: {
  rows: Pickable[]; value: SimpleFilters; onChange: (f: SimpleFilters) => void; onClear: () => void; missing?: { on: boolean; n: number | null; set: (v: boolean) => void }; sort: SimpleSort; onSort: (s: SimpleSort) => void; open: boolean
}) {
  const options = filterOptions(rows, value)
  const n = countFilters(value) + (missing?.on ? 1 : 0)
  return (
    <div className={`${open ? 'grid' : 'hidden'} grid-cols-2 gap-2 md:flex md:flex-wrap md:items-center`} data-testid="simple-filters">
      <div className="min-w-0 [&_.seg]:!h-11 [&_.seg]:w-full [&_.seg]:bg-surface [&_.seg_button]:flex-1 [&_.seg_button]:max-md:!px-1 md:[&_.seg]:!h-[34px] md:[&_.seg]:w-auto md:[&_.seg_button]:px-3.5">
        <TypeToggle value={value.type} onChange={(type) => onChange({ ...value, type })} />
      </div>
      <label className="flex min-w-0 items-center gap-2 text-[12.5px] text-text-muted"><span className="max-md:sr-only">Sort</span>
        <select className="ops-input !h-11 w-full min-w-0 md:!h-[34px] md:w-auto" aria-label="Sort" value={sort} onChange={(e) => onSort(e.target.value as SimpleSort)}>
          {SIMPLE_SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      <div className="col-span-2 flex min-w-0 gap-1.5 md:gap-2 [&>div]:min-w-0 [&>div]:flex-auto md:[&>div]:flex-none [&_.ops-btn]:max-md:w-full [&_.ops-btn]:max-md:!px-1.5 [&_.ops-btn]:max-md:!text-[13px]">
        {SIMPLE_PICKS.map((k) => <MultiPick key={k} label={LABEL[k]} options={options[k]} value={value[k]} onChange={(v) => onChange({ ...value, [k]: v })} />)}
      </div>
      {missing && <RatesMissingButton {...missing} className="col-span-2 max-md:!h-11 max-md:justify-center md:!h-[34px]" />}
      {n > 0 && <button type="button" className="ops-link text-[12.5px] max-md:!hidden md:ml-1" onClick={onClear}>Clear filters</button>}
    </div>
  )
}
