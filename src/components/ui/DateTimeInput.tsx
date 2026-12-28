import { useEffect, useId, useRef, useState } from 'react'
import { DateInput } from './DateInput'
import { readClock } from '../../lib/clock'

/**
 * Date and time, drawn as every other date of the app: DD/MM/YYYY and a 24 hour time beside it (package 069, 28 Dec 2026). The browser's own date-and-time box
 * shows month first on many computers, next to boxes that show the day first. `value` and `onChange` use "YYYY-MM-DDTHH:MM" or '', the same as
 * <input type="datetime-local">, so what is saved does not change. A date without a time is 00:00.
 */
export function DateTimeInput({ value, onChange, onLeave, disabled, className = '', boxClassName, 'aria-label': label }: {
  value: string; onChange: (v: string) => void; /** focus has left both boxes: the value they settled on */ onLeave?: (v: string) => void
  disabled?: boolean; className?: string; boxClassName?: string; 'aria-label'?: string
}) {
  const day = value.slice(0, 10), clock = value.slice(11, 16)
  const [text, setText] = useState(clock), [why, setWhy] = useState('')
  const last = useRef(value), noteId = useId()
  last.current = value
  useEffect(() => { setText(value.slice(11, 16)); setWhy('') }, [value])
  const send = (v: string) => { last.current = v; if (v !== value) onChange(v) }
  const commit = () => {
    const t = readClock(text)
    if (t === null) { setWhy('Not a time. Type it as HH:MM, for example 14:30'); return }
    if (t && !day) { setWhy('Type the date first'); return }
    setWhy(''); setText(t || (day ? '00:00' : ''))
    if (day) send(`${day}T${t || '00:00'}`)
  }
  const look = boxClassName ?? 'rounded-input border border-border bg-surface py-1.5 pl-2.5 text-fs-body text-text'
  return (
    <div className={className} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setTimeout(() => onLeave?.(last.current), 0) }}>
      <div className="flex items-start gap-1.5">
        <DateInput value={day} disabled={disabled} aria-label={label} className="min-w-[8.2rem] flex-1" inputClassName={look} onChange={(v) => send(v ? `${v}T${readClock(text) || '00:00'}` : '')} />
        <input type="text" inputMode="numeric" autoComplete="off" value={text} disabled={disabled} placeholder="HH:MM" maxLength={8} aria-label={`${label ? `${label}, ` : ''}time (24 hours)`} aria-invalid={!!why || undefined} aria-describedby={why ? noteId : undefined}
          onChange={(e) => { setText(e.target.value); setWhy('') }} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit() }} className={`${look} !w-[4.4rem] shrink-0 pr-1.5 tabular-nums`} />
      </div>
      {why && <span id={noteId} role="alert" className="mt-1 block text-[12px] leading-snug text-danger">{why}</span>}
    </div>
  )
}
