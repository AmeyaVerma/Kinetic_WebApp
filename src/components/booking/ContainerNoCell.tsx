import { useState } from 'react'
import { containerNoProblem } from '../../lib/containerNo'

const cellInputCls =
  'w-full min-w-[92px] rounded-md border border-line bg-surface px-2 py-1.5 text-xs text-heading focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary'

/** Container No cell — search-and-select only, sourced from the Containers
    master (never free text). Matches on substring anywhere in the number. */
export function ContainerNoCell({
  value,
  placeholder,
  containers,
  onChange,
  disabled,
}: {
  value: string
  placeholder: string
  containers: import('../../lib/types').ContainerRecord[]
  onChange: (v: string) => void
  disabled?: boolean
}) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)

  const results = query.trim()
    ? containers
        .filter((c) => c.containerNo.toUpperCase().includes(query.trim().toUpperCase()))
        .slice(0, 8)
    : []

  return (
    <div className="relative">
      <input
        type="text"
        value={open ? query : value}
        placeholder={placeholder}
        onChange={(e) => {
          setQuery(e.target.value)
          setOpen(true)
        }}
        onFocus={() => {
          setQuery('')
          setOpen(true)
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        disabled={disabled}
        className={`${cellInputCls} disabled:cursor-not-allowed disabled:opacity-60`}
      />
      {!open && containerNoProblem(value) && (
        <p className="mt-0.5 text-[10px] leading-tight text-amber-600">{containerNoProblem(value)}</p>
      )}
      {open && results.length > 0 && (
        <div className="absolute z-10 mt-1 w-full min-w-[160px] overflow-hidden rounded-btn border border-line bg-surface shadow-lg">
          {results.map((c) => (
            <button
              key={c.id}
              type="button"
              onMouseDown={() => {
                onChange(c.containerNo)
                setQuery('')
                setOpen(false)
              }}
              className="block w-full px-3 py-2 text-left text-[12px] text-body hover:bg-surface-2"
            >
              {c.containerNo}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
