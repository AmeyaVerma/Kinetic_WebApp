import { useEffect, useMemo, useRef, useState } from 'react'
import { useAccess } from '../../lib/access'
import { loadRequestDates, sortNewestFirst } from '../../lib/bookingOrder'
import { useLocation, useNavigate } from 'react-router-dom'
import { Search, X } from 'lucide-react'
import { useDataStore } from '../../store/useDataStore'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { useRksLook, useCompanyKind } from '../../lib/company'
import { klSearchAll } from '../../pages/kinetic/klSearchData'
import { klOpenedFromPath, klPushOpened, klPushSearch, klReadRecents, type KlRecents } from '../../pages/kinetic/klSearch'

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
  group: 'Matching bookings' | 'Bookings' | 'Containers' | 'Bills of Lading' | 'Invoices' | 'Parties' | 'Agents'
  title: string
  subtitle: string
  to: string
}

const MAX_PER_GROUP = 5

export function GlobalSearch() {
  // 11 Dec (C3): "See all N results" lifts the 5-per-group cut to 50
  const [seeAll, setSeeAll] = useState(false)
  const cap = seeAll ? 50 : MAX_PER_GROUP
  const navigate = useNavigate()
  const { bookings } = useDataStore()
  const rks = useRksLook()
  // Kinetic looks like RKS here, but it also has NVOCC bookings, BLs and its own box fleet to search (sweep 18 Dec).
  const isKl = useCompanyKind() === 'kinetic'
  // invoices are read by Admin, Finance and Management only (the database refuses the rest; the search just does not ask)
  const access = useAccess()
  const canSeeInvoices = access.can('acc.invoices.view')
  const [q, setQ] = useState('')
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
  // A21: two or more words are read as filters (customer, port, vessel, agent, line, commodity, ETD month) and shown as chips that can be removed.
  type Smart = { chips: { token: string; field: string; label: string }[]; unmatched?: string[]; bookings: { id: string; ref: string; booking_type: string | null; customer_name: string | null; pol: string | null; pod: string | null; vessel_name: string | null; etd: string | null }[] }
  const [smart, setSmart] = useState<Smart | null>(null)
  const [skip, setSkip] = useState<string[]>([])
  const boxRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  // Feature 10: Kinetic shows the last 10 searches and the last 10 jobs opened before anything is typed, kept on this device per login and company.
  const location = useLocation()
  const companyId = useAuthStore((s) => s.activeCompanyId)
  const userId = useAuthStore((s) => s.session?.user?.id ?? '')
  const recentKey = isKl && companyId && userId ? `kl.search.recent.${companyId}.${userId}` : ''
  const [recents, setRecents] = useState<KlRecents>({ searches: [], opened: [] })
  useEffect(() => {
    if (!recentKey) { setRecents({ searches: [], opened: [] }); return }
    try { setRecents(klReadRecents(localStorage.getItem(recentKey))) } catch { setRecents({ searches: [], opened: [] }) }
  }, [recentKey])
  const saveRecents = (f: (r: KlRecents) => KlRecents) => {
    if (!recentKey) return
    setRecents((r) => {
      const next = f(r)
      try { localStorage.setItem(recentKey, JSON.stringify(next)) } catch { /* private mode */ }
      return next
    })
  }
  // A booking or freight job opened from anywhere counts as opened, not only one picked from the search.
  useEffect(() => {
    const o = klOpenedFromPath(location.pathname)
    if (o && recentKey) saveRecents((r) => klPushOpened(r, o))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, recentKey])
  // Ctrl K (or ⌘K) jumps to the search box from anywhere
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); inputRef.current?.focus(); inputRef.current?.select() }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const needle = q.trim().toUpperCase()
  useEffect(() => setSkip([]), [q])
  useEffect(() => {
    if (!rks || q.trim().split(/\s+/).filter((w) => w.length >= 2).length < 2) { setSmart(null); return }
    let live = true
    const t = setTimeout(() => { void (async () => { const { data } = await supabase.rpc('rks_smart_search', { p_q: q, p_skip: skip }); if (live) setSmart((data as Smart) ?? null) })() }, 200)
    return () => { live = false; clearTimeout(t) }
  }, [q, skip, rks])

  // Parties live in Postgres, not the store, so they are searched there. Kinetic reads its parties with its own search (klSearchData: GSTIN, close matches).
  useEffect(() => {
    if (needle.length < 2 || isKl) {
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
  }, [q, needle, cap, isKl])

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
        // Feature 10: Kinetic's results stay inside Kinetic (a login in both companies would otherwise see RKS jobs here). RKS reads as before.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const ownCompany = <T,>(qb: T): T => (isKl ? (qb as any).eq('tenant_id', tenant) : qb)
        const [bls, invs, cons, ffs, kl] = await Promise.all([
          // Any BL number finds its shipment, house or master (spec v2). RKS has no BLs or container fleet to search.
          // Kinetic's BLs come from klSearchAll below (its own company only, opening the Documents tab)
          rks ? none : supabase.from('bls').select('booking_id, bl_number, mbl_number, carrier_booking_no, lifecycle, role, bookings(booking_ref)')
            .or(`bl_number.ilike.%${safe}%,mbl_number.ilike.%${safe}%,carrier_booking_no.ilike.%${safe}%`)
            .limit(cap),
          (rks && !canSeeInvoices) || isKl ? none : supabase
            .from('invoices')
            .select('id, invoice_no, erp_ref, type, status, booking_id, ff_shipment_id, customer_po_number, bookings(booking_ref), ff_shipments(ref)')
            .or(rks ? `invoice_no.ilike.%${safe}%,erp_ref.ilike.%${safe}%,customer_po_number.ilike.%${safe}%` : `invoice_no.ilike.%${safe}%,erp_ref.ilike.%${safe}%`)
            .limit(cap),
          rks ? ownCompany(supabase
            .from('ff_containers')
            .select('id, container_no, ff_shipment_id, ff_shipments(ref, customer_name, deleted_at)')
            .ilike('container_no', `%${compact}%`)
            .limit(cap)) : supabase
            .from('containers')
            .select('id, container_no, status, depot, port')
            .ilike('container_no', `%${safe}%`)
            .limit(cap),
          // RKS bookings: the booking number, MBL, HBL, agent booking no., line booking no. and customer (row security applies)
          rks ? ownCompany(supabase
            .from('ff_shipments')
            .select('id, ref, created_at, booking_type, customer_name, mode, origin, destination, mbl_no, hbl_no, agent_booking_no, line_booking_no')
            .is('deleted_at', null)
            .or(`ref.ilike.%${safe}%,ref.ilike.%${compact}%,mbl_no.ilike.%${compact}%,hbl_no.ilike.%${compact}%,agent_booking_no.ilike.%${safe}%,agent_booking_no.ilike.%${compact}%,line_booking_no.ilike.%${safe}%,line_booking_no.ilike.%${compact}%,customer_name.ilike.%${safe}%`)
            .order('created_at', { ascending: false })
            .limit(cap)) : none,
          // Kinetic's own records (feature 10): NVOCC bookings and every number on them, boxes, BLs, invoices, parties, agents
          isKl ? klSearchAll(q, tenant, cap, canSeeInvoices) : Promise.resolve(null),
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

        const invHits: Hit[] = ((invs.data as any[]) ?? []).map((r) => ({
          id: r.id,
          group: 'Invoices' as const,
          title: r.invoice_no ?? r.erp_ref,
          subtitle: [r.type, r.status, r.bookings?.booking_ref, r.customer_po_number ? `PO ${r.customer_po_number}` : ''].filter(Boolean).join(' · '),
          to: r.ff_shipment_id ? `/freight/${r.ff_shipments?.ref ?? r.ff_shipment_id}?tab=invoicing` : r.bookings?.booking_ref ? `/nvocc/${r.bookings.booking_ref}` : '/accounts',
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
        const ffRaw = (ffs.data as any[]) ?? []
        const reqDates = await loadRequestDates(ffRaw.map((r) => r.id))
        const ffHits: Hit[] = sortNewestFirst(ffRaw.map((r) => ({ ...r, requestDate: reqDates.get(r.id) ?? null, createdAt: r.created_at }))).map((r) => {
          const via = r.mbl_no && String(r.mbl_no).toUpperCase().includes(up) ? `MBL ${r.mbl_no}` : r.hbl_no && String(r.hbl_no).toUpperCase().includes(up) ? `HBL ${r.hbl_no}` : r.agent_booking_no && (String(r.agent_booking_no).toUpperCase().includes(needle) || String(r.agent_booking_no).toUpperCase().includes(up)) ? `Agent booking no. ${r.agent_booking_no}` : r.line_booking_no && (String(r.line_booking_no).toUpperCase().includes(needle) || String(r.line_booking_no).toUpperCase().includes(up)) ? `Line booking no. ${r.line_booking_no}` : ''
          return { id: r.id, group: 'Bookings' as const, title: r.ref, subtitle: [r.booking_type, via, r.customer_name, `${r.origin || '—'} → ${r.destination || '—'}`].filter(Boolean).join(' · '), to: `/freight/${r.ref}` }
        })
        /* eslint-enable @typescript-eslint/no-explicit-any */

        // Screen 31: containers, then bookings, then documents
        setDbHits(kl ? [...kl.bookings, ...ffHits, ...kl.boxes, ...kl.fleet, ...conHits, ...kl.bls, ...kl.invoices, ...kl.parties, ...kl.agents] : rks ? [...conHits, ...ffHits, ...blHits, ...invHits] : [...ffHits, ...blHits, ...conHits, ...invHits])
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
  }, [q, needle, rks, isKl, canSeeInvoices, cap])

  const hits = useMemo<Hit[]>(() => {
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

    const smartHits: Hit[] = smart && smart.chips.length > 0 ? smart.bookings.map((b) => ({ id: b.id, group: 'Matching bookings' as const, title: b.ref, subtitle: [b.booking_type, b.customer_name, `${b.pol || '—'} → ${b.pod || '—'}`, b.vessel_name, b.etd ? `ETD ${b.etd}` : ''].filter(Boolean).join(' · '), to: `/freight/${b.ref}` })) : []
    return [...smartHits, ...bookingHits, ...dbHits, ...parties]
  }, [needle, bookings, dbHits, parties, rks, smart, cap])

  useEffect(() => setCursor(0), [needle])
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
    if (recentKey) {
      const typed = q
      saveRecents((r) => klPushOpened(klPushSearch(r, typed), { title: hit.title, subtitle: hit.subtitle, to: hit.to }))
    }
    setOpen(false)
    setQ('')
    navigate(hit.to)
  }
  const showRecents = open && !!recentKey && needle.length < 2 && (recents.searches.length > 0 || recents.opened.length > 0)

  let lastGroup = ''
  // "See all results" shows when any group was cut at 5.
  const groupsCut = !seeAll && [...new Set(hits.map((h) => h.group))].some((g) => hits.filter((h) => h.group === g).length >= MAX_PER_GROUP)

  return (
    <div ref={boxRef} className="relative flex-1 max-w-md">
      <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted" />
      <input
        ref={inputRef}
        type="text"
        value={q}
        placeholder={window.matchMedia('(max-width: 639px)').matches ? 'Search' : isKl ? 'Search booking, box, BL, invoice, party...' : rks ? 'Search bookings, containers, customers...' : 'Search booking, BL, container, invoice...'}
        onChange={(e) => {
          setQ(e.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          // Siddharth 156: Esc clears the search and closes the list; a second Esc (box already empty) leaves the box.
          if (e.key === 'Escape') {
            e.preventDefault()
            if (q) { setQ(''); setOpen(false) } else { setOpen(false); inputRef.current?.blur() }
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
        className="w-full rounded-input border border-border bg-surface py-2.5 pl-10 pr-16 text-fs-body text-text placeholder:text-text-muted focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
      />
      {!q && rks && <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded-chip border border-border bg-surface px-1.5 py-px text-fs-caption font-semibold text-text-muted sm:block">{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}</kbd>}
      {q && (
        <button
          type="button"
          onClick={() => {
            setQ('')
            setOpen(false)
          }}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-text-muted hover:text-text"
        >
          <X size={14} />
        </button>
      )}

      {showRecents && (
        <div data-testid="search-recents" className="absolute left-0 right-0 z-30 mt-1.5 max-h-[70vh] max-sm:fixed max-sm:inset-x-2 max-sm:top-[4.25rem] max-sm:mt-0 overflow-y-auto rounded-btn border border-border bg-surface py-1 shadow-card">
          {recents.searches.length > 0 && (
            <>
              <p className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-text-muted">Recent searches</p>
              <div className="flex flex-wrap gap-1.5 px-3 pb-2">
                {recents.searches.map((t) => (
                  <button key={t} type="button" onMouseDown={(e) => { e.preventDefault(); setQ(t); setOpen(true); inputRef.current?.focus() }}
                    className="rounded-full border border-border px-2.5 py-0.5 text-fs-caption text-text-2 hover:border-accent hover:text-accent">{t}</button>
                ))}
              </div>
            </>
          )}
          {recents.opened.length > 0 && (
            <>
              <p className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-text-muted">Recently opened</p>
              {recents.opened.map((o) => (
                <button key={o.to} type="button" onMouseDown={(e) => { e.preventDefault(); setOpen(false); navigate(o.to) }} className="block w-full px-3 py-2 text-left hover:bg-accent-tint">
                  <span className="block font-mono text-fs-table font-medium text-text">{o.title}</span>
                  {o.subtitle && <span className="block truncate text-fs-caption text-text-muted">{o.subtitle}</span>}
                </button>
              ))}
            </>
          )}
          <div className="border-t border-border px-3 py-1.5 text-right">
            <button type="button" className="text-fs-caption text-text-muted hover:text-text" onMouseDown={(e) => { e.preventDefault(); saveRecents(() => ({ searches: [], opened: [] })) }}>Clear</button>
          </div>
        </div>
      )}
      {open && needle.length >= 2 && (
        <div className="absolute left-0 right-0 z-30 mt-1.5 max-h-[70vh] max-sm:fixed max-sm:inset-x-2 max-sm:top-[4.25rem] max-sm:mt-0 overflow-y-auto rounded-btn border border-border bg-surface py-1 shadow-card">
          {smart && smart.chips.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-3 py-2" data-testid="smart-chips">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-text-muted">Understood</span>
              {smart.chips.map((c) => (
                <span key={c.token} className="inline-flex items-center gap-1 rounded-full bg-accent-tint px-2 py-0.5 text-fs-caption font-medium text-accent">{c.label}
                  <button type="button" aria-label={`Remove ${c.label}`} onClick={() => setSkip((x) => [...x, c.token])} className="hover:text-text"><X size={11} /></button></span>
              ))}
              {(smart.unmatched ?? []).map((u) => <span key={u} className="rounded-full bg-accent-tint px-2 py-0.5 text-[11px] text-text-muted" title="Not found in any booking">{u}?</span>)}
            </div>
          )}
          {hits.length === 0 && pending > 0 ? (
            <p className="px-3 py-4 text-center text-fs-caption text-text-muted" role="status">Searching…</p>
          ) : hits.length === 0 ? (
            <p className="px-3 py-4 text-center text-fs-caption text-text-muted">
              Nothing matches “{q.trim()}”.
            </p>
          ) : (
            hits.map((hit, i) => {
              const header = hit.group !== lastGroup ? hit.group : null
              lastGroup = hit.group
              return (
                <div key={`${hit.group}-${hit.id}-${hit.title}`}>
                  {header && (
                    <p className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-text-muted">
                      {header}
                    </p>
                  )}
                  <button
                    type="button"
                    ref={(el) => { if (el && i === cursor) el.scrollIntoView({ block: 'nearest' }) }}
                    aria-selected={i === cursor}
                    onMouseEnter={() => setCursor(i)}
                    onClick={() => go(hit)}
                    className={`block w-full px-3 py-2 text-left ${i === cursor ? 'bg-accent-tint' : ''}`}
                  >
                    <span className="block font-mono text-fs-table font-medium text-text">{hit.title}</span>
                    <span className="block truncate text-fs-caption text-text-muted">{hit.subtitle}</span>
                  </button>
                </div>
              )
            })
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
