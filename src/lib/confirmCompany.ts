import { useAuthStore } from '../store/useAuthStore'

/**
 * The confirm step before something that belongs to one company is issued (REQ-029):
 * a BL, or an invoice record. It names the company the person is working in, so
 * issuing in the wrong one is a deliberate click rather than a slip.
 */
export function confirmInCompany(what: string): boolean {
  const s = useAuthStore.getState()
  const name = s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? 'this company'
  return window.confirm(`You are working in ${name}.\n\n${what} will be issued under ${name}. Continue?`)
}
