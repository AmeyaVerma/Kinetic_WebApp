import { SavedFilters } from '../components/list/SavedFilters'
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { PageHeader } from '../components/ui/PageHeader'
import { Link, useNavigate } from 'react-router-dom'
import { Check, X, Lock } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { CsvButton } from '../components/ui/CsvButton'
import { Badge } from '../components/ui/Badge'
import { Tabs } from '../components/ui/Tabs'
import { approvalSummary } from '../lib/approvalText'
import { useDataStore } from '../store/useDataStore'
import { useAuthStore, useCurrentUser, useIsApprover } from '../store/useAuthStore'
import { useAccess } from '../lib/access'
import { rksLook, useCompanyKind, useFfKind, useTicksOn } from '../lib/company'
import type { Approval, ApprovalEntityType } from '../lib/types'
import { hasServerDecision, needsApproveReason, runServerDecision } from '../lib/approvalServer'
import { APPROVAL_TONE, toneOf } from '../lib/statusTone'
import { EmptyState } from '../components/ui/EmptyState'
import { Loading } from '../components/ui/Loading'
import { fmtDateTime } from '../lib/dates'
import { supabase } from '../lib/supabaseClient'
import { MasterPicker } from '../components/masters/MasterPicker'
import type { MasterKey } from '../lib/masterPickers'
import { BLOCKS, RECORD_ONLY, blockOf, visibleApprovals, waitingForMe, type BlockKey } from '../lib/approvalBlocks'
import { firstName } from '../lib/firstName'
import { useUrlParam } from '../lib/useUrlState'
import { useInTab } from '../components/ui/inTab'
import { motionOn } from '../lib/motionKit'
import { useBackState, useCameBack } from '../lib/backState'
import { blApprovalAt, useBlApprovalsOn } from '../lib/blApprovals'
import { useFeature } from '../lib/features'
import { approveBl } from '../lib/blApproval'
import { useAgentPortalOn } from '../lib/klAgentPortal'
import { AgentBookingAsk, MoveAsk } from '../components/agents/AgentAskParts'


/** F5 (K16): the RKS tabs show only the types RKS uses. Booking deletes and Quotation margins are gone. */
/** A19: the approval types fold into 3 tabs. Money: credit and debit notes, vendor bills, invoice identity. Documents: document release, edit closed booking, close booking.
    Changes: everything else (booking changes, hold, resume, reuse, master changes, new master entries, portal logins). */
const MONEY_TYPES: string[] = ['invoice_note', 'vendor_bill_variance', 'invoice_identity', 'mark_as_paid', 'credit_note', 'discount', 'invoice']
const DOC_TYPES: string[] = ['invoice_release', 'booking_reopen', 'booking_close', 'party_document']
const rksGroupOf = (t: string): 'money' | 'documents' | 'changes' => (MONEY_TYPES.includes(t) ? 'money' : DOC_TYPES.includes(t) ? 'documents' : 'changes')
/** Redesign 24: cards are grouped by what they are about: master data, money, booking status (everything else is Other). */
const BOOKING_STATUS_TYPES: string[] = ['booking_close', 'booking_reopen', 'booking_resume', 'booking_change', 'booking_hold', 'booking_reuse', 'booking_request', 'booking_delete', 'booking_field_edit', 'ff_field_edit', 'credit_hold']
const MASTER_TYPES: string[] = ['master_addition', 'master_change', 'identity_change', 'invoice_identity', 'portal_account']
const cardGroupOf = (t: string): 'master' | 'money' | 'booking' | 'other' => (MASTER_TYPES.includes(t) ? 'master' : MONEY_TYPES.includes(t) ? 'money' : BOOKING_STATUS_TYPES.includes(t) ? 'booking' : 'other')
const GROUP_LABEL: Record<string, string> = { all: 'All types', master: 'Master data', money: 'Money', booking: 'Booking status', other: 'Other' }
/** Types that always need a different Admin from the requester. Every other type an Admin may approve for themselves. */
const SECOND_ADMIN: string[] = ['agent_charges', 'soa_reopen', 'statement_reopen', 'soa_no_carry']
/** KP5: request kinds only Kinetic raises (NVOCC work). They keep Kinetic's rule that an Admin may approve their own; the server (0310) uses the same list from the access catalogue. */
/** P9 (SQL 1010): Kinetic portal requests. Admin, or a person with the Portal requests tick (kl.portal_requests.use); waivers and statement disputes are Admin only, payment proofs need amounts. */
const PORTAL_TYPES: string[] = ['portal_si', 'portal_vgm', 'portal_bl_approve', 'portal_bl_change', 'portal_waiver', 'portal_do_request', 'portal_payment_proof', 'portal_gate_event', 'portal_survey', 'portal_soa_dispute', 'portal_soa_confirm', 'portal_hbl_change']
const PORTAL_ADMIN_ONLY: string[] = ['portal_waiver', 'portal_soa_dispute']
const KINETIC_ONLY_TYPES: string[] = ['amendment_request', 'bl_draft_to_real', 'bl_edit', 'booking_field_edit', 'booking_request', 'credit_hold', 'credit_note', 'detention_waiver_early', 'dnd_waiver', 'document_request', 'ff_field_edit', 'invoice', 'repair_estimate', ...PORTAL_TYPES]

const TYPE_LABEL: Record<ApprovalEntityType, string> = {
  bl_edit: 'BL edit',
  invoice: 'Invoice',
  repair_estimate: 'Repair estimate',
  booking_request: 'Booking request',
  credit_note: 'Credit note',
  credit_hold: 'Credit hold',
  booking_delete: 'Booking delete (old)',
  booking_change: 'Booking change',
  master_addition: 'New master entry (in use; decline removes it and flags the bookings)',
  invoice_identity: 'Invoice identity change (address, LUT, bank, terms)',
  booking_close: 'Close a booking (all invoices paid, job closed ticked)',
  booking_reopen: 'Edit a closed booking (opens it for the asked time)',
  booking_resume: 'Booking resume',
  booking_hold: 'Booking hold',
  booking_reuse: 'Booking reuse',
  invoice_note: 'Credit or debit note',
  agent_charges: 'Agent agreed charges (second Admin)',
  soa_reopen: 'Reopen a Completed SOA (second Admin)',
  statement_reopen: 'Reopen a finalised agent statement (second Admin)',
  soa_no_carry: 'Do not carry forward an SOA balance (second Admin)',
  detention_waiver_early: 'Early release of a detention waiver',
  dnd_waiver: 'Detention waiver (days)',
  do_release: 'Release BL and DO before payment',
  bl_draft_to_real: 'BL for our signature',
  hazardous_cargo: 'Hazardous cargo',
  sanctions_check: 'Sanctions check (party or lane flagged)',
  oog_cargo: 'Out-of-gauge cargo',
  blacklist: 'Blacklist (Regional Head)',
  agent_gate: 'Agent gate',
  leave_request: 'Leave request',
  booking_field_edit: 'Booking field edit',
  ff_field_edit: 'FF field edit',
  party_document: 'Party document',
  booking_costing: 'Costing',
  mark_as_paid: 'Mark as paid',
  amendment_request: 'BL amendment',
  master_change: 'Master change',
  portal_account: 'Portal login',
  quotation_margin: 'Quotation margin',
  vendor_bill_variance: 'Vendor bill variance',
  discount: 'Discount',
  invoice_release: 'Invoice release',
  identity_change: 'Name, tax or bank change',
  portal_si: 'Portal: shipping instructions',
  portal_vgm: 'Portal: VGM',
  portal_bl_approve: 'Portal: customer approved the HBL draft',
  portal_bl_change: 'Portal: HBL change (customer)',
  portal_waiver: 'Portal: waiver request (Admin)',
  portal_do_request: 'Portal: DO request',
  portal_payment_proof: 'Portal: payment proof',
  portal_gate_event: 'Portal: gate move reported by the agent',
  portal_survey: 'Portal: survey reported by the agent',
  portal_soa_dispute: 'Portal: agent disputes a statement line (Admin)',
  portal_soa_confirm: 'Portal: agent confirmed the statement',
  portal_hbl_change: 'Portal: HBL change (agent)',
}

/** P11 K21: Kinetic names its request kinds the way the pack's approval list does. RKS keeps TYPE_LABEL as it is. */
const KL_LABEL: Partial<Record<ApprovalEntityType, string>> = {
  hazardous_cargo: 'Hazardous booking', do_release: 'BL release before payment', repair_estimate: 'M&R estimate', dnd_waiver: 'D&D waiver',
  portal_hbl_change: 'Agent HBL change', portal_waiver: 'Portal waiver request', portal_soa_dispute: 'Agent statement dispute',
  ff_field_edit: 'Freight job change',
}
const typeLabelFor = (a: Approval, kl: boolean): string => {
  if (!kl) return TYPE_LABEL[a.entityType]
  if (a.entityType === 'booking_request' && (a.payload as Record<string, unknown> | undefined)?.kl_portal) return 'Portal booking request'
  return KL_LABEL[a.entityType] ?? TYPE_LABEL[a.entityType]
}
const istDayOf = (iso?: string): string => (iso ? new Date(Date.parse(iso) + 5.5 * 3_600_000).toISOString().slice(0, 10) : '')
/** A master change carries the whole row before and after; only the fields that differ (or, for an add, the filled ones) are shown. */
const isMasterChange = (p: unknown): boolean => !!p && typeof p === 'object' && 'table' in (p as object) && 'op' in (p as object) && ('new' in (p as object) || 'old' in (p as object))
const HIDE = new Set(['id', 'tenant_id', 'created_at', 'updated_at', 'created_by', 'source_ref', 'is_test'])
/** Plain words for a raw key: "valid_from" reads "Valid from"; internal ids are never shown. */
const plain = (k: string): string => { const t = k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').trim().toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1) }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isInternalId = (k: string, v: unknown) => /(^|_)id$|Id$/.test(k) || (typeof v === 'string' && UUID.test(v))
function masterDiff(p: Record<string, unknown>): [string, unknown, unknown][] {
  const o = (p.old ?? null) as Record<string, unknown> | null
  const n = (p.new ?? null) as Record<string, unknown> | null
  const keys = [...new Set([...Object.keys(o ?? {}), ...Object.keys(n ?? {})])].filter((k) => !HIDE.has(k) && !isInternalId(k, n?.[k] ?? o?.[k]))
  if (p.op === 'INSERT') return keys.filter((k) => n?.[k] !== null && n?.[k] !== undefined && n?.[k] !== '').map((k) => [k, undefined, n?.[k]])
  if (p.op === 'DELETE') return [['removes', undefined, o?.name ?? o?.legal_name ?? o?.code ?? o?.id]]
  return keys.filter((k) => JSON.stringify(o?.[k]) !== JSON.stringify(n?.[k])).map((k) => [k, o?.[k], n?.[k]])
}

/** A payload key as a label: ff_shipment_id reads "Job", anything else is split into words. */
function fieldLabel(k: string): string {
  if (k === 'ff_shipment_id' || k === 'ffShipmentId' || k === 'shipment_id') return 'Job'
  const words = k.replace(/_id$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase()
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : k
}

/** One payload value as text. A payload can hold nested values (an amendment
    carries from/to pairs); printing one as a React child used to throw and
    blank the whole queue, so every value is turned into a string here. */
function showValue(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—'
  if (Array.isArray(v)) return v.map(showValue).join(', ')
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    if ('to' in o) return `${showValue(o.fromLabel ?? o.from)} → ${showValue(o.toLabel ?? o.to)}`
    // Full check #6: a nested id (a portal amendment's consigneeId, say) never prints as a raw id.
    return Object.entries(o)
      .filter(([k, x]) => !isInternalId(k, x))
      .map(([k, x]) => `${plain(k)}: ${showValue(x)}`)
      .join('; ')
  }
  // A bare id with no name to show reads as "another record", never the id itself.
  if (typeof v === 'string' && UUID.test(v)) return 'another record'
  return String(v)
}

/** Full check #6: an older request's summary can hold a raw record id (written before the summaries named the record). Show the record's reference, or plain words, in its place. */
// Bug 29: the record is named from the request where it can be (see approvalText.ts)
const cleanSummary = (a: Approval, ref: string | null): string => approvalSummary(a, ref)

export function ApprovalsPage() {
  const { approvals, decideApproval, bookings, ffShipments, fetchApprovals, fetchFfShipments } = useDataStore()
  // Full check #2: until the first fetch comes back the list is not known, so the page shows a loading row and not "Queue clear".
  const [loaded, setLoaded] = useState(false)
  useEffect(() => { void fetchApprovals().finally(() => setLoaded(true)) }, [fetchApprovals])
  useEffect(() => { void fetchFfShipments() }, [fetchFfShipments])
  const navigate = useNavigate()
  const currentUser = useCurrentUser()
  // An Admin, or an Approver an Admin has appointed in this company (spec v2).
  // The name stays `isAdmin` below because the row component and the store
  // action are written against it; what it now means is "may decide".
  const isAdmin = useIsApprover()
  const kind = useCompanyKind()
  const rk = rksLook(kind) // P0: Kinetic gets the RKS Approvals screen (K21: waiting, all, decided; staff see My requests)
  const ticks = useTicksOn()
  const access = useAccess()
  // A8 / KP5: wherever ticks are on (RKS and Kinetic) each approval type is decided by whoever holds that type's Use key.
  const mayDecide = (type: string) => PORTAL_TYPES.includes(type)
    ? isAdmin || (!PORTAL_ADMIN_ONLY.includes(type) && access.can('kl.portal_requests.use') && (type !== 'portal_payment_proof' || access.can('kl.amounts.view')))
    : (ticks ? access.can('appr.type.' + type + '.use') : isAdmin)
  const viewAs = useAuthStore((st) => st.viewAsRole)
  const realAdmin = (viewAs ?? currentUser?.role) === 'admin'
  // Ameya (19 Dec): the open tab stays in the address, so a reload keeps it (?sub= when shown inside a merged page's own ?tab=)
  const [tab, setTab] = useUrlParam(useInTab() ? 'sub' : 'tab', rk ? 'money' : 'all')
  // RKS (screen 24): Admin sees Waiting for you / All requests / Decided; everyone else sees My requests
  const approverView = isAdmin || access.any((k) => k.startsWith('appr.type.') && k.endsWith('.use'))
  const [rksView, setRksView] = useBackState<'waiting' | 'all' | 'decided' | 'mine'>('approvals.rksView', 'waiting')
  // P11 K21 (Kinetic): Admin sees Waiting / Decided today / All as a table with Decide; staff see My requests, Waiting / Decided.
  const kl = kind === 'kinetic'
  const [klView, setKlView] = useBackState<'waiting' | 'today' | 'all' | 'mine_wait' | 'mine_done'>('approvals.klView', 'waiting')
  const [openId, setOpenId] = useState<string | null>(null)
  const today = istDayOf(new Date().toISOString())
  const [cardGroup, setCardGroup] = useBackState<'all' | 'master' | 'money' | 'booking' | 'other'>('approvals.cardGroup', 'all')
  const [showDecided, setShowDecided] = useBackState('approvals.showDecided', false)
  // K8 (Kinetic): five blocks, type chips with counts, and filters. RKS keeps its own tabs below.
  const kinetic = !rk
  const [block, setBlock] = useBackState<BlockKey>('approvals.block', 'all')
  const [chip, setChip] = useBackState('approvals.chip', '')
  const [status, setStatus] = useBackState<'Pending' | 'Decided' | 'All'>('approvals.status', 'Pending')
  const [over3, setOver3] = useBackState('approvals-page.over3', () => new URLSearchParams(window.location.search).get('over3') === '1')
  const [raisedBy, setRaisedBy] = useBackState('approvals.raisedBy', '')
  const [q, setQ] = useBackState('approvals.q', '')
  const me = (currentUser?.name ?? '').trim().toLowerCase()
  const visible = useMemo(() => visibleApprovals(approvals), [approvals])
  const mine = useMemo(() => waitingForMe(approvals, { name: currentUser?.name ?? '', canDecide: isAdmin, realAdmin }), [approvals, currentUser?.name, isAdmin, realAdmin])
  // bug 49: open on the first tab that has something waiting (RKS), once
  const [tabPicked, setTabPicked] = useState(useCameBack()) // come back to: the tab that was open stays
  useEffect(() => {
    if (!rk || tabPicked || visible.length === 0) return
    const pend = visible.filter((a) => a.status === 'Pending')
    if (pend.length === 0) return
    setTabPicked(true)
    if (!pend.some((a) => rksGroupOf(a.entityType) === 'money')) { const g = (['documents', 'changes'] as const).find((k) => pend.some((a) => rksGroupOf(a.entityType) === k)); if (g) setTab(g) }
  }, [rk, tabPicked, visible])
  const inBlock = (a: Approval) => block === 'all' || blockOf(a.entityType) === block
  const blockCount = (b: BlockKey) => mine.filter((a) => b === 'all' || blockOf(a.entityType) === b).length
  const chips = useMemo(() => {
    const m = new Map<string, number>()
    for (const a of visible.filter(inBlock)) m.set(a.entityType, (m.get(a.entityType) ?? 0) + 0)
    for (const a of mine.filter(inBlock)) m.set(a.entityType, (m.get(a.entityType) ?? 0) + 1)
    return [...m.entries()].sort((x, y) => y[1] - x[1])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, mine, block])
  const raisers = useMemo(() => [...new Set(visible.map((a) => a.requestedBy))].sort(), [visible])
  const kList = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return visible.filter((a) => inBlock(a) && (!chip || a.entityType === chip)
      && (status === 'All' || (status === 'Pending' ? a.status === 'Pending' : a.status !== 'Pending'))
      && (!over3 || (a.status === 'Pending' && Date.now() - new Date(a.requestedAt).getTime() > 3 * 86_400_000))
      && (!raisedBy || a.requestedBy === raisedBy)
      && (!needle || `${a.summary} ${a.requestedBy} ${typeLabelFor(a, kl)}`.toLowerCase().includes(needle)))
      .sort((x, y) => (x.status === 'Pending' ? 0 : 1) - (y.status === 'Pending' ? 0 : 1) || y.requestedAt.localeCompare(x.requestedAt))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, block, chip, status, over3, raisedBy, q])
  const raisedByMe = kList.filter((a) => !!me && a.requestedBy.trim().toLowerCase() === me)
  const forOthers = kList.filter((a) => !raisedByMe.includes(a))
  const [decideError, setDecideError] = useState('')
  const blScreen = useBlApprovalsOn(), isBl = (a: Approval) => a.entityType === 'bl_draft_to_real' // a BL is decided on BL approvals, and counted there
  const agentPortal = useAgentPortalOn()
  const autoSign = useFeature('bl_auto_sign') && kl, [signing, setSigning] = useState('')
  // RKS motion 74: a request just approved slides out to the right, a rejected one to the left (250 ms), then the list drops it
  const [leaving, setLeaving] = useState<Record<string, 'Approved' | 'Rejected'>>({})

  const filtered = useMemo(() => {
    let list = approvals
    if (kl) {
      const isMine = (a: Approval) => !!me && a.requestedBy.trim().toLowerCase() === me
      const v = approverView ? klView : (klView === 'mine_done' ? 'mine_done' : 'mine_wait')
      list = list.filter((a) => {
        if (v === 'waiting') return a.status === 'Pending' && mayDecide(a.entityType) && !(blScreen && isBl(a))
        if (v === 'today') return a.status !== 'Pending' && istDayOf(a.decidedAt) === today
        if (v === 'mine_wait') return isMine(a) && a.status === 'Pending'
        if (v === 'mine_done') return isMine(a) && a.status !== 'Pending'
        return true
      })
      return [...list].sort((x, y) => (v === 'today' ? (y.decidedAt ?? '').localeCompare(x.decidedAt ?? '') : y.requestedAt.localeCompare(x.requestedAt)))
    }
    if (rk) {
      const mineName = me
      const view = approverView ? rksView : 'mine'
      list = list.filter((a) => {
        if (view === 'waiting') return a.status === 'Pending' && mayDecide(a.entityType)
        if (view === 'decided') return a.status !== 'Pending'
        if (view === 'mine') return !!mineName && a.requestedBy.trim().toLowerCase() === mineName
        return true
      })
      if (cardGroup !== 'all') list = list.filter((a) => cardGroupOf(a.entityType) === cardGroup)
      return list.sort((x, y) => (x.status === 'Pending' ? 0 : 1) - (y.status === 'Pending' ? 0 : 1) || y.requestedAt.localeCompare(x.requestedAt))
    }
    if (tab !== 'all') list = list.filter((a) => a.entityType === tab)
    if (!showDecided) list = list.filter((a) => a.status === 'Pending')
    return list
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [approvals, tab, showDecided, rk, rksView, cardGroup, approverView, me, kl, klView, today, blScreen])
  // credit_hold/ff_field_edit are FF-sourced (no bookingId) — fall back to
  // looking the shipment up by entityId so the row can still link out.
  const entityFor = (a: Approval) => {
    const booking = a.bookingId ? bookings.find((b) => b.id === a.bookingId) : undefined
    if (booking) return { ref: booking.bookingRef, path: `/nvocc/${booking.id}` }
    if (a.entityType === 'credit_hold' || a.entityType === 'ff_field_edit' || a.entityType === 'booking_reuse' || a.entityType === 'booking_change') {
      const shipment = ffShipments.find((f) => f.id === a.entityId)
      if (shipment) return { ref: shipment.ref, path: `/freight/${shipment.id}` }
    }
    return { ref: null, path: null }
  }

  const shownList = kinetic ? kList : filtered
  const approvalRows = shownList.map((a) => ({
    Type: typeLabelFor(a, kl),
    Booking: entityFor(a).ref ?? '',
    Summary: cleanSummary(a, entityFor(a).ref),
    'Requested By': a.requestedBy,
    'Requested At': a.requestedAt,
    Status: a.status,
  }))

  const rowFor = (a: Approval) => {
    const row = (
    <ApprovalRow
key={a.id}
      approval={a}
      entityRef={entityFor(a).ref}
      entityPath={entityFor(a).path}
      isAdmin={mayDecide(a.entityType)}
      realAdmin={realAdmin}
      typeLabel={typeLabelFor(a, kl)}
      currentUserName={currentUser?.name ?? ''}
      current={currentValuesFor(a, bookings, ffShipments)}
      onDecide={async (d, reason) => {
        setDecideError('')
        // a Kinetic BL: recorded first, so a refusal is said here, and then our signature goes on it (SQL 3720)
        const signs = a.entityType === 'bl_draft_to_real' && d === 'Approved' && autoSign
        if (signs && !(await approveBl(a.id, a.entityId, currentUser?.name ?? 'Admin', (t, bad) => (bad ? setDecideError(t) : setSigning(t))))) return
        if (hasServerDecision(a, d)) {
          const r = await runServerDecision(a, d, reason)
          if (r) {
            setDecideError(`Not recorded: ${r.error}`)
            return
          }
        }
        // the row leaves the "Waiting for you" list once decided, so it slides out first (RKS only, not under "Reduce motion")
        const slides = rk && !kl && approverView && rksView === 'waiting' && motionOn()
        if (slides) {
          setLeaving((m) => ({ ...m, [a.id]: d }))
          await new Promise((r) => window.setTimeout(r, 250))
        }
        decideApproval(a.id, d, { name: currentUser?.name ?? '', isAdmin: mayDecide(a.entityType), ownOk: (!ticks || KINETIC_ONLY_TYPES.includes(a.entityType)) && realAdmin && !SECOND_ADMIN.includes(a.entityType) }, reason)
        if (slides) window.setTimeout(() => setLeaving(({ [a.id]: _, ...rest }) => rest), 50)
        // Kinetic: the login itself is made on the customer's page, where the temporary password shows
        if (kl && d === 'Approved' && a.entityType === 'portal_account') {
          const id = (a.payload as Record<string, unknown> | undefined)?.loginRequestId
          const { data } = id ? await supabase.from('portal_login_requests').select('party_id, agent_id').eq('id', id).maybeSingle() : { data: null }
          const of = data as { party_id: string | null; agent_id?: string | null } | null
          if (of?.party_id) navigate(`/customers/${of.party_id}?tab=portal`)
          else if (of?.agent_id && agentPortal) navigate(`/agents/${of.agent_id}?tab=portal`)
        }
        // A reuse that was just approved: the booking now holds the new details, so go straight to its overview
        if (d === 'Approved' && a.entityType === 'booking_change') void fetchFfShipments()
        if (d === 'Approved' && a.entityType === 'booking_reuse' && a.entityId) {
          await fetchFfShipments()
          navigate(`/freight/${a.entityId}`)
        }
      }}
    />
    )
    if (!rk || kl) return row
    const out = leaving[a.id]
    return <div key={a.id} className={out === 'Approved' ? 'm-leave-r' : out === 'Rejected' ? 'm-leave-l' : undefined} aria-hidden={out ? true : undefined}>{row}</div>
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageHeader title={kl && !approverView ? 'My requests' : 'Approvals'} subtitle={kl
          ? (approverView ? 'Everything that needs an Admin yes, with the reason and who asked' : 'Requests you sent to Admin and what they decided')
          : <>Every request that needs a decision is here: what was asked, who asked, why, and how long it has waited.</>} />
        <div className="flex items-center gap-3">
          {!rk && <label className="flex items-center gap-2 text-xs text-text-2">
            <input
              type="checkbox"
              checked={showDecided}
              onChange={(e) => setShowDecided(e.target.checked)}
              className="h-4 w-4 accent-acc"
            />
            Show decided
          </label>}
          <CsvButton filename="approvals" rows={approvalRows} />
        </div>
      </div>

      {kinetic ? (
        <>
          <Tabs tabs={BLOCKS.map((b) => ({ key: b.key, label: b.label, badge: blockCount(b.key) }))} active={block} onChange={(k) => { setBlock(k as BlockKey); setChip('') }} />
          <div className="flex flex-wrap gap-1.5">
            {chips.map(([t, n]) => (
              <button key={t} onClick={() => setChip(chip === t ? '' : t)} className={`rounded-full border px-3 py-1 text-xs font-semibold ${chip === t ? 'border-accent bg-accent text-accent-ink' : 'border-border bg-surface text-text-2'}`}>
                {((kl ? KL_LABEL[t as ApprovalEntityType] : undefined) ?? TYPE_LABEL[t as ApprovalEntityType]).split(' (')[0]}{n > 0 ? ` · ${n}` : ''}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-text-2">
            <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="h-9 rounded-btn border border-border bg-surface px-2"><option value="Pending">Pending</option><option value="Decided">Decided</option><option value="All">Pending and decided</option></select>
            <label className="flex items-center gap-1.5"><input type="checkbox" className="h-4 w-4 accent-acc" checked={over3} onChange={(e) => setOver3(e.target.checked)} />Waiting over 3 days</label>
            <select value={raisedBy} onChange={(e) => setRaisedBy(e.target.value)} className="h-9 rounded-btn border border-border bg-surface px-2"><option value="">Raised by: anyone</option>{raisers.map((r) => <option key={r} value={r}>{r}</option>)}</select>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="h-9 w-56 rounded-btn border border-border bg-surface px-3" />
            <SavedFilters<Record<string, unknown>> screen="approvals" current={{ block, chip, status, over3, raisedBy, q }} onApply={(f) => {
              setBlock((f.block as BlockKey) ?? 'all'); setChip(String(f.chip ?? '')); setStatus((f.status as typeof status) ?? 'Pending')
              setOver3(!!f.over3); setRaisedBy(String(f.raisedBy ?? '')); setQ(String(f.q ?? ''))
            }} />
          </div>
        </>
      ) : kl ? (
        <Tabs
          tabs={approverView
            ? [
                { key: 'waiting', label: 'Waiting', badge: approvals.filter((a) => a.status === 'Pending' && mayDecide(a.entityType) && !(blScreen && isBl(a))).length },
                { key: 'today', label: 'Decided today', badge: approvals.filter((a) => a.status !== 'Pending' && istDayOf(a.decidedAt) === today).length },
                { key: 'all', label: 'All', badge: approvals.length },
              ]
            : [
                { key: 'mine_wait', label: 'Waiting', badge: approvals.filter((a) => a.status === 'Pending' && !!me && a.requestedBy.trim().toLowerCase() === me).length },
                { key: 'mine_done', label: 'Decided', badge: approvals.filter((a) => a.status !== 'Pending' && !!me && a.requestedBy.trim().toLowerCase() === me).length },
              ]}
          active={approverView ? (['waiting', 'today', 'all'].includes(klView) ? klView : 'waiting') : (klView === 'mine_done' ? 'mine_done' : 'mine_wait')}
          onChange={(k) => { setKlView(k as typeof klView); setOpenId(null) }}
        />
      ) : (
        <>
          <Tabs
            tabs={approverView
              ? [{ key: 'waiting', label: 'Waiting for you', badge: approvals.filter((a) => a.status === 'Pending' && mayDecide(a.entityType)).length }, { key: 'all', label: 'All requests' }, { key: 'decided', label: 'Decided' }]
              : [{ key: 'mine', label: 'My requests', badge: approvals.filter((a) => a.status === 'Pending' && !!me && a.requestedBy.trim().toLowerCase() === me).length }]}
            active={approverView ? rksView : 'mine'}
            onChange={(k) => setRksView(k as typeof rksView)}
          />
          <div className="flex flex-wrap gap-1.5" data-testid="approval-groups">
            {(['all', 'master', 'money', 'booking', 'other'] as const).map((g) => (
              <button key={g} onClick={() => setCardGroup(g)} className={`rounded-full border px-3 py-1 text-xs font-semibold ${cardGroup === g ? 'border-accent bg-accent text-accent-ink' : 'border-border bg-surface text-text-2'}`}>{GROUP_LABEL[g]}</button>
            ))}
          </div>
          <RulesPanel />
        </>
      )}

      {decideError && <p className="rounded-btn bg-chip-hold-bg px-3 py-2 text-sm text-danger">{decideError}</p>}
      <p role="status" className="empty:hidden rounded-btn border border-border bg-surface px-3 py-2 text-sm text-text">{signing}</p>

      {blScreen && approverView && klView === 'waiting' && approvals.some((a) => isBl(a) && a.status === 'Pending') && (
        <Card className="px-4 py-2" data-testid="approvals-bls">
          <p className="py-2 text-fs-body font-semibold text-text">BLs are decided on <Link className="text-link underline" to="/bl-approvals">BL approvals</Link></p>
          <ul className="divide-y divide-border">{approvals.filter((a) => isBl(a) && a.status === 'Pending').map((a) => <li key={a.id}><Link to={blApprovalAt(a.id)} className="flex min-h-11 flex-wrap items-center gap-x-3 py-2 text-fs-body text-text hover:underline"><span className="min-w-0 flex-1">{cleanSummary(a, entityFor(a).ref)}</span><span className="text-text-muted">{a.requestedBy}</span></Link></li>)}</ul>
        </Card>
      )}
      {kl ? (
        <KlTable list={filtered} loaded={loaded} staff={!approverView} openId={openId} onOpen={setOpenId}
          label={(a) => typeLabelFor(a, true)} what={(a) => cleanSummary(a, entityFor(a).ref)} path={(a) => (blScreen && isBl(a) ? blApprovalAt(a.id) : entityFor(a).path)}
          renderRow={rowFor} canDecide={(a) => mayDecide(a.entityType)} goTo={(a) => (blScreen && isBl(a) ? blApprovalAt(a.id) : null)} />
      ) : <div className="space-y-3">
        {kinetic && raisedByMe.length > 0 && <h2 className="pt-1 text-sm font-semibold text-text">Requests you raised</h2>}
        {(kinetic ? [...raisedByMe, ...forOthers] : filtered).map((a, idx) => (
          <Fragment key={a.id}>
            {kinetic && raisedByMe.length > 0 && idx === raisedByMe.length && <h2 className="pt-3 text-sm font-semibold text-text">Everything else</h2>}
          {rowFor(a)}
          </Fragment>
        ))}
        {shownList.length === 0 && !loaded && <Card><Loading what="requests" /></Card>}
        {shownList.length === 0 && loaded && (
          <Card><EmptyState title="Queue clear" hint="Nothing is waiting here. New requests appear as soon as someone asks." /></Card>
        )}
      </div>}
      {kl && (approverView
        ? <p className="rounded-card bg-accent-tint px-4 py-3 text-fs-body text-accent">Each decision needs a reason when it overrides a rule (release before payment, waiver). The approval is stored with the booking, the box or the master record, and shows in its Activity.</p>
        : <p className="rounded-card bg-surface-head px-4 py-3 text-fs-body text-text-2">Staff can ask, not decide. Amounts in a request show only what the person asking is allowed to see.</p>)}
    </div>
  )
}

/** P11 K21 (Kinetic): the approvals as one table. Admin opens a row with Decide (the full request card opens under it);
    staff see each request they sent with the decision. No amount is added here; the request summaries carry none. */
function KlTable({ list, loaded, staff, openId, onOpen, label, what, path, renderRow, canDecide, goTo }: {
  list: Approval[]; loaded: boolean; staff: boolean; openId: string | null; onOpen: (id: string | null) => void
  label: (a: Approval) => string; what: (a: Approval) => string; path: (a: Approval) => string | null
  renderRow: (a: Approval) => ReactNode; canDecide: (a: Approval) => boolean; /** it is decided on its own screen */ goTo: (a: Approval) => string | null
}) {
  const when = (iso: string) => fmtDateTime(iso)
  const decision = (a: Approval) => a.status === 'Pending'
    ? <span className="inline-flex items-center gap-1 rounded-btn bg-chip-customs-bg px-2 py-0.5 text-fs-caption font-semibold text-chip-customs-fg">Waiting for Admin</span>
    : a.status === 'Approved'
      ? <span className="inline-flex items-center gap-1 rounded-btn bg-chip-delivered-bg px-2 py-0.5 text-fs-caption font-semibold text-chip-delivered-fg">Approved{a.decidedBy ? ` by ${firstName(a.decidedBy)}` : ''}</span>
      : <span className="inline-flex items-center gap-1 rounded-btn bg-chip-hold-bg px-2 py-0.5 text-fs-caption font-semibold text-chip-hold-fg">Declined{a.rejectReason ? ` · ${a.rejectReason}` : ''}</span>
  if (list.length === 0) return loaded
    ? <Card><EmptyState title={staff ? 'No requests here' : 'Queue clear'} hint={staff ? 'Requests you send to an Admin show here with the decision.' : 'Nothing is waiting here. New requests appear as soon as someone asks.'} /></Card>
    : <Card><Loading what="requests" /></Card>
  return (
    <Card className="overflow-x-auto" data-testid="kl-approvals">
      <table className="w-full text-fs-body">
        <thead className="bg-surface-head text-fs-caption uppercase tracking-wide text-text-muted">
          <tr>
            <th className="px-4 py-2.5 text-left">Type</th><th className="px-4 py-2.5 text-left">What</th>
            {!staff && <th className="px-4 py-2.5 text-left">Asked by</th>}
            <th className="px-4 py-2.5 text-left">{staff ? 'Sent' : 'When'}</th>
            <th className="px-4 py-2.5 text-left">{staff ? 'Decision' : ''}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {list.map((a) => {
            const p = path(a)
            return (
              <Fragment key={a.id}>
                <tr className={openId === a.id ? 'bg-accent-tint' : ''}>
                  <td className="px-4 py-3 font-semibold text-text">{label(a)}</td>
                  <td className="px-4 py-3 text-text">{p ? <Link to={p} className="hover:underline">{what(a)}</Link> : what(a)}</td>
                  {!staff && <td className="px-4 py-3 text-text">{a.requestedBy}</td>}
                  <td className="whitespace-nowrap px-4 py-3 font-mono text-text-2">{when(a.requestedAt)}</td>
                  <td className="px-4 py-3 text-right">
                    {staff ? <div className="text-left">{decision(a)}</div>
                      : a.status === 'Pending' && goTo(a) ? <Link className="font-semibold text-link underline" to={goTo(a)!}>Open</Link>
                      : a.status === 'Pending' && canDecide(a)
                        ? <Button size="sm" variant="secondary" onClick={() => onOpen(openId === a.id ? null : a.id)}>{openId === a.id ? 'Close' : 'Decide'}</Button>
                        : a.status === 'Pending' ? <span className="text-fs-caption text-text-muted">Another Admin decides</span>
                        : <div className="text-left">{decision(a)}</div>}
                  </td>
                </tr>
                {openId === a.id && <tr><td colSpan={staff ? 4 : 5} className="bg-bg px-3 py-3">{renderRow(a)}</td></tr>}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </Card>
  )
}

function ApprovalRow({
  approval: a,
  entityRef,
  entityPath,
  isAdmin,
  realAdmin,
  currentUserName,
  current,
  onDecide,
  typeLabel,
}: {
  approval: Approval
  entityRef: string | null
  entityPath: string | null
  isAdmin: boolean
  /** The signed-in person is an Admin (not only an appointed Approver). */
  realAdmin: boolean
  currentUserName: string
  /** What the record holds today, keyed like the proposed values. */
  current: Record<string, unknown>
  onDecide: (d: 'Approved' | 'Rejected', reason?: string) => void | Promise<void>
  /** The chip text; Kinetic names its own request types (P11 K21). */
  typeLabel?: string
}) {
  // a shipment id in a payload reads as its job number, never the raw id
  const jobs = useDataStore((st) => st.ffShipments)
  const shown = (v: unknown): string => (typeof v === 'string' && UUID.test(v) ? (jobs.find((j) => j.dbId === v)?.ref ?? entityRef ?? 'Another record') : showValue(v))
  const [rejecting, setRejecting] = useState(false), signs = useFeature('bl_auto_sign')
  const [approving, setApproving] = useState(false)
  // the agent portal (SQL 3841, 3844): the files of a gate move, and the customer of a booking an agent asked for
  const agentPortal = useAgentPortalOn(), pl = (a.payload ?? {}) as Record<string, unknown>
  const agentMove = agentPortal && a.entityType === 'portal_gate_event' && 'send_id' in pl
  const agentAsk = agentPortal && a.entityType === 'booking_request' && pl.portal_kind === 'agent' && typeof pl.bookingRequestId === 'string' ? pl.bookingRequestId : null
  const [customerSet, setCustomerSet] = useState(false), needsCustomer = !!agentAsk && !customerSet
  const [reason, setReason] = useState('')
  const [merging, setMerging] = useState(false)
  const [mergeErr, setMergeErr] = useState('')
  const [editing, setEditing] = useState(false)
  const [editName, setEditName] = useState('')
  const [editCode, setEditCode] = useState('')
  // A new master entry can be merged into an existing one: every booking that used it moves to the chosen entry, no retyping.
  const mergeKey = a.entityType === 'master_addition'
    ? ({ lines: 'line', vessels: 'vessel', sea_ports: 'sea_port', air_ports: 'air_port', package_types: 'package_type', container_types: 'container_type' } as Record<string, MasterKey>)[String((a.payload as Record<string, unknown> | undefined)?.table ?? '')]
    : undefined
  const age = ageing(a)
  const rksRow = useTicksOn() && !KINETIC_ONLY_TYPES.includes(a.entityType) // KP5: nobody decides their own request, except the Kinetic-only (NVOCC) kinds
  /* Siddharth's rule: "No approval by yourself, only by admin." Two separate
     gates, and the second one binds an Admin as much as anyone else -- an
     Admin approving their own request is exactly the hole the spec's H4
     named, so it needs a second pair of eyes rather than a trusted role. */
  const ownRequest =
    !!currentUserName &&
    a.requestedBy.trim().toLowerCase() === currentUserName.trim().toLowerCase() &&
    !(realAdmin && !SECOND_ADMIN.includes(a.entityType) && !rksRow) // A8: at RKS nobody decides their own request, an Admin included. F5: an Admin may approve their own request, except the second-Admin types
  const recordOnly = useFfKind() !== 'rks' && RECORD_ONLY.includes(a.entityType) // 1014: Kinetic's KLF costing is decided as on RKS
  const locked = !isAdmin || ownRequest || recordOnly
  const lockReason = recordOnly
    ? 'Record only: costing is entered by an Admin'
    : ownRequest
    ? 'You raised this — somebody else has to decide it'
    : 'Only an Admin or an Approver can decide this'

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-badge bg-surface-head px-2.5 py-0.5 text-[11px] font-semibold text-text">
              {typeLabel ?? TYPE_LABEL[a.entityType]}
            </span>
            {ownRequest && (
              <span className="flex items-center gap-1 rounded-badge bg-chip-customs-bg px-2 py-0.5 text-[10px] font-semibold text-warning">
                <Lock size={10} /> Your request
              </span>
            )}
            {entityRef && entityPath && (
              <Link
                to={entityPath}
                className="font-mono text-xs font-medium text-link hover:underline"
              >
                {entityRef}
              </Link>
            )}
            <Badge
              tone={toneOf(APPROVAL_TONE, a.status)}
              label={a.status}
            />
          </div>
          <p className="mt-1.5 text-[13px] text-text">Requested: {cleanSummary(a, entityRef)}</p>
          <p className="mt-0.5 text-xs text-muted">
            Requested by {a.requestedBy} · {new Date(a.requestedAt).toLocaleString()}
            {age && (
              <span className={`ml-2 font-semibold ${age.late ? 'text-danger' : age.amber ? 'text-warning' : 'text-muted'}`}>
                · waiting {age.days} day{age.days === 1 ? '' : 's'}{age.late ? ' (overdue)' : ''}
              </span>
            )}
          </p>
          {a.status === 'Rejected' && a.rejectReason && (
            <p className="mt-1 text-xs text-accent-coral">Rejected: {a.rejectReason}</p>
          )}
          {a.fieldChange && (
            <div className="mt-2 rounded-btn border border-border bg-surface-head/50 p-2.5">
              <p className="mb-1 text-[11px] font-semibold text-muted">What would change</p>
              <p className="text-xs text-text-2">
                <span className="font-medium text-text">{fieldLabel(a.fieldChange.field)}:</span>{' '}
                <span className="text-muted line-through">{shown(current[a.fieldChange.field])}</span> → {shown(a.fieldChange.value)}
              </p>
            </div>
          )}
          {a.payload && isMasterChange(a.payload) && (
            <div className="mt-2 rounded-btn border border-border bg-surface-head/50 p-2.5">
              <p className="mb-1 text-[11px] font-semibold text-muted">{({ INSERT: 'Add to', UPDATE: 'Change in', DELETE: 'Remove from' } as Record<string, string>)[String((a.payload as Record<string, unknown>).op)] ?? 'Change in'} {String((a.payload as Record<string, unknown>).table).replace(/_/g, ' ')}</p>
              {masterDiff(a.payload as Record<string, unknown>).map(([k, o, n]) => (
                <p key={k} className="text-xs text-text-2"><span className="font-medium text-text">{plain(k)}:</span>{' '}{o !== undefined && <span className="text-muted line-through">{showValue(o)} </span>}{o !== undefined ? '→ ' : ''}{showValue(n)}</p>
              ))}
            </div>
          )}
          {a.entityType === 'booking_change' && a.payload && (() => {
            const pl = a.payload as { old?: Record<string, unknown>; new?: Record<string, unknown>; reason?: string }
            const LABEL: Record<string, string> = { booking_type: 'Import or Export', incoterm: 'Incoterm', customer_name: 'Booking party', port_of_loading: 'Port of loading', destination: 'Port of destination', line_name: 'Shipping line' }
            return (
              <div className="mt-2 rounded-btn border border-border bg-surface-head/50 p-2.5">
                <div className="grid grid-cols-3 gap-x-3 text-xs text-text-2">
                  <span className="font-semibold text-text">Field</span><span className="font-semibold text-text">Was</span><span className="font-semibold text-text">Now</span>
                  {Object.keys(LABEL).filter((k) => pl.new && k in pl.new).map((k) => (
                    <Fragment key={k}><span>{LABEL[k]}</span><span className="text-muted">{showValue(pl.old?.[k])}</span><span className="font-medium text-text">{showValue(pl.new?.[k])}</span></Fragment>
                  ))}
                </div>
                {pl.reason && <p className="mt-1 text-xs text-text-2">Reason: {pl.reason}</p>}
              </div>
            )
          })()}
          {a.entityType === 'booking_reuse' && a.payload && (() => {
            const pl = a.payload as { old?: Record<string, unknown>; new?: Record<string, unknown>; reason?: string }
            const LABEL: Record<string, string> = { customer_name: 'Customer', booking_type: 'Import or Export', mode: 'Mode', origin: 'Port of Receipt', port_of_loading: 'Port of Loading', destination: 'Port of Destination', fpod: 'Final Destination', commodity: 'Commodity', line_name: 'Shipping line', agent_name: 'Agent', vessel_name: 'Vessel', voyage_no: 'Voyage' }
            return (
              <div className="mt-2 rounded-btn border border-border bg-surface-head/50 p-2.5">
                <p className="mb-1 text-[11px] font-semibold text-muted">This booking is reused for another shipment. The number stays the same. All old fields, containers, rates, steps and ticks are cleared and the old values are kept in the history; old documents and mails stay under Previous use.</p>
                <div className="grid grid-cols-3 gap-x-3 text-xs text-text-2">
                  <span className="font-semibold text-text">Field</span><span className="font-semibold text-text">Was</span><span className="font-semibold text-text">Now</span>
                  {Object.keys(LABEL).filter((k) => pl.new && k in pl.new).map((k) => (
                    <Fragment key={k}><span>{LABEL[k]}</span><span className="text-muted">{showValue(pl.old?.[k])}</span><span className="font-medium text-text">{showValue(pl.new?.[k])}</span></Fragment>
                  ))}
                </div>
                {pl.reason && <p className="mt-1 text-xs text-text-2">Reason: {pl.reason}</p>}
              </div>
            )
          })()}
          {a.entityType === 'bl_draft_to_real' && a.bookingId && <p className="mt-2 text-[13px]"><Link className="font-semibold text-link underline" to={`/nvocc/${encodeURIComponent(a.bookingId)}/bl/${a.entityId}`}>Open the BL</Link>{signs && a.status === 'Pending' && <span className="text-text-2"> · Approving a House BL puts our signature on it.</span>}</p>}
          {a.entityType === 'amendment_request' && a.bookingId && typeof pl.blId === 'string' && 'to_correct' in pl && <p className="mt-2 text-[13px]"><Link className="font-semibold text-link underline" to={`/nvocc/${encodeURIComponent(a.bookingId)}/bl/${pl.blId}`}>Open the BL</Link>{a.status === 'Pending' && <span className="text-text-2"> · Approving opens the BL again under the same number, with the USD 250 charge.</span>}</p>}
          {agentMove && <MoveAsk payload={pl} />}
          {agentAsk && <AgentBookingAsk requestId={agentAsk} agent={String(pl.agent ?? '')} canPick={a.status === 'Pending' && realAdmin} onReady={setCustomerSet} />}
          {a.payload && !agentAsk && !agentMove && a.entityType !== 'bl_draft_to_real' && a.entityType !== 'booking_reuse' && a.entityType !== 'booking_change' && !isMasterChange(a.payload) && (
            <div className="mt-2 rounded-btn border border-border bg-surface-head/50 p-2.5">
              <p className="mb-1 text-[11px] font-semibold text-muted">What would change</p>
              {Object.entries(a.payload as Record<string, unknown>)
                .filter(([k, v]) => !isInternalId(k, v) && k !== 'op' && k !== 'row' && k !== 'amendmentId' && k !== 'blId' && k !== 'bookingAmendmentId' && k !== 'loginRequestId' && k !== 'quotationId' && k !== 'vendorBillId' && k !== 'identityChangeId' && k !== 'creditHoldId' && k !== 'creditHoldTable' && k !== 'discountFfId' && k !== 'invoiceDiscountId' && k !== 'invoiceReleaseId')
                .map(([k, v]) => (
                <p key={k} className="text-xs text-text-2">
                  <span className="font-medium text-text">{plain(k)}:</span>{' '}
                  {k in current && (
                    <span className="text-muted line-through">{shown(current[k])} </span>
                  )}
                  {k in current ? '→ ' : ''}{shown(v)}
                </p>
              ))}
            </div>
          )}
          {a.chargePayload && a.chargePayload.length > 0 && (
            <div className="mt-2 rounded-btn border border-border bg-surface-head/50 p-2.5">
              <p className="mb-1 font-mono text-[10px] uppercase tracking-wide text-muted">Charge lines</p>
              {a.chargePayload.map((c, i) => (
                <p key={i} className="text-xs text-text-2">
                  <span className="font-medium text-text">{c.chargeName}:</span> {c.currency} {c.amount.toLocaleString()}
                </p>
              ))}
            </div>
          )}
        </div>
        {a.status === 'Pending' && (
          locked ? (
            <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted">
              <Lock size={13} /> {lockReason}
            </span>
          ) : (
            <div className="flex shrink-0 gap-2">
              <Button size="sm" className={needsCustomer ? 'opacity-50' : undefined} disabled={needsCustomer} why={needsCustomer ? 'Choose the customer first' : undefined} onClick={() => (needsApproveReason(a) ? setApproving(true) : onDecide('Approved'))}>
                <Check size={14} /> Approve
              </Button>
              {mergeKey && <Button size="sm" variant="secondary" onClick={() => { setEditing(true); setMergeErr(''); setEditName(String((a.payload as Record<string, unknown> | undefined)?.name ?? '')); setEditCode('') }}>Edit then approve</Button>}
              {mergeKey && <Button size="sm" variant="secondary" onClick={() => { setMerging(true); setMergeErr('') }}>Merge into existing</Button>}
              <Button size="sm" variant="secondary" onClick={() => setRejecting(true)} className="text-accent-coral">
                <X size={14} /> Reject
              </Button>
            </div>
          )
        )}
      </div>
      {editing && mergeKey && a.status === 'Pending' && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <input value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="Corrected name" className="min-w-[14rem] flex-1 rounded-input border border-border bg-surface px-3 py-2 text-xs text-text focus:border-primary focus:outline-none" />
          {mergeKey === 'package_type' && <input value={editCode} onChange={(e) => setEditCode(e.target.value)} placeholder="Code (leave blank to keep)" className="w-44 rounded-input border border-border bg-surface px-3 py-2 text-xs text-text focus:border-primary focus:outline-none" />}
          <Button size="sm" disabled={!editName.trim()} className="disabled:opacity-50" onClick={() => {
            void Promise.resolve(supabase.rpc('edit_approve_master_addition', { p_approval: a.id, p_name: editName, p_code: editCode || null })).then(({ error }) => {
              if (error) { setMergeErr(error.message); return }
              setEditing(false)
              void useDataStore.getState().fetchApprovals()
            })
          }}>Save and approve</Button>
          <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
          {mergeErr && <p className="w-full text-xs text-danger">{mergeErr}</p>}
        </div>
      )}
      {merging && mergeKey && a.status === 'Pending' && (
        <div className="mt-3 space-y-2 border-t border-border pt-3">
          <p className="text-xs text-muted">Pick the existing entry this one really is. Every booking that used the new entry moves to it; the new entry is removed.</p>
          <div className="max-w-sm">
            <MasterPicker master={mergeKey} value="" placeholder="Search the existing entry…" onPick={(p) => {
              if (!p.id) return
              void Promise.resolve(supabase.rpc('merge_master_addition', { p_approval: a.id, p_into: p.id, p_reason: null })).then(({ error }) => {
                if (error) { setMergeErr(error.message); return }
                setMerging(false)
                void useDataStore.getState().fetchApprovals()
              })
            }} />
          </div>
          {mergeErr && <p className="text-xs text-danger">{mergeErr}</p>}
          <Button size="sm" variant="ghost" onClick={() => setMerging(false)}>Cancel</Button>
        </div>
      )}
      {approving && a.status === 'Pending' && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason for releasing (required, kept on the record)"
            className="min-w-[16rem] flex-1 rounded-input border border-border bg-surface px-3 py-2 text-xs text-text focus:border-primary focus:outline-none"
          />
          <Button size="sm" disabled={!reason.trim()} className="disabled:opacity-50" onClick={() => onDecide('Approved', reason)}>
            Confirm release
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setApproving(false)}>Cancel</Button>
        </div>
      )}
      {rejecting && a.status === 'Pending' && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason for rejecting (required, shown to the requester)"
            className="min-w-[16rem] flex-1 rounded-input border border-border bg-surface px-3 py-2 text-xs text-text focus:border-primary focus:outline-none"
          />
          <Button size="sm" disabled={!reason.trim()} className="disabled:opacity-50" onClick={() => onDecide('Rejected', reason)}>
            Confirm rejection
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setRejecting(false)}>Cancel</Button>
        </div>
      )}
    </Card>
  )
}

/** Days a pending request has waited; late after 3 days. */
function ageing(a: Approval): { days: number; late: boolean; amber: boolean } | null {
  if (a.status !== 'Pending') return null
  const days = Math.floor((Date.now() - new Date(a.requestedAt).getTime()) / 86_400_000)
  return { days, late: days >= 3, amber: days >= 1 && days < 3 }  // amber after 1 day, red after 3
}

/** What the record holds now, for the fields an approval proposes to change. */
function currentValuesFor(
  a: Approval,
  bookings: { id: string }[],
  ffShipments: { id: string }[],
): Record<string, unknown> {
  if (a.entityType === 'booking_field_edit' && a.bookingId) {
    return (bookings.find((b) => b.id === a.bookingId) ?? {}) as Record<string, unknown>
  }
  if (a.entityType === 'ff_field_edit') {
    return (ffShipments.find((f) => f.id === a.entityId) ?? {}) as Record<string, unknown>
  }
  return {}
}

/** D3: the matrix of what needs approval, read from the server (approval_matrix), with the rules that hold for every one. */
function RulesPanel() {
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<{ entity_type: string; label: string; second_admin: boolean }[]>([])
  useEffect(() => {
    if (!open || rows.length) return
    void Promise.resolve(supabase.rpc('approval_matrix')).then(({ data }) => setRows((data as typeof rows) ?? []), () => undefined)
  }, [open, rows.length])
  return (
    <div>
      <button type="button" className="text-xs font-medium text-link hover:underline" onClick={() => setOpen((v) => !v)}>{open ? 'Hide the approval rules' : 'What needs approval, and the rules'}</button>
      {open && (
        <Card className="mt-2 p-4">
          <ul className="grid gap-x-6 gap-y-1 text-xs text-text-2 sm:grid-cols-2">
            {rows.map((r) => (
              <li key={r.entity_type}>{r.label}{r.second_admin && <span className="ml-1 font-semibold text-warning">(second Admin)</span>}</li>
            ))}
          </ul>
          <ul className="mt-3 list-disc space-y-0.5 pl-5 text-xs text-muted">
            <li>Nobody approves their own request.</li>
            <li>A request turns amber after 1 day and red after 3.</li>
            <li>A rejection needs a reason, and the requester sees it.</li>
            <li>A second-Admin approval needs two Admins; with only one Admin it is recorded as a single approval.</li>
            <li>Every decision is in the audit trail, which no one can change.</li>
          </ul>
        </Card>
      )}
    </div>
  )
}
