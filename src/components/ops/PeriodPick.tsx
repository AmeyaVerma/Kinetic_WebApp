import { monthName } from '../../lib/simpleBookings'

/**
 * Monthly or Overall (Siddharth, 22 Dec: "add an option for monthly and overall wherever tues per customer is overall"). One control for every
 * TEUs per customer card. `value` is '' for overall or YYYY-MM. Monthly opens on the newest month in `months` (newest first).
 */
export function PeriodPick({ value, months, onChange }: { value: string; months: string[]; onChange: (month: string) => void }) {
  const monthly = !!value
  const seg = (on: boolean) => `px-2.5 text-[12.5px] font-medium ${on ? 'bg-[var(--accent,var(--acc))] text-[var(--accent-ink,var(--accink))]' : 'text-text hover:bg-surface-head'}`
  return (
    <div className="flex items-center gap-2" data-testid="period-pick">
      <div role="group" aria-label="Monthly or overall" className="seg inline-flex h-[30px] shrink-0 overflow-hidden rounded-btn border border-border max-md:h-9">
        <button type="button" aria-pressed={monthly} disabled={!months.length} onClick={() => { if (!monthly) onChange(months[0]) }} className={seg(monthly)}>Monthly</button>
        <button type="button" aria-pressed={!monthly} onClick={() => onChange('')} className={seg(!monthly)}>Overall</button>
      </div>
      {monthly && (
        <select aria-label="Month" value={value} onChange={(e) => onChange(e.target.value)}
          className="h-[30px] min-w-0 rounded-btn border border-border bg-surface px-2 text-[12.5px] text-text max-md:h-9 max-md:!min-h-[36px]">
          {months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
        </select>
      )}
    </div>
  )
}
