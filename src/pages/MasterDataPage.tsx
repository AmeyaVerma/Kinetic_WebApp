import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader } from '../components/ui/PageHeader'
import { Building2, Briefcase, UserCheck, Contact, Truck, Ship, Container, Anchor, LayoutGrid, ChevronRight, Globe2, Barcode, ReceiptText, Landmark, CalendarClock, Scale, Ruler, Package, Coins } from 'lucide-react'
import { MasterSearch } from '../components/masters/MasterSearch'
import { Card } from '../components/ui/Card'
import { useAuthStore, useCurrentUser } from '../store/useAuthStore'
import { supabase } from '../lib/supabaseClient'
import { useCompanyKind, rksLook, useFfKind } from '../lib/company'
import { useAccess } from '../lib/access'
import { TILE_IDS } from '../lib/masterAccess'

interface MasterTile {
  key: string
  label: string
  description: string
  /** RKS's own shorter wording (audit F184) */
  plain?: string
  icon: typeof Contact
  live: boolean
  count?: number
  /** Part E: where the tile opens when it is not /master/<key> */
  path?: string
}

/** Master Data hub — one card per master, click through to browse/search it.
    Parties is the only one built so far (Pass 1); the rest are scaffolded
    placeholders following the same data-in → add-format → autofill sequence. */
export function MasterDataPage() {
  const tenantId = useAuthStore((s) => s.activeCompanyId)
  const access = useAccess()
  const role = useCurrentUser()?.role
  const kind = useCompanyKind() // RKS has no container fleet, so that card is not shown there
  const rk = rksLook(kind) // P0: Kinetic gets the RKS master layout and ticks, plus its fleet
  // Part E (final decisions): the RKS company's hub. Kinetic keeps the hub as it was.
  const rksFinal = useFfKind() === 'rks' // KR4: RKS and Kinetic (fleet and container tiles stay Kinetic's)
  // Siddharth 178: what a staff member reads on the hub follows their own ticks, not a general promise.
  const mayChange = access.any((k) => k.startsWith('master.') && k.endsWith('.use'))
  const mayAddPending = access.can('rb.shipment.add_master')
  const staffMasterNote = mayChange
    ? 'You see the lists an Admin has ticked for you. Where you have Edit, open the list to add or change entries; the other lists you can only look at.'
    : mayAddPending
      ? 'You can look at these lists. A new entry you add from a booking is saved and usable at once; no approval is needed.' // M5 (Siddharth 184, 128): no Pending on RKS (0837)
      : 'You can look at these lists but not change them. Ask an Admin if something needs adding or fixing.'
  // Siddharth 132: every list that has rows shows its count, and a group card adds up all of its lists.
  // Head-only count queries (Vessels has thousands of rows and is never fully loaded here). A list made of several tables
  // (Ports, Vendors, Miscellaneous) counts all of them. A count the database refuses is left out rather than shown as 0.
  const [counts, setCounts] = useState<Record<string, number>>({})
  // Redesign 26: lists with gaps (flagged on the group card)
  const [gaps, setGaps] = useState<Record<string, string>>({})

  useEffect(() => {
    let live = true
    const head = async (table: string, own = false): Promise<number | null> => {
      let q = supabase.from(table).select('*', { count: 'exact', head: true })
      if (own && tenantId) q = q.eq('tenant_id', tenantId)
      const { count, error } = await q
      return error ? null : count ?? 0
    }
    const SOURCES: Record<string, { table: string; own?: boolean }[]> = {
      parties: [{ table: 'parties', own: true }],
      agents: [{ table: 'agents' }],
      vendors: [{ table: 'cfs' }, { table: 'empty_depots' }, { table: 'surveyors' }],
      'lifecycle-steps': [{ table: 'lifecycle_steps' }],
      lines: [{ table: 'lines' }],
      vessels: [{ table: 'vessels' }],
      containers: [{ table: 'containers', own: true }],
      invoicing: [{ table: 'invoice_items' }],
      'hs-codes': [{ table: 'hs_codes' }],
      'document-fees': [{ table: 'document_fees' }],
      ports: [{ table: 'sea_ports' }, { table: 'icds' }, { table: 'air_ports' }],
      misc: [{ table: 'units_of_measurement' }, { table: 'package_types' }, { table: 'currencies' }],
      uom: [{ table: 'units_of_measurement' }],
      'package-types': [{ table: 'package_types' }],
      currencies: [{ table: 'currencies' }],
      banks: [{ table: 'master_banks' }],
      'payment-terms': [{ table: 'master_payment_terms' }],
      incoterms: [{ table: 'master_incoterms' }],
      surveyors: [{ table: 'surveyors' }],
      chas: [{ table: 'chas' }],
    }
    for (const [key, src] of Object.entries(SOURCES)) {
      void Promise.all(src.map((x) => head(x.table, x.own))).then((ns) => {
        const ok = ns.filter((n): n is number => n !== null)
        if (live && ok.length) setCounts((c) => ({ ...c, [key]: ok.reduce((a, n) => a + n, 0) }))
      })
    }
    // document fees with no fee set (status not Set, or no amount) can never be invoiced: flag them
    void Promise.resolve(supabase.from('document_fees').select('*', { count: 'exact', head: true }).or('amount.is.null,amount.eq.0')).then(({ count }) => {
      if (count) setGaps((g) => ({ ...g, 'document-fees': `${count} document fee${count === 1 ? ' has' : 's have'} no fee set` }))
    })
    void Promise.resolve(supabase.from('invoice_items').select('*', { count: 'exact', head: true }).is('sac_hsn', null)).then(({ count }) => {
      if (count) setGaps((g) => ({ ...g, invoicing: `${count} charge code${count === 1 ? ' has' : 's have'} no SAC` }))
    })
    return () => { live = false }
  }, [tenantId])

  const tiles: MasterTile[] = [
    {
      key: 'parties',
      label: 'Parties',
      description: 'Companies, individuals & BL control entries — shippers, consignees, customers. Agents have their own master.',
      plain: 'Customers, shippers and consignees. Agents have their own list.',
      icon: Contact,
      live: true,
    },
    {
      key: 'agents',
      label: 'Agents',
      description:
        'Overseas and origin agents. Every agent picker, the BL Overseas Agent box and the Agent portal read this master and nothing else.',
      plain: kind === 'kinetic' ? 'Agents at the ports, as picked on bookings and BLs. What we agreed with each one is under Agreements.' : 'Overseas and origin agents, as picked on bookings and BLs.',
      icon: Globe2,
      live: true,
    },
    {
      key: 'vendors',
      label: 'Vendors',
      description: 'A master per kind of vendor — CFS, empty container yards, surveyors. Shipping lines, repair shops and truckers to follow.',
      plain: 'CFS, empty container yards and surveyors.',
      icon: Truck,
      live: true,
    },
    {
      key: 'lifecycle-steps',
      label: 'Lifecycle steps',
      description: 'The dated checklist an Export and an Import booking follows. Rename, reorder, add or deactivate steps; a booking’s progress is ticked steps over active steps.',
      plain: 'The steps an import and an export booking goes through.',
      icon: LayoutGrid,
      live: true,
    },
    {
      key: 'lines',
      label: 'Lines',
      description: 'Shipping lines (MSC, Maersk, CMA CGM ...) and their short codes. One list per company; bookings pick the line from here.',
      plain: 'Shipping lines, their short codes and usual free days.',
      icon: Ship,
      live: true,
    },
    {
      key: 'vessels',
      label: 'Vessels',
      description: 'Vessel identity and voyage schedules — carrier, IMO, POL/POD, ETD/ETA.',
      plain: 'Vessels and their voyages, with ports and dates.',
      icon: Ship,
      live: true,
    },
    {
      key: 'containers',
      label: 'Containers',
      description: 'The physical container fleet and the empty depots it returns to.',
      plain: kind === 'kinetic' ? 'Our own containers and the empty depots (yards) they are picked up from and go back to.' : 'Containers and the empty depots they go back to.',
      icon: Container,
      live: true,
    },
    {
      key: 'invoicing',
      label: 'Invoicing',
      description: 'The Invoice Items master: every item an invoice line is picked from, with SAC/HSN, GST rate, UOM and review flags. Each company has its own list: RKS keeps its items, Kinetic gets its list from its own Zoho.',
      plain: 'The charges an invoice line is picked from, with SAC code, GST rate and unit.',
      icon: ReceiptText,
      live: true,
    },
    {
      key: 'hs-codes',
      label: 'HS codes',
      description:
        'The universal six-digit WCO nomenclature, plus each country’s own extension. A booking or BL can carry several codes.',
      plain: 'HS codes for the goods on a booking or BL.',
      icon: Barcode,
      live: true,
    },
    {
      key: 'document-fees',
      label: 'Document fees',
      description:
        'What each document costs when a customer requests it. A document with no price yet cannot be invoiced.',
      plain: 'What we charge a customer for each document.',
      icon: ReceiptText,
      live: true,
    },
    {
      key: 'ports',
      label: 'Ports / ICDs / Terminals',
      description: 'Sea ports with terminals, ICDs, and air ports.',
      icon: Anchor,
      live: true,
    },
    {
      key: 'misc',
      label: 'Miscellaneous',
      description: 'Units of measurement, package types, and currencies.',
      icon: LayoutGrid,
      live: true,
    },
    // Part E: Miscellaneous splits into three lists at the RKS company
    { key: 'uom', label: 'Units', description: 'Units of measurement used for cargo, charges and rates.', icon: Ruler, live: true, path: '/master/misc/uom' },
    { key: 'package-types', label: 'Package types', description: 'Package type codes used on bookings and BLs.', icon: Package, live: true, path: '/master/misc/package-types' },
    { key: 'currencies', label: 'Currencies', description: 'Currencies used for invoicing, charges and rates.', icon: Coins, live: true, path: '/master/misc/currencies' },
    {
      key: 'company',
      label: 'Company settings',
      description: 'The text and artwork every generated document prints — logo, stamps, BL backside.',
      icon: Building2,
      live: true,
    },
    {
      key: 'banks',
      label: 'Banks',
      description: 'Bank details per company, printed in the footer of every invoice and document.',
      icon: Landmark,
      live: true,
    },
    {
      key: 'payment-terms',
      label: 'Payment terms',
      description: 'Net 30, Advance and the rest: the terms quotes, bookings and invoices pick from.',
      icon: CalendarClock,
      live: true,
    },
    {
      key: 'incoterms',
      label: 'Incoterms',
      description: 'EXW, FOB, CIF and the rest, used by quotes, bookings and invoices.',
      icon: Scale,
      live: true,
    },
    {
      key: 'surveyors',
      label: 'Surveyors',
      description: 'Container surveyors printed on the Container Release Order. Also reachable inside the Vendors group.',
      icon: UserCheck,
      live: true,
    },
    {
      key: 'chas',
      label: 'CHAs',
      description: 'Customs House Agents printed on the Delivery Order and Off Loading Letter.',
      icon: Briefcase,
      live: true,
    },
  ]

  return (
    <div className="space-y-5">
      <PageHeader title="Master data" subtitle={rksFinal ? undefined : rk && role !== 'admin' ? <>
          The reference data every booking and invoice fills in from.
        </> : <>
          The shared reference data every module autofills from. Identity is shared by both
          companies; terms, credit and bookings stay inside each one.
        </>} />

      {rksFinal && <MasterSearch />}

      {(() => {
        // 138: at RKS the Company card is the one Company page (tax details, LUT, invoice details, artwork)
        const MISC_SPLIT: Record<string, string> = { uom: 'uom', 'package-types': 'package_types', currencies: 'currencies' }
        const visibleTiles = tiles.map((t): MasterTile => ({ ...t, ...(rk && t.plain ? { description: t.plain } : {}), count: counts[t.key], ...(kind === 'rks' && t.key === 'parties' ? { label: 'Customers' } : {}), ...(rk && t.key === 'company' ? { label: 'Company', description: 'GSTIN, PAN, LUT number, invoice address, bank and terms, and the logo and stamps every document prints.' } : {}) }))
          // Part E: at the RKS company Banks moves into the Company screen and Miscellaneous is split into Units, Package types and Currencies
          .filter((t) => rksFinal ? t.key !== 'banks' && t.key !== 'misc' : !MISC_SPLIT[t.key])
          // 20 Dec (page plan): at RKS Company and Lifecycle steps are Settings tabs, so they leave Master data
          .filter((t) => kind !== 'rks' || (t.key !== 'company' && t.key !== 'lifecycle-steps'))
          .filter((t) => (!rk || role === 'admin' || (MISC_SPLIT[t.key] ? access.can('master.' + MISC_SPLIT[t.key] + '.view') : (TILE_IDS[t.key] ?? []).some((id) => access.can('master.' + id + '.view')))) && (kind !== 'rks' || (t.key !== 'containers' && t.key !== 'surveyors')) && (rk || !['lifecycle-steps', 'banks', 'payment-terms', 'incoterms'].includes(t.key)))
        if (rk) {
          // A16: the flat tiles fold into group cards; each opens to show its sections. No master section is removed.
          // Siddharth 133: each list sits with its own kind. Everyone you deal with is under Parties (vendors and CHAs too),
          // everything that prices or settles an invoice under Charges and terms, and the reference lists under Other.
          const GROUPS: { id: string; label: string; keys: string[] }[] = [
            { id: 'parties', label: 'Parties', keys: ['parties', 'agents', 'vendors', 'chas'] },
            { id: 'carriers', label: 'Carriers and places', keys: ['lines', 'vessels', 'ports', 'containers'] },
            { id: 'charges', label: 'Charges and terms', keys: ['invoicing', 'document-fees', 'payment-terms', 'incoterms', 'banks'] },
            { id: 'setup', label: 'Other', keys: ['hs-codes', 'misc', 'uom', 'package-types', 'currencies', 'lifecycle-steps', 'company'] },
          ]
          const placed = new Set(GROUPS.flatMap((g) => g.keys))
          const extra = visibleTiles.filter((t) => !placed.has(t.key))
          return (
            // items-start: a folded group shrinks to its header instead of stretching to the open card beside it (Dec 17)
            <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
              {rk && role !== 'admin' && access.loaded && <p className="md:col-span-2 text-xs text-muted">{staffMasterNote}</p>}
              {GROUPS.map((g) => {
                const items = [...g.keys.map((k) => visibleTiles.find((t) => t.key === k)).filter((t): t is MasterTile => !!t), ...(g.id === 'setup' ? extra : [])]
                return items.length === 0 ? null : <MasterGroup key={g.id} label={g.label} tiles={items} gaps={gaps} defaultOpen={rksFinal} />
              })}
            </div>
          )
        }
        return (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {visibleTiles.map((t) => (
              <MasterCard key={t.key} tile={t} />
            ))}
          </div>
        )
      })()}
    </div>
  )
}

function MasterCard({ tile }: { tile: MasterTile }) {
  const Icon = tile.icon
  return (
    <Link to={tile.path ?? `/master/${tile.key}`}>
      <Card className="flex h-full flex-col justify-between gap-4 p-5 transition hover:border-primary/40 hover:shadow-md">
        <div className="flex items-start justify-between">
          <span className="flex h-10 w-10 items-center justify-center rounded-btn bg-primary/10 text-primary">
            <Icon size={18} />
          </span>
          {tile.live ? (
            <span className="rounded-badge bg-chip-delivered-bg px-1.5 py-0.5 text-[10px] font-semibold text-[#059669]">
              Live
            </span>
          ) : (
            <span className="rounded-badge bg-surface-head px-1.5 py-0.5 text-[10px] font-semibold text-muted">
              Coming soon
            </span>
          )}
        </div>
        <div>
          <div className="flex items-center gap-1.5">
            <h3 className="text-[15px] font-semibold text-text">{tile.label}</h3>
            {tile.count !== undefined && (
              <span className="font-mono text-xs text-muted">({tile.count.toLocaleString('en-IN')})</span>
            )}
          </div>
          <p className="mt-1 text-xs text-muted">{tile.description}</p>
        </div>
        <span className="inline-flex items-center gap-1 text-xs font-medium text-link">
          View <ChevronRight size={13} />
        </span>
      </Card>
    </Link>
  )
}

/** A16: one folded group card for RKS. The header shows how many lists it holds and their entries added up (132); click to see them. */
function MasterGroup({ label, tiles, gaps, defaultOpen = false }: { label: string; tiles: MasterTile[]; gaps: Record<string, string>; defaultOpen?: boolean }) {
  const total = tiles.reduce((a, t) => a + (t.count ?? 0), 0)
  const flagged = tiles.filter((t) => gaps[t.key])
  // Part E: at the RKS company every group starts open
  const [open, setOpen] = useState(defaultOpen)
  return (
    <Card className="p-0">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-center justify-between px-5 py-4 text-left">
        <span><span className="block text-[15px] font-semibold text-text">{label}<span className="ml-2 font-mono text-xs font-normal text-muted">{tiles.length} {tiles.length === 1 ? 'list' : 'lists'}{total > 0 ? ` · ${total.toLocaleString('en-IN')} entries` : ''}</span>{flagged.length > 0 && <span className="ml-2 rounded bg-chip-customs-bg px-1.5 py-0.5 text-[10px] font-semibold text-warning">{flagged.length} to fix</span>}</span><span className="block text-xs text-muted">{tiles.map((t) => t.label).join(', ')}</span></span>
        <ChevronRight size={16} className={`shrink-0 text-muted transition-transform ${open ? 'rotate-90' : ''}`} />
      </button>
      {open && (
        <ul className="border-t border-border">
          {tiles.map((t) => (
            <li key={t.key} className="border-b border-border last:border-b-0">
              <Link to={t.path ?? `/master/${t.key}`} className="flex items-center justify-between px-5 py-2.5 hover:bg-surface-head">
                <span><span className="text-[13.5px] font-medium text-text">{t.label}{t.count !== undefined && <span className="ml-1.5 font-mono text-xs text-muted">({t.count.toLocaleString('en-IN')})</span>}</span><span className="block text-xs text-muted">{t.description}</span>{gaps[t.key] && <span className="mt-0.5 block text-xs font-medium text-warning">{gaps[t.key]}</span>}</span>
                <ChevronRight size={14} className="text-muted" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
