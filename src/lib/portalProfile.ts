/** Pure helpers for the portal profile page (pack R09, KC11, KA12; SQL 1209). Kept apart from the Supabase client for tests. */
type Row = Record<string, unknown>
const str = (v: unknown): string | null => (v == null || v === '' ? null : String(v))

export interface ProfileDoc { id: string; name: string; kind: string | null; expiresOn: string | null; uploadedAt: string; fromPortal: boolean; status: 'Waiting' | 'Accepted' | 'Rejected' | null; note: string | null; path: string | null }
export interface ProfilePerson { name: string; email: string; role: string; me: boolean }
export interface ProfileRequest { name: string; email: string; role: string; status: string; createdAt: string }
export interface PortalProfile {
  kind: 'customer' | 'agent'
  role: string
  partyId: string | null
  company: Record<string, string | string[] | number | null>
  documents: ProfileDoc[]
  people: ProfilePerson[]
  requests: ProfileRequest[]
}

const list = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((x): x is Row => !!x && typeof x === 'object') : [])

export function parseProfile(v: unknown): PortalProfile {
  const r = (v && typeof v === 'object' ? v : {}) as Row
  const company: PortalProfile['company'] = {}
  for (const [k, val] of Object.entries((r.company && typeof r.company === 'object' ? r.company : {}) as Row)) {
    company[k] = Array.isArray(val) ? val.map(String) : typeof val === 'number' ? val : str(val)
  }
  const status = (s: unknown) => (s === 'Waiting' || s === 'Accepted' || s === 'Rejected' ? s : null)
  return {
    kind: r.kind === 'agent' ? 'agent' : 'customer',
    role: str(r.role) ?? 'Viewer',
    partyId: str(r.partyId),
    company,
    documents: list(r.documents).map((d) => ({
      id: String(d.id), name: String(d.name ?? 'Paper'), kind: str(d.kind), expiresOn: str(d.expiresOn), uploadedAt: String(d.uploadedAt ?? ''),
      fromPortal: d.fromPortal === true, status: status(d.status), note: str(d.note), path: str(d.path),
    })),
    people: list(r.people).map((p) => ({ name: String(p.name ?? p.email ?? ''), email: String(p.email ?? ''), role: String(p.role ?? ''), me: p.me === true })),
    requests: list(r.requests).map((q) => ({ name: String(q.name ?? ''), email: String(q.email ?? ''), role: String(q.role ?? ''), status: String(q.status ?? ''), createdAt: String(q.createdAt ?? '') })),
  }
}

/** Where a KYC paper goes: <party>/portal/<time>_<name>, the only folder a portal login may write in party-documents. */
export function kycFilePath(partyId: string, fileName: string, now = Date.now()): string {
  const safe = fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80) || 'file'
  return `${partyId}/portal/${now}_${safe}`
}

/** Expired, due within 30 days, or fine, for a paper's expiry date (YYYY-MM-DD) on a given day. */
export function expiryState(expiresOn: string | null, today = new Date()): 'expired' | 'soon' | 'ok' | 'none' {
  if (!expiresOn) return 'none'
  const end = Date.parse(`${expiresOn}T23:59:59`)
  if (Number.isNaN(end)) return 'none'
  const days = (end - today.getTime()) / 86400000
  return days < 0 ? 'expired' : days <= 30 ? 'soon' : 'ok'
}
