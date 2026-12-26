interface Row { type?: string | null; doc_kind?: string | null; made_in_erp?: boolean | null; locked_at?: string | null; status?: string | null; grand_total?: number | string | null; total_inr?: number | string | null }

/**
 * Where a proforma made in the ERP stands, for the invoice lists of Kinetic: it stood there as "Draft" also while the three approvers had it and after the customer had paid.
 * Money first, then the approval. Null for every other document: that one keeps its own word.
 */
export function proformaState(r: Row, balance: number | undefined, asked: string | null | undefined): 'Pending approval' | 'Unpaid' | 'Part paid' | 'Paid' | null {
  if (r.type !== 'AR' || r.doc_kind !== 'Proforma' || !r.made_in_erp || r.locked_at || ['Cancelled', 'Void'].includes(String(r.status ?? ''))) return null
  const total = Number(r.grand_total ?? r.total_inr ?? 0)
  if (total > 0 && balance !== undefined && balance <= 0.005) return 'Paid'
  if (total > 0 && balance !== undefined && balance < total - 0.005) return 'Part paid'
  if (asked === 'Waiting') return 'Pending approval'
  return asked === 'Approved' ? 'Unpaid' : null
}
