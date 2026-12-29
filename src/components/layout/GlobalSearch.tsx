import { approvalStates, askedOf } from '../../lib/invoiceApprovalStates'
import { proformaState } from '../../lib/proformaState'
import { istDay } from '../../lib/dates'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useAccess } from '../../lib/access'
import { loadRequestDates, sortNewestFirst } from '../../lib/bookingOrder'
import { useNavigate } from 'react-router-dom'
import { ChevronDown, Search, X } from 'lucide-react'
import { SearchBrief } from './SearchBrief'
import { useDataStore } from '../../store/useDataStore'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { useRksLook, useCompanyKind } from '../../lib/company'
import { useModuleOpen } from './routeAccess'
import { useFeature } from '../../lib/features'
import { useSimpleView } from '../../lib/simpleView'
import { matchActions, newBookingFor, newInvoiceOn, parseAsk } from '../../lib/searchActions'
import { useMyViews, viewLink } from '../../lib/myViews'
import { useSearchActions } from './useSearchActions'
import { shortDay } from '../../lib/bookingGlance'

/**
 * The top-bar search, which until now was an input with nothing behind it.
 *
 * It looks across the records people actually hunt for by reference — a
 * booking, the container on it, the BL, an invoice, a party — and opens the
 * record on select. Bookings, containers and invoices are already in the
 * store, so they match as you type; parties are 230-odd rows in Postgres and
 * are queried, debounced.
 */

type Hit = {
  id: string
  state?: unknown; group: 'My Views' | 'Actions' | 'Matching bookings' | 'Closest bookings' | 'Bookings' | 'Containers' | 'Bills of Lading' | 'Invoices' | 'Parties' | 'Agents'
  title: string
  subtitle: string
  to: string
  /** a booking found by search_bookings (SQL 4003): where it stands, and its brief */
  booking?: { kind: 'ff' | 'nv'; status: string | null; facts: string }
}

const MAX_PER_GROUP = 5

/** Which shipper matched, for a booking found by its shipper's name; blank when the customer's own name matched too (an export's shipper is its customer). */
function shipperNote(r: { shipper?: string | null; customer_name?: string | null; consignee?: string | null; vessel_name?: string | null; voyage_no?: string | null; customer_reference?: string | null }, needle: string): string {
  const has = (v?: string | null) => String(v ?? '').toUpperCase().includes(needle)
  if (has(r.customer_name)) return ''
  // F166: the same for the fields searched since: which one matched is said, or the result looks wrong
  return has(r.shipper) ? `Shipper ${r.shipper}` : has(r.consignee) ? `Consignee ${r.consignee}` : has(r.customer_reference) ? `Customer reference ${r.customer_reference}` : has(r.vessel_name) || has(r.voyage_no) ? `Vessel ${[r.vessel_name, r.voyage_no].filter(Boolean).join(' ')}` : ''
}

export function GlobalSearch({ wide = false }: { /** the big box of the Everything page; Ctrl K keeps opening the one in the top bar */ wide?: boolean } = {}) {
  // 11 Dec (C3): "See all N results" lifts the 5-per-group cut to 50
  const [seeAll, setSeeAll] = useState(false)
  const cap = seeAll ? 50 : MAX_PER_GROUP
  const navigate = useNavigate()
  const { bookings } = useDataStore()
  const rks = useRksLook()
  const simple = useSimpleView() // the MD has no Parties pages, so parties are not listed
  // Kinetic looks like RKS here, but it also has NVOCC bookings, BLs and its own box fleet to search (sweep 18 Dec).
  const isKl = useCompanyKind() === 'kinetic'
  // Siddharth, 20 Dec: no "Ctrl K" label in the RKS search box; 22 Dec: none in Kinetic either (the shortcut itself still works)
  const showKbd = false
  // invoices are read by Admin, Finance and Management only (the database refuses the rest; the search just does not ask)
  const access = useAccess()
  const more = useFeature('search_more') // E7: NVOCC bookings by shipper, consignee, vessel, voyage, reference, CRO, DO and House BL, and agents
  const moduleOpen = useModuleOpen()
  const seesAgents = more && moduleOpen('rks_agents') // only to a person whose menu opens an agent's page; the row rules decide again
  const canSeeInvoices = access.can('acc.invoices.view')
  const mayBill = canSeeInvoices || access.can('kb.invoicing.use') || access.can('kb.invoicing.view') // the Invoicing tab is his: the invoice itself opens
  const [typed, setQ] = useState('')
  // "new booking for X": the records are searched for X, and what was found is offered as the action
  const ask = useMemo(() => parseAsk(typed), [typed])
  const q = ask?.rest ?? typed
  const can = useSearchActions()
  const [open, setOpen] = useState(false)
  const [parties, setParties] = useState<Hit[]>([])
  /**
   * BLs, invoices and containers are read from Postgres, not from the store.
   *
   * They used to come from the store, and all three missed:
   *  - a BL was matched on `currentFields.blNumber`, but the real number is
   *    the `bl_number` COLUMN -- current_fields holds the editable BL fields,
   *    and the number was never in it, so no BL was ever findable;
   *  - `invoices` in the store is still the seeded list, while real invoices
   *    live in Postgres, so searching a real invoice number found nothing;
   *  - `containers` starts empty and is filled only by the containers master
   *    page, so a container was findable only after visiting that screen.
   *
   * The search box offers "booking, BL, container, invoice". Three of those
   * four were decorative.
   */
  const [dbHits, setDbHits] = useState<Hit[]>([])
  // Screen 31: while the database lookups run, say so instead of "Nothing matches"
  const [pending, setPending] = useState(0)
  const [cursor, setCursor] = useState(0)
  // A21: two or more words are read as filters (customer, shipper, port, vessel, agent, line, commodity, ETD month) and shown as chips that can be removed.
  // 27 Dec (SQL 4003): one word is enough, any field counts, each booking says where it stands.
  type Row = { kind: 'ff' | 'nv'; id: string; ref: string; type: string; customer: string | null; pol: string | null; pod: string | null; line: string | null; vessel: string | null; etd: string | null; eta: string | null; status: string | null; boxes: string | null; how: { label: string; value: string }[] | null }
  type Smart = { words: { typed: string; word: string; label: string | null }[]; total: number; near: boolean; rows: Row[] }
  const [smart, setSmart] = useState<Smart | null>(null)
  const [reading, setReading] = useState(false)
  const [brief, setBrief] = useState<string | null | undefined>(undefined) // undefined: the first booking's is open
  const [skip, setSkip] = useState<string[]>([])
  const boxRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  // Ctrl K (or ⌘K) jumps to the search box from anywhere
  useEffect(() => {
    if (wide) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); inputRef.current?.focus(); inputRef.current?.select() }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [wide])

  const needle = q.trim().toUpperCase()
  useEffect(() => setSkip([]), [q])
  useEffect(() => setBrief(undefined), [q])
  useEffect(() => {
    if (!rks || q.trim().length < 2) { setSmart(null); setReading(false); return }
    let live = true
    setReading(true)
    const t = setTimeout(() => { void (async () => {
      const { data } = await supabase.rpc('search_bookings', { p_q: q, p_skip: skip, p_limit: cap })
      if (live) { setSmart((data as Smart) ?? null); setReading(false) }
    })().catch(() => { if (live) setReading(false) }) }, 200)
    return () => { live = false; clearTimeout(t) }
  }, [q, skip, rks, cap])

  // Parties live in Postgres, not the store, so they are searched there.
  useEffect(() => {
    if (needle.length < 2 || simple) {
      setParties([])
      return
    }
    let cancelled = false
    const t = setTimeout(() => {
      // Commas and percent signs are PostgREST filter syntax, not search text.
      const safe = q.trim().replace(/[,%]/g, ' ')
      supabase
        .from('parties')
        .select('id, code, display_name, legal_name, city')
        .eq('tenant_id', useAuthStore.getState().activeCompanyId ?? '')
        .is('merged_into', null)
        .or(`display_name.ilike.%${safe}%,legal_name.ilike.%${safe}%,code.ilike.%${safe}%`)
        .order('display_name', { ascending: true })
        .limit(cap)
        .then(({ data }) => {
          if (cancelled) return
          setParties(
            (
              (data as {
                id: string
                code: string | null
                display_name: string | null
                legal_name: string
                city: string | null
              }[]) ?? []
            ).map((p) => ({
              id: p.id,
              group: 'Parties' as const,
              title: p.display_name || p.legal_name,
              subtitle: [p.code, p.city].filter(Boolean).join(' · ') || 'Party',
              to: `/master/parties/${p.code ?? p.id}`,
            })),
          )
        })
    }, 150)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [q, needle, cap, simple])

  useEffect(() => {
    if (needle.length < 2) {
      setDbHits([])
      return
    }
    let cancelled = false
    setPending((n) => n + 1)
    let done = false
    const finish = () => { if (!done) { done = true; setPending((n) => Math.max(0, n - 1)) } }
    const t = setTimeout(() => {
      const safe = q.trim().replace(/[,%]/g, ' ')
      void (async () => {
       try {
        const none = Promise.resolve({ data: [] as unknown[] })
        // 12 Dec (Siddharth 22): numbers typed with spaces or dashes still match (ISB 2053832, TGHU-1234567)
        const compact = safe.replace(/[\s-]+/g, '')
        const tenant = useAuthStore.getState().activeCompanyId ?? ''
        const [bls, invs, cons, ffs, nvs, fleet, agents] = await Promise.all([
          // Any BL number finds its shipment, house or master (spec v2). RKS has no BLs or container fleet to search.
          rks && !isKl ? none : (isKl ? supabase.from('bls').select('booking_id, bl_number, mbl_number, carrier_booking_no, lifecycle, role, bookings(booking_ref)').eq('tenant_id', tenant) : supabase.from('bls').select('booking_id, bl_number, mbl_number, carrier_booking_no, lifecycle, role, bookings(booking_ref)'))
            .or(`bl_number.ilike.%${safe}%,mbl_number.ilike.%${safe}%,carrier_booking_no.ilike.%${safe}%`)
            .limit(cap),
          rks && !canSeeInvoices ? none : supabase
            .from('invoices')
            .select('id, invoice_no, erp_ref, type, doc_kind, made_in_erp, locked_at, due_date, status, booking_id, ff_shipment_id, customer_po_number, bookings(booking_ref), ff_shipments(ref)')
            .or(rks ? `invoice_no.ilike.%${safe}%,erp_ref.ilike.%${safe}%,customer_po_number.ilike.%${safe}%` : `invoice_no.ilike.%${safe}%,erp_ref.ilike.%${safe}%`)
            .limit(cap),
          rks ? supabase
            .from('ff_containers')
            .select('id, container_no, ff_shipment_id, ff_shipments(ref, customer_name, deleted_at)')
            .ilike('container_no', `%${compact}%`)
            .limit(cap) : supabase
            .from('containers')
            .select('id, container_no, status, depot, port')
            .ilike('container_no', `%${safe}%`)
            .limit(cap),
          // RKS bookings: the booking number, MBL, HBL, agent booking no., line booking no., customer and shipper (Siddharth, 22 Dec); row security applies
          rks ? supabase
            .from('ff_shipments')
            .select('id, ref, created_at, booking_type, customer_name, shipper, consignee, vessel_name, voyage_no, customer_reference, mode, origin, destination, mbl_no, hbl_no, agent_booking_no, line_booking_no')
            .is('deleted_at', null)
            .or(`ref.ilike.%${safe}%,ref.ilike.%${compact}%,mbl_no.ilike.%${compact}%,hbl_no.ilike.%${compact}%,agent_booking_no.ilike.%${safe}%,agent_booking_no.ilike.%${compact}%,line_booking_no.ilike.%${safe}%,line_booking_no.ilike.%${compact}%,customer_name.ilike.%${safe}%,shipper.ilike.%${safe}%,consignee.ilike.%${safe}%,vessel_name.ilike.%${safe}%,voyage_no.ilike.%${safe}%,customer_reference.ilike.%${safe}%`)
            .order('created_at', { ascending: false })
            .limit(cap) : none,
          // Kinetic NVOCC bookings: booking number, MBL, HBL or customer
          isKl && more ? supabase.rpc('kl_nvocc_search', { p_q: q.trim(), p_limit: cap }) : isKl ? supabase
            .from('bookings')
            .select('id, booking_ref, booking_party_name, pol, pod, mbl_no, hbl_no, created_at')
            .eq('tenant_id', tenant)
            .eq('module', 'nvocc')
            .or(`booking_ref.ilike.%${safe}%,booking_ref.ilike.%${compact}%,mbl_no.ilike.%${compact}%,hbl_no.ilike.%${compact}%,booking_party_name.ilike.%${safe}%`)
            .order('created_at', { ascending: false })
            .limit(cap) : none,
          // Kinetic's own boxes
          isKl ? supabase
            .from('containers')
            .select('id, container_no, fleet_status, current_port, port')
            .eq('tenant_id', tenant)
            .ilike('container_no', `%${compact}%`)
            .limit(cap) : none,
          seesAgents ? supabase
            .from('agents')
            .select('id, name, code, country')
            .eq('tenant_id', tenant)
            .or('is_test.is.null,is_test.eq.false')
            .or(`name.ilike.%${safe}%,legal_name.ilike.%${safe}%,code.ilike.%${safe}%`)
            .order('name')
            .limit(cap) : none,
        ])
        if (cancelled) return

        /* eslint-disable @typescript-eslint/no-explicit-any */
        const blHits: Hit[] = ((bls.data as any[]) ?? []).map((r) => ({
          id: r.booking_id,
          group: 'Bills of Lading' as const,
          title: r.bl_number,
          subtitle: [
            r.bookings?.booking_ref,
            r.role,
            r.lifecycle,
            // K2: a booking is also found by its MBL or the carrier's booking number; say which one matched.
            !String(r.bl_number ?? '').toUpperCase().includes(needle) && String(r.mbl_number ?? '').toUpperCase().includes(needle) ? `MBL ${r.mbl_number}` : '',
            !String(r.bl_number ?? '').toUpperCase().includes(needle) && String(r.carrier_booking_no ?? '').toUpperCase().includes(needle) ? `Carrier booking no. ${r.carrier_booking_no}` : '',
          ].filter(Boolean).join(' · '),
          to: `/nvocc/${r.bookings?.booking_ref ?? r.booking_id}`,
        }))

        // kr/066: a proforma says where its approval stands, the same words as the Invoicing list
        const pfIds = rks ? ((invs.data as any[]) ?? []).filter((r) => r.type === 'AR' && r.doc_kind === 'Proforma' && r.made_in_erp && !r.locked_at).map((r) => String(r.id)) : []
        const asked = await approvalStates(pfIds)
        const invHits: Hit[] = ((invs.data as any[]) ?? []).map((r) => ({
          id: r.id,
          group: 'Invoices' as const,
          title: r.invoice_no ?? r.erp_ref,
          subtitle: [r.type, (rks ? proformaState(r, undefined, askedOf(asked, r.id), istDay(new Date())) : null) ?? r.status, r.bookings?.booking_ref ?? r.ff_shipments?.ref, r.customer_po_number ? `PO ${r.customer_po_number}` : ''].filter(Boolean).join(' · '),
          to: r.ff_shipment_id ? `/freight/${r.ff_shipments?.ref ?? r.ff_shipment_id}${mayBill ? `?tab=invoicing&invoice=${r.id}` : ''}` : r.bookings?.booking_ref ? `/nvocc/${r.bookings.booking_ref}${mayBill ? `?tab=invoicing&invoice=${r.id}` : ''}` : '/accounts',
        }))

        const conHits: Hit[] = rks
          ? ((cons.data as any[]) ?? []).filter((r) => r.ff_shipments && !r.ff_shipments.deleted_at).map((r) => ({
              id: r.id,
              group: 'Containers' as const,
              title: r.container_no,
              subtitle: ['Container on ' + (r.ff_shipments?.ref ?? 'a booking'), r.ff_shipments?.customer_name].filter(Boolean).join(' · '),
              to: `/freight/${r.ff_shipments?.ref ?? r.ff_shipment_id}`,
            }))
          : ((cons.data as any[]) ?? []).map((r) => ({
              id: r.id,
              group: 'Containers' as const,
              title: r.container_no,
              subtitle: [r.status, r.depot ?? r.port].filter(Boolean).join(' · ') || 'Container',
              to: '/mnr',
            }))
        const up = needle.replace(/[\s-]+/g, '')
        const nvHits: Hit[] = ((nvs.data as any[]) ?? []).map((r) => {
          // the wider search says itself what matched (SQL 3708)
          if (more) return { id: r.id, group: 'Bookings' as const, title: r.booking_ref, subtitle: ['NVOCC', r.matched === 'Booking' || r.matched === 'Customer' ? '' : `${r.matched} ${r.value}`, r.customer, `${r.pol || '—'} → ${r.pod || '—'}`].filter(Boolean).join(' · '), to: `/nvocc/${r.booking_ref}` }
          const via = r.mbl_no && String(r.mbl_no).toUpperCase().includes(up) ? `MBL ${r.mbl_no}` : r.hbl_no && String(r.hbl_no).toUpperCase().includes(up) ? `HBL ${r.hbl_no}` : ''
          return { id: r.id, group: 'Bookings' as const, title: r.booking_ref, subtitle: ['NVOCC', via, r.booking_party_name, `${r.pol || '—'} → ${r.pod || '—'}`].filter(Boolean).join(' · '), to: `/nvocc/${r.booking_ref}` }
        })
        const fleetHits: Hit[] = ((fleet.data as any[]) ?? []).map((r) => ({
          id: r.id,
          group: 'Containers' as const,
          title: r.container_no,
          subtitle: ['Kinetic box', r.fleet_status, r.current_port ?? r.port].filter(Boolean).join(' · '),
          to: `/fleet/${r.container_no}`,
        }))
        const agentHits: Hit[] = ((agents.data as any[]) ?? []).map((r) => ({ id: r.id, group: 'Agents' as const, title: r.name, subtitle: [r.code, r.country].filter(Boolean).join(' · ') || 'Agent', to: `/agents/${r.id}` }))
        const ffRaw = (ffs.data as any[]) ?? []
        const reqDates = await loadRequestDates(ffRaw.map((r) => r.id))
        const ffHits: Hit[] = sortNewestFirst(ffRaw.map((r) => ({ ...r, requestDate: reqDates.get(r.id) ?? null, createdAt: r.created_at }))).map((r) => {
          const via = r.mbl_no && String(r.mbl_no).toUpperCase().includes(up) ? `MBL ${r.mbl_no}` : r.hbl_no && String(r.hbl_no).toUpperCase().includes(up) ? `HBL ${r.hbl_no}` : r.agent_booking_no && (String(r.agent_booking_no).toUpperCase().includes(needle) || String(r.agent_booking_no).toUpperCase().includes(up)) ? `Agent booking no. ${r.agent_booking_no}` : r.line_booking_no && (String(r.line_booking_no).toUpperCase().includes(needle) || String(r.line_booking_no).toUpperCase().includes(up)) ? `Line booking no. ${r.line_booking_no}` : shipperNote(r, needle)
          return { id: r.id, group: 'Bookings' as const, title: r.ref, subtitle: [r.booking_type, via, r.customer_name, `${r.origin || '—'} → ${r.destination || '—'}`].filter(Boolean).join(' · '), to: `/freight/${r.ref}` }
        })
        /* eslint-enable @typescript-eslint/no-explicit-any */

        // Screen 31: containers, then bookings, then documents
        setDbHits(isKl ? [...nvHits, ...ffHits, ...fleetHits, ...conHits, ...blHits, ...invHits, ...agentHits] : rks ? [...conHits, ...ffHits, ...blHits, ...invHits, ...agentHits] : [...ffHits, ...blHits, ...conHits, ...invHits])
       } finally {
        finish()
       }
      })()
    }, 150)
    return () => {
      cancelled = true
      clearTimeout(t)
      finish()
    }
  }, [q, needle, rks, isKl, canSeeInvoices, cap, more, seesAgents])

  const found = useMemo<Hit[]>(() => {
    if (needle.length < 2) return []
    const has = (...fields: (string | null | undefined)[]) =>
      fields.some((f) => f && f.toUpperCase().includes(needle))

    const bookingHits: Hit[] = (rks ? [] : bookings)
      .filter((b) => !rks || b.module !== 'nvocc')
      .filter((b) =>
        has(
          b.bookingRef,
          b.hblNo,
          b.mblNo,
          b.bookingPartyName,
          b.vesselName,
          b.voyageNo,
          b.pol,
          b.pod,
          ...(b.containerDetails ?? []).map((c) => c.containerNo),
        ),
      )
      .slice(0, cap)
      .map((b) => ({
        id: b.id,
        group: 'Bookings' as const,
        title: b.bookingRef,
        subtitle: `${b.bookingPartyName} · ${b.pol || '—'} → ${b.pod || '—'}`,
        to: b.module === 'nvocc' ? `/nvocc/${b.id}` : `/freight/${b.id}`,
      }))

    const today = istDay(new Date()), day = (d: string | null) => shortDay(d, today)
    const smartHits: Hit[] = (smart?.rows ?? []).map((b) => ({
      id: b.id, group: smart?.near ? 'Closest bookings' as const : 'Matching bookings' as const, title: b.ref,
      subtitle: [b.customer, `${b.pol || '—'} → ${b.pod || '—'}`, ...(b.how ?? []).slice(0, 2).map((h) => `${h.label} ${h.value}`)].filter(Boolean).join(' · '),
      to: b.kind === 'nv' ? `/nvocc/${b.ref}` : `/freight/${b.ref}`,
      booking: { kind: b.kind, status: b.status, facts: [b.type, b.boxes, b.line, b.vessel && !(b.how ?? []).some((h) => h.label === 'Vessel') ? b.vessel : '', b.etd ? `ETD ${day(b.etd)}` : '', b.eta ? `ETA ${day(b.eta)}` : ''].filter(Boolean).join(' · ') },
    }))
    // a booking is said once: with its stage, not again as a bare line
    const said = new Set(smartHits.map((h) => h.id))
    return [...smartHits, ...bookingHits, ...dbHits.filter((h) => h.group !== 'Bookings' || !said.has(h.id)), ...parties]
  }, [needle, bookings, dbHits, parties, rks, smart, cap])

  // what the person can do with the words typed, above what was found
  const doHits = useMemo<Hit[]>(() => {
    const act = (id: string, title: string, subtitle: string, to: string): Hit => ({ id, group: 'Actions', title, subtitle, to })
    if (!ask) return matchActions(typed, can.actions).map((a) => act(a.id, a.title, a.subtitle, a.to))
    if (ask.kind === 'booking') return parties.slice(0, 4).flatMap((p) => can.book.map((b) => act(`${b.page}:${p.id}`, `${b.label} for ${p.title}`, 'Opens it with the customer filled in', newBookingFor(b.page, p.id)))).slice(0, 5)
    if (!can.invoice) return []
    const seen = new Set<string>()
    return found.filter((h) => (h.group === 'Bookings' || h.group === 'Matching bookings') && !seen.has(h.to) && seen.add(h.to)).slice(0, 5).map((h) => act(`inv:${h.to}`, `New invoice on ${h.title}`, h.subtitle, newInvoiceOn(h.to)))
  }, [ask, typed, can, parties, found])
  const views = useMyViews((s) => s.views), live = useMyViews((s) => s.live), noViews = useCompanyKind() === 'fedrex'
  const viewHits = useMemo<Hit[]>(() => {
    const words = typed.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (noViews || words.join('').length < 2) return []
    return views.filter((v) => words.every((w) => `my views ${v.name}`.toLowerCase().includes(w))).slice(0, 6).map((v) => { const n = live[v.id] ?? v.last_count, l = viewLink(v); return { id: `view:${v.id}`, group: 'My Views' as const, title: `${v.name}${n === null ? '' : ` (${n})`}`, subtitle: 'Your saved view', to: l.to, state: l.state } })
  }, [typed, views, live, noViews])
  const hits = useMemo(() => [...viewHits, ...doHits, ...found], [viewHits, doHits, found])

  useEffect(() => setCursor(0), [typed])
  useEffect(() => setSeeAll(false), [q])

  // Close when the click lands outside, not on a blur — a blur fires before
  // the click on a result registers, which would swallow the selection.
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const go = (hit: Hit) => {
    setOpen(false)
    setQ('')
    navigate(hit.to, hit.state ? { state: hit.state } : undefined)
  }

  const briefOf = brief === undefined ? found.find((h) => h.booking && h.group === 'Matching bookings')?.id ?? null : brief

  let lastGroup = ''
  // "See all results" shows when any group was cut at 5.
  const groupsCut = !seeAll && [...new Set(found.map((h) => h.group))].some((g) => hits.filter((h) => h.group === g).length >= MAX_PER_GROUP)

  const listId = wide ? 'search-list-wide' : 'search-list', listOpen = open && needle.length >= 2 && hits.length > 0
  return (
    <div ref={boxRef} className={wide ? 'relative w-full' : 'relative flex-1 max-w-md'}>
      <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted" />
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label={wide ? 'Search everything' : 'Search'}
        aria-autocomplete="list"
        aria-expanded={listOpen}
        aria-controls={listId}
        aria-activedescendant={listOpen && hits[cursor] ? `${listId}-${cursor}` : undefined}
        value={typed}
        placeholder={wide ? 'Type a booking, BL, container, customer, vessel or agent' : window.matchMedia('(max-width: 639px)').matches ? 'Search' : rks ? 'Booking, customer, vessel...' : 'Search booking, BL, container, invoice...'}
        onChange={(e) => {
          setQ(e.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          // Siddharth 156: Esc clears the search and closes the list; a second Esc (box already empty) leaves the box.
          if (e.key === 'Escape') {
            e.preventDefault()
            if (typed) { setQ(''); setOpen(false) } else { setOpen(false); inputRef.current?.blur() }
          }
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setCursor((c) => Math.min(c + 1, hits.length - 1))
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault()
            setCursor((c) => Math.max(c - 1, 0))
          }
          if (e.key === 'Enter' && hits[cursor]) {
            e.preventDefault()
            go(hits[cursor])
          }
        }}
        className={`w-full rounded-input border border-border bg-surface py-2.5 pl-10 ${showKbd ? 'pr-16' : 'pr-9'} text-fs-body text-text placeholder:text-text-muted focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent`}
      />
      {!typed && showKbd && <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded-chip border border-border bg-surface px-1.5 py-px text-fs-caption font-semibold text-text-muted sm:block">{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}</kbd>}
      {typed && (
        <button
          type="button"
          onClick={() => {
            setQ('')
            setOpen(false)
          }}
          aria-label="Clear the search"
          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-text-muted hover:text-text"
        >
          <X size={14} />
        </button>
      )}

      <span className="sr-only" role="status">{!open || needle.length < 2 ? '' : hits.length ? `${hits.length} ${hits.length === 1 ? 'result' : 'results'}, use the arrow keys` : pending > 0 ? 'Searching' : 'Nothing found'}</span>
      {open && needle.length >= 2 && (
        <div className={`m-grow absolute left-0 right-0 ${wide ? '' : 'sm:left-auto sm:w-[500px]'} z-30 mt-1.5 max-h-[70vh] origin-top max-sm:fixed max-sm:inset-x-2 max-sm:top-[4.25rem] max-sm:mt-0 overflow-y-auto rounded-btn border border-border bg-surface py-1 shadow-card`}>
          {smart && smart.words.length > 0 && (smart.words.length > 1 || smart.words.some((w) => w.word !== w.typed)) && (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-3 py-2" data-testid="smart-chips">
              {smart.words.map((c) => (
                <button key={c.typed} type="button" aria-label={`Search without ${c.typed}`} onClick={() => setSkip((x) => [...x, c.typed])}
                  className={`gs-chip inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-fs-caption font-medium ${c.label ? 'bg-accent-tint text-accent' : 'border border-border text-text-muted'}`}>
                  {c.label ? `${c.label === 'Month' ? 'ETD or ETA' : c.label}: ${c.word}` : `${c.typed}: not found`}<X size={12} aria-hidden /></button>
              ))}
            </div>
          )}
          {hits.length === 0 && (pending > 0 || reading) ? (
            <p className="px-3 py-4 text-center text-fs-caption text-text-muted" role="status">Searching…</p>
          ) : hits.length === 0 ? (
            <p className="px-3 py-4 text-center text-fs-caption text-text-muted">
              Nothing matches “{q.trim()}”.
            </p>
          ) : (
            <div id={listId} role="listbox" aria-label="Search results" className="m-stagger" style={{ '--m-step': '20ms' } as CSSProperties}>
            {hits.map((hit, i) => {
              const header = hit.group !== lastGroup ? hit.group : null
              lastGroup = hit.group
              return (
                <div key={`${hit.group}-${hit.id}-${hit.title}`} role="presentation">
                  {header && (
                    <p role="presentation" className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-text-muted">
                      {header}{header === 'Closest bookings' && smart ? ' · none has all the words' : ''}
                    </p>
                  )}
                  <button
                    type="button"
                    ref={(el) => { if (el && i === cursor) el.scrollIntoView({ block: 'nearest' }) }}
                    id={`${listId}-${i}`}
                    role="option"
                    tabIndex={-1}
                    aria-selected={i === cursor}
                    onMouseEnter={() => setCursor(i)}
                    onClick={() => go(hit)}
                    data-hit
                    className={`block w-full px-3 py-2 text-left ${i === cursor ? 'bg-accent-tint' : ''}`}
                  >
                    <span className="flex items-baseline justify-between gap-3"><span className={`text-fs-table font-medium text-text ${hit.group === 'Actions' || hit.group === 'My Views' ? '' : 'font-mono'}`}>{hit.title}</span>
                      {hit.booking?.status && <span className="shrink-0 text-fs-caption font-semibold text-accent">{hit.booking.status}</span>}</span>
                    <span className={`block text-fs-caption text-text-muted ${hit.booking ? '' : 'truncate'}`}>{hit.subtitle}</span>
                    {hit.booking && <span className="block text-fs-caption text-text-muted">{hit.booking.facts}</span>}
                  </button>
                  {hit.booking && (briefOf === hit.id ? <SearchBrief kind={hit.booking.kind} id={hit.id} /> : (
                    <button type="button" tabIndex={-1} className="gs-more mb-1 ml-3 inline-flex items-center gap-1 text-fs-caption font-semibold text-accent hover:underline" onClick={() => setBrief(hit.id)}>What is going on<ChevronDown size={13} aria-hidden /></button>
                  ))}
                </div>
              )
            })}
            </div>
          )}
          {!seeAll && hits.length > 0 && groupsCut && (
            <div className="sticky bottom-0 border-t border-border bg-surface px-3 py-2">
              <button type="button" data-testid="search-see-all" className="w-full rounded-btn py-1 text-center text-fs-caption font-semibold text-accent hover:bg-accent-tint"
                onMouseDown={(e) => { e.preventDefault(); setSeeAll(true); inputRef.current?.focus() }}>See all results</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
