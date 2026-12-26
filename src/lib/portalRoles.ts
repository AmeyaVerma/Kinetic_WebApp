/**
 * Portal roles inside a company (pack section 4, SQL 1204). The database decides; this mirrors portal_role_can so the
 * screens hide what a login cannot do. Booker is the old name for Operations.
 */
export type PortalArea = 'admin' | 'operations' | 'accounts' | 'gate' | 'requests'
export type PortalRoleName = 'Admin' | 'Operations' | 'Accounts' | 'Gate moves' | 'Viewer'

const AREAS: Record<PortalArea, string[]> = {
  admin: ['Admin'],
  operations: ['Admin', 'Operations', 'Booker'],
  accounts: ['Admin', 'Accounts'],
  gate: ['Admin', 'Operations', 'Booker', 'Gate moves'],
  requests: ['Admin', 'Operations', 'Booker', 'Accounts'],
}

export function roleCan(role: string | null | undefined, area: PortalArea): boolean {
  return AREAS[area].includes(role || 'Admin')
}

export function roleLabel(role: string | null | undefined): string {
  if (!role) return 'Admin'
  return role === 'Booker' ? 'Operations' : role
}

/** The roles a company Admin may ask for, and what each one does, by portal kind. */
export function roleOptions(kind: 'customer' | 'agent'): { value: PortalRoleName; label: string }[] {
  const out: { value: PortalRoleName; label: string }[] = [
    { value: 'Admin', label: 'Admin: everything, and asks for logins' },
    { value: 'Operations', label: kind === 'agent' ? 'Operations: bookings, boxes, gate moves, BL requests' : 'Operations: bookings, documents and requests' },
    { value: 'Accounts', label: kind === 'agent' ? 'Accounts: statements and requests' : 'Accounts: invoices, payments and requests' },
  ]
  if (kind === 'agent') out.push({ value: 'Gate moves', label: 'Gate moves: boxes at the port and gate moves only' })
  out.push({ value: 'Viewer', label: kind === 'agent' ? 'Viewer: looks only, no statements or amounts' : 'Viewer: looks, and answers HBL drafts. No invoices or amounts' })
  return out
}
