interface Row { type?: string | null; doc_kind?: string | null; made_in_erp?: boolean | null; locked_at?: string | null; status?: string | null; due_date?: string | null; grand_total?: number | string | null; total_inr?: number | string | null }
export type ProformaWord = 'Not sent for approval' | 'Pending approval' | 'Rejected' | 'Unpaid' | 'Overdue' | 'Part paid' | 'Paid'

/** The words of a proforma that is not in "customers owe": no approval stands on it (kr/066, SQL 4032: _rks_pf_hold uses the same rule). */
export const NOT_OWED_YET: readonly string[] = ['Not sent for approval', 'Waiting for approval', 'Pending approval', 'Rejected']

/**
 * Where a proforma made in the ERP stands, for the invoice lists of RKS and Kinetic: it stood there as "Draft" also while the three approvers had it,
 * after they had approved it and after the customer had paid. Money first, then the approval; an approved one past its due date is overdue.
 * `asked` is the status of its latest request, null when it was never sent, undefined when that is not known.
 * A changed or withdrawn proforma has to be sent for approval again. Null for every other document: that one keeps its own word.
 */
export function proformaState(r: Row, balance: number | undefined, asked: string | null | undefined, today?: string): ProformaWord | null {
  if (r.type !== 'AR' || r.doc_kind !== 'Proforma' || !r.made_in_erp || r.locked_at || ['Cancelled', 'Void'].includes(String(r.status ?? ''))) return null
  const total = Number(r.grand_total ?? r.total_inr ?? 0), ok = asked === 'Approved'
  if (total > 0 && balance !== undefined && balance <= 0.005) return 'Paid'
  if (ok && today && r.due_date && r.due_date.slice(0, 10) < today) return 'Overdue'
  // a part payment on one without approval keeps the approval word: it is not in what customers owe, and the reports say the same
  if ((ok || asked === undefined) && total > 0 && balance !== undefined && balance < total - 0.005) return 'Part paid'
  if (asked === undefined) return null // the approvals are not read (yet): no claim about them
  if (asked === 'Waiting') return 'Pending approval'
  if (asked === 'Rejected') return 'Rejected'
  return ok ? 'Unpaid' : 'Not sent for approval'
}

/** "Not counted: 3 proformas, 1 waiting for approval, 2 not sent for approval". Empty when every proforma is approved. The amount is written by the screen. */
export function heldWords(h: { n: number; by: Record<string, { n: number }> } | undefined): string {
  if (!h?.n) return ''
  const parts = ['Waiting for approval', 'Not sent for approval', 'Rejected'].flatMap((k) => (h.by[k]?.n ? [`${h.by[k].n} ${k.charAt(0).toLowerCase()}${k.slice(1)}`] : []))
  return `${h.n} ${h.n === 1 ? 'proforma' : 'proformas'}: ${parts.join(', ')}`
}
