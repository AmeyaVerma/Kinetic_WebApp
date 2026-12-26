import { supabase } from './supabaseClient'
import type { CompanyBlock } from './pdf/templates/docKit'

/**
 * The company that stands on papers to agents, for RKS and Kinetic: our Dubai company (SQL 3542, D7). It is used only once its details are complete;
 * until then every paper keeps the name it has today.
 */
export interface AgentPapers {
  legal_name: string | null; address: string | null; country: string | null; tax_no: string | null; phone: string | null; email: string | null; website: string | null
  bank_name: string | null; bank_address: string | null; account_name: string | null; account_no: string | null; iban: string | null; swift: string | null; logo: string | null
}
export interface AgentPapersState { ready: boolean; missing: string[]; company: (AgentPapers & { updated_by_name?: string | null; updated_at?: string | null }) | null }

export async function loadAgentPapers(): Promise<{ state: AgentPapersState | null; error: string | null }> {
  const { data, error } = await supabase.rpc('agent_papers_company')
  return { state: error ? null : (data as AgentPapersState), error: error?.message ?? null }
}

export const issuerBlock = (p: AgentPapers): CompanyBlock => ({
  legalName: p.legal_name ?? '', addressLine: [(p.address ?? '').replace(/\s*\n\s*/g, ', '), p.country && !(p.address ?? '').toLowerCase().includes(p.country.toLowerCase()) ? p.country : ''].filter(Boolean).join(', '),
  tel: p.phone ?? '', email: p.email ?? '', website: p.website ?? '', gstin: '', pan: '', cin: '', registeredOffice: '', bankName: p.bank_name ?? '', bankAccount: p.account_no ?? p.iban ?? '', bankIfsc: '', tagline: '',
  taxLine: p.tax_no ? `Tax registration no. ${p.tax_no}` : '',
})
export const issuerCompany = async (p: AgentPapers) => ({ block: issuerBlock(p), logoUrl: p.logo })
export const bankLines = (p: AgentPapers) => [['Account name', p.account_name ?? p.legal_name], ['Bank', p.bank_name], ['Bank address', p.bank_address], ['Account no.', p.account_no], ['IBAN', p.iban], ['SWIFT', p.swift]]
  .filter(([, v]) => v).map(([k, v]) => ({ k: k as string, v: v as string }))

/** For a statement made now: the company on agent papers when its details are complete, else this company, as before. */
export async function paperCompany(): Promise<{ block: CompanyBlock; logoUrl: string | null }> {
  const { state } = await loadAgentPapers()
  if (state?.ready && state.company) return issuerCompany(state.company)
  const ff = await import('./ffDocs')
  // an agent's or customer's login: its own company, from the database (SQL 3760). It has no open company here, and once got the letterhead of RKS on a paper of Kinetic
  const { data } = await supabase.rpc('portal_paper_company')
  if (data) { const r = data as Record<string, string | null>; return { block: ff.companyBlockOf(r, r.code === 'kinetic'), logoUrl: await ff.companyLogo(r) } }
  return ff.loadCompany()
}
