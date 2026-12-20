import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react'
import { TextInput, Textarea } from './Field'
import { useStaged } from './SaveScope'
import { fieldSaved } from '../../lib/motionKit'

/**
 * Plain boxes for master lists and tables (Dec 17 Save button). Inside a SaveScope a change waits for the Save bar;
 * outside one they keep the old behaviour: a text box saves when you leave it, a dropdown or tick box saves at once.
 * `label` names the change in the Save bar ("Free days, MSC").
 */
const pendingCls = '!border-accent-orange'

/** Motion 23 (RKS): a box that saved by itself (no Save bar) gets a green ring that fades, once the save went through.
 *  A save that answers false, an error text or { error } counts as not saved. A failed save is left to reject as before. */
function saveAndRing(el: unknown, result: unknown) {
  void Promise.resolve(result).then((r) => {
    if (!(el instanceof Element)) return // the date box hands back a stand-in event with no element
    const failed = r === false || typeof r === 'string' || (typeof r === 'object' && r !== null && 'error' in r && !!(r as { error: unknown }).error)
    if (!failed) fieldSaved(el)
  })
}

type InputRest = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'defaultValue' | 'onChange' | 'onBlur'>

export function StagedInput({ value, label, onSave, persistKey, className = '', disabled, ...rest }: InputRest & {
  value: string
  label: string
  onSave: (v: string) => unknown
  persistKey?: string
}) {
  const { draft, setDraft, dirty, scoped } = useStaged({ value, label, onSave, disabled, persistKey })
  return (
    <TextInput
      {...rest}
      disabled={disabled}
      value={draft}
      title={scoped && dirty ? 'Not saved yet: press Save' : rest.title}
      className={`${className} ${scoped && dirty ? pendingCls : ''}`}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={(e) => { if (!scoped && draft !== value) saveAndRing(e.currentTarget ?? e.target, onSave(draft)) }}
    />
  )
}

export function StagedTextarea({ value, label, onSave, persistKey, className = '', disabled, ...rest }: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'defaultValue' | 'onChange' | 'onBlur'> & {
  value: string
  label: string
  onSave: (v: string) => unknown
  persistKey?: string
}) {
  const { draft, setDraft, dirty, scoped } = useStaged({ value, label, onSave, disabled, persistKey })
  return (
    <Textarea
      {...rest}
      disabled={disabled}
      value={draft}
      className={`${className} ${scoped && dirty ? pendingCls : ''}`}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={(e) => { if (!scoped && draft !== value) saveAndRing(e.currentTarget ?? e.target, onSave(draft)) }}
    />
  )
}

export function StagedSelect({ value, label, onSave, persistKey, className = '', disabled, children, ...rest }: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'defaultValue' | 'onChange'> & {
  value: string
  label: string
  onSave: (v: string) => unknown
  children: ReactNode
  persistKey?: string
}) {
  const { draft, setDraft, dirty, scoped } = useStaged({ value, label, onSave, disabled, persistKey })
  return (
    <select
      {...rest}
      disabled={disabled}
      value={draft}
      className={`${className} ${scoped && dirty ? pendingCls : ''}`}
      onChange={(e) => { setDraft(e.target.value); if (!scoped) saveAndRing(e.currentTarget, onSave(e.target.value)) }}
    >
      {children}
    </select>
  )
}

export function StagedCheckbox({ checked, label, onSave, disabled, className = '', title, persistKey }: {
  checked: boolean
  label: string
  onSave: (v: boolean) => unknown
  disabled?: boolean
  className?: string
  title?: string
  persistKey?: string
}) {
  const { draft, setDraft, dirty, scoped } = useStaged({ value: checked, label, onSave, disabled, persistKey })
  return (
    <input
      type="checkbox"
      aria-label={label}
      title={scoped && dirty ? 'Not saved yet: press Save' : title}
      disabled={disabled}
      checked={draft}
      className={`${className} ${scoped && dirty ? 'outline outline-2 outline-offset-1 outline-accent-orange' : ''}`}
      onChange={(e) => { setDraft(e.target.checked); if (!scoped) saveAndRing(e.currentTarget, onSave(e.target.checked)) }}
    />
  )
}
