import type { ChangeEvent, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react'
import { DateBox } from './DateInput'
import { DateTimeInput } from './DateTimeInput'

const inputCls =
  'w-full rounded-btn border border-line bg-surface px-3.5 py-2.5 text-sm text-heading placeholder:text-muted focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary'

/** A small "?" that explains a field when hovered or focused (spec E1.16). */
export function HelpTip({ text }: { text: string }) {
  return (
    <span tabIndex={0} role="img" aria-label={`Help: ${text}`} title={text} className="ml-1.5 inline-flex h-4 w-4 cursor-help items-center justify-center rounded-full border border-current text-[10px] font-bold leading-none text-muted">?</span>
  )
}

export function Field({ label, children, required, help, error }: { label: string; children: ReactNode; required?: boolean; /** Plain-English help shown behind a "?" */ help?: string; /** what is wrong with the box, shown under it (motion 22: fades in on RKS); give the box aria-invalid too so it shakes */ error?: string | null }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-medium text-body">
        {label}
        {required && <span className="ml-0.5 text-accent-coral">*</span>}
        {help && <HelpTip text={help} />}
      </span>
      {children}
      {error && <span key={error} role="alert" className="m-fade mt-1 block text-xs text-danger">{error}</span>}
    </label>
  )
}

// A className passed in is ADDED to the standard look (it used to replace it, which left inputs such as `className="mt-1"` unstyled).
export function TextInput({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  // 7 Dec (Phase 18): the up and down keys step a number by 1 everywhere; step "any" keeps typed decimals valid (rates, weights, ex. rates).
  const step = rest.type === 'number' && rest.step === undefined ? 'any' : rest.step
  // Siddharth 49/58/68: every date box is the shared DD/MM/YYYY box, never the browser's own (US order on many computers)
  if (rest.type === 'date') { const { value, defaultValue, ...dateRest } = rest; return <DateBox {...dateRest} value={value as string | undefined} defaultValue={defaultValue as string | undefined} className={className ? `${inputCls} ${className}` : inputCls} /> }
  // package 069: the same for a date with a time
  if (rest.type === 'datetime-local' && rest.value !== undefined) return <DateTimeInput value={String(rest.value ?? '').slice(0, 16)} disabled={rest.disabled} aria-label={rest['aria-label']} className={className} boxClassName={inputCls}
    onChange={(v) => rest.onChange?.({ target: { value: v, name: rest.name ?? '' }, currentTarget: { value: v, name: rest.name ?? '' } } as unknown as ChangeEvent<HTMLInputElement>)} />
  // 29 Dec: no list of earlier numbers from the browser, it can lie over the next box
  return <input autoComplete={rest.type === 'number' ? 'off' : undefined} className={className ? `${inputCls} ${className}` : inputCls} {...rest} step={step} />
}

export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea rows={4} className={`${inputCls} resize-y`} {...props} />
}

export function Select({ children, className, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={className ? `${inputCls} ${className}` : inputCls} {...rest}>
      {children}
    </select>
  )
}

/** Read-only field pill matching the workflow doc's field grid */
export function FieldPill({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-btn border border-line bg-surface-2/60 px-3 py-2">
      <p className="font-mono text-[10px] uppercase tracking-wide text-muted">{label}</p>
      <p data-readonly className="mt-0.5 text-[13px] text-heading">{value || <span className="text-muted">—</span>}</p>
    </div>
  )
}
