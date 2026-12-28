import { useEffect, useState } from 'react'

const cellInputCls =
  'w-full min-w-[92px] rounded-md border border-line bg-surface px-2 py-1.5 text-xs text-heading focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary'

/** Weight input: free typing while focused, reformatted to 2 decimals with
    a "kg" suffix on blur — so entering "19076" settles into "19076.00 kg"
    without fighting the user mid-keystroke. Shared by NVOCC's container
    table + both modules' Product info (Cargo weight). */
export function WeightCell({
  value,
  onChange,
  disabled,
  bare,
  label,
  problem,
}: {
  value: string
  onChange: (v: string) => void
  disabled?: boolean
  /** Use transparent/borderless styling for nesting inside an outer pill
      (Product info) instead of the boxed table-cell look (Container info). */
  bare?: boolean
  /** what it is, for a screen reader: a cell in a table has no label of its own */
  label?: string
  /** why what is typed cannot be a weight, or null: it is then not taken and the last good weight comes back */
  problem?: (v: string) => string | null
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const [no, setNo] = useState('')

  const commit = () => {
    const why = draft.trim() !== value.trim() ? problem?.(draft) : null
    setNo(why ? `Not taken. ${why}` : ''); if (why) { setDraft(value); return }
    if (draft.trim() === '') {
      if (value !== '') onChange('')
      return
    }
    const n = parseFloat(draft.replace(/[,\s]/g, ''))
    const formatted = Number.isFinite(n) ? n.toFixed(2) : draft
    setDraft(formatted)
    if (formatted !== value) onChange(formatted)
  }

  return (
    <div>
    <div className="relative">
      <input
        type="text"
        inputMode="decimal"
        aria-label={label}
        value={draft}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        className={
          bare
            ? 'w-full bg-transparent pr-8 text-[13px] text-heading focus:outline-none disabled:cursor-not-allowed disabled:opacity-60'
            : `${cellInputCls} pr-8 disabled:cursor-not-allowed disabled:opacity-60`
        }
      />
      <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-muted">
        kg
      </span>
    </div>
    {no && <p role="alert" className="mt-0.5 max-w-[12rem] whitespace-normal text-[11px] leading-tight text-danger">{no}</p>}
    </div>
  )
}
