import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, CheckCheck } from 'lucide-react'
import { approvalSummary } from '../../lib/approvalText'
import { useDataStore } from '../../store/useDataStore'
import { useCurrentUser } from '../../store/useAuthStore'
import { supabase } from '../../lib/supabaseClient'
import { useApprovalsForMe } from '../../lib/useApprovalCount'
import { blockOf, BLOCKS } from '../../lib/approvalBlocks'
import { useCompanyKind } from '../../lib/company'

/**
 * The bell, which carried a count and opened nothing.
 *
 * It now opens the things the badge was counting: approvals waiting on
 * someone, BL drafts sitting unapproved, and bookings with a cut-off close
 * enough to matter. Read state is per person and per browser — these are
 * live records, not messages, so "read" only decides whether the badge
 * nags, never whether the work still needs doing.
 *
 * Read state is kept on the server per person (notification_reads, migration
 * 0134), so it follows them across browsers; localStorage is only a fallback
 * while that loads or if it is unavailable. Request events (a new booking
 * request, document request, upload or message) come from the person's own
 * rows in the notification outbox.
 */

type Item = {
  id: string
  kind: 'Approval' | 'BL draft' | 'Cut-off' | 'Request'
  title: string
  detail: string
  at: string
  to: string
}

const READ_KEY = 'kinetic.notifications.read'
/** A cut-off this many days out is worth a nudge. */
const CUTOFF_WINDOW_DAYS = 3

function loadRead(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(READ_KEY) ?? '[]') as string[])
  } catch {
    return new Set()
  }
}

function saveRead(ids: Set<string>) {
  try {
    localStorage.setItem(READ_KEY, JSON.stringify([...ids]))
  } catch {
    /* Private windows and blocked site data: the panel still works. */
  }
}

export function NotificationBell() {
  const navigate = useNavigate()
  const { approvals, bookings, blStates, fetchApprovals } = useDataStore()

  // The bell sits in the layout, so this is the one place every page passes
  // through — the queue is loaded here rather than in each screen that
  // happens to read it.
  useEffect(() => {
    void fetchApprovals()
  }, [fetchApprovals])
  const [open, setOpen] = useState(false)
  const [read, setRead] = useState<Set<string>>(loadRead)
  const me = useCurrentUser()
  const mine = useApprovalsForMe()
  const companyKind = useCompanyKind()
  const [events, setEvents] = useState<Item[]>([])

  useEffect(() => {
    void (async () => {
      const { data } = await supabase.from('notification_reads').select('key')
      if (data) setRead((prev) => new Set([...prev, ...(data as { key: string }[]).map((r) => r.key)]))
    })()
  }, [])

  useEffect(() => {
    if (!me?.id) return
    void (async () => {
      const { data } = await supabase
        .from('notification_outbox')
        .select('id, event_type, subject, body, created_at')
        .eq('recipient_user', me.id)
        .like('event_type', 'staff.%')
        .order('created_at', { ascending: false })
        .limit(30)
      const to = (t: string) => (t.includes('request') ? '/requests' : t.includes('upload') || t.includes('message') ? '/nvocc' : '/approvals')
      setEvents(
        ((data as { id: string; event_type: string; subject: string; body: string; created_at: string }[]) ?? []).map((r) => ({
          id: `outbox-${r.id}`,
          kind: 'Request' as const,
          title: r.subject,
          detail: r.body,
          at: r.created_at,
          to: to(r.event_type),
        })),
      )
    })()
  }, [me?.id])
  const boxRef = useRef<HTMLDivElement>(null)

  const items = useMemo<Item[]>(() => {
    const out: Item[] = []

    for (const a of approvals.filter((x) => x.status === 'Pending')) {
      const b = bookings.find((x) => x.id === a.bookingId)
      out.push({
        id: `approval-${a.id}`,
        kind: 'Approval',
        title: approvalSummary(a),
        detail: `Requested by ${a.requestedBy}${b ? ` · ${b.bookingRef}` : ''}`,
        at: a.requestedAt,
        to: '/approvals',
      })
    }

    for (const s of blStates.filter((x) => x.lifecycle === 'Draft' || x.lifecycle === 'Awaiting approval')) {
      const b = bookings.find((x) => x.id === s.bookingId)
      if (!b || b.demo) continue
      out.push({
        id: `bl-${s.bookingId}`,
        kind: 'BL draft',
        title: `BL ${s.lifecycle.toLowerCase()} on ${b.bookingRef}`,
        detail: `${b.bookingPartyName} · ${b.pol || '—'} → ${b.pod || '—'}`,
        at: b.createdAt,
        to: `/nvocc/${b.id}`,
      })
    }

    const now = Date.now()
    const horizon = now + CUTOFF_WINDOW_DAYS * 24 * 60 * 60 * 1000
    for (const b of bookings) {
      if (b.demo || b.cancelled) continue
      const cutoff = b.plannedSiCutoff || b.plannedCyCutoff || b.plannedGateClose
      if (!cutoff) continue
      const t = new Date(cutoff).getTime()
      if (Number.isNaN(t) || t < now || t > horizon) continue
      out.push({
        id: `cutoff-${b.id}`,
        kind: 'Cut-off',
        title: `Cut-off approaching on ${b.bookingRef}`,
        detail: `${new Date(cutoff).toLocaleString()} · ${b.vesselName || 'vessel TBC'}`,
        at: cutoff,
        to: `/nvocc/${b.id}`,
      })
    }

    // K8 (Kinetic): one digest item a day while requests this person may decide have waited more than 3 days. It comes back unread each new day.
    if (companyKind !== 'rks') {
      const late = mine.filter((a) => now - new Date(a.requestedAt).getTime() > 3 * 86_400_000)
      if (late.length > 0) {
        const per = BLOCKS.filter((x) => x.key !== 'all').map((x) => ({ l: x.label, n: late.filter((a) => blockOf(a.entityType) === x.key).length })).filter((x) => x.n > 0)
        out.push({
          id: `digest-${new Date().toISOString().slice(0, 10)}`,
          kind: 'Approval',
          title: `${late.length} approval${late.length === 1 ? '' : 's'} waiting more than 3 days`,
          detail: per.map((x) => `${x.n} ${x.l}`).join(', '),
          at: new Date().toISOString(),
          to: '/approvals?over3=1',
        })
      }
    }

    return [...out, ...events].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
  }, [approvals, bookings, blStates, events, mine, companyKind])

  const unread = items.filter((i) => !read.has(i.id))

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const markRead = (ids: string[]) => {
    setRead((prev) => {
      const next = new Set(prev)
      ids.forEach((id) => next.add(id))
      saveRead(next)
      void supabase
        .from('notification_reads')
        .upsert(ids.map((key) => ({ key })), { onConflict: 'user_id,key' })
        .then(() => undefined)
      return next
    })
  }

  return (
    <div ref={boxRef} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-label={`Notifications${unread.length ? `, ${unread.length} unread` : ''}`}
        className="relative flex h-9 w-9 items-center justify-center rounded-full text-[var(--icon)] hover:bg-surface-2 hover:text-[var(--icon-hover)]"
      >
        <Bell size={18} />
        {unread.length > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-badge bg-accent-coral px-1 text-[10px] font-bold text-white">
            {unread.length}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 z-30 mt-2 w-80 overflow-hidden max-sm:fixed max-sm:inset-x-2 max-sm:top-[4.25rem] max-sm:mt-0 max-sm:w-auto rounded-btn border border-line bg-surface shadow-card">
          <div className="flex items-center justify-between border-b border-line px-3 py-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Notifications</p>
            {unread.length > 0 && (
              <button
                onClick={() => markRead(items.map((i) => i.id))}
                className="flex items-center gap-1 text-[11px] font-medium text-link hover:underline"
              >
                <CheckCheck size={12} /> Mark all read
              </button>
            )}
          </div>

          <div className="max-h-96 overflow-y-auto">
            {items.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-muted">Nothing needs you right now.</p>
            ) : (
              items.map((i) => (
                <button
                  key={i.id}
                  onClick={() => {
                    markRead([i.id])
                    setOpen(false)
                    navigate(i.to)
                  }}
                  className={`block w-full border-b border-line px-3 py-2.5 text-left last:border-0 hover:bg-surface-2 ${
                    read.has(i.id) ? 'opacity-60' : ''
                  }`}
                >
                  <span className="mb-0.5 flex items-center gap-1.5">
                    {!read.has(i.id) && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />}
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">{i.kind}</span>
                  </span>
                  <span className="block text-[12px] font-medium text-heading">{i.title}</span>
                  <span className="block truncate text-[11px] text-muted">{i.detail}</span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}
