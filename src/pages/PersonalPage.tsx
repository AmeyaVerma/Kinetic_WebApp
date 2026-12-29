import { useCallback, useEffect, useState } from 'react'
import { Link as RouterLink, useParams } from 'react-router-dom'
import { Plus, Mail } from 'lucide-react'
import { WeeklyTodoCard } from '../components/layout/WeeklyTodoButtons'
import { MorningButton } from '../components/layout/MorningButton'
import { PageHeader } from '../components/ui/PageHeader'
import { Card, CardHeader } from '../components/ui/Card'
import { Chip } from '../components/ui/Chip'
import { Skeleton } from '../components/ui/Skeleton'
import { fmtDayTime } from '../components/ui/format'
import { SheetGrid, type SheetData } from '../components/sheets/SheetGrid'
import { loadWork, isOverdue, type WorkRow } from '../components/work/WorkUi'
import { COLUMNS_NAME } from '../components/list/useSavedColumns'
import { supabase } from '../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../store/useAuthStore'
import { useFreightRights } from '../lib/access'

type Link = { title: string; url: string }
type MailList = { name: string; emails: string[] }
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
const LS_LISTS = (uid: string) => `sd.mailLists.${uid}`
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Screen 29, My page (spec): Quick booking, My tasks by deadline, My saved views, Mail lists (send notices to named lists).
 * Notes, saved links and the small table stay. No Reminders block (turned down). Only the person and an Admin can see it (database rule).
 */
export function PersonalPage() {
  const me = useCurrentUser()
  const tenantId = useAuthStore((s) => s.activeCompanyId)
  const { id } = useParams()
  const mayBook = useFreightRights().book
  const uid = id ?? me?.id ?? ''
  const mine = !id || id === me?.id
  const [who, setWho] = useState<string>('')
  const [notes, setNotes] = useState('')
  const [links, setLinks] = useState<Link[]>([])
  const [lists, setLists] = useState<MailList[]>([])
  const [listsInDb, setListsInDb] = useState(true)
  const [sheet, setSheet] = useState<SheetData>({ columns: ['Column 1', 'Column 2'], rows: [['', '']] })
  const [sheetId, setSheetId] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [work, setWork] = useState<WorkRow[] | null>(null)
  const [views, setViews] = useState<SavedView[] | null>(null)

  const load = useCallback(async () => {
    if (!uid) return
    // mail_lists arrives with 0601; before that the lists stay in this browser.
    let p = await supabase.from('rks_personal').select('notes,links,mail_lists').eq('user_id', uid).maybeSingle()
    let inDb = true
    if (p.error) { inDb = false; p = await supabase.from('rks_personal').select('notes,links').eq('user_id', uid).maybeSingle() }
    const [s, n] = await Promise.all([
      supabase.from('rks_sheets').select('id,columns,rows').eq('scope', 'personal').eq('owner_id', uid).order('created_at').limit(1).maybeSingle(),
      mine ? Promise.resolve({ data: null }) : supabase.from('profiles').select('full_name,email').eq('id', uid).maybeSingle(),
    ])
    const pd = p.data as { notes: string; links: Link[]; mail_lists?: MailList[] } | null
    setNotes(pd?.notes ?? ''); setLinks(Array.isArray(pd?.links) ? pd.links : [])
    setListsInDb(inDb)
    if (inDb) setLists(Array.isArray(pd?.mail_lists) ? pd.mail_lists : [])
    else { try { setLists(JSON.parse(localStorage.getItem(LS_LISTS(uid)) ?? '[]') as MailList[]) } catch { setLists([]) } }
    const sd = s.data as { id: string; columns: string[]; rows: string[][] } | null
    if (sd) { setSheetId(sd.id); setSheet({ columns: sd.columns, rows: sd.rows }) }
    const nd = n.data as { full_name?: string; email?: string } | null
    setWho(nd?.full_name || nd?.email || ''); setDirty(false)
  }, [uid, mine])
  useEffect(() => { void load() }, [load])

  // My tasks and saved views belong to the signed-in person; an Admin looking at someone else's page sees only that person's notes.
  useEffect(() => {
    if (!mine) return
    void loadWork(null, true).then(setWork)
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
    const row: Record<string, unknown> = { user_id: uid, tenant_id: tenantId, notes, links, updated_at: new Date().toISOString() }
    if (listsInDb) row.mail_lists = lists
    else { try { localStorage.setItem(LS_LISTS(uid), JSON.stringify(lists)) } catch { /* private mode */ } }
    const a = await supabase.from('rks_personal').upsert(row)
    const b = sheetId
      ? await supabase.from('rks_sheets').update({ columns: sheet.columns, rows: sheet.rows, updated_at: new Date().toISOString() }).eq('id', sheetId)
      : await supabase.from('rks_sheets').insert({ tenant_id: tenantId, owner_id: uid, scope: 'personal', name: 'My table', columns: sheet.columns, rows: sheet.rows }).select('id').single()
    const err = a.error ?? b.error
    setMsg(err ? err.message : 'Saved.')
    if (!err) { setDirty(false); if (!sheetId) void load() }
  }

  const open = (work ?? []).filter((w) => w.status === 'Open').sort((x, y) => (x.due_at ?? '9999').localeCompare(y.due_at ?? '9999'))
  const editList = (i: number, next: MailList | null) => { setLists(next ? lists.map((l, j) => (j === i ? next : l)) : lists.filter((_, j) => j !== i)); setDirty(true) }
  const inputCls = 'rounded-input border border-border bg-surface px-2 py-1 text-fs-body text-text'

  return (
    <div className="max-w-6xl">
      <PageHeader
        title={mine ? 'My page' : `${who || 'Person'}’s page`}
        subtitle={mine ? 'Only you and Admin can see this page.' : 'You are looking at this page as Admin.'}
        actions={<>
          {mine && mayBook && <RouterLink to="/freight?new=1" className="inline-flex items-center gap-1.5 rounded-btn border border-border px-3 py-1.5 text-fs-body font-medium text-text hover:bg-surface-head"><Plus size={14} /> Quick booking</RouterLink>}
          <button type="button" disabled={!dirty} onClick={() => void save()} className="rounded-btn bg-accent px-3 py-1.5 text-fs-body font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-40">Save</button>
        </>}
      />
      {msg && <p className="mb-3 rounded-card bg-surface-head px-3 py-2 text-fs-body text-text">{msg}</p>}

      {mine && <MorningButton card />}
      {mine && <WeeklyTodoCard />}
      {mine && (
        <div className="mb-4 grid gap-4 lg:grid-cols-2">
          <Card className="overflow-hidden">
            <CardHeader title="My tasks by deadline" action={<RouterLink to="/work" className="text-fs-table font-medium text-accent hover:underline">All my work</RouterLink>} />
            {work === null ? (
              <div className="space-y-2 px-5 pb-5"><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-4/5" /><Skeleton className="h-4 w-3/5" /></div>
            ) : open.length === 0 ? (
              <p className="px-5 pb-5 text-fs-body text-text-muted">Nothing assigned to you.</p>
            ) : (
              <ul className="divide-y divide-row-line border-t border-border">
                {open.slice(0, 8).map((w) => (
                  <li key={w.id} className="flex min-h-row items-center gap-3 px-5 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-fs-body font-medium text-text">{w.what}</p>
                      <RouterLink to={`/freight/${w.ff_shipment_id}`} className="font-mono text-fs-table text-accent hover:underline">{w.booking_ref}</RouterLink>
                    </div>
                    <span className="whitespace-nowrap text-fs-table text-text-muted">{w.due_at ? fmtDayTime(w.due_at) : 'No deadline'}</span>
                    {isOverdue(w) && <Chip variant="hold">Overdue</Chip>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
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

      <Card className="mb-4 overflow-hidden">
        <CardHeader title="Mail lists" action={<button type="button" onClick={() => { setLists([...lists, { name: '', emails: [] }]); setDirty(true) }} className="text-fs-table font-medium text-accent hover:underline">+ Add a list</button>} />
        <div className="px-5 pb-5">
          <p className="mb-3 text-fs-table text-text-muted">Name a list of addresses once, then send a notice to everyone on it from your own mail.{listsInDb ? '' : ' Lists are kept in this browser for now.'}</p>
          {lists.length === 0 && <p className="text-fs-body text-text-muted">No lists yet.</p>}
          <ul className="space-y-2">
            {lists.map((l, i) => {
              const good = l.emails.filter((e) => EMAIL.test(e))
              return (
                <li key={i} className="flex flex-wrap items-center gap-2">
                  <input value={l.name} placeholder="List name" onChange={(e) => editList(i, { ...l, name: e.target.value })} className={`w-40 ${inputCls}`} />
                  <input value={l.emails.join(', ')} placeholder="name@company.com, name2@company.com" onChange={(e) => editList(i, { ...l, emails: e.target.value.split(/[,;\s]+/).filter(Boolean) })} className={`min-w-0 flex-1 ${inputCls}`} />
                  <span className="text-fs-caption text-text-muted">{good.length} address{good.length === 1 ? '' : 'es'}</span>
                  {good.length > 0 && <a href={`mailto:?bcc=${encodeURIComponent(good.join(','))}&subject=${encodeURIComponent(l.name)}`} className="inline-flex items-center gap-1 text-fs-table font-medium text-accent hover:underline"><Mail size={13} /> Write to list</a>}
                  <button type="button" onClick={() => editList(i, null)} className="text-fs-table text-text-muted hover:text-danger">Remove</button>
                </li>
              )
            })}
          </ul>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <h2 className="mb-2 text-fs-section font-semibold text-text">Notes</h2>
          <textarea value={notes} onChange={(e) => { setNotes(e.target.value); setDirty(true) }} rows={10} className="w-full rounded-input border border-border bg-surface p-2 text-fs-body" placeholder="Write anything you want to keep." />
        </Card>
        <Card className="p-4">
          <h2 className="mb-2 text-fs-section font-semibold text-text">Saved links</h2>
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
      <Card className="mt-4 p-4">
        <h2 className="mb-2 text-fs-section font-semibold text-text">My table</h2>
        <SheetGrid value={sheet} onChange={(v) => { setSheet(v); setDirty(true) }} />
      </Card>
    </div>
  )
}
