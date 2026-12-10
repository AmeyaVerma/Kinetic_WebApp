import { useCallback, useEffect, useRef, useState } from 'react'
import { useApprovalsForMe } from '../../lib/useApprovalCount'
import { useLocation, useNavigate } from 'react-router-dom'
import { Bell, CheckCheck, Settings2, X } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'
import { useCurrentUser } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { PhoneNotifications } from '../settings/PhoneNotifications'

/**
 * RKS notifications (Launch kit D): the bell with a count, the list with Mark all read, per-type settings, and live pop-ups at the bottom right.
 * Rows are made by the server and read through the person's own rows only; new ones arrive over Supabase Realtime. Read state is kept on the server.
 */
interface Note { id: string; type: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string }

const MEMBER_TYPES: [string, string][] = [['work_assigned', 'Work assigned to me'], ['request_decided', 'My request was decided'], ['work_due_soon', 'Work due in 2 hours'], ['work_overdue', 'Work overdue'], ['free_days_ending', 'Free days ending'], ['step_confirm', 'Lifecycle step to confirm'], ['detention_started', 'Detention has started'], ['eta_changed', 'ETA changed'], ['lifecycle_stale', 'Lifecycle step not updated for 7 days'], ['document_missing', 'Document missing for the next step'], ['quote_expiring', 'Quote about to expire']]
const ADMIN_TYPES: [string, string][] = [['approval_waiting', 'An approval is waiting'], ['member_joined', 'A member joined'], ['member_suspended', 'A member was suspended'], ['record_deleted', 'An invoice or booking was deleted'], ['soa_reopened', 'An SOA month was reopened'], ['payment_paid', 'A payment was marked paid'], ['page_error', 'A page error happened'], ['invoice_unpaid', 'An invoice is unpaid (due, +7, +15, +30 days)'], ['zoho_failed', 'A Zoho push failed']]
const CRITICAL = ['approval_waiting', 'page_error', 'invoice_unpaid', 'zoho_failed']
const ICON: Record<string, string> = { step_confirm: '❓', work_assigned: '📌', request_decided: '✅', work_due_soon: '⏰', work_overdue: '🔴', approval_waiting: '🔔', member_joined: '👤', member_suspended: '⛔', record_deleted: '🗑️', soa_reopened: '🔓', payment_paid: '💳', cutoff_near: '🚢', free_days_ending: '⏳', detention_started: '⏱️', eta_changed: '🛳️', lifecycle_stale: '💤', invoice_unpaid: '💰', document_missing: '📄', zoho_failed: '❌', quote_expiring: '📝', page_error: '⚠️' }

export function RksNotifications() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const user = useCurrentUser()
  const isAdmin = String(user?.role) === 'admin'
  const [notes, setNotes] = useState<Note[]>([])
  const [open, setOpen] = useState(false)
  const [settings, setSettings] = useState(false)
  const [prefs, setPrefs] = useState<Map<string, { enabled: boolean; email: boolean }>>(new Map())
  const [toasts, setToasts] = useState<Note[]>([])
  const [ring, setRing] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  // Cut-off nudges (moved here from the old bell, so there is one bell): a booking whose SI, CY or gate-close cut-off is within 3 days.
  // They are live facts rather than stored messages, so their read state is kept per person in notification_reads under the key cutoff-<id>.
  const ffShipments = useDataStore((s) => s.ffShipments)
  const fetchApprovals = useDataStore((s) => s.fetchApprovals)
  // The approvals queue and the sidebar badge read the store; the old bell was what filled it, so this one does too (S1 from TEST 2)
  // perf: the shell does not fire its queries in the first moments of a page load; they start once the screen has drawn. Only an Admin needs the approvals list here.
  useEffect(() => { if (!isAdmin) return; const t = setTimeout(() => void fetchApprovals(), 1500); return () => clearTimeout(t) }, [fetchApprovals, isAdmin])
  const [readKeys, setReadKeys] = useState<Set<string>>(new Set())
  // D7/I7 alerts are worked out by the server from live data for this person's role, and honour their choices (rks_alerts, migration 0202)
  const [alerts, setAlerts] = useState<Note[]>([])
  useEffect(() => {
    // the alerts query is the heaviest one in the shell: it waits 2.5 s after load and its answer is kept for 90 s, so moving between screens does not repeat it
    const key = `rks-alerts-${user?.id ?? ''}`
    const apply = (data: unknown) => setAlerts(((data as { kind: string; title: string; body: string | null; link: string | null; ref_key: string }[]) ?? []).map((a) => ({ id: `al-${a.ref_key}`, type: a.kind, title: a.title, body: a.body, link: a.link, read_at: null, created_at: new Date().toISOString() })))
    try { const c = JSON.parse(sessionStorage.getItem(key) ?? 'null') as { at: number; data: unknown } | null; if (c && Date.now() - c.at < 90_000) { apply(c.data); return } } catch { /* no cache */ }
    const t = setTimeout(() => { void Promise.resolve(supabase.rpc('rks_alerts')).then(({ data }) => { try { sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), data })) } catch { /* full */ }; apply(data) }, () => undefined) }, 2500)
    return () => clearTimeout(t)
  }, [user?.id])
  useEffect(() => { void supabase.from('notification_reads').select('key').then(({ data }) => setReadKeys(new Set(((data as { key: string }[]) ?? []).map((r) => r.key)))) }, [])
  const cutoffs: Note[] = (() => {
    const now = Date.now(); const horizon = now + 3 * 24 * 3600 * 1000
    const out: Note[] = []
    for (const f of ffShipments) {
      if (f.isTest || f.departed) continue
      // each upcoming cut-off is its own nudge (SI, VGM, CY, gate close): one that has passed no longer hides the next
      const dates: [string, string | undefined][] = [['SI cut-off', f.plannedSiCutoff], ['VGM cut-off', f.plannedVgmCutoff], ['CY cut-off', f.plannedCyCutoff], ['Gate close', f.plannedGateClose]]
      for (const [label, when] of dates) {
        if (!when) continue
        const t = new Date(when).getTime()
        if (Number.isNaN(t) || t < now || t > horizon) continue
        const key = `cutoff-${f.id}-${label.split(' ')[0].toLowerCase()}-${when}`
        out.push({ id: key, type: 'cutoff_near', title: `${label} approaching on ${f.ref}`, body: `${fmtDateTime(when)} · ${f.vesselName || 'vessel TBC'}`, link: `/freight/${f.id}`, read_at: readKeys.has(key) ? 'read' : null, created_at: when })
      }
    }
    return out
  })()
  const alertNotes = alerts.map((a) => ({ ...a, read_at: readKeys.has(a.id) ? 'read' : null }))
  // test data never shows in the bell: anything that names a test booking's reference, or reads like test data, is left out
  const testRefs = ffShipments.filter((f) => f.isTest).map((f) => f.ref).filter(Boolean)
  const isTestNote = (n: Note) => { const t = `${n.title} ${n.body ?? ''}`; return /ZZ?TEST|TEST-/i.test(t) || testRefs.some((r) => t.includes(r)) }
  const all = [...cutoffs, ...alertNotes, ...notes].filter((n) => !isTestNote(n)).sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
  const unread = all.filter((n) => !n.read_at).length

  // K17: three tabs. Needs you = approvals (Admin) and decisions or work addressed to me; Pending = anything missing or late, as grouped counts;
  // All = the full old list. Edits, ticks, receipts, comments and test data are never in Needs you or Pending.
  const [tab, setTab] = useState<'needs' | 'pending' | 'all'>('needs')
  const decideApproval = useDataStore((s) => s.decideApproval)
  const NEVER = /edit|tick|receipt|comment|test/i
  const forMe = useApprovalsForMe()
  // K8: the same one count as the sidebar and Home (Kinetic: only what this person may decide; RKS: unchanged)
  const pendingApprovals = isAdmin ? forMe : []
  // F2: a credit or debit note waiting for approval is raised as an approval_waiting notice; it shows in Needs you for Admin.
  const isNoteWait = (n: { type: string; body: string | null }) => n.type === 'approval_waiting' && /^(Credit|Debit) Note/.test(n.body ?? '')
  const myNeeds = all.filter((n) => !n.read_at && !NEVER.test(n.type) && (['request_decided', 'work_assigned'].includes(n.type) || (isAdmin && isNoteWait(n))))
  const needsCount = pendingApprovals.length + myNeeds.length
  const pendingGroups = (() => {
    const g = new Map<string, { type: string; title: string; link: string | null; n: number }>()
    for (const n of all) {
      if (n.read_at || NEVER.test(n.type) || ['request_decided', 'work_assigned', 'approval_waiting'].includes(n.type)) continue
      const cur = g.get(n.type)
      if (cur) cur.n++; else g.set(n.type, { type: n.type, title: n.title, link: n.link, n: 1 })
    }
    return [...g.values()]
  })()
  const approveNow = (id: string) => { if (user) decideApproval(id, 'Approved', { name: user.name, isAdmin }); }

  const load = useCallback(async () => {
    const [{ data }, { data: pf }] = await Promise.all([
      supabase.from('notifications').select('id, type, title, body, link, read_at, created_at').order('created_at', { ascending: false }).limit(40),
      supabase.from('notification_prefs').select('type, enabled, email_enabled'),
    ])
    setNotes((data as Note[]) ?? [])
    setPrefs(new Map(((pf as { type: string; enabled: boolean; email_enabled: boolean }[]) ?? []).map((p) => [p.type, { enabled: p.enabled, email: p.email_enabled }])))
  }, [])
  useEffect(() => { const t = setTimeout(() => void load(), 800); return () => clearTimeout(t) }, [load])

  // live: this person's own new rows arrive as they are made
  useEffect(() => {
    if (!user?.id) return
    const ch = supabase.channel(`notes-${user.id}`).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` }, (payload) => {
      const n = payload.new as Note
      if (n.type === 'approval_waiting' || n.type === 'request_decided') void fetchApprovals()
      setNotes((cur) => (cur.some((x) => x.id === n.id) ? cur : [n, ...cur]))
      setToasts((cur) => [n, ...cur].slice(0, 3))
      setRing(true); setTimeout(() => setRing(false), 900)
      setTimeout(() => setToasts((cur) => cur.filter((x) => x.id !== n.id)), 7000)
    }).subscribe()
    return () => { void supabase.removeChannel(ch) }
  }, [user?.id, fetchApprovals])

  // closes on Escape and when the page changes
  useEffect(() => { setOpen(false) }, [pathname])
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('keydown', esc) }
  }, [])
  useEffect(() => {
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [])

  const markRead = async (ids: string[] | null) => {
    const keys = (ids === null ? [...cutoffs, ...alertNotes].map((c) => c.id) : ids.filter((i) => i.startsWith('cutoff-') || i.startsWith('al-')))
    if (keys.length) {
      setReadKeys((cur) => new Set([...cur, ...keys]))
      void supabase.from('notification_reads').upsert(keys.map((key) => ({ key })), { onConflict: 'user_id,key' }).then(() => undefined)
      ids = ids === null ? null : ids.filter((i) => !i.startsWith('cutoff-') && !i.startsWith('al-'))
      if (ids !== null && ids.length === 0) return
    }
    setNotes((cur) => cur.map((n) => (ids === null || ids.includes(n.id) ? { ...n, read_at: n.read_at ?? new Date().toISOString() } : n)))
    await supabase.rpc('notifications_mark_read', { p_ids: ids })
  }
  const go = (n: Note) => { void markRead([n.id]); setToasts((c) => c.filter((x) => x.id !== n.id)); setOpen(false); if (n.link) navigate(n.link) }
  const setPref = async (type: string, enabled: boolean, email: boolean) => {
    setPrefs((cur) => new Map(cur).set(type, { enabled, email }))
    const { error } = await supabase.rpc('set_notification_pref', { p_type: type, p_enabled: enabled, p_email: email })
    if (error) { window.alert(error.message); void load() }
  }
  const typeRows = [...MEMBER_TYPES, ...(isAdmin ? ADMIN_TYPES : [])]

  return (
    <>
      <div ref={box} className="relative">
        <button type="button" aria-label={`Notifications${needsCount ? `, ${needsCount} need you` : ''}`} onClick={() => setOpen((v) => !v)} className="relative rounded-btn p-2 text-body transition-colors hover:bg-surface-2">
          <Bell size={18} className={ring ? 'bell-ring' : ''} />
          {needsCount > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-er px-1 text-[10px] font-bold text-white">{needsCount > 99 ? '99+' : needsCount}</span>}
        </button>
        {open && (
          <div className="absolute right-0 z-50 mt-2 w-[560px] max-w-[calc(100vw-1rem)] overflow-hidden max-sm:fixed max-sm:inset-x-2 max-sm:top-[4.25rem] max-sm:mt-0 max-sm:w-auto rounded-card border border-line bg-surface shadow-[0_12px_40px_rgba(15,23,42,0.14)]">
            <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
              <p className="text-sm font-semibold text-heading">{settings ? 'Notification settings' : 'Notifications'}</p>
              <div className="flex items-center gap-1">
                {!settings && unread > 0 && <button className="flex items-center gap-1 rounded-btn px-2 py-1 text-[11px] font-medium text-link hover:bg-surface-2" onClick={() => void markRead(null)}><CheckCheck size={13} /> Mark all read</button>}
                <button aria-label="Settings" className="rounded-btn p-1.5 text-muted hover:bg-surface-2" onClick={() => setSettings((v) => !v)}>{settings ? <X size={14} /> : <Settings2 size={14} />}</button>
              </div>
            </div>
            {!settings && (
              <div className="flex gap-1 border-b border-line px-3" role="tablist">
                {([['needs', 'Needs you', needsCount], ['pending', 'Pending', pendingGroups.length], ['all', 'All', 0]] as const).map(([k, label, n]) => (
                  <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-3 py-2.5 text-[13px] font-medium ${tab === k ? 'border-acc text-ink' : 'border-transparent text-mut hover:text-ink'}`}>
                    {label}{n > 0 && <span className="ml-1.5 rounded-full bg-hov px-1.5 text-[10.5px] text-ink">{n > 99 ? '99+' : n}</span>}
                  </button>
                ))}
              </div>
            )}
            {!settings && tab === 'needs' && (
              <ul className="max-h-[70vh] divide-y divide-line overflow-y-auto">
                {pendingApprovals.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 px-4 py-3">
                    <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold text-ink">{a.summary}</span><span className="block truncate text-xs text-mut">Asked by {a.requestedBy}</span></span>
                    <button className="rounded-btn bg-acc px-3 py-1 text-xs font-semibold text-white" onClick={() => approveNow(a.id)}>Approve</button>
                    <button className="rounded-btn border border-line px-3 py-1 text-xs font-semibold text-ink hover:bg-hov" onClick={() => { setOpen(false); navigate('/approvals') }}>Open</button>
                  </li>
                ))}
                {myNeeds.map((n) => (
                  <li key={n.id} className="flex items-center gap-3 px-4 py-3">
                    <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold text-ink">{n.title}</span>{n.body && <span className="block truncate text-xs text-mut">{n.body}</span>}</span>
                    <button className="rounded-btn border border-line px-3 py-1 text-xs font-semibold text-ink hover:bg-hov" onClick={() => go(n)}>Open</button>
                  </li>
                ))}
                {needsCount === 0 && <li className="px-4 py-10 text-center text-sm text-mut">Nothing needs a decision from you.</li>}
              </ul>
            )}
            {!settings && tab === 'pending' && (
              <ul className="max-h-[70vh] divide-y divide-line overflow-y-auto">
                {pendingGroups.map((g) => (
                  <li key={g.type}>
                    <button className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-hov" onClick={() => { setOpen(false); if (g.link) navigate(g.link) }}>
                      <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{g.n > 1 ? `${g.n} × ${g.title}` : g.title}</span>
                      <span className="rounded-full bg-was px-2 py-0.5 text-[11.5px] font-semibold text-wa">{g.n}</span>
                    </button>
                  </li>
                ))}
                {pendingGroups.length === 0 && <li className="px-4 py-10 text-center text-sm text-mut">Nothing is missing or late.</li>}
              </ul>
            )}
            {!settings && tab === 'all' ? (
              <ul className="max-h-[70vh] divide-y divide-line overflow-y-auto">
                {all.map((n) => (
                  <li key={n.id}>
                    <button className={`flex w-full gap-3 px-4 py-3 text-left hover:bg-surface-2 ${n.read_at ? '' : 'bg-primary/5'}`} onClick={() => go(n)}>
                      <span className="text-base leading-5" aria-hidden="true">{ICON[n.type] ?? '•'}</span>
                      <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold text-heading">{n.title}</span>{n.body && <span className="block truncate text-xs text-body">{n.body}</span>}<span className="block text-[10px] text-muted">{fmtDateTime(n.created_at)}</span></span>
                      {!n.read_at && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" />}
                    </button>
                  </li>
                ))}
                {all.length === 0 && <li className="px-4 py-10 text-center text-sm text-muted">Nothing yet. Work assigned to you and decisions on your requests appear here.</li>}
              </ul>
            ) : settings ? (
              <div className="max-h-[70vh] overflow-y-auto px-4 py-3">
                <ul className="space-y-2.5">
                  {typeRows.map(([k, label]) => {
                    const p = prefs.get(k) ?? { enabled: true, email: false }
                    const locked = isAdmin && CRITICAL.includes(k)
                    return (
                      <li key={k} className="flex items-center justify-between gap-3 text-[13px] text-heading">
                        <span>{label}{locked && <span className="ml-1 text-[10px] text-muted">(always on)</span>}</span>
                        <input type="checkbox" className="accent-primary" checked={locked ? true : p.enabled} disabled={locked} onChange={(e) => void setPref(k, e.target.checked, p.email)} aria-label={label} />
                      </li>
                    )
                  })}
                </ul>
                <label className="mt-4 flex items-center gap-2 border-t border-line pt-3 text-xs text-muted"><input type="checkbox" disabled /> Email copies</label>
                <p className="mt-1 text-[11px] text-muted">Email alerts start once email is set up.</p>
                <PhoneNotifications />
              </div>
            ) : null}
          </div>
        )}
      </div>

      <div className="pointer-events-none fixed bottom-4 right-4 z-[120] max-md:bottom-20 flex w-[22rem] max-w-[calc(100vw-2rem)] flex-col gap-2" aria-live="polite">
        {toasts.map((n) => (
          <div key={n.id} className="toast-in pointer-events-auto rounded-card border border-line bg-surface p-3.5 shadow-[0_12px_40px_rgba(15,23,42,0.18)]">
            <div className="flex gap-3">
              <span className="text-lg leading-5" aria-hidden="true">{ICON[n.type] ?? '•'}</span>
              <div className="min-w-0 flex-1"><p className="truncate text-[13px] font-semibold text-heading">{n.title}</p>{n.body && <p className="line-clamp-2 text-xs text-body">{n.body}</p>}</div>
            </div>
            <div className="mt-2.5 flex justify-end gap-2">
              <button className="rounded-btn px-2.5 py-1 text-xs font-medium text-muted hover:bg-surface-2" onClick={() => setToasts((c) => c.filter((x) => x.id !== n.id))}>Later</button>
              {n.link && <button className="rounded-btn bg-primary px-3 py-1 text-xs font-medium text-white hover:bg-primary-hover" onClick={() => go(n)}>Open</button>}
            </div>
          </div>
        ))}
      </div>
    </>
  )
}
