// Pure helpers for the Docs missing check (no imports), so the offline tests can bundle them.

/**
 * Which check a proforma reads (SQL 1750, Kinetic NVOCC): a freight job (ff_shipments) reads ff_docs_missing, as before on every company;
 * a Kinetic NVOCC booking (bookings table, no freight job) reads kl_docs_missing. Any other invoice, and an NVOCC booking anywhere but
 * Kinetic, reads nothing, so RKS and Fedrex are unchanged.
 */
export type DocsMissingTarget = { kind: 'ff'; id: string } | { kind: 'kl'; id: string } | null
export function docsMissingTarget(o: { ffId?: string | null; bookingId?: string | null; kinetic: boolean }): DocsMissingTarget {
  if (o.ffId) return { kind: 'ff', id: o.ffId }
  if (o.kinetic && o.bookingId) return { kind: 'kl', id: o.bookingId }
  return null
}

/** Where the papers are added: the freight job's Documents tab, or the NVOCC booking's Documents tab. */
export function docsTabHref(t: DocsMissingTarget): string | null {
  if (!t) return null
  return t.kind === 'ff' ? `/freight/${t.id}?tab=documents` : `/nvocc/${t.id}?tab=documents`
}
