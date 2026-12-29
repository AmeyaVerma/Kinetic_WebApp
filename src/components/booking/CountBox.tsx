import { useState } from 'react'

/** How many containers of a type. What stands after a dot or comma is ignored and said, so "1.5" is 1 and never 15. */
export function CountBox({ value, max, onChange, className, allowEmpty = false }: { value: string; max: number; onChange: (v: string) => void; className: string; allowEmpty?: boolean }) {
  const [typed, setTyped] = useState<string | null>(null)
  const odd = typed !== null && /[^0-9]/.test(typed.trim())
  return (
    <>
      <input className={className} inputMode="numeric" aria-label="How many containers of this type" value={typed ?? value} aria-invalid={odd || undefined}
        onBlur={() => setTyped(null)}
        onChange={(e) => {
          const t = e.target.value, n = Number(/^\s*(\d+)/.exec(t)?.[1] ?? 0)
          setTyped(t)
          if (n >= 1) onChange(String(Math.min(max, n))); else if (allowEmpty) onChange('')
        }} />
      {odd && <span className="bk-warning order-last basis-full text-[11px]" role="status">Whole containers only{Number(value) >= 1 ? `: ${value} is used` : ''}.</span>}
    </>
  )
}
