import { useState } from 'react'
import { EditableTextPill } from '../ui/EditableTextPill'
import { PartySearchField, type PartyOption } from '../nvocc/PartySearchField'

/**
 * A party field on a Kinetic NVOCC booking (Siddharth, 21 Dec: "make Kinetic match RKS ... add to master from the field, keyword
 * suggestions on booking fields"). While editing it is the RKS party picker: type a few letters, close matches from the Parties
 * master come first, and "Add to master" when the firm is not there. The BL sometimes needs words that are not a firm
 * ("TO ORDER", "SAME AS CONSIGNEE", a bank), so "Type it instead" keeps the old free-text box one click away.
 */
export function KlPartyPill({ label, value, canType, tagAs, onPick, onText }: {
  label: string
  value: string
  canType: boolean
  tagAs?: string[]
  /** a party picked or added from the master */
  onPick: (p: PartyOption) => void
  /** free text typed instead */
  onText: (v: string) => void
}) {
  const [free, setFree] = useState(false)
  if (!canType || free) {
    return (
      <div>
        <EditableTextPill label={label} value={value} disabled={!canType} onChange={onText} />
        {canType && <button type="button" className="mt-1 text-[11px] font-medium text-link hover:underline" onClick={() => setFree(false)}>Search the Parties master instead</button>}
      </div>
    )
  }
  return (
    <div>
      <div className="block rounded-btn border border-line bg-surface-2/60 px-3 py-2 focus-within:border-primary">
        <p className="font-mono text-[10px] uppercase tracking-wide text-muted">{label}</p>
        <div className="-mx-1 mt-0.5">
          <PartySearchField allowAdd value={value} roles={[]} commercialRole="Customer" tagAs={tagAs}
            placeholder={`Search or add ${label.toLowerCase()}...`} onSelect={onPick} onClear={() => onText('')} />
        </div>
      </div>
      <button type="button" className="mt-1 text-[11px] font-medium text-link hover:underline" onClick={() => setFree(true)}>Type it instead</button>
    </div>
  )
}
