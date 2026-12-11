import { useEffect, useRef, useState } from 'react'
import { CalendarDays } from 'lucide-react'
import { bkDate } from './ui'

const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** Reads 08 Dec 2026, 08-Dec-2026, 8/12/2026, 08.12.26 or 2026-12-08 (day first, never the US order). '' when it can't. */
export function parseBkDate(raw: string): string {
  const t = raw.trim()
  if (!t) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t
  let m = t.match(/^(\d{1,2})[\s\-/.]+([A-Za-z]{3,})[\s\-/.,]+(\d{2,4})$/)
  if (m) {
    const mi = MON.indexOf(m[2].slice(0, 3).toLowerCase())
    if (mi < 0) return ''
    return valid(m[3], mi + 1, Number(m[1]))
  }
  m = t.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/)
  if (m) return valid(m[3], Number(m[2]), Number(m[1]))
  return ''
}
function valid(y: string, mo: number, d: number): string {
  const yy = y.length === 2 ? `20${y}` : y
  const iso = `${yy}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  const dt = new Date(`${iso}T00:00:00Z`)
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === iso ? iso : ''
}

/**
 * A date field that reads and writes "08 Dec 2026" (issue: date inputs used the US order). The value is yyyy-mm-dd or ''.
 * The calendar button opens the browser's own picker; typing in the day-first form works too.
 */
export function DateInput({ value, onChange, label, disabled, invalid, id, className = '', min, max }: {
  value: string; onChange: (v: string) => void; label?: string; disabled?: boolean; invalid?: boolean; id?: string; className?: string; min?: string; max?: string
}) {
  const [text, setText] = useState(bkDate(value))
  const [bad, setBad] = useState(false)
  const pick = useRef<HTMLInputElement>(null)
  useEffect(() => { setText(bkDate(value)); setBad(false) }, [value])
  const commit = () => {
    if (!text.trim()) { setBad(false); if (value) onChange(''); return }
    const iso = parseBkDate(text)
    if (!iso) { setBad(true); return }
    setBad(false)
    if (iso !== value) onChange(iso); else setText(bkDate(iso))
  }
  return (
    <span className={`relative inline-flex w-full items-center ${className}`}>
      <input
        id={id}
        aria-label={label}
        className={`bk-input bk-mono pr-8 ${bad || invalid ? 'bk-input-error' : ''}`}
        placeholder="DD Mon YYYY"
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit() } }}
        aria-invalid={bad || invalid || undefined}
      />
      <button
        type="button"
        className="bk-muted absolute right-2 top-1/2 -translate-y-1/2"
        aria-label={label ? `Pick ${label} from the calendar` : 'Pick from the calendar'}
        disabled={disabled}
        onClick={() => { const el = pick.current; if (!el) return; try { el.showPicker() } catch { el.focus() } }}
      >
        <CalendarDays size={14} aria-hidden="true" />
      </button>
      <input ref={pick} type="date" tabIndex={-1} aria-hidden="true" className="pointer-events-none absolute bottom-0 right-0 h-0 w-0 opacity-0"
        value={value} min={min} max={max} onChange={(e) => onChange(e.target.value)} />
      {bad && <span className="sr-only">Type the date as 08 Dec 2026</span>}
    </span>
  )
}
