import { PortalTermsEditor } from './PortalTermsEditor'
import { DataRequests } from './DataRequests'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link2, AlertTriangle } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import { Field, Select } from '../ui/Field'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { supabase } from '../../lib/supabaseClient'
import { roleLabel, roleOptions, type PortalRoleName } from '../../lib/portalRoles'
import { Loading } from '../ui/Loading'
import { useCompanyKind } from '../../lib/company'
import { privacyLink } from '../../lib/privacyPage'
import { DeleteButton } from '../ui/DeleteButton'
import { removeRow } from '../../lib/removeRow'

interface PortalAccountRow {
  id: string
  user_id: string
  kind: 'customer' | 'agent'
  party_id: string | null
  agent_id: string | null
  created_at: string
  created_by: string | null
  portal_role: string
}

const TH = 'px-3 py-3 text-left text-[11px] font-medium uppercase tracking-wide text-muted'
const TD = 'px-3 py-3 text-sm'

/**
 * Linking a portal login to the party it speaks for.
 *
 * This is the half of the invite flow that decides what somebody can see.
 * Creating the login itself is a sign-up the person does, and approving it
 * happens on the Pending approvals tab; this screen answers the separate
 * question of *whose* shipments that login means.
 *
 * Without a link the portal shows nothing at all — deliberately, because a
 * portal account with no party is indistinguishable from one whose party has
 * no shipments, and guessing between them is how customers end up looking at
 * each other's cargo.
 */
export function PortalAccountsTab() {
  const users = useAuthStore((s) => s.users)
  const activeCompanyId = useAuthStore((s) => s.activeCompanyId)
  const currentUser = useCurrentUser()
  const { parties, fetchParties } = useDataStore()

  const [rows, setRows] = useState<PortalAccountRow[]>([])
  const [loading, setLoading] = useState(true)
  const [userId, setUserId] = useState('')
  const [partyId, setPartyId] = useState('')
  const [agents, setAgents] = useState<{ id: string; name: string; code: string | null }[]>([])
  const [kind, setKind] = useState<'customer' | 'agent'>('customer')
  const [portalRole, setPortalRole] = useState<PortalRoleName>('Admin')
  const companyKind = useCompanyKind()
  const isRks = companyKind === 'rks'
  useEffect(() => { if (isRks) setKind('agent') }, [isRks])
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    const { data } = await supabase
      .from('portal_accounts')
      .select('id, user_id, kind, party_id, agent_id, created_at, created_by, portal_role')
      .order('created_at', { ascending: false })
    setRows((data as PortalAccountRow[]) ?? [])
    setLoading(false)
  }, [])

  useEffect(() => {
    void load()
    void fetchParties()
    // Agents come from their own master (spec v2), not from Parties.
    void supabase
      .from('agents')
      .select('id, name, code')
      .order('name')
      .then(({ data }) => setAgents((data as { id: string; name: string; code: string | null }[]) ?? []))
  }, [load, fetchParties])

  // Only external logins can hold a portal account. A staff member linked to
  // a customer would quietly gain a second, narrower identity, and the
  // policies would then answer two different questions for the same person.
  const externalUsers = useMemo(
    () => users.filter((u) => u.role === 'customer' || u.role === 'agent'),
    [users],
  )

  const linkedUserIds = useMemo(() => new Set(rows.map((r) => r.user_id)), [rows])
  const unlinked = externalUsers.filter((u) => !linkedUserIds.has(u.id))

  const nameOfUser = (id: string) => users.find((u) => u.id === id)?.name ?? id
  const emailOfUser = (id: string) => users.find((u) => u.id === id)?.email ?? ''
  const nameOfParty = (r: PortalAccountRow) =>
    r.kind === 'agent'
      ? agents.find((a) => a.id === r.agent_id)?.name ?? r.agent_id ?? '—'
      : parties.find((p) => p.id === r.party_id)?.displayName ??
        parties.find((p) => p.id === r.party_id)?.legalName ??
        r.party_id ??
        '—'

  const link = async () => {
    setError(null)
    if (!userId || !partyId) {
      setError('Pick both a login and the party it speaks for.')
      return
    }
    setSaving(true)
    const { error: err } = await supabase.from('portal_accounts').insert({
      user_id: userId,
      tenant_id: activeCompanyId,
      kind,
      portal_role: portalRole,
      // Exactly one identity (a database constraint): a customer login is
      // linked to a party, an agent login to a record in the Agents master.
      party_id: kind === 'customer' ? partyId : null,
      agent_id: kind === 'agent' ? partyId : null,
      created_by: currentUser?.name ?? null,
    })
    setSaving(false)
    if (err) {
      setError(err.message)
      return
    }
    setUserId('')
    setPartyId('')
    void load()
  }

  const unlink = async (id: string) => { const bad = await removeRow('portal_accounts', id); if (!bad) void load(); return bad }

  return (
    <div className="space-y-5">
      {privacyLink(companyKind) && <DataRequests />}
      <PortalTermsEditor />
      <div className="flex items-start gap-2 rounded-card border border-line bg-surface-2 px-4 py-3 text-xs text-muted">
        <AlertTriangle size={14} className="mt-0.5 shrink-0" />
        <p>
          A portal account belongs to <span className="font-semibold">one company</span>. A customer
          who deals with both companies needs a separate login for each — the same login
          cannot be linked twice. What the login can read is enforced by row-level security in the
          database, not by this screen.
        </p>
      </div>

      <Card className="p-5">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Link2 size={15} className="text-primary" /> Link a portal login
        </h2>
        {isRks && <p className="mt-2 text-sm text-muted">Customer logins are made on the customer's own page, once their KYC is complete. Only agent logins are linked here.</p>}
        {externalUsers.length === 0 ? (
          <p className="mt-3 text-sm text-muted">
            No customer or agent logins exist yet. They are created when someone signs up and an
            Admin approves them on the Pending approvals tab with the role Customer or Agent.
          </p>
        ) : (
          <>
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <Field label="Login">
                <Select value={userId} onChange={(e) => setUserId(e.target.value)}>
                  <option value="">Choose a login…</option>
                  {unlinked.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.email})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Sees shipments as">
                <Select
                  value={kind}
                  onChange={(e) => {
                    setKind(e.target.value as 'customer' | 'agent')
                    setPartyId('')
                    if (e.target.value !== 'agent' && portalRole === 'Gate moves') setPortalRole('Operations')
                  }}
                >
                  {!isRks && <option value="customer">Customer — bookings they placed</option>}
                  <option value="agent">Agent — bookings they handle</option>
                </Select>
              </Field>
              <Field label="Role in their company">
                <Select value={portalRole} onChange={(e) => setPortalRole(e.target.value as typeof portalRole)}>
                  {roleOptions(kind).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </Select>
              </Field>
              <Field label={kind === 'agent' ? 'Agent' : 'Party'}>
                <Select value={partyId} onChange={(e) => setPartyId(e.target.value)}>
                  <option value="">{kind === 'agent' ? 'Choose an agent…' : 'Choose a party…'}</option>
                  {kind === 'agent'
                    ? agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code ? `${a.code} · ` : ''}
                          {a.name}
                        </option>
                      ))
                    : parties.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.displayName || p.legalName}
                        </option>
                      ))}
                </Select>
              </Field>
            </div>
            <div className="mt-4 flex items-center gap-3">
              <Button size="sm" onClick={() => void link()} disabled={saving}>
                {saving ? 'Linking…' : 'Link account'}
              </Button>
              {error && <p className="text-sm text-red-600">{error}</p>}
              {unlinked.length === 0 && externalUsers.length > 0 && (
                <p className="text-sm text-muted">Every external login is already linked.</p>
              )}
            </div>
          </>
        )}
      </Card>

      <Card className="overflow-hidden">
        <div className="border-b border-line px-5 py-2.5">
          <h2 className="text-sm font-semibold">Linked portal accounts</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-line">
                <th className={TH}>Login</th>
                <th className={TH}>Sees as</th>
                <th className={TH}>Party</th>
                <th className={TH}>Linked by</th>
                <th className={TH} />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-line last:border-0">
                  <td className={TD}>
                    <p className="font-medium">{nameOfUser(r.user_id)}</p>
                    <p className="text-xs text-muted">{emailOfUser(r.user_id)}</p>
                  </td>
                  <td className={TD}>
                    <Badge tone={r.kind === 'agent' ? 'info' : 'success'} label={`${r.kind} · ${roleLabel(r.portal_role)}`} />
                  </td>
                  <td className={TD}>{nameOfParty(r)}</td>
                  <td className={`${TD} text-muted`}>{r.created_by ?? '—'}</td>
                  <td className={`${TD} whitespace-nowrap`}>
                    <DeleteButton verb="Unlink" what={`${nameOfUser(r.user_id)} from ${nameOfParty(r)}`} onConfirm={() => unlink(r.id)}>Unlink</DeleteButton>
                  </td>
                </tr>
              ))}
              {!loading && rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-sm text-muted">
                    No portal account has been linked yet, so no customer or agent can see
                    anything.
                  </td>
                </tr>
              )}
              {loading && (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-sm text-muted">
                    <Loading rows={2} />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}
