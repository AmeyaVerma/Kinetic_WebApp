import { useCallback, useEffect, useRef, useState } from 'react'
import { useAccess } from '../../lib/access'
import { useApprovalsForMe } from '../../lib/useApprovalCount'
import { hasServerDecision, needsApproveReason, runServerDecision } from '../../lib/approvalServer'
import { useLocation, useNavigate } from 'react-router-dom'
import { Bell, CheckCheck, Settings2, X, MessageSquare, HelpCircle, Pin, CheckCircle2, XCircle, Clock, AlertCircle, UserPlus, UserX, Trash2, Unlock, CreditCard, Ship, Hourglass, Timer, CalendarClock, Moon, Wallet, FileWarning, RefreshCw, FileClock, AlertTriangle, Circle, Mail, type LucideIcon } from 'lucide-react'
import { useCompanyKind } from '../../lib/company'
import { namesOtherCompany } from '../../lib/alertCompany'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'
import { fmtDayTime } from '../ui/format'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { approvalSummary } from '../../lib/approvalText'
import { approveBl } from '../../lib/blApproval'
import { featureOn } from '../../lib/features'
import { blApprovalAt, useBlApprovalsOn } from '../../lib/blApprovals'
import { useDataStore } from '../../store/useDataStore'
import { PhoneNotifications } from '../settings/PhoneNotifications'
import { useDismiss } from '../../lib/useDismiss'
import { useChangeClass } from '../ui/motionKit'
import { motionOn, replay } from '../../lib/motionKit'
import { useMdView, useSimpleView } from '../../lib/simpleView'
import { MD_NOTE_TYPES, SIMPLE_NOTE_TYPES, simpleNote } from '../../lib/simplePages'

/**
 * RKS notifications (Launch kit D): the bell with a count, the list with Mark all read, per-type settings, and live pop-ups at the bottom right.
 * Rows are made by the server and read through the person's own rows only; new ones arrive over Supabase Realtime. Read state is kept on the server.
 */
interface Note { id: string; type: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string; times?: number; live?: boolean }

/** Staff sweep 12 Dec: a decision on your own request showed a green tick even when it was rejected. */
const isRejected = (n: Pick<Note, 'type' | 'title' | 'body'>) => n.type === 'request_decided' && /\b(rejected|declined|refused)\b/i.test(`${n.title} ${n.body ?? ''}`)
const iconOf = (n: Pick<Note, 'type' | 'title' | 'body'>) => (isRejected(n) ? '❌' : ICON[n.type] ?? '•')
/** Staff sweep 12 Dec: an approved request kept the text it was raised with, "(waiting for approval; only the person who added it can use it)". */
const STALE_WAIT = /\s*\((?:waiting for|pending) (?:an admin(?:'s)? )?approval[^)]*\)/gi
const tidyDecided = (n: Note): Note => (n.type !== 'request_decided' || isRejected(n) ? n : { ...n, title: n.title.replace(STALE_WAIT, ''), body: n.body ? n.body.replace(STALE_WAIT, '') : n.body })

const MEMBER_TYPES: [string, string][] = [['next_move', 'The next move is mine (paid, DO released, reminders)'], ['work_done', 'A job I passed on is done'], ['work_assigned', 'Work assigned to me'], ['request_decided', 'My request was decided'], ['work_due_soon', 'Work due in 2 hours'], ['work_overdue', 'Work overdue'], ['free_days_ending', 'Free days ending'], ['step_confirm', 'Lifecycle step to confirm'], ['detention_started', 'Detention has started'], ['eta_changed', 'ETA changed'], ['lifecycle_stale', 'Lifecycle step not updated for 7 days'], ['document_missing', 'Document missing for the next step'], ['quote_expiring', 'Quote about to expire']]
// 2190 (bell clean-up): at RKS "Payment marked paid" is no longer sent, and a page error reaches the bell only when it keeps happening
const RKS_ADMIN_LABEL: Record<string, string> = { page_error: 'A page error keeps happening (5 times in an hour or for 3 people)' }
const ADMIN_TYPES: [string, string][] = [['approval_waiting', 'An approval is waiting'], ['member_joined', 'A member joined'], ['member_suspended', 'A member was suspended'], ['record_deleted', 'An invoice or booking was deleted'], ['soa_reopened', 'An SOA month was reopened'], ['payment_paid', 'A payment was marked paid'], ['page_error', 'A page error happened'], ['invoice_unpaid', 'An invoice is unpaid (due, +7, +15, +30 days)'], ['zoho_failed', 'A Zoho push failed']]
// 1520 (change 2): Form 16A from a customer not received 15 days after the quarter's TDS return date (Finance and Admin, weekly)
// 1550 (change 3): no-dues certificate asked on mail 15+ days ago and not received (Admin and the No-dues do box, weekly)
const FINANCE_TYPES: [string, string][] = [['tds_form16a', 'Form 16A not received from a customer'], ['no_dues_chase', 'No-dues certificate not received 15 days after asking'], ['renewal_due', 'Office expenses: a yearly renewal is due (30, 7 and 1 day before)']]
const MONEY_TYPES = ['tds_form16a', 'invoice_unpaid', 'payment_paid', 'payment_received', 'payment_confirmed', 'soa_reopened', 'soa_disputed', 'zoho_failed', 'credit_hold', 'credit_note', 'collection', 'vendor_bill_pending']
/** Audit F167: who may get in. Unread ones stand on top of an RKS Admin's list until they are read. */
const SECURITY_TYPES = ['member_joined', 'member_suspended', 'password_reset']
const APPROVAL_TYPES = ['invoice_approval', 'credit_note_do', 'approval_waiting', 'approval_overdue', 'request_decided']
const CRITICAL = ['approval_waiting', 'page_error', 'invoice_unpaid', 'zoho_failed']
const ICON: Record<string, string> = { renewal_due: '📅', next_move: '👉', work_done: '✅', mention: '💬', step_confirm: '❓', work_assigned: '📌', request_decided: '✅', work_due_soon: '⏰', work_overdue: '🔴', approval_waiting: '🔔', invoice_approval: '🧾', member_joined: '👤', member_suspended: '⛔', record_deleted: '🗑️', soa_reopened: '🔓', payment_paid: '💳', cutoff_near: '🚢', free_days_ending: '⏳', detention_started: '⏱️', eta_changed: '🛳️', lifecycle_stale: '💤', invoice_unpaid: '💰', document_missing: '📄', zoho_failed: '❌', quote_expiring: '📝', page_error: '⚠️', tds_form16a: '🧾', no_dues_chase: '📨' }

/** Row 005c (Kinetic audit): Kinetic shows plain line icons in the bell, no emoji. RKS keeps ICON above. */
const KL_ICON: Record<string, LucideIcon> = { renewal_due: CalendarClock, mention: MessageSquare, step_confirm: HelpCircle, work_assigned: Pin, request_decided: CheckCircle2, work_due_soon: Clock, work_overdue: AlertCircle, approval_waiting: Bell, member_joined: UserPlus, member_suspended: UserX, record_deleted: Trash2, soa_reopened: Unlock, payment_paid: CreditCard, cutoff_near: CalendarClock, free_days_ending: Hourglass, detention_started: Timer, eta_changed: Ship, lifecycle_stale: Moon, invoice_unpaid: Wallet, document_missing: FileWarning, zoho_failed: RefreshCw, quote_expiring: FileClock, page_error: AlertTriangle, tds_form16a: FileWarning, no_dues_chase: Mail, mto_validity: FileClock, seals_low: AlertTriangle }
function NoteIcon({ n, kl, size = 16 }: { n: Pick<Note, 'type' | 'title' | 'body'>; kl: boolean; size?: number }) {
  if (!kl) return <span className="text-base leading-5" aria-hidden="true">{iconOf(n)}</span>
  const Icon = isRejected(n) ? XCircle : KL_ICON[n.type] ?? Circle
  return <Icon size={size} strokeWidth={1.8} className={`mt-0.5 shrink-0 ${isRejected(n) ? 'text-danger' : 'text-text-muted'}`} aria-hidden="true" />
}

/** Final decisions (Home): the Close requests tile opens the bell at its Approvals tab, since the Approvals page is gone. */
export const OPEN_BELL_APPROVALS = 'rks-open-bell-approvals'

export function RksNotifications() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const user = useCurrentUser()
  const isAdmin = String(user?.role) === 'admin'
  // 1520: Finance (the receipts tick) sees and can switch off the Form 16A reminder; the database sends it only to Finance and Admin
  const finance = useAccess().can('acc.receipts.use')
  // bug 16: the bell shows the open company only (a person in two companies saw the other company's page errors)
  const company = useAuthStore((s) => s.activeCompanyId)
  const kind = useCompanyKind()
  const kl = kind === 'kinetic'
  const simple = useSimpleView() // the MD's bell: invoice approvals and mentions only (22 Dec)
  const md = useMdView() // 25 Dec: at RKS also the requests that wait for an Admin (an SOA to reopen, a KYC exemption), a container past its last day, and an SOA reopened
  const [notes, setNotes] = useState<Note[]>([])
  const [open, setOpen] = useState(false)
  const [settings, setSettings] = useState(false)
  const [prefs, setPrefs] = useState<Map<string, { enabled: boolean; email: boolean }>>(new Map())
  const [toasts, setToasts] = useState<Note[]>([])
  const [ring, setRing] = useState(false)
  // Motion 66 (RKS): a notice that arrives while the list is open drops in at the top and gets a short tint
  const openRef = useRef(false)
  openRef.current = open
  const [fresh, setFresh] = useState<Set<string>>(new Set())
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
    // Row 005a: at Kinetic the kept answer is per company too, so a switch never shows the other company's alerts from the last 90 s
    const key = kl ? `rks-alerts-${user?.id ?? ''}-${company ?? ''}` : `rks-alerts-${user?.id ?? ''}`
    const apply = (data: unknown) => setAlerts(((data as { kind: string; title: string; body: string | null; link: string | null; ref_key: string }[]) ?? []).map((a) => ({ id: `al-${a.ref_key}`, type: a.kind, title: a.title, body: a.body, link: a.link, read_at: null, created_at: new Date().toISOString(), live: true })))
    try { const c = JSON.parse(sessionStorage.getItem(key) ?? 'null') as { at: number; data: unknown } | null; if (c && Date.now() - c.at < 90_000) { apply(c.data); return } } catch { /* no cache */ }
    const t = setTimeout(() => { void Promise.resolve(supabase.rpc('rks_alerts')).then(({ data }) => { try { sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), data })) } catch { /* full */ }; apply(data) }, () => undefined) }, 2500)
    return () => clearTimeout(t)
  }, [user?.id, kl, company])
  useEffect(() => { void supabase.from('notification_reads').select('key').then(({ data }) => setReadKeys(new Set(((data as { key: string }[]) ?? []).map((r) => r.key)))) }, [])
  const cutoffs: Note[] = (() => {
    const now = Date.now(); const horizon = now + 3 * 24 * 3600 * 1000
    const out: Note[] = []
    for (const f of ffShipments) {
      if (f.isTest || f.departed) continue
      // each upcoming cut-off is its own nudge (SI, VGM, CY, gate close): one that has passed no longer hides the next
      const dates: [string, string | undefined][] = [...(kl ? [['SI cut-off', f.plannedSiCutoff], ['VGM cut-off', f.plannedVgmCutoff]] as [string, string | undefined][] : []), ['CY cut-off', f.plannedCyCutoff], ['Gate close', f.plannedGateClose]]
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
  // Sweep 18 Dec (Kinetic): server alert text reads plainly: no raw record ids, "Add" not "Insert", "1 day" / "49 days" not "day(s)"
  const klTidy = (t: string | null) => t == null ? t : t
    .replace(/: (Insert|Update|Delete) /, (_m, v: string) => `: ${({ Insert: 'Add', Update: 'Change', Delete: 'Remove' } as Record<string, string>)[v]} `)
    .replace(/:?\s*[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ' (no name filled in)')
    .replace(/\b(\d+) day\(s\)/g, (_m, d: string) => `${d} ${d === '1' ? 'day' : 'days'}`)
  const alertNotes = alerts.map((a) => ({ ...a, title: kl ? klTidy(a.title) ?? a.title : a.title, body: kl ? klTidy(a.body) : a.body, read_at: readKeys.has(a.id) ? 'read' : null }))
  // test data never shows in the bell: anything that names a test booking's reference, or reads like test data, is left out
  const testRefs = ffShipments.filter((f) => f.isTest).map((f) => f.ref).filter(Boolean)
  const isTestNote = (n: Note) => { const t = `${n.title} ${n.body ?? ''}`; return /ZZ?TEST|TEST-/i.test(t) || testRefs.some((r) => t.includes(r)) || (kl && (namesOtherCompany(t, 'kinetic') || /\bby TEST\b/.test(t))) } // row 005a: at Kinetic, no line naming another company's numbers
  // Screen 32: money alerts never go to staff (invoices, payments, SOA, Zoho, credit), even if a row reached them
  const isMoneyNote = (n: Note) => MONEY_TYPES.includes(n.type) || (n.type === 'approval_waiting' && /^(Credit|Debit) Note/.test(n.body ?? '')) || /[₹$€]\s?\d/.test(`${n.title} ${n.body ?? ''}`)
  // page errors are an Admin-only System item, and they are written in plain words (no stack or file names)
  const plain = (n: Note): Note => (n.type !== 'page_error' ? tidyDecided(n) : { ...n, title: 'A page had a problem', body: `${(n.title || '').replace(/^.*?:\s*/, '').slice(0, 90)}${n.body ? ` · ${n.body.split('\n')[0].slice(0, 80)}` : ''}`.trim() || 'Something went wrong on a page.' })
  const pin = (n: Note) => (!kl && isAdmin && !n.read_at && SECURITY_TYPES.includes(n.type) ? 1 : 0)
  const all = [...cutoffs, ...alertNotes, ...notes.map(plain)].filter((n) => !isTestNote(n) && (!simple || simpleNote(n, md)) && (isAdmin || !isMoneyNote(n) || (finance && n.type === 'tds_form16a')) && (isAdmin || n.type !== 'page_error'))
    .sort((a, b) => pin(b) - pin(a) || new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
  const unread = all.filter((n) => !n.read_at).length
  const inFilter = (n: Note) => nf === '' ? true : nf === 'work' ? ['work_assigned', 'work_done', 'next_move', 'request_decided', 'work_due_soon', 'work_overdue', 'step_confirm'].includes(n.type)
    : nf === 'cutoffs' ? n.type === 'cutoff_near' : nf === 'alerts' ? n.id.startsWith('al-') : nf === 'money' ? isMoneyNote(n) : n.type === 'page_error'

  // K17: three tabs. Needs you = approvals (Admin) and decisions or work addressed to me; Pending = anything missing or late, as grouped counts;
  // All = the full old list. Edits, ticks, receipts, comments and test data are never in Needs you or Pending.
  // Screen 32: All, Mentions, Approvals
  const [tab, setTab] = useState<'all' | 'mentions' | 'approvals'>('all')
  // 12 Dec (38): filters inside the Notifications tab; System (page errors) is for an Admin only
  const [nf, setNf] = useState<'' | 'work' | 'cutoffs' | 'alerts' | 'money' | 'system'>('')
  const decideApproval = useDataStore((s) => s.decideApproval)
  const NEVER = /edit|tick|receipt|comment|test/i
  const forMe = useApprovalsForMe()
  // K8: the same one count as the sidebar and Home (Kinetic: only what this person may decide; RKS: unchanged)
  const pendingApprovals = isAdmin && (!simple || md) ? forMe : []
  // F2: a credit or debit note waiting for approval is raised as an approval_waiting notice; it shows in Needs you for Admin.
  const isNoteWait = (n: { type: string; body: string | null }) => n.type === 'approval_waiting' && /^(Credit|Debit) Note/.test(n.body ?? '')
  // staff sweep 12 Dec: an approved request is news, not something to do, so only a rejected one (to redo) counts in "need you"
  const myNeeds = all.filter((n) => !n.read_at && !NEVER.test(n.type) && (n.type === 'work_assigned' || n.type === 'next_move' || n.type === 'invoice_approval' || n.type === 'credit_note_do' || isRejected(n) || (isAdmin && isNoteWait(n))))
  const mentions = all.filter((n) => n.type === 'mention')
  // Bug 47: an Admin already sees each waiting request in the live list above, so the "still waiting" reminders for it
  // are not listed again; the same reminder sent more than once shows once (newest kept, the list is newest first).
  const approvalNotes = (() => {
    const seen = new Set<string>()
    return all.filter((n) => APPROVAL_TYPES.includes(n.type))
      .filter((n) => !isAdmin || n.type === 'request_decided' || n.type === 'invoice_approval' || n.type === 'credit_note_do' || isNoteWait(n))
      .filter((n) => { const k = `${n.type}|${n.title}|${(n.body ?? '').replace(/\d+ day\(s\)/g, '')}`; if (seen.has(k)) return false; seen.add(k); return true })
  })()
  const unreadMentions = mentions.filter((n) => !n.read_at).length
  const needsCount = pendingApprovals.length + myNeeds.length + unreadMentions
  const approvalsCount = pendingApprovals.length + approvalNotes.filter((n) => !n.read_at).length
  const [blSay, setBlSay] = useState('')
  const blScreen = useBlApprovalsOn() // a BL is decided where it can be read: here it only opens
  const [asking, setAsking] = useState<'Approved' | 'Rejected'>('Rejected')
  const [deciding, setDeciding] = useState<string | null>(null)
  /** The same way as the Approvals page: what the database does with the decision comes first. When it refuses, the row stays and the reason stands above it. */
  const decide = async (id: string, d: 'Approved' | 'Rejected', why?: string) => {
    const a = pendingApprovals.find((x) => x.id === id)
    if (!a || !user || deciding) return
    setDeciding(id); setBlSay('')
    try {
      const no = hasServerDecision(a, d) ? await runServerDecision(a, d, why) : null
      if (no) { setBlSay(`Not recorded: ${no.error}`); return }
      decideApproval(id, d, { name: user.name, isAdmin, ownOk: true }, why)
      setRejecting(null); setRejectWhy('')
    } finally { setDeciding(null) }
  }
  const approveNow = async (id: string) => {
    if (!user) return
    const a = pendingApprovals.find((x) => x.id === id)
    if (a?.entityType === 'bl_draft_to_real' && kl && featureOn('bl_auto_sign') && !(await approveBl(id, a.entityId, user.name, setBlSay))) return // a Kinetic BL: our signature goes on with the approval
    if (a && needsApproveReason(a)) { setRejecting(id); setAsking('Approved'); setRejectWhy(''); return }
    await decide(id, 'Approved')
  }
  // final decisions: approve or reject from the bell row; a reason is asked only to reject
  const [rejecting, setRejecting] = useState<string | null>(null)
  const [rejectWhy, setRejectWhy] = useState('')
  const rejectNow = (id: string) => { if (rejectWhy.trim()) void decide(id, asking, rejectWhy.trim()) }
  // final decisions: the Approvals page is gone on RKS; Open goes to the booking (past decisions are on its History tab)
  const approvalLink = (a: { id: string; entityType: string; entityId: string; bookingId: string | null }) => {
    if (a.entityType === 'bl_draft_to_real' && blScreen) return blApprovalAt(a.id)
    if (a.entityType === 'bl_draft_to_real' && a.bookingId) return `/nvocc/${encodeURIComponent(a.bookingId)}/bl/${a.entityId}`
    const ffId = a.entityType === 'booking_close' || a.entityType === 'booking_reuse' || a.entityType === 'booking_hold' ? a.entityId : a.bookingId
    if (!ffId) return '/'
    const ff = ffShipments.find((f) => f.id === ffId || f.dbId === ffId)
    return `/freight/${ff?.id ?? ffId}`
  }

  const load = useCallback(async () => {
    // '*' so the bell still loads before or after SQL 2190 adds the times column (how often a grouped alert repeated)
    let ask = supabase.from('notifications').select('*')
    if (company) ask = ask.eq('tenant_id', company)
    // simple view: ask for its own kinds, or the newest 40 of every kind could leave no invoice among them
    if (simple) ask = ask.in('type', md ? [...SIMPLE_NOTE_TYPES, ...MD_NOTE_TYPES] : SIMPLE_NOTE_TYPES)
    const [{ data }, { data: pf }] = await Promise.all([
      ask.order('created_at', { ascending: false }).limit(40),
      supabase.from('notification_prefs').select('type, enabled, email_enabled'),
    ])
    // final decisions: read notifications clear after 30 days (SQL 1162 deletes them nightly; hidden here until that is applied)
    const cut = Date.now() - 30 * 86400000
    setNotes(((data as Note[]) ?? []).filter((n) => !n.read_at || new Date(n.read_at).getTime() >= cut))
    setPrefs(new Map(((pf as { type: string; enabled: boolean; email_enabled: boolean }[]) ?? []).map((p) => [p.type, { enabled: p.enabled, email: p.email_enabled }])))
  }, [company, simple, md])
  useEffect(() => { const t = setTimeout(() => void load(), 800); return () => clearTimeout(t) }, [load])
  // bug 32: a screen that closes work (Done or Cancelled) asks the bell to reload, so "need you" drops at once
  useEffect(() => {
    const again = () => { void load() }
    window.addEventListener('rks-notes-refresh', again)
    return () => window.removeEventListener('rks-notes-refresh', again)
  }, [load])

  // live: this person's own new rows arrive as they are made
  useEffect(() => {
    if (!user?.id) return
    // unique name per mount (stability check 20 Dec): a company switch re-subscribes before the old channel is gone, and a reused name
    // could hand back the closing channel, so the bell stopped getting live notices until a reload
    const ch = supabase.channel(`notes-${user.id}-${Math.random().toString(36).slice(2, 8)}`).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` }, (payload) => {
      const n = payload.new as Note & { tenant_id?: string }
      if (company && n.tenant_id && n.tenant_id !== company) return // another company's notice (bug 16)
      if (n.type === 'approval_waiting' || n.type === 'request_decided') void fetchApprovals()
      setNotes((cur) => (cur.some((x) => x.id === n.id) ? cur : [n, ...cur]))
      if (openRef.current && motionOn()) {
        setFresh((cur) => new Set(cur).add(n.id))
        setTimeout(() => setFresh((cur) => { const next = new Set(cur); next.delete(n.id); return next }), 1500)
      }
      if (simple && !simpleNote(n, md)) return
      setToasts((cur) => [n, ...cur].slice(0, 3))
      setRing(true); setTimeout(() => setRing(false), 900)
      setTimeout(() => setToasts((cur) => cur.filter((x) => x.id !== n.id)), 7000)
    }).on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` }, (payload) => {
      // 2190: a repeat of an unread BL check, page error or Zoho difference updates that alert (newest text, times + 1) instead of adding one; no pop-up for a repeat
      const n = payload.new as Note & { tenant_id?: string }
      if (company && n.tenant_id && n.tenant_id !== company) return
      setNotes((cur) => (cur.some((x) => x.id === n.id) ? cur.map((x) => (x.id === n.id ? { ...x, ...n } : x)) : cur))
    }).subscribe()
    return () => { void supabase.removeChannel(ch) }
  }, [user?.id, fetchApprovals, company, simple, md])

  // closes on Escape and when the page changes
  useEffect(() => { setOpen(false) }, [pathname])
  useEffect(() => { const h = () => { setTab('approvals'); setOpen(true) }; window.addEventListener(OPEN_BELL_APPROVALS, h); return () => window.removeEventListener(OPEN_BELL_APPROVALS, h) }, [])
  useDismiss(open, () => setOpen(false), box)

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
  // audit F167: old notices point at the Approvals page RKS no longer has, which opened Home; they open this list's Approvals instead
  const go = (n: Note) => { if (!kl && n.link === '/approvals') { void markRead([n.id]); setToasts((c) => c.filter((x) => x.id !== n.id)); setTab('approvals'); setOpen(true); return }
    void markRead([n.id]); setToasts((c) => c.filter((x) => x.id !== n.id)); setOpen(false); if (n.link) navigate(n.link) }
  const setPref = async (type: string, enabled: boolean, email: boolean) => {
    setPrefs((cur) => new Map(cur).set(type, { enabled, email }))
    const { error } = await supabase.rpc('set_notification_pref', { p_type: type, p_enabled: enabled, p_email: email })
    if (error) { window.alert(error.message); void load() }
  }
  const adminTypes: [string, string][] = kl ? ADMIN_TYPES : ADMIN_TYPES.filter(([k]) => k !== 'payment_paid').map(([k, l]) => [k, RKS_ADMIN_LABEL[k] ?? l])
  const typeRows = simple ? [] : [...MEMBER_TYPES, ...(kl ? [['seals_low', 'A depot has 10 seals or fewer (Admin and M&R)'] as [string, string]] : []), ...(isAdmin ? adminTypes : []), ...(isAdmin || finance ? FINANCE_TYPES : [])]
  const countPop = useChangeClass(needsCount)

  return (
    <>
      <div ref={box} className="relative">
        <button type="button" aria-label={`Notifications${needsCount ? `, ${needsCount} need you` : ''}`} onClick={() => setOpen((v) => !v)} className="relative rounded-btn p-2 text-text-2 transition-colors hover:bg-accent-tint">
          <Bell size={18} className={ring ? 'bell-ring' : ''} />
          {needsCount > 0 && <span className={`absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold text-white ${countPop}`}>{needsCount > 99 ? '99+' : needsCount}</span>}
        </button>
        {open && (
          <div className="absolute right-0 z-50 mt-2 w-[560px] max-w-[calc(100vw-1rem)] overflow-hidden max-sm:fixed max-sm:inset-x-2 max-sm:top-[4.25rem] max-sm:mt-0 max-sm:w-auto rounded-card border border-border bg-surface shadow-[var(--sh)]">
            <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
              <p className="text-sm font-semibold text-text">{settings ? 'Notification settings' : 'Notifications'}
                {/* bug 16: the red badge counts only what needs you; the tabs count unread notices */}
                {!settings && <span className="ml-2 text-[11px] font-normal text-text-muted">{needsCount ? `${needsCount} need${needsCount === 1 ? 's' : ''} you${kl ? '' : ' (the red number)'}` : 'Nothing needs you'}</span>}
              </p>
              <div className="flex items-center gap-1">
                {!settings && unread > 0 && <button className="flex items-center gap-1 rounded-btn px-2 py-1 text-[11px] font-medium text-accent hover:bg-accent-tint" onClick={() => void markRead(null)}><CheckCheck size={13} /> Mark all read</button>}
                <button aria-label="Settings" className="rounded-btn p-1.5 text-text-muted hover:bg-accent-tint" onClick={() => setSettings((v) => !v)}>{settings ? <X size={14} /> : <Settings2 size={14} />}</button>
              </div>
            </div>
            {!settings && (
              <div className="flex gap-1 border-b border-border px-3" role="tablist">
                {([['approvals', 'Approvals', approvalsCount], ['mentions', 'Mentions', unreadMentions], ['all', 'Notifications', unread]] as const).map(([k, label, n]) => (
                  <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-3 py-2.5 text-fs-body font-medium ${tab === k ? 'border-accent text-text' : 'border-transparent text-text-muted hover:text-text'}`}>
                    {label}{n > 0 && <span className="ml-1.5 rounded-chip bg-accent-tint px-1.5 text-fs-caption font-semibold text-accent">{n > 99 ? '99+' : n}</span>}
                  </button>
                ))}
              </div>
            )}
            {!settings && tab === 'approvals' && <p role="status" className="border-b border-border px-4 py-3 text-fs-table text-text empty:hidden">{blSay}</p>}
            {!settings && tab === 'approvals' && (
              <ul className="max-h-[70vh] divide-y divide-[color:var(--row-line)] overflow-y-auto">
                {pendingApprovals.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 px-4 py-3">
                    <span className="min-w-0 flex-1"><span className="block truncate text-fs-body font-semibold text-text">{approvalSummary(a)}</span><span className="block truncate text-fs-caption text-text-muted">Asked by {a.requestedBy}</span>
                      {a.entityType === 'booking_close' && <CloseDone ff={a.entityId} />}
                      {rejecting === a.id && (
                        <span className="mt-1.5 flex gap-1.5">
                          <input autoFocus value={rejectWhy} onChange={(e) => setRejectWhy(e.target.value)} placeholder={asking === 'Approved' ? 'Reason for approving' : 'Reason for rejecting'} aria-label={asking === 'Approved' ? 'Reason for approving' : 'Reason for rejecting'} className="min-w-0 flex-1 rounded-input border border-border bg-surface px-2 py-1 text-fs-table text-text" />
                          <button disabled={!rejectWhy.trim() || deciding === a.id} className={`rounded-btn px-2.5 py-1 text-fs-table font-semibold disabled:opacity-40 ${asking === 'Approved' ? 'bg-accent text-accent-ink' : 'bg-[color:var(--er,#c0392b)] text-white'}`} onClick={() => rejectNow(a.id)}>{asking === 'Approved' ? 'Approve' : 'Reject'}</button>
                        </span>
                      )}
                    </span>
                    {!(blScreen && a.entityType === 'bl_draft_to_real') && <><button disabled={deciding === a.id} className="rounded-btn bg-accent px-3 py-1 text-fs-table font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-40" onClick={() => void approveNow(a.id)}>Approve</button>
                    <button className="rounded-btn border border-border px-3 py-1 text-fs-table font-semibold text-text hover:bg-accent-tint" onClick={() => { setRejecting(rejecting === a.id && asking === 'Rejected' ? null : a.id); setAsking('Rejected'); setRejectWhy('') }}>Reject</button></>}
                    <button className="rounded-btn px-2 py-1 text-fs-table font-semibold text-accent hover:bg-accent-tint" onClick={() => { setOpen(false); navigate(approvalLink(a)) }}>Open</button>
                  </li>
                ))}
                {approvalNotes.map((n) => <NoteRow key={n.id} n={n} onOpen={go} kl={kl} fresh={fresh.has(n.id)} />)}
                {pendingApprovals.length + approvalNotes.length === 0 && <li className="px-4 py-10 text-center text-fs-body text-text-muted">{isAdmin ? 'Nothing is waiting for your approval.' : 'No decisions on your requests yet.'}</li>}
              </ul>
            )}
            {!settings && tab === 'mentions' && (
              <ul className="max-h-[70vh] divide-y divide-[color:var(--row-line)] overflow-y-auto">
                {mentions.map((n) => <NoteRow key={n.id} n={n} onOpen={go} kl={kl} fresh={fresh.has(n.id)} />)}
                {mentions.length === 0 && <li className="px-4 py-10 text-center text-fs-body text-text-muted">No one has mentioned you yet.</li>}
              </ul>
            )}
            {!settings && tab === 'all' ? (
              <>
              {!simple && <div className="flex flex-wrap gap-1.5 border-b border-border px-3 py-2" role="group" aria-label="Filter notifications">
                {([['', 'All'], ['work', 'My work'], ['cutoffs', 'Cut-offs'], ['alerts', 'Alerts'], ...(isAdmin ? [['money', 'Money'], ['system', 'System']] : [])] as [typeof nf, string][]).map(([k, label]) => (
                  <button key={k || 'all'} type="button" onClick={() => setNf(k)} className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${nf === k ? 'border-accent bg-accent text-accent-ink' : 'border-border bg-surface text-text-2'}`}>{label}</button>
                ))}
              </div>}
              <ul className="max-h-[70vh] divide-y divide-[color:var(--row-line)] overflow-y-auto">
                {all.filter(inFilter).map((n) => <NoteRow key={n.id} n={n} onOpen={go} kl={kl} fresh={fresh.has(n.id)} />)}
                {all.filter(inFilter).length === 0 && <li className="px-4 py-10 text-center text-fs-body text-text-muted">{nf ? 'Nothing under this filter.' : 'Nothing yet. Work assigned to you and decisions on your requests appear here.'}</li>}
              </ul>
              </>
            ) : settings ? (
              <div className="max-h-[70vh] overflow-y-auto px-4 py-3">
                <ul className="space-y-2.5">
                  {typeRows.map(([k, label]) => {
                    const p = prefs.get(k) ?? { enabled: true, email: false }
                    const locked = isAdmin && CRITICAL.includes(k)
                    return (
                      <li key={k} className="flex items-center justify-between gap-3 text-[13px] text-text">
                        <span>{label}{locked && <span className="ml-1 text-[10px] text-text-muted">(always on)</span>}</span>
                        <input type="checkbox" className="accent-[color:var(--accent)]" checked={locked ? true : p.enabled} disabled={locked} onChange={(e) => void setPref(k, e.target.checked, p.email)} aria-label={label} />
                      </li>
                    )
                  })}
                </ul>
                <label className="mt-4 flex items-center gap-2 border-t border-border pt-3 text-xs text-text-muted"><input type="checkbox" disabled /> Email copies</label>
                <p className="mt-1 text-[11px] text-text-muted">Email alerts start once email is set up.</p>
                <PhoneNotifications />
              </div>
            ) : null}
          </div>
        )}
      </div>

      <div className="pointer-events-none fixed bottom-4 right-4 z-[120] max-md:bottom-20 flex w-[22rem] max-w-[calc(100vw-2rem)] flex-col gap-2" aria-live="polite">
        {toasts.map((n) => (
          <div key={n.id} className="toast-in pointer-events-auto rounded-card border border-border bg-surface p-3.5 shadow-[var(--sh)]">
            <div className="flex gap-3">
              {kl ? <NoteIcon n={n} kl size={18} /> : <span className="text-lg leading-5" aria-hidden="true">{iconOf(n)}</span>}
              <div className="min-w-0 flex-1"><p className="truncate text-[13px] font-semibold text-text">{n.title}</p>{n.body && <p className="line-clamp-2 text-xs text-text-2">{n.body}</p>}</div>
            </div>
            <div className="mt-2.5 flex justify-end gap-2">
              <button className="rounded-btn px-2.5 py-1 text-xs font-medium text-text-muted hover:bg-accent-tint" onClick={() => setToasts((c) => c.filter((x) => x.id !== n.id))}>Later</button>
              {n.link && <button className="rounded-btn bg-accent px-3 py-1 text-xs font-medium text-accent-ink hover:bg-accent-hover" onClick={() => go(n)}>Open</button>}
            </div>
          </div>
        ))}
      </div>
    </>
  )
}

function NoteRow({ n, onOpen, kl = false, fresh = false }: { n: Note; onOpen: (n: Note) => void; kl?: boolean; fresh?: boolean }) {
  const btn = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (fresh) replay(btn.current, 'm-flash') }, [fresh])
  return (
    <li className={fresh ? 'm-drop' : undefined}>
      <button ref={btn} className={`flex w-full gap-3 px-4 py-3 text-left ${n.read_at ? 'hover:bg-surface-head' : 'bg-accent-tint hover:bg-surface-head'}`} onClick={() => onOpen(n)}>
        <NoteIcon n={n} kl={kl} />
        <span className="min-w-0 flex-1"><span className="block truncate text-fs-body font-semibold text-text">{n.title}</span>{n.body && <span className="block truncate text-fs-table text-text-2">{n.body}</span>}<span className="block text-fs-caption text-text-muted">{n.live ? 'Live check, as of now' : fmtDayTime(n.created_at)}{(n.times ?? 1) > 1 && ` · ${n.times} times`}</span></span>
        {!n.read_at && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-accent" />}
      </button>
    </li>
  )
}

/**
 * Final decisions: a close request shows what is done on the booking, so the Admin can approve from the bell.
 * Counts only, read for an Admin (the Approvals tab is Admin only): Tax Invoices raised, how many are paid, vendor bills matched in Zoho, documents uploaded.
 */
function CloseDone({ ff }: { ff: string }) {
  const rksCo = useCompanyKind() === 'rks'
  const [t, setT] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void (async () => {
      const [inv, bills, docs] = await Promise.all([
        supabase.from('invoices').select('status').eq('ff_shipment_id', ff).eq('doc_kind', 'Tax Invoice').is('deleted_at', null),
        supabase.from('vendor_bills').select('id').eq('ff_shipment_id', ff),
        supabase.from('ff_doc_files').select('slot, status').eq('ff_shipment_id', ff).is('deleted_at', null),
      ])
      const tax = ((inv.data as { status: string | null }[] | null) ?? []).filter((i) => i.status !== 'Cancelled' && i.status !== 'Void')
      const billIds = ((bills.data as { id: string }[] | null) ?? []).map((b) => b.id)
      // 20 Dec (page plan, Ameya: Zoho cards only in Finance): at RKS the bell counts vendor bills on the booking, not how many matched in
      // Zoho (Finance > Zoho by booking shows the matching). Kinetic keeps the Zoho count.
      let matched = 0
      if (!rksCo && billIds.length) {
        const z = await supabase.from('zoho_bills').select('bill_id').in('bill_id', billIds)
        matched = ((z.data as unknown[] | null) ?? []).length
      }
      const slots = new Set(((docs.data as { slot: string; status: string | null }[] | null) ?? []).filter((d) => d.status !== 'Superseded').map((d) => d.slot))
      if (!live) return
      setT(`${tax.length} invoice${tax.length === 1 ? '' : 's'} raised · ${tax.filter((i) => i.status === 'Paid').length} paid · ${rksCo ? `${billIds.length} vendor bill${billIds.length === 1 ? '' : 's'}` : `${matched} of ${billIds.length} vendor bills matched`} · ${slots.size} document${slots.size === 1 ? '' : 's'} uploaded`)
    })()
    return () => { live = false }
  }, [ff, rksCo])
  return <span className="mt-0.5 block truncate text-fs-caption text-text-muted" title={t ?? undefined}>{t ?? 'Checking what is done…'}</span>
}
