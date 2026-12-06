import { supabase } from '../supabaseClient'
import { fmtDate } from '../dates'
import { loadInvoiceSnapshot, type InvoiceSnapshot } from './invoiceSnapshot'

/** What a Credit or Debit Note PDF prints beyond the invoice snapshot: the reason, the invoice it is against (number and date), the CIN and the USD bank lines. */
export interface NoteSnapshot extends InvoiceSnapshot {
  kind: 'Credit Note' | 'Debit Note'
  reason: string
  againstDate: string
  cin: string | null
  usdBank: { bank: string; account: string; swift: string } | null
}

export async function loadNoteSnapshot(invoiceId: string): Promise<NoteSnapshot> {
  const base = await loadInvoiceSnapshot(invoiceId)
  if (base.title !== 'CREDIT NOTE' && base.title !== 'DEBIT NOTE') throw new Error('This document is not a credit or debit note')
  const { data: inv } = await supabase.from('invoices').select('note_reason, note_reason_note, against_invoice_id').eq('id', invoiceId).maybeSingle()
  let againstDate = ''
  if (inv?.against_invoice_id) {
    const { data: a } = await supabase.from('invoices').select('invoice_date').eq('id', inv.against_invoice_id).maybeSingle()
    againstDate = a?.invoice_date ? fmtDate(a.invoice_date) : ''
  }
  const { data: cs } = await supabase.from('company_settings').select('*').maybeSingle()
  const c = (cs ?? {}) as Record<string, unknown>
  const s = (k: string) => (typeof c[k] === 'string' && c[k] ? (c[k] as string) : '')
  const usd = s('usd_bank_account') || s('bank_account_usd')
  return {
    ...base,
    kind: base.title === 'CREDIT NOTE' ? 'Credit Note' : 'Debit Note',
    reason: [inv?.note_reason, inv?.note_reason_note].filter(Boolean).join(' · '),
    againstDate, cin: s('cin') || null,
    usdBank: usd ? { bank: s('usd_bank_name') || s('bank_name_usd') || s('bank_name'), account: usd, swift: s('usd_bank_swift') || s('bank_swift') } : null,
  }
}
