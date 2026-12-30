import { Link } from 'react-router-dom'
import { FileWarning, FileCheck2 } from 'lucide-react'
import type { DocsMissing, DocsMissingRow } from '../../lib/docsMissing'
import { KycOverrideForm } from '../kyc/KycBlock'

/**
 * Change 10 (SQL 1530): on a proforma, what is still missing before the Tax Invoice can be created. The proforma itself is never held.
 * Amber with the list and a link to the booking's Documents tab while anything is missing; one quiet line once everything is in.
 */
export function DocsMissingNote({ state, ffId, partyId, docsTo }: {
  state: DocsMissing | null; ffId?: string | null; partyId?: string | null
  /** 1750: where Open Documents goes when it is not a freight job (a Kinetic NVOCC booking's Documents tab) */
  docsTo?: string | null
}) {
  if (!state) return null
  const docsLink = ffId ? `/freight/${ffId}?tab=documents` : docsTo ?? null
  const clear = state.missing.length === 0
  return (
    <div role="status" data-testid="docs-missing-note"
      className={`flex flex-wrap items-center gap-x-2 gap-y-1 rounded-btn px-3 py-2 text-sm ${clear ? 'border border-line text-muted' : 'border border-accent-orange/40 bg-was font-medium text-wa'}`}>
      {clear ? <FileCheck2 size={14} aria-hidden="true" /> : <FileWarning size={14} aria-hidden="true" />}
      {clear
        ? <span>All documents in. The Tax Invoice can be created.</span>
        : <span><b>Tax Invoice locked.</b> Missing: {state.missing.join(', ')}</span>}
      {!clear && state.docs.length > 0 && docsLink && <Link to={docsLink} className="underline">Open Documents</Link>}
      {/* change 5: an Admin can allow 30 days when KYC is what holds it */}
      {!clear && state.kyc && partyId && <KycOverrideForm partyId={partyId} compact />}
      {state.kycNote && <span className="basis-full text-xs font-normal text-muted">{state.kycNote}: not holding the Tax Invoice (KYC block is off or an Admin allowed it).</span>}
    </div>
  )
}

/** The "Docs missing" cell of a proforma row: a green "All in", or the count with the list beside it. Empty for other rows. */
export function DocsMissingCell({ row, to }: { row: DocsMissingRow | undefined; /** where the papers are added */ to?: string | null }) {
  if (!row) return <span className="text-muted">—</span>
  if (row.missing.length === 0) return <span className="text-[12px] font-semibold text-ok" title={row.kycNote ? `${row.kycNote} (not holding the Tax Invoice)` : 'Every document is in'}>All in</span>
  return (
    <span className="block max-w-[16rem] text-[12px] leading-snug" title={`Missing: ${row.missing.join(', ')}`} data-testid="docs-missing-cell">
      {to ? <Link to={to} onClick={(e) => e.stopPropagation()} className="font-bold text-wa underline">{row.missing.length} missing</Link> : <b className="text-wa">{row.missing.length} missing</b>}
      <span className="block truncate text-muted">{row.missing.join(', ')}</span>
    </span>
  )
}
