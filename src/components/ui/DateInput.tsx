import { useEffect, useRef, useState } from 'react'
import { CalendarDays } from 'lucide-react'
import { fmtInputDate, parseInputDate } from './format'

/**
 * A date box that shows and accepts DD-MMM-YYYY ("08-Dec-2026"), never the browser's US order (spec section 10, date inputs).
 * `value` and `onChange` use YYYY-MM-DD (or '' for empty), the same as <input type="date">. The calendar button opens the
 * browser's own picker underneath, so picking still works with a mouse or on a phone.
 */
export function DateInput({ value, onChange, id, disabled, required, min, max, className = '', placeholder = 'DD-MMM-YYYY', 'aria-label': ariaLabel }: {
  value: string
  onChange: (v: string) => void
  id?: string
  disabled?: boolean
  required?: boolean
  min?: string
  max?: string
  className?: string
  placeholder?: string
  'aria-label'?: string
}) {
  const [text, setText] = useState(fmtInputDate(value))
  const [bad, setBad] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  useEffect(() => { setText(fmtInputDate(value)); setBad(false) }, [value])

  const commit = () => {
    if (!text.trim()) { setBad(false); if (value) onChange(''); return }
    const iso = parseInputDate(text)
    if (!iso || (min && iso < min) || (max && iso > max)) { setBad(true); return }
    setBad(false)
    setText(fmtInputDate(iso))
    if (iso !== value) onChange(iso)
  }

  return (
    <div className={`relative ${className}`}>
      <input
        id={id}
        type="text"
        inputMode="text"
        value={text}
        disabled={disabled}
        required={required}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-invalid={bad || undefined}
        title={bad ? 'Type the date as DD-MMM-YYYY, for example 08-Dec-2026' : undefined}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') commit() }}
        className="w-full rounded-input border border-border bg-surface py-1.5 pl-2.5 pr-8 text-fs-body text-text"
      />
      <button
        type="button"
        disabled={disabled}
        aria-label="Pick a date"
        onClick={() => { const el = picker.current; if (!el) return; try { el.showPicker() } catch { el.focus() } }}
        className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-chip p-0.5 text-text-muted hover:text-text"
      >
        <CalendarDays size={15} />
      </button>
      <input
        ref={picker}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        value={value}
        min={min}
        max={max}
        onChange={(e) => onChange(e.target.value)}
        className="pointer-events-none absolute bottom-0 right-0 h-0 w-0 opacity-0"
      />
    </div>
  )
}
