import { useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent, type FocusEvent, type InputHTMLAttributes } from 'react'
import { CalendarDays } from 'lucide-react'
import { reportDate } from '../../lib/badDate'
import { newKeys } from '../../lib/tabArrows'
import { fmtInputDate, inputDateProblem, parseInputDate } from './format'

/** What a save that did not go through hands back: the date box puts the saved date back and says why under itself. An empty reason puts it back quietly. */
export interface Refused { refused: string }
const refusal = (x: unknown): string | null => (x && typeof x === 'object' && 'refused' in x ? String((x as Refused).refused) : null)

/**
 * The one date box of the app (Siddharth 49, 58, 68): it shows and accepts DD/MM/YYYY ("08/12/2026"), never the browser's
 * US order. `value` and `onChange` use YYYY-MM-DD (or '' for empty), the same as <input type="date">, so what is saved does not change.
 * Typing also takes 8/12/26, 08-12-2026, 08-Dec-2026, 2026-12-08 and 08122026. What is not a date is said in words under the box. The calendar button opens the browser's own picker underneath,
 * so picking still works with a mouse or on a phone.
 * While a typed date is refused the form around the box does not save (lib/badDate), Escape brings the last good date back, and onBlurDone is not called.
 * `className` sits on the outer box (width, margins); `inputClassName` styles the box itself.
 */
export function DateInput({ value, onChange: onSave, id, name, disabled, required, readOnly, autoFocus, min, max, title, className = '', inputClassName, placeholder = 'DD/MM/YYYY', onBlurDone, onBad, 'aria-describedby': describedBy, 'aria-label': ariaLabel, ...rest }: {
  value: string
  /** A save may answer with { refused } (or a promise of it): the date that is really saved then comes back, with the reason under the box. */
  onChange: (v: string) => unknown
  id?: string
  name?: string
  disabled?: boolean
  required?: boolean
  readOnly?: boolean
  autoFocus?: boolean
  min?: string
  max?: string
  title?: string
  className?: string
  inputClassName?: string
  placeholder?: string
  /** Called after the typed text has been read on leaving the box, with the date it settled on. */
  onBlurDone?: (v: string) => void
  /** Told when the typed text is not a date (true) and when it is right again (false), so the screen can say it in words beside the box. */
  onBad?: (bad: boolean) => void
  'aria-describedby'?: string
  'aria-label'?: string
  'data-testid'?: string
}) {
  const [text, setText] = useState(fmtInputDate(value))
  const [bad, setBad] = useState(false)
  const [why, setWhy] = useState(''), noteId = useId(), box = useRef<HTMLInputElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const mark = (b: boolean) => { setBad(b); reportDate(box.current, b); onBad?.(b) }
  const [notSaved, setNotSaved] = useState(''), saved = useRef(value), turn = useRef(0)
  saved.current = value
  useEffect(() => setNotSaved(''), [value])
  const onChange = (v: string) => {
    const mine = ++turn.current; setNotSaved('')
    // one step later, so that a date read back from the server is already in `value`
    void Promise.resolve(onSave(v)).then((x) => setTimeout(() => {
      const no = refusal(x); if (no === null || mine !== turn.current) return
      setText(fmtInputDate(saved.current))
      if (no) setNotSaved(`${v ? fmtInputDate(v) : 'The empty date is'} not saved. ${no.replace(/^Not saved\.?:?\s*/, '')}`)
    }, 0), () => undefined)
  }
  useEffect(() => { setText(fmtInputDate(value)); setBad(false); reportDate(box.current, false) }, [value])
  useLayoutEffect(() => { const el = box.current; return () => reportDate(el, false) }, [])

  /** the date on leaving the box, or null when it is refused */
  const commit = (): string | null => {
    if (!text.trim()) { mark(false); if (value) onChange(''); return '' }
    const iso = parseInputDate(text, newKeys()), no = inputDateProblem(iso, { min, max, now: value })
    if (!iso || no) { setWhy(no); mark(true); return null }
    mark(false)
    setText(fmtInputDate(iso))
    if (iso !== value) onChange(iso)
    return iso
  }
  /** a refused date that is being put right: the mark goes as soon as it reads well, so Save works at the first press */
  const type = (t: string) => { setText(t); if (bad && (!t.trim() || !inputDateProblem(parseInputDate(t, newKeys()), { min, max, now: value }))) mark(false) }
  /** the screens that give onBad say it themselves */
  const note = bad && !onBad && newKeys() ? why : bad ? '' : notSaved

  return (
    <div className={`relative ${className}`}>
      <input
        {...rest}
        ref={box}
        id={id}
        name={name}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={text}
        disabled={disabled}
        required={required}
        readOnly={readOnly}
        autoFocus={autoFocus}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-describedby={note ? [describedBy, noteId].filter(Boolean).join(' ') : describedBy}
        aria-invalid={bad || undefined}
        data-bad-date={bad || undefined}
        title={bad ? 'Type the date as DD/MM/YYYY, for example 08/12/2026' : title}
        onChange={(e) => type(e.target.value)}
        onBlur={() => { const v = commit(); if (v !== null) onBlurDone?.(v) }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && commit() === null) { e.preventDefault(); e.stopPropagation() }
          else if (e.key === 'Escape' && bad) { e.preventDefault(); e.stopPropagation(); setText(fmtInputDate(value)); mark(false) }
        }}
        className={`${inputClassName ?? 'rounded-input border border-border bg-surface py-1.5 pl-2.5 text-fs-body text-text'} w-full pr-8`}
      />
      {!readOnly && (
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          aria-label="Pick a date"
          onClick={() => { const el = picker.current; if (!el) return; try { el.showPicker() } catch { el.focus() } }}
          // with words under the box the button stays in the middle of the box itself
          style={note ? { top: (box.current?.offsetHeight ?? 0) / 2 } : undefined}
          // the press area is 25 px (24 is the least; an odd size keeps the drawing on the same point)
          className={`absolute top-1/2 -translate-y-1/2 rounded-chip text-text-muted hover:text-text disabled:opacity-50 ${newKeys() ? 'right-[3px] flex h-[25px] w-[25px] items-center justify-center' : 'right-1.5 p-0.5'}`}
        >
          <CalendarDays size={15} />
        </button>
      )}
      <input
        ref={picker}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        value={bad ? '' : value} // while refused it is empty, so that picking the last good day again also counts
        min={min}
        max={max}
        onChange={(e) => { if (bad) { setText(fmtInputDate(e.target.value)); mark(false) } onChange(e.target.value); onBlurDone?.(e.target.value) }}
        className="pointer-events-none absolute bottom-0 right-0 h-0 w-0 opacity-0"
      />
      {note && <span id={noteId} role="alert" className="mt-1 block whitespace-normal text-[12px] leading-snug text-danger" data-testid="date-note">{note}</span>}
    </div>
  )
}

// Classes that place the box on the page (they go on the outer box); the rest style the box itself.
const LAYOUT = /^(?:[a-z0-9]+:)?(?:-?m[trblxy]?-|w-|min-w-|max-w-|flex-|basis-|grow|shrink|col-span|row-span|col-start|self-|justify-self|order-|block$|inline-block$|hidden$|ml-auto$)/

/**
 * A drop-in for <input type="date"> that draws the shared DD/MM/YYYY box. It takes the same props as the input it replaces:
 * `value` or `defaultValue` in YYYY-MM-DD and an onChange whose event carries `target.value` in YYYY-MM-DD, so existing handlers keep working.
 */
export function DateBox({ value, defaultValue, onChange, onBlur, className = '', type: _type, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'defaultValue'> & { value?: string | null; defaultValue?: string | null }) {
  const controlled = value !== undefined
  const [own, setOwn] = useState(defaultValue ?? '')
  // onBlur runs once the new date has rendered, so a handler that reads its own state sees the date just typed (as with the old box)
  const blurRef = useRef(onBlur)
  blurRef.current = onBlur
  const current = (controlled ? value : own) ?? ''
  const tokens = className.split(/\s+/).filter(Boolean)
  const outer = tokens.filter((t) => LAYOUT.test(t) || t === 'w-full')
  const inner = tokens.filter((t) => !outer.includes(t))
  const wrap = outer.some((t) => t === 'w-full' || t === 'block') ? 'block' : 'inline-block align-middle'
  const fake = (v: string) => ({ target: { value: v, name: rest.name ?? '' }, currentTarget: { value: v, name: rest.name ?? '' } })
  const { id, name, disabled, required, readOnly, autoFocus, min, max, title, placeholder } = rest
  return (
    <DateInput
      id={id}
      name={name}
      disabled={disabled}
      required={required}
      readOnly={readOnly}
      autoFocus={autoFocus}
      min={min === undefined ? undefined : String(min)}
      max={max === undefined ? undefined : String(max)}
      title={title}
      placeholder={placeholder}
      aria-label={rest['aria-label']}
      data-testid={(rest as { 'data-testid'?: string })['data-testid']}
      value={current}
      className={`${wrap} ${outer.join(' ')}`}
      inputClassName={inner.length ? inner.join(' ') : undefined}
      onChange={(v) => { if (!controlled) setOwn(v); return onChange?.(fake(v) as unknown as ChangeEvent<HTMLInputElement>) }}
      onBlurDone={onBlur ? (v) => { setTimeout(() => blurRef.current?.(fake(v) as unknown as FocusEvent<HTMLInputElement>), 0) } : undefined}
    />
  )
}
