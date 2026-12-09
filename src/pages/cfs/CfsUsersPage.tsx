import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { PageHeader } from '../../components/ui/PageHeader'
import { Button } from '../../components/ui/Button'
import { toast } from '../../components/ui/Toast'
import { Card, Chip, ErrorLine, Note } from '../../components/cfs/ui'

interface Person { user_id: string; name: string; email: string; role: string; grants: number }
interface Grant { key: string; page: string; label: string; kind: string; requires: string | null; sort: number; granted: boolean; set_by: string | null }
const PRESETS = ['Operations', 'Documentation', 'Accounts', 'Management']
const MONEY = /tariffs|invoices|bills|notes|margin|bank|revenue|unbilled/

/** Users and roles for Fedrex: only Admin and Staff. A Staff member holds ticks (cfs.* keys); presets fill the ticks in one go. Admin holds everything. */
export function CfsUsersPage() {
  const [people, setPeople] = useState<Person[]>([])
  const [sel, setSel] = useState<string | null>(null)
  const [grants, setGrants] = useState<Grant[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [invite, setInvite] = useState<{ id: string; name: string; preset: string; is_admin: boolean; note: string | null }[]>([])

  const loadPeople = useCallback(async () => {
    const { data, error } = await supabase.rpc('cfs_people')
    if (error) setErr(error.message); else setPeople((data as Person[]) ?? [])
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

  return (
    <>
      <PageHeader title="Users and roles" subtitle="Only Admin and Staff. Admin holds everything; a Staff member holds the ticks you give. Money screens: Admin and the Accounts preset only." />
      <ErrorLine msg={err} />
      <div className="grid gap-5 lg:grid-cols-[300px_1fr]">
        <div className="space-y-5">
          <Card title="People in Fedrex" pad={false}>
            <ul className="p-2">
              {people.map((p) => (
                <li key={p.user_id}>
                  <button type="button" onClick={() => setSel(p.user_id)} className={`flex w-full items-center justify-between gap-2 rounded-[8px] px-3 py-2.5 text-left text-[13.5px] ${sel === p.user_id ? 'bg-accs text-ink' : 'hover:bg-hov'}`}>
                    <span><b className="block text-ink">{p.name}</b><span className="text-[12px] text-mut">{p.role === 'admin' ? 'Admin' : `Staff · ${p.grants} ticks`}</span></span>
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
