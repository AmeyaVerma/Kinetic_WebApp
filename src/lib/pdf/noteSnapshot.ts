import { COMPANY_PUBLIC_COLS } from '../identity'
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
  const { data: cs } = await supabase.from('company_settings').select(COMPANY_PUBLIC_COLS).maybeSingle()
  const c = (cs ?? {}) as Record<string, unknown>
  const s = (k: string) => (typeof c[k] === 'string' && c[k] ? (c[k] as string) : '')
  // F5: the USD bank comes from the Banks master (the default bank's USD columns) when filled, else from the older company settings.
  // 0270: the Banks master is Admin and Finance only, so staff get the printed fields from a server function (null before 0270 is applied: the old table read is the fallback)
  let mb: unknown = null
  const { data: viaFn, error: fnErr } = await supabase.rpc('bank_for_documents')
  if (!fnErr) mb = viaFn
  else mb = (await supabase.from('master_banks').select('name, usd_bank_name, usd_account_no, usd_swift').eq('active', true).not('usd_account_no', 'is', null).order('is_default', { ascending: false }).limit(1).maybeSingle()).data
  const masterUsd = mb as { name: string; usd_bank_name: string | null; usd_account_no: string | null; usd_swift: string | null } | null
  const usd = masterUsd?.usd_account_no || s('usd_bank_account') || s('bank_account_usd')
  return {
    ...base,
    kind: base.title === 'CREDIT NOTE' ? 'Credit Note' : 'Debit Note',
    reason: [inv?.note_reason, inv?.note_reason_note].filter(Boolean).join(' · '),
    againstDate, cin: s('cin') || null,
    usdBank: usd ? (masterUsd?.usd_account_no ? { bank: masterUsd.usd_bank_name || masterUsd.name, account: masterUsd.usd_account_no, swift: masterUsd.usd_swift || '' } : { bank: s('usd_bank_name') || s('bank_name_usd') || s('bank_name'), account: usd, swift: s('usd_bank_swift') || s('bank_swift') }) : null,
  }
}
