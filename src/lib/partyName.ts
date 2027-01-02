/**
 * Party names (customers, vendors, shipping lines, CHAs, agents, shippers, consignees) are kept in CAPITALS in every
 * company, whatever is typed (Ameya, 31 Dec). The database does the same on every save (SQL 4080); this keeps the
 * forms in step so the saved name and the "Added" message match what is stored.
 */
export function capsName(v: string): string
export function capsName(v: string | null | undefined): string | null
export function capsName(v: string | null | undefined): string | null {
  if (v == null) return null
  return v.trim().toUpperCase()
}

/** Master tables whose name columns are party names (4080 capitalises them). */
export const PARTY_NAME_TABLES: Record<string, string[]> = {
  parties: ['legal_name', 'display_name'],
  lines: ['name'],
  chas: ['name'],
  vendors: ['name'],
  agents: ['name', 'legal_name'],
}
