import { portName } from './localCharges'

/** January change 11 (SQL 4096): a customer's earlier local invoices, matched on line, POL and final destination. */
export interface PastNeed { line: string | null; pol: string | null; dest: string | null }
export interface PastLocal { id: string; no: string; day: string; ff: string; ref: string; line: string | null; pol: string | null; dest: string | null; same: boolean; taxable: number; boxes: string | null }

/** "MSC, Mersin to ICD TUMB" */
export const pastRoute = (n?: PastNeed | null) => `${n?.line ?? 'no line'}, ${n?.pol ? portName(n.pol) : 'no POL'} to ${n?.dest ? portName(n.dest) : 'no destination'}`
/** what the booking lacks for a match: "line and POL", or '' */
export function missingFor(n?: PastNeed | null): string {
  const m = [!n?.line && 'line', !n?.pol && 'POL', !n?.dest && 'final destination'].filter(Boolean) as string[]
  return m.length > 1 ? `${m.slice(0, -1).join(', ')} and ${m[m.length - 1]}` : m[0] ?? ''
}
