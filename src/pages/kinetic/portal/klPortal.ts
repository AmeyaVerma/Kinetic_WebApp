import { klRpc } from '../klRelease'

/** Who is signed in to a Kinetic portal (SQL 1010). The agent pages themselves are under ./agent. */
export interface PortalMe { kind: 'customer' | 'agent'; partyName: string | null; agentName: string | null; ports: string[]; agreementRef: string | null }

/** null + missing: 1010 is not applied (or this is not a Kinetic portal login), so the older portal shows instead. */
export async function loadPortalMe(): Promise<{ me: PortalMe | null; missing: boolean; error: string | null }> {
  const r = await klRpc('kl_portal_me', {})
  if (r.missing) return { me: null, missing: true, error: null }
  if (r.error) return { me: null, missing: false, error: r.error }
  const row = ((r.data as { kind: 'customer' | 'agent'; party_name: string | null; agent_name: string | null; ports: string[] | null; agreement_ref: string | null }[]) ?? [])[0]
  if (!row) return { me: null, missing: false, error: 'Portal users only' }
  return { me: { kind: row.kind, partyName: row.party_name, agentName: row.agent_name, ports: row.ports ?? [], agreementRef: row.agreement_ref }, missing: false, error: null }
}
