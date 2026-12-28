import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { PageHeader } from '../../components/ui/PageHeader'
import { Button } from '../../components/ui/Button'
import { toast } from '../../components/ui/Toast'
import { askText } from '../../components/ui/askText'
import { fmtDate } from '../../lib/cfs/core'
import { useCurrentUser } from '../../store/useAuthStore'
import { Card, Chip, ErrorLine, Note } from '../../components/cfs/ui'

interface Person { user_id: string; name: string; email: string; role: string; grants: number }
interface Login { user_id: string; status: string; elsewhere: boolean; last_status: string | null; last_reason: string | null; last_by: string | null; last_at: string | null }
interface Grant { key: string; page: string; label: string; kind: string; requires: string | null; sort: number; granted: boolean; set_by: string | null }
const PRESETS = ['Operations', 'Documentation', 'Accounts', 'Management']
const MONEY = /tariffs|invoices|bills|notes|margin|bank|revenue|unbilled/

/** Users and roles for Fedrex: only Admin and Staff. A Staff member holds ticks (cfs.* keys); presets fill the ticks in one go. Admin holds everything. */
export function CfsUsersPage() {
  const [people, setPeople] = useState<Person[]>([])
  const [sel, setSel] = useState<string | null>(null)
  const [grants, setGrants] = useState<Grant[]>([])
  const [logins, setLogins] = useState<Map<string, Login>>(new Map())
  const me = useCurrentUser()?.id
  const [err, setErr] = useState<string | null>(null)
  const [invite, setInvite] = useState<{ id: string; name: string; preset: string; is_admin: boolean; note: string | null }[]>([])

  const loadPeople = useCallback(async () => {
    const { data, error } = await supabase.rpc('cfs_people')
    if (error) setErr(error.message); else setPeople((data as Person[]) ?? [])
    const lg = await supabase.rpc('cfs_people_logins')
    if (lg.error) setErr(lg.error.message); else setLogins(new Map(((lg.data as Login[]) ?? []).map((l) => [l.user_id, l])))
    const inv = await supabase.from('cfs_people_to_invite').select('id, name, preset, is_admin, note').order('name')
    setInvite((inv.data as typeof invite) ?? [])
  }, [])
  useEffect(() => { void loadPeople() }, [loadPeople])
  const loadGrants = useCallback(async (id: string) => {
    const { data, error } = await supabase.rpc('cfs_person_grants', { p_user: id })
    if (error) { setErr(error.message); setGrants([]) } else { setErr(null); setGrants((data as Grant[]) ?? []) }
  }, [])
  useEffect(() => { if (sel) void loadGrants(sel) }, [sel, loadGrants])

  const person = people.find((p) => p.user_id === sel)
  const staff = person && person.role !== 'admin'
  const byPage = useMemo(() => { const m = new Map<string, Grant[]>(); grants.forEach((g) => m.set(g.page, [...(m.get(g.page) ?? []), g])); return [...m.entries()] }, [grants])

  const tick = async (g: Grant, on: boolean) => {
    const { error } = await supabase.rpc('cfs_set_grant', { p_user: sel, p_key: g.key, p_on: on })
    if (error) setErr(error.message); else { setErr(null); await loadGrants(sel!); void loadPeople() }
  }
  const preset = async (names: string[]) => {
    const { error } = await supabase.rpc('cfs_apply_preset', { p_user: sel, p_presets: names })
    if (error) setErr(error.message); else { toast(`Ticks set from ${names.join(' + ')}`); await loadGrants(sel!); void loadPeople() }
  }

  const login = person && logins.get(person.user_id)
  const off = login?.status === 'Suspended'
  /** Suspend or open again: the server stops the sign-in and ends open sessions, and writes down who, when and why. */
  const setLogin = async () => {
    if (!person || !login) return
    const why = await askText(off ? `Reactivate ${person.name}?` : `Suspend ${person.name}?`, {
      label: `Reason. ${off ? 'They can sign in again, with the same ticks.' : `They are signed out at once and cannot sign in.${login.elsewhere ? ' This stops their login at the other company too.' : ''}`}`,
      okLabel: off ? 'Reactivate' : 'Suspend',
    })
    if (!why) return
    const { error } = await supabase.rpc('cfs_set_login', { p_user: person.user_id, p_status: off ? 'Active' : 'Suspended', p_reason: why })
    if (error) { setErr(error.message); return }
    setErr(null); toast(off ? `${person.name} can sign in again` : `${person.name} is suspended`); await loadPeople()
  }

  return (
    <>
      <PageHeader title="Users and roles" subtitle="Admin holds everything; Staff hold the ticks you give." />
      <ErrorLine msg={err} />
      <div className="grid gap-5 lg:grid-cols-[300px_1fr]">
        <div className="space-y-5">
          <Card title="People in Fedrex" pad={false}>
            <ul className="p-2">
              {people.map((p) => (
                <li key={p.user_id}>
                  <button type="button" onClick={() => setSel(p.user_id)} className={`flex w-full items-center justify-between gap-2 rounded-[8px] px-3 py-2.5 text-left text-[13.5px] ${sel === p.user_id ? 'bg-accs text-ink' : 'hover:bg-hov'}`}>
                    <span><b className="block text-ink">{p.name}</b><span className="text-[12px] text-mut">{p.role === 'admin' ? 'Admin' : `Staff · ${p.grants} ticks`}</span></span>
                    {logins.get(p.user_id)?.status === 'Suspended' && <Chip tone="red">Suspended</Chip>}
                  </button>
                </li>
              ))}
              {!people.length && <li className="px-3 py-4 text-sm text-mut">No one has a Fedrex login yet.</li>}
            </ul>
          </Card>
          <Card title="Still to invite">
            <p className="mb-2 text-[12.5px] text-mut">Listed only. No account has been created for them.</p>
            <ul className="space-y-2 text-[13px]">{invite.map((i) => <li key={i.id}><b className="text-ink">{i.name}</b> {i.is_admin && <Chip tone="blue" dot={false}>Admin</Chip>}<br /><span className="text-mut">{i.preset}</span></li>)}</ul>
          </Card>
        </div>
        <div>
          {!person && <Note>Pick a person to see and change their ticks.</Note>}
          {person && !staff && <Note tone="blue">{person.name} is an Admin and holds every tick. Nothing to set.</Note>}
          {staff && (<>
            {login && (
              <Card title={`${person.name}: login`} right={person.user_id !== me && ['Active', 'Suspended'].includes(login.status) ? <Button variant={off ? 'primary' : 'secondary'} size="sm" onClick={() => void setLogin()}>{off ? 'Reactivate' : 'Suspend login'}</Button> : undefined}>
                <p className="flex flex-wrap items-center gap-2 text-[13.5px] text-ink"><Chip tone={off ? 'red' : login.status === 'Active' ? 'green' : 'amber'}>{login.status}</Chip>
                  {off ? 'Cannot sign in.' : 'Can sign in.'}{login.last_at && login.last_status === login.status && <span className="text-mut">{off ? 'Suspended' : 'Opened again'} by {login.last_by} on {fmtDate(login.last_at)}: {login.last_reason}</span>}</p>
                {login.elsewhere && <p className="mt-2 text-[12.5px] text-mut">This person works at another company too. Suspending stops the login there as well.</p>}
              </Card>
            )}
            <div className="mt-5" />
            <Card title={`${person.name}: start from a preset`} right={`${person.grants} ticks now`}>
              <div className="flex flex-wrap gap-2">
                {PRESETS.map((p) => <Button key={p} variant="secondary" size="sm" onClick={() => preset([p])}>{p}</Button>)}
                <Button variant="secondary" size="sm" onClick={() => preset(['Documentation', 'Accounts', 'Operations'])}>Doc + Accounts + Ops</Button>
                <Button variant="ghost" size="sm" onClick={() => preset([])}>Clear all</Button>
              </div>
              <p className="mt-2 text-[12.5px] text-mut">A preset replaces the ticks below. You can then add or remove single ticks. Staff with no ticks see only Home.</p>
            </Card>
            <div className="mt-5 space-y-4">
              {byPage.map(([page, gs]) => (
                <Card key={page} title={page}>
                  <ul className="divide-y divide-line">
                    {gs.map((g) => {
                      const blocked = g.requires && !gs.concat(grants).find((x) => x.key === g.requires)?.granted
                      return (
                        <li key={g.key} className="flex items-center justify-between gap-3 py-2 text-[13.5px]">
                          <span className="text-ink">{g.label} {MONEY.test(g.key) && <Chip tone="amber" dot={false}>money</Chip>}</span>
                          <input type="checkbox" className="h-4 w-4 accent-[var(--acc)]" checked={g.granted} disabled={!!blocked && !g.granted} onChange={(e) => void tick(g, e.target.checked)} aria-label={g.label} />
                        </li>
                      )
                    })}
                  </ul>
                </Card>
              ))}
            </div>
          </>)}
        </div>
      </div>
    </>
  )
}
