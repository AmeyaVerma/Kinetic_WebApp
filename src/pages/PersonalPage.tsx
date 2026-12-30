import { useCallback, useEffect, useState } from 'react'
import { Link as RouterLink, useParams, useSearchParams } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { WeeklyTodoCard } from '../components/layout/WeeklyTodoButtons'
import { MorningButton } from '../components/layout/MorningButton'
import { PageHeader } from '../components/ui/PageHeader'
import { Card, CardHeader } from '../components/ui/Card'
import { Skeleton } from '../components/ui/Skeleton'
import { useSimpleView } from '../lib/simpleView'
import { MyLists, type Place } from '../components/mylists/MyLists'
import { COLUMNS_NAME } from '../components/list/useSavedColumns'
import { supabase } from '../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../store/useAuthStore'
import { useFreightRights } from '../lib/access'

type Link = { title: string; url: string }
type SavedView = { id: string; screen: string; name: string }

/** Where a saved view's screen lives, so "My saved views" can open it. Unknown screens show without a link. */
const SCREEN_PATH: Record<string, { label: string; path: string }> = {
  freight: { label: 'Bookings', path: '/freight' }, bookings: { label: 'Bookings', path: '/freight' }, ff: { label: 'Bookings', path: '/freight' },
  tracker: { label: 'Tracker', path: '/tracker' }, detention: { label: 'Free days', path: '/detention' }, accounts: { label: 'Invoicing', path: '/accounts' },
  customers: { label: 'Customers', path: '/customers' }, agents: { label: 'Agents', path: '/agents' }, approvals: { label: 'Approvals', path: '/approvals' },
  reports: { label: 'Reports', path: '/reports' },
  'rks-bookings': { label: 'Bookings', path: '/freight' }, 't2-bookings': { label: 'Bookings', path: '/bookings' }, nvocc: { label: 'NVOCC', path: '/nvocc' },
}
const screenOf = (s: string) => SCREEN_PATH[s] ?? SCREEN_PATH[s.split(/[.:/]/)[0]] ?? null
/** A screen key the list does not know, said in words (never the raw key). */
const screenWords = (s: string) => { const w = s.split(/[.:/]/)[0].replace(/^(rks|t\d+)-/, '').replace(/[-_]+/g, ' ').trim(); return w ? w[0].toUpperCase() + w.slice(1) : 'Other' }
/**
 * My page: the person's own lists (kr/084, Siddharth, 29 Dec), Morning summary, Weekly check, saved views and saved links.
 * Notes, My tasks by deadline, Mail lists and My table went on 29 Dec; whatever was typed in them stays in the database.
 */
export function PersonalPage() {
  const me = useCurrentUser()
  const tenantId = useAuthStore((s) => s.activeCompanyId)
  const { id } = useParams()
  const mayBook = useFreightRights().book
  const uid = id ?? me?.id ?? ''
  const mine = !id || id === me?.id
  const [who, setWho] = useState<string>('')
  const [links, setLinks] = useState<Link[]>([])
  const [msg, setMsg] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [views, setViews] = useState<SavedView[] | null>(null)

  const load = useCallback(async () => {
    if (!uid) return
    const [p, n] = await Promise.all([
      supabase.from('rks_personal').select('links').eq('user_id', uid).maybeSingle(),
      mine ? Promise.resolve({ data: null }) : supabase.from('profiles').select('full_name,email').eq('id', uid).maybeSingle(),
    ])
    const pd = p.data as { links: Link[] } | null
    setLinks(Array.isArray(pd?.links) ? pd.links : [])
    const nd = n.data as { full_name?: string; email?: string } | null
    setWho(nd?.full_name || nd?.email || ''); setDirty(false)
  }, [uid, mine])
  useEffect(() => { void load() }, [load])

  // Saved views belong to the signed-in person.
  useEffect(() => {
    if (!mine) return
    // Hidden rows (remembered columns, last filter, page size: names starting "__") are not views the person saved.
    void supabase.from('saved_filters').select('id,screen,name').neq('name', COLUMNS_NAME).order('screen').order('name').then(({ data }) => setViews(((data as SavedView[] | null) ?? []).filter((v) => !v.name.startsWith('__'))))
  }, [mine])

  const removeView = async (v: SavedView) => {
    if (!window.confirm(`Remove the saved view "${v.name}"?`)) return
    const { error } = await supabase.from('saved_filters').delete().eq('id', v.id)
    setMsg(error ? error.message : `Removed the saved view "${v.name}".`)
    if (!error) setViews((cur) => (cur ?? []).filter((x) => x.id !== v.id))
  }

  const save = async () => {
    if (!tenantId) return
    const { error: err } = await supabase.from('rks_personal').upsert({ user_id: uid, tenant_id: tenantId, links, updated_at: new Date().toISOString() })
    setMsg(err ? err.message : 'Saved.')
    if (!err) setDirty(false)
  }

  // where the person is in the lists stands in the address, so the browser's Back works
  const [params, setParams] = useSearchParams(), simple = useSimpleView()
  const sec = params.get('section'), place: Place = { section: sec === 'sales' || sec === 'tracker' ? sec : '', list: params.get('list') ?? '', customer: params.get('customer') ?? '' }
  const go = (p: Partial<Place>) => { const n = new URLSearchParams(); for (const [k, v] of Object.entries({ ...place, ...p })) if (v) n.set(k, v); setParams(n) }
  const inside = mine && (!!place.section || simple) // the simple view has the lists only: the summary and the saved views belong to pages it does not have
  const inputCls = 'rounded-input border border-border bg-surface px-2 py-1 text-fs-body text-text'

  return (
    <div>
      <PageHeader
        title={mine ? 'My page' : `${who || 'Person'}’s page`}
        subtitle={mine ? 'Your lists are the same at every company you open.' : 'You are looking at this page as Admin.'}
        actions={<>
          {mine && mayBook && !simple && <RouterLink to="/freight?new=1" className="inline-flex items-center gap-1.5 rounded-btn border border-border px-3 py-1.5 text-fs-body font-medium text-text hover:bg-surface-head"><Plus size={14} /> Quick booking</RouterLink>}
        </>}
      />
      {msg && <p className="mb-3 rounded-card bg-surface-head px-3 py-2 text-fs-body text-text">{msg}</p>}

      {mine && <MyLists place={place} go={go} />}
      {!inside && <>
      {mine && <MorningButton card />}
      {mine && <WeeklyTodoCard />}
      {mine && (
        <div className="mb-4">
          <Card className="overflow-hidden">
            <CardHeader title="My saved views" />
            {views === null ? (
              <div className="space-y-2 px-5 pb-5"><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-3/5" /></div>
            ) : views.length === 0 ? (
              <p className="px-5 pb-5 text-fs-body text-text-muted">No saved views yet. On Bookings or another list, set the filters, press Save view and give it a name. It then shows here.</p>
            ) : (
              <table className="w-full border-t border-border text-left" data-testid="my-saved-views">
                <thead className="bg-surface-head">
                  <tr className="text-fs-caption font-semibold uppercase tracking-wide text-text-muted">
                    <th className="px-5 py-2 font-semibold">View</th><th className="py-2 pr-3 font-semibold">Page</th><th className="py-2 pr-5 text-right font-semibold"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-row-line">
                  {views.map((v) => {
                    const sc = screenOf(v.screen)
                    return (
                      <tr key={v.id} className="min-h-row">
                        <td className="px-5 py-2 text-fs-body text-text">{v.name}</td>
                        <td className="py-2 pr-3 text-fs-table text-text-muted">{sc?.label ?? screenWords(v.screen)}</td>
                        <td className="whitespace-nowrap py-2 pr-5 text-right text-fs-table">
                          {sc && <RouterLink to={`${sc.path}?savedView=${encodeURIComponent(v.name)}`} className="font-medium text-accent hover:underline">Open</RouterLink>}
                          <button type="button" onClick={() => void removeView(v)} className="ml-3 text-text-muted hover:text-danger">Remove</button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      )}

      <div>
        <Card className="p-4">
          <div className="mb-2 flex items-center justify-between gap-3"><h2 className="text-fs-section font-semibold text-text">Saved links</h2>{dirty && <button type="button" onClick={() => void save()} className="rounded-btn bg-accent px-3 py-1.5 text-fs-body font-semibold text-accent-ink hover:bg-accent-hover">Save</button>}</div>
          <ul className="space-y-2">
            {links.map((l, i) => (
              <li key={i} className="flex gap-2">
                <input value={l.title} placeholder="Title" onChange={(e) => { setLinks(links.map((x, j) => (j === i ? { ...x, title: e.target.value } : x))); setDirty(true) }} className={`w-1/3 ${inputCls}`} />
                <input value={l.url} placeholder="https://" onChange={(e) => { setLinks(links.map((x, j) => (j === i ? { ...x, url: e.target.value } : x))); setDirty(true) }} className={`min-w-0 flex-1 ${inputCls}`} />
                {/^https?:\/\//i.test(l.url) && <a href={l.url} target="_blank" rel="noreferrer" className="self-center text-fs-table text-accent">Open</a>}
                <button type="button" onClick={() => { setLinks(links.filter((_, j) => j !== i)); setDirty(true) }} className="text-fs-table text-text-muted hover:text-danger">Remove</button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => { setLinks([...links, { title: '', url: '' }]); setDirty(true) }} className="mt-2 text-fs-table font-medium text-accent">+ Add a link</button>
        </Card>
      </div>
      </>}
    </div>
  )
}
