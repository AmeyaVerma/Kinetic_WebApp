import { useEffect, useRef } from 'react'
import { Select, TextInput } from './Field'
import { EditableSelectPill } from './EditableSelectPill'
import { EditableTextPill } from './EditableTextPill'
import { useCountryNames, useStatesOf, canonicalState, stateFits } from '../../lib/geo'

/**
 * The one country picker and one state picker used wherever a country or state is entered (Ameya, 17 Dec). The state list follows
 * the country picked: India lists every Indian state and union territory, the same for every other country. A saved value that is
 * not on the list still shows, marked "as saved", so nothing already stored is lost or rewritten until someone picks again.
 * Where a country has no states on record, or the country is not on the list, the state is typed as before.
 */
const opt = 'bg-white text-[#0F172A]'

/** When someone changes the country from one country to another, a state that is not in the new country's list is cleared.
 *  A country filling in from blank (a record loading) clears nothing, so saved data is never rewritten on its own. */
function useClearOnCountryChange(country: string | null | undefined, states: string[] | null, value: string | null | undefined, onChange: (v: string) => void) {
  const prev = useRef((country ?? '').trim())
  useEffect(() => {
    const now = (country ?? '').trim()
    if (now === prev.current) return
    const was = prev.current
    prev.current = now
    if (was && states && (value ?? '').trim() && !stateFits(states, value)) onChange('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [country, states])
}

export function CountrySelect({ value, onChange, className, disabled, placeholder = 'Choose a country', ariaLabel = 'Country', required }: {
  value: string | null | undefined
  onChange: (v: string) => void
  className?: string
  disabled?: boolean
  placeholder?: string
  ariaLabel?: string
  required?: boolean
}) {
  const names = useCountryNames()
  const v = value ?? ''
  const saved = !!v.trim() && !names.includes(v)
  return (
    <Select aria-label={ariaLabel} value={v} disabled={disabled} required={required} className={className} onChange={(e) => onChange(e.target.value)}>
      <option value="" className={opt}>{placeholder}</option>
      {saved && <option value={v} className={opt}>{v}{names.length ? ' (as saved)' : ''}</option>}
      {names.map((n) => <option key={n} value={n} className={opt}>{n}</option>)}
    </Select>
  )
}

export function StateSelect({ country, value, onChange, fallbackCountry, className, disabled, ariaLabel = 'State', required }: {
  country: string | null | undefined
  value: string | null | undefined
  onChange: (v: string) => void
  /** The country to list when none is entered (parties: blank means India). */
  fallbackCountry?: string
  className?: string
  disabled?: boolean
  ariaLabel?: string
  required?: boolean
}) {
  const states = useStatesOf(country, fallbackCountry)
  useClearOnCountryChange(country, states, value, onChange)
  const v = value ?? ''
  const noCountry = !(country ?? '').trim() && !fallbackCountry
  if (noCountry) {
    return (
      <Select aria-label={ariaLabel} value={v} disabled className={className} onChange={() => undefined} title="Pick the country first">
        {v ? <option value={v} className={opt}>{v}</option> : <option value="" className={opt}>Pick the country first</option>}
      </Select>
    )
  }
  if (!states || states.length === 0) {
    return <TextInput aria-label={ariaLabel} value={v} disabled={disabled} required={required} className={className} placeholder="State / province" onChange={(e) => onChange(e.target.value)} />
  }
  const shown = canonicalState(states, v)
  const saved = !!shown.trim() && !states.includes(shown)
  return (
    <Select aria-label={ariaLabel} value={shown} disabled={disabled} required={required} className={className} onChange={(e) => onChange(e.target.value)}>
      <option value="" className={opt}>Choose a state</option>
      {saved && <option value={shown} className={opt}>{shown} (as saved)</option>}
      {states.map((s) => <option key={s} value={s} className={opt}>{s}</option>)}
    </Select>
  )
}

/** The pill versions, for detail pages that edit one field at a time. */
export function CountryPill({ label = 'Country', value, onChange, disabled, hint }: { label?: string; value: string | null | undefined; onChange: (v: string) => unknown; disabled?: boolean; hint?: string }) {
  const names = useCountryNames()
  return <EditableSelectPill label={label} value={value ?? ''} options={['', ...names]} onChange={onChange} disabled={disabled} hint={hint} />
}

export function StatePill({ label = 'State', country, value, onChange, fallbackCountry, disabled, hint, check }: { label?: string; country: string | null | undefined; value: string | null | undefined; onChange: (v: string) => unknown; fallbackCountry?: string; disabled?: boolean; hint?: string; check?: (v: string) => string | null }) {
  const states = useStatesOf(country, fallbackCountry)
  if (!states || states.length === 0) return <EditableTextPill label={label} value={value ?? ''} onChange={onChange} disabled={disabled} hint={hint} check={check} />
  return <EditableSelectPill label={label} value={canonicalState(states, value)} options={['', ...states]} onChange={onChange} disabled={disabled} hint={hint} check={check} />
}
