import { useState, type ReactNode } from 'react'
import { noCustomerCopy, putSignature, useBlSignatures, type BlSignature } from './blSignature'
import type { KlBlRow } from './useKlBl'

/** What the BL screen says and does about our signature on a House BL (SQL 3720). */
export interface OurSignature {
  state: BlSignature['state'] | null
  /** approved, and our signature is not on it */ missing: boolean
  /** where it stands, in one or two sentences */ note: string
  /** why the issued BL does not go to the customer from the check list; null = its signed copy goes */ unsent: string | null
  /** "Put our signature on", for an Admin */ button: ReactNode
  /** puts it on after this Admin's approval; what goes wrong is said in the note, the approval stands */ afterApproval: () => Promise<void>
}

/** null: this BL is signed with the PIN, as before (switched off, a Master BL). */
export function useOurSignature(bookingId: string, row: KlBlRow, /** read again when the BLs are */ bls: unknown, admin: boolean) {
  const { sigs, reload } = useBlSignatures(bookingId, bls)
  const [busy, setBusy] = useState(false), [why, setWhy] = useState('')
  const sig = sigs.bls.find((b) => b.bl_id === row.id), state = sig?.state ?? null, issued = row.status !== 'Draft'
  const put = async () => { setBusy(true); setWhy(''); setWhy((await putSignature(row.id)).why); await reload(); setBusy(false) }
  const missing = state === 'missing'
  const note = busy ? 'Our signature is being put on…'
    : state === 'on' ? (!issued ? 'Our signature is on it. The signed copy is given once the BL is issued.' : sig?.hold ? `Our signature is on it, but the signed copy waits: ${sig.hold}` : 'Print BL gives it with our signature.')
      : missing ? (sig?.moved ? 'Our signature is not on it. The booking was changed after the issue, so it goes on with the PIN: More, Signing.' : `Our signature is not on it yet${why ? `: ${why}` : '.'}${admin ? '' : ' An Admin puts it on.'}`)
        : state === 'amended' ? 'The BL was amended since, so the amended copy is signed with the PIN: More, Signing.' : ''
  const button = missing && admin && (sig?.can_put || busy) ? <button type="button" className="blm-btn" disabled={busy} onClick={() => void put()}>{busy ? 'One moment…' : 'Put our signature on'}</button> : null
  const ours: OurSignature | null = sigs.on && row.role === 'House' ? { state, missing, note, unsent: noCustomerCopy(state, sig?.moved), button, afterApproval: put } : null
  return { ours, reload }
}
