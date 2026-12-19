import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ShieldCheck, ShieldAlert } from 'lucide-react'
import { useDismiss } from '../../lib/useDismiss'
import { KYC_TONE, kycLine, useKyc } from '../../lib/partyKyc'
import { useFfKind } from '../../lib/company'

/** Where "Open the KYC checklist" goes. Where the party list opens the customer page (RKS booking rules), the checklist is on
    its "Documents and KYC" tab; elsewhere it is on the party master's Documents tab. Checked on live 19 Dec: the old link
    always opened the party master page, which RKS people do not otherwise see. */
function usePartyLink(): (id: string) => string {
  const rks = useFfKind() === 'rks'
  return (id) => (rks ? `/customers/${id}?tab=compliance` : `/master/parties/${id}?tab=documents`)
}

/**
 * 1500 (change 1): a small "KYC Full / Partial / None" pill. A click shows what is missing and opens the party's checklist.
 * Shown on the booking header; nothing shows until the status has loaded or when the party is not known.
 */
export function KycBadge({ partyId, name }: { partyId: string | null | undefined; name?: string | null }) {
  const s = useKyc(partyId)
  const partyLink = usePartyLink()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)
  useDismiss(open, () => setOpen(false), ref)
  if (!s || !partyId) return null
  const Icon = s.status === 'Full' || s.status === 'Not needed' ? ShieldCheck : ShieldAlert
  return (
    <span ref={ref} className="relative inline-flex">
      <button
        type="button"
        data-testid="kyc-badge"
        aria-expanded={open}
        title={kycLine(s)}
        onClick={() => setOpen((o) => !o)}
        className={`inline-flex items-center gap-1 rounded-badge px-2 py-0.5 text-[11px] font-semibold ${KYC_TONE[s.status]}`}
      >
        <Icon size={12} aria-hidden="true" /> KYC {s.status === 'Not needed' ? 'not needed' : s.status}
      </button>
      {open && (
        <span role="dialog" aria-label="KYC" className="absolute left-0 top-[calc(100%+4px)] z-30 w-72 rounded-btn border border-line bg-surface p-3 text-left text-xs shadow-card">
          <span className="block font-semibold text-heading">{name ? `${name}: ` : ''}KYC {s.status}{s.need ? ` · ${s.have} of ${s.need}` : ''}</span>
          {s.firmType && <span className="mt-0.5 block text-muted">{s.firmType}</span>}
          {s.missing.length > 0 ? (
            <>
              <span className="mt-2 block font-medium text-body">Missing</span>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-body">
                {s.missing.map((m) => <li key={m}>{m}</li>)}
              </ul>
            </>
          ) : (
            <span className="mt-2 block text-body">{s.status === 'Not needed' ? 'Overseas party: Indian KYC papers are not asked for.' : 'Every paper for this firm type is in.'}</span>
          )}
          <Link to={partyLink(partyId)} className="mt-2 inline-block font-semibold text-link hover:underline" onClick={() => setOpen(false)}>Open the KYC checklist</Link>
        </span>
      )}
    </span>
  )
}

/**
 * 1500 (change 1): the line in the invoice editor (proformas, tax invoices, debit notes) for the bill-to party:
 * "KYC Partial (3 of 5): missing Company PAN, Cancelled cheque". Full shows a quiet line; nothing while loading.
 */
export function KycNote({ partyId }: { partyId: string | null | undefined }) {
  const s = useKyc(partyId)
  const partyLink = usePartyLink()
  if (!s || !partyId) return null
  const quiet = s.status === 'Full' || s.status === 'Not needed'
  return (
    <p
      role="status"
      data-testid="kyc-note"
      className={`flex flex-wrap items-center gap-2 rounded-btn px-3 py-2 text-sm font-medium ${quiet ? 'border border-line text-muted' : KYC_TONE[s.status]}`}
    >
      {quiet ? <ShieldCheck size={14} aria-hidden="true" /> : <ShieldAlert size={14} aria-hidden="true" />}
      <span>{kycLine(s)}</span>
      {!quiet && <Link to={partyLink(partyId)} target="_blank" rel="noreferrer" className="underline">Open the KYC checklist</Link>}
    </p>
  )
}
