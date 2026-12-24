import { logExport } from '../../lib/exportLog'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isMonochromeBl } from '../../lib/pdf/colourMode'
import { PDFViewer, pdf } from '@react-pdf/renderer'
import { AlertTriangle, FileText, History } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Select } from '../ui/Field'
import { confirmInCompany } from '../../lib/confirmCompany'
import { bookingIssueProblem } from '../../lib/issueGate'
import { COMPANY_PUBLIC_COLS } from '../../lib/identity'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import type { Booking } from '../../lib/types'
import { BlDocument, BlBackside } from '../../lib/pdf/templates/BlFrontSheet'
import { ContainerAttachSheet } from '../../lib/pdf/templates/ContainerAttachSheet'
import { CroDocument } from '../../lib/pdf/templates/CroDocument'
import { klOpDocBlob, klOpDocElement } from '../../lib/pdf/kinetic/klOpDocs'
import { useCompanyKind } from '../../lib/company'
import { blockReason, useKlBookingGate } from '../../lib/kycBlock'
import { KycBlockedLine } from '../kyc/KycBlock'
import {
  OnboardDocument,
  CanDocument,
  DeliveryOrderDocument,
  OffLoadingDocument,
} from '../../lib/pdf/templates/OperationalDocs'
import {
  buildOpDocSnapshot,
  equipmentGroups,
  missingDocFields,
  type DocCompany,
  type OpDocSnapshot,
  type OpDocType,
  type ResolvedMasters,
} from '../../lib/pdf/opDocSnapshot'
import { buildBlSnapshot, isTranshipped, type CompanySettingsLite } from '../../lib/pdf/buildBlSnapshot'
import { blLane, blNumberLaneProblem, portLocode, type PortRow } from '../../lib/pdf/klBlNumber'
import { KL_SELF_DELIVERY_AGENT } from '../../lib/pdf/klBlCargo'
import { KL_BACKSIDE } from '../../lib/pdf/templates/KlBlDocument'
import { loadBlReleaseProblem } from '../../pages/kinetic/klRelease'
import { consigneeBox, notifyBox } from '../../lib/pdf/blRoute'
import {
  missingBlFields,
  formatBlNumber,
  fyCodeFor,
  FALLBACK_BL_SERIES,
  type BlSnapshot,
} from '../../lib/pdf/blSnapshot'
import { BL_TYPE_LABEL, printsBackside, type BlType } from '../../lib/pdf/strings/bl'
import { SigningPanel } from './SigningPanel'
import { BlMasterLink } from './BlMasterLink'
import { BlAmendments } from './BlAmendments'
import { useDataStore } from '../../store/useDataStore'
import { BlContainerSplit } from './BlContainerSplit'
import { KlBlEditor } from './KlBlEditor'
import { BL_NEEDS_SIGN, KlBlSignoff, useBlSigns } from '../kinetic/KlBlSignoff'
import { applyBlEdits, blEditDefaults, readBlEdits, type BlEdits } from '../../lib/pdf/klBlEdits'

/**
 * The Documents tab: every document this booking can produce, in one place.
 *
 * Siddharth's two rules shape this file.
 *
 * First, there is no separate BL section. The BL is created here, with
 * Generate BL Draft, and lives alongside the five operational documents
 * rather than in a tab of its own.
 *
 * Second, nothing is typed onto a document. Every value comes from the
 * booking or from a master the booking points at, so a blank on a document
 * is a blank on the booking — and the fix is made there, once, where every
 * other document picks it up too. That is why this file has no editable
 * fields and instead sends you to the booking section that owns the gap.
 */

type CardKey = OpDocType | 'bl'

const CARDS: {
  key: CardKey
  label: string
  direction: 'Export' | 'Import' | 'Either'
  goesTo: string
}[] = [
  { key: 'bl', label: 'Bill of Lading (HBL)', direction: 'Either', goesTo: 'Shipper / consignee' },
  { key: 'cro', label: 'Container Release Order', direction: 'Export', goesTo: 'Empty depot / CY' },
  { key: 'onboard', label: 'Onboard Confirmation', direction: 'Either', goesTo: 'Shipper or consignee' },
  { key: 'can', label: 'Cargo Arrival Notice', direction: 'Import', goesTo: 'Consignee' },
  { key: 'do', label: 'Delivery Order', direction: 'Import', goesTo: 'Terminal / CFS / CHA' },
  { key: 'offloading', label: 'Off Loading Letter', direction: 'Import', goesTo: 'Empty depot' },
]

/** Which booking tab a missing value is filled in on. */
const FIX_IN: Record<string, string> = {
  // 17 Dec: the Parties tab is part of Shipment details now (RKS tab set)
  'Depot (To)': 'Shipment details',
  Surveyor: 'Shipment details',
  CHA: 'Shipment details',
  Shipper: 'Shipment details',
  Consignee: 'Shipment details',
  'Equipment group': 'Container info',
  'Port of discharge': 'Shipment details',
  Vessel: 'Shipment details',
  'Shipped on board date': 'Shipment details',
  'B/L number': 'Documents — generate the BL first',
  'Valid upto date': 'Container info (CRO)',
  'DO number': 'Shipment details',
}

type VersionRow = {
  id: string
  doc_type: string
  equipment_group: string
  version: number
  file_name: string | null
  storage_path: string | null
  generated_at: string
}

type BlRow = {
  id: string
  /** What the document IS. Separate from bl_type, which is how it PRINTS. */
  role: 'House' | 'Master'
  bl_number: string | null
  bl_type: BlType
  print_mode: 'Original' | 'Scan'
  status: 'Draft' | 'Issued' | 'Released' | 'Cancelled'
  issued_at: string | null
  mbl_number: string | null
  carrier_name: string | null
  carrier_booking_no: string | null
  master_bl_id: string | null
  use_container_sheet: boolean
  /** bl_edits: the BL's own edited text (KlBlEditor). */
  current_fields: Record<string, unknown> | null
}

const BL_TYPES: BlType[] = ['Draft', 'Original', 'Surrender', 'Seaway', 'RFS']
/** Kinetic's list (21 Dec, Siddharth: Seaway, Express and Draft beside Original and Surrender). */
const KL_BL_TYPES: BlType[] = ['Draft', 'Original', 'Surrender', 'Seaway', 'Express', 'RFS']

/** The POD agent as it prints in the BL's Overseas Agent box: name, then the
    first branch's address, in capitals. Read from the Agents master. */
async function agentBoxText(agentId: string | null | undefined): Promise<string> {
  if (!agentId) return ''
  const { data } = await supabase
    .from('agents')
    .select('name, agent_branches(address_raw, city, country)')
    .eq('id', agentId)
    .maybeSingle()
  if (!data) return ''
  const a = data as unknown as {
    name: string
    agent_branches?: { address_raw: string | null; city: string | null; country: string | null }[]
  }
  const br = a.agent_branches?.[0]
  const addr = br?.address_raw || [br?.city, br?.country].filter(Boolean).join(', ')
  return [a.name, addr].filter(Boolean).join('\n').toUpperCase()
}

export function DocumentMakerTab({ booking, onlyOwnDirection, croLine }: {
  booking: Booking
  /** Kinetic NVOCC (audit row 013): an export booking does not show the import-only cards (CAN, DO, Off loading letter), and the other way round */
  onlyOwnDirection?: boolean
  /** The one CRO record's line (number, version, state), so the CRO card says the same as Container info (K-F30) */
  croLine?: string | null
}) {
  const kinetic = useCompanyKind() === 'kinetic'
  const user = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const role = viewAsRole ?? user?.role
  const previewAs = useAuthStore((s) => s.previewAs)
  const canWrite = role === 'admin' || role === 'ops' || role === 'staff'
  const dbId = booking.dbId
  // 1730 (change 5): on Kinetic, while the KYC block is on and this booking's customer is short (and the booking is not a running
  // one), a new BL, issuing a BL and every generated document are grey with the reason. The database refuses them the same way.
  const kyc = useKlBookingGate(kinetic ? dbId : null)
  const kycBlocked = !!kyc?.blocked
  const kycWhy = kycBlocked && kyc ? `Blocked: ${blockReason(kyc)}` : undefined

  const [company, setCompany] = useState<CompanySettingsLite | null>(null)
  const [versions, setVersions] = useState<VersionRow[]>([])
  const [bls, setBls] = useState<BlRow[]>([])
  const [selectedBlId, setSelectedBlId] = useState<string | null>(null)
  const bl = bls.find((b) => b.id === selectedBlId) ?? null
  /* `load` needs to know which BL is open so a reload keeps it open, but it
     must not DEPEND on it: a dependency would rebuild load on every
     selection, and every effect that calls load would fire again. A ref
     carries the value without entering the dependency list. */
  const selectedBlRef = useRef<string | null>(null)
  useEffect(() => {
    selectedBlRef.current = selectedBlId
  }, [selectedBlId])
  const [masters, setMasters] = useState<ResolvedMasters>({})
  // Keyed by the BL it belongs to, so switching BLs never shows one BL's issued copy under another for a moment.
  const [issued, setIssued] = useState<{ blId: string; snap: BlSnapshot } | null>(null)
  const issuedSnapshot = issued && issued.blId === selectedBlId ? issued.snap : null
  // 2460 (Siddharth 21 Dec): on Kinetic an Original or telex release BL is not issued until the freight and local charges are
  // paid (or an Admin releases it with a reason). Asked of the server for the open BL while it is still a draft of a non-Draft
  // type; the database refuses the issue the same way, so this only lets the screen say why first.
  const [blHold, setBlHold] = useState<{ blId: string; problem: string | null } | null>(null)
  const holdBlId = kinetic && dbId && bl && bl.bl_type !== 'Draft' && bl.status === 'Draft' ? bl.id : null
  const holdKey = holdBlId ? holdBlId + ':' + (bl?.bl_type ?? '') : null
  useEffect(() => {
    if (!holdBlId || !dbId) return
    let live = true
    void loadBlReleaseProblem(dbId).then((r) => { if (live) setBlHold({ blId: holdBlId, problem: r.missing ? null : r.error ?? r.problem }) })
    return () => { live = false }
  }, [holdKey, holdBlId, dbId])
  const releaseHeld = holdBlId && blHold?.blId === holdBlId ? blHold.problem : null
  // ... and a BL that carries our signature is issued only once an Admin has approved it as it stands
  const signKey = JSON.stringify([bls.map((b) => [b.id, b.bl_type, b.status, b.current_fields]), booking])
  const { signs, reload: reloadSigns } = useBlSigns(kinetic ? dbId ?? null : null, signKey)
  // Signed URL for the BL backside artwork. The bucket is private; a narrow
  // policy lets this one file be read so the preview shows the same page
  // print appends.
  const [backsideSrc, setBacksideSrc] = useState<string | undefined>(undefined)
  // Logo is public branding and readable, unlike the stamps.
  const [logoSrc, setLogoSrc] = useState<string | undefined>(undefined)
  const [logoGreySrc, setLogoGreySrc] = useState<string | undefined>(undefined)
  // The POD agent, formatted for the BL's Overseas Agent box. Read from the
  // Agents master, so the box is never typed by hand.
  const [deliveryAgent, setDeliveryAgent] = useState('')
  // HS lines for the booking, printed under the cargo on the BL.
  const [hsLines, setHsLines] = useState<{ code: string; cargo: string }[]>([])
  useEffect(() => {
    if (!dbId) return
    let cancelled = false
    void (async () => {
      const { data } = await supabase
        .from('booking_hs_lines')
        .select('cargo_description, hs_code')
        .eq('booking_id', dbId)
        .order('sort_order')
        .order('created_at')
      if (cancelled) return
      setHsLines(
        ((data as unknown as { cargo_description: string | null; hs_code: string | null }[]) ?? []).map((r) => ({
          code: (r.hs_code ?? '').replace(/\./g, ''),
          cargo: r.cargo_description ?? '',
        })),
      )
    })()
    return () => {
      cancelled = true
    }
  }, [dbId])
  // The Ports master: names by id for transhipment legs, and UN/LOCODEs for the Kinetic BL number (KL + POL + POD).
  const [ports, setPorts] = useState<(PortRow & { id: string })[]>([])
  useEffect(() => {
    let cancelled = false
    void supabase
      .from('sea_ports')
      .select('id, name, code')
      .then(({ data }) => {
        if (!cancelled) setPorts(((data as (PortRow & { id: string })[] | null) ?? []))
      })
    return () => {
      cancelled = true
    }
  }, [])
  const portNames = useMemo(() => Object.fromEntries(ports.map((p) => [p.id, p.name])), [ports])

  /* Kinetic BLs print as Kinetic's own (Siddharth's BL KLSOHNSA000542): each party with its address from the Parties
     master, and each container with the fleet's size-type ("20HD"). Read here, frozen into the snapshot on issue. */
  const [klLookups, setKlLookups] = useState<{ partyAddresses: Record<string, string>; fleetTypes: Record<string, string> }>({
    partyAddresses: {},
    fleetTypes: {},
  })
  const partyNames = [booking.shipper, consigneeBox(booking), notifyBox(booking)].map((n) => (n ?? '').trim()).filter(Boolean).join('|')
  const boxNos = [...(booking.containerDetails ?? []).map((d) => d.containerNo ?? ''), ...(booking.containerNos ?? [])]
    .map((n) => n.trim().toUpperCase())
    .filter(Boolean)
    .join('|')
  useEffect(() => {
    if (!kinetic) return
    let cancelled = false
    void (async () => {
      const names = partyNames ? partyNames.split('|') : []
      const nos = boxNos ? [...new Set(boxNos.split('|'))] : []
      const [pr, cr] = await Promise.all([
        names.length
          ? supabase.from('parties').select('legal_name, display_name, address_raw').or(
              names.map((n) => 'legal_name.ilike.' + JSON.stringify(n) + ',display_name.ilike.' + JSON.stringify(n)).join(','),
            )
          : Promise.resolve({ data: [] }),
        nos.length ? supabase.from('containers').select('container_no, size, container_type').in('container_no', nos) : Promise.resolve({ data: [] }),
      ])
      if (cancelled) return
      const partyAddresses: Record<string, string> = {}
      for (const r of (pr.data as { legal_name: string | null; display_name: string | null; address_raw: string | null }[] | null) ?? []) {
        if (!r.address_raw) continue
        for (const n of [r.legal_name, r.display_name]) if (n) partyAddresses[n.trim().toUpperCase()] ??= r.address_raw
      }
      const fleetTypes: Record<string, string> = {}
      for (const r of (cr.data as { container_no: string; size: string | null; container_type: string | null }[] | null) ?? []) {
        const size = (r.size ?? '').replace(/\D/g, '')
        if (size && r.container_type) fleetTypes[r.container_no.toUpperCase()] = size + r.container_type.toUpperCase()
      }
      setKlLookups({ partyAddresses, fleetTypes })
    })()
    return () => {
      cancelled = true
    }
  }, [kinetic, partyNames, boxNos])
  // Goods delivered in India with no POD agent chosen: Kinetic itself is the delivery agent, as on its import BLs.
  const podInIndia = (portLocode(booking.pod, ports) ?? '').startsWith('IN')
  const blDeliveryAgent = kinetic && !booking.podAgentId && podInIndia ? KL_SELF_DELIVERY_AGENT : deliveryAgent
  const klParam = kinetic ? klLookups : undefined
  const podAgentId = booking.podAgentId
  useEffect(() => {
    let cancelled = false
    void agentBoxText(podAgentId).then((t) => {
      if (!cancelled) setDeliveryAgent(t)
    })
    return () => {
      cancelled = true
    }
  }, [podAgentId])
  const [open, setOpen] = useState<{ type: CardKey; group: string } | null>(null)
  // Siddharth, 24 Dec (SQL 3180): the DO is not generated until every invoice is paid, or an Admin releases it with a reason, as on the DO desk.
  // undefined while it is being asked, '' when nothing holds it.
  const [doHold, setDoHold] = useState<string | undefined>(undefined)
  const doOpen = kinetic && open?.type === 'do'
  useEffect(() => {
    if (!doOpen || !dbId) { setDoHold(undefined); return }
    let live = true
    const ask = () => { if (document.visibilityState === 'visible') void Promise.resolve(supabase.rpc('kl_do_payment_problem', { p_booking: dbId })).then(({ data, error: e }) => { if (live) setDoHold(e ? 'The payment check could not be made just now. Reload to try again.' : ((data as string | null) ?? '')) }) }
    ask()
    document.addEventListener('visibilitychange', ask); window.addEventListener('kl-release-changed', ask)
    return () => { live = false; document.removeEventListener('visibilitychange', ask); window.removeEventListener('kl-release-changed', ask) }
  }, [doOpen, dbId])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!dbId) return
    const [{ data: cs }, { data: vers }, { data: blRows }] = await Promise.all([
      supabase.from('company_settings').select(COMPANY_PUBLIC_COLS).limit(1).maybeSingle(),
      supabase
        .from('document_versions')
        .select('id, doc_type, equipment_group, version, file_name, storage_path, generated_at')
        .eq('booking_id', dbId)
        .order('version', { ascending: false }),
      // Every BL on this booking. It used to be the one bl_state row, whose
      // primary key WAS booking_id -- see migration 0088.
      supabase
        .from('bls')
        .select('*')
        .eq('booking_id', dbId)
        .order('role', { ascending: true })
        .order('created_at', { ascending: true }),
    ])
    setCompany((cs as CompanySettingsLite | null) ?? null)

    const paths = cs as unknown as {
      bl_backside_path?: string
      logo_path?: string
      logo_grey_path?: string
    } | null
    const signArt = async (path?: string) => {
      if (!path) return undefined
      const { data } = await supabase.storage.from('company-assets').createSignedUrl(path, 3600)
      return data?.signedUrl
    }
    setBacksideSrc(await signArt(paths?.bl_backside_path))
    setLogoSrc(await signArt(paths?.logo_path))
    setLogoGreySrc(await signArt(paths?.logo_grey_path))
    setVersions((vers as VersionRow[]) ?? [])
    const rows = (blRows as BlRow[] | null) ?? []
    setBls(rows)
    // Keep whatever was open; otherwise open the first, which is the House BL
    // because the query orders House before Master.
    const keep = selectedBlRef.current
    const nextId = keep && rows.some((r) => r.id === keep) ? keep : rows[0]?.id ?? null
    setSelectedBlId(nextId)

    // Resolve the masters the booking points at, so the documents can print
    // their full address blocks.
    const [depot, returnDepot, surveyor, cha] = await Promise.all([
      booking.depotId
        ? supabase.from('empty_depots').select('*').eq('id', booking.depotId).maybeSingle()
        : Promise.resolve({ data: null }),
      booking.returnDepotId
        ? supabase.from('empty_depots').select('*').eq('id', booking.returnDepotId).maybeSingle()
        : Promise.resolve({ data: null }),
      booking.surveyorRefId
        ? supabase.from('surveyors').select('*').eq('id', booking.surveyorRefId).maybeSingle()
        : Promise.resolve({ data: null }),
      booking.chaId
        ? supabase.from('chas').select('*').eq('id', booking.chaId).maybeSingle()
        : Promise.resolve({ data: null }),
    ])
    setMasters({
      depot: depot.data as ResolvedMasters['depot'],
      returnDepot: returnDepot.data as ResolvedMasters['returnDepot'],
      surveyor: surveyor.data as ResolvedMasters['surveyor'],
      cha: cha.data as ResolvedMasters['cha'],
    })
  }, [dbId, booking.depotId, booking.returnDepotId, booking.surveyorRefId, booking.chaId])

  useEffect(() => {
    load()
  }, [load])

  /* The issued snapshot of the BL that is OPEN. Each BL keeps its own version chain, keyed by its number in
     equipment_group: a booking can carry several BLs, and reading "the latest BL version of the booking" showed one BL's
     issued copy under another's number. Read again whenever the open BL or its versions change. A version stored before
     this fix has group '' and is used only when the booking has a single BL, where it cannot belong to another. */
  const blVersionCount = versions.filter((v) => v.doc_type === 'bl').length
  useEffect(() => {
    if (!dbId || !bl || bl.status === 'Draft' || !bl.bl_number) {
      setIssued(null)
      return
    }
    let cancelled = false
    void (async () => {
      const groups = bls.length === 1 ? [bl.bl_number!, ''] : [bl.bl_number!]
      const { data: ver } = await supabase
        .from('document_versions')
        .select('snapshot, equipment_group')
        .eq('booking_id', dbId)
        .eq('doc_type', 'bl')
        .in('equipment_group', groups)
        .order('version', { ascending: false })
      if (cancelled) return
      const rows = (ver as { snapshot: BlSnapshot; equipment_group: string }[] | null) ?? []
      const own = rows.find((r) => r.equipment_group === bl.bl_number) ?? rows.find((r) => r.equipment_group === '')
      setIssued(own?.snapshot ? { blId: bl.id, snap: own.snapshot } : null)
    })()
    return () => {
      cancelled = true
    }
  }, [dbId, bl, bls.length, blVersionCount])

  const groups = useMemo(() => equipmentGroups(booking), [booking])

  // Memoised: a fresh object each render would make the snapshot below
  // rebuild on every render, which re-renders the PDF preview continuously.
  const docCompany: DocCompany | null = useMemo(
    () =>
      company
        ? {
            logoSrc,
            legalName: company.legal_name,
            principalName: (company as unknown as { principal_name: string }).principal_name,
            corporateAddress: company.corporate_address,
            gstAddress: (company as unknown as { gst_address: string }).gst_address,
            tel: company.tel,
            email: company.email,
            website: company.website,
            gstin: (company as unknown as { gstin?: string | null }).gstin ?? null,
            pan: (company as unknown as { pan?: string | null }).pan ?? null,
            cin: (company as unknown as { cin?: string | null }).cin ?? null,
          }
        : null,
    [company, logoSrc],
  )

  // Kinetic: the BL's own edits (parties, goods column, containers), laid over what the booking prints.
  const blEdits = useMemo(() => (kinetic ? readBlEdits(bl?.current_fields) : {}), [kinetic, bl?.current_fields])
  const saveBlEdits = async (next: BlEdits | null) => {
    if (!bl) return
    setError(null)
    // Read the row afresh so nothing else kept in current_fields is lost.
    const { data: row } = await supabase.from('bls').select('current_fields').eq('id', bl.id).maybeSingle()
    const fields = { ...(((row as { current_fields?: Record<string, unknown> } | null)?.current_fields) ?? {}) }
    if (next) fields.bl_edits = next
    else delete fields.bl_edits
    const { error: err } = await supabase.from('bls').update({ current_fields: fields }).eq('id', bl.id)
    if (err) setError(err.message)
    await load()
  }

  // What the BL prints from the booking alone, before its own edits.
  const blBase = useMemo(() => {
    if (!company) return null
    return buildBlSnapshot({
      booking,
      company,
      blNumber: bl?.bl_number ?? '',
      blType: bl?.bl_type ?? 'Draft',
      printMode: bl?.print_mode ?? 'Original',
      useContainerSheet: bl?.use_container_sheet ?? false,
      issuedAt: bl?.issued_at ?? null,
      deliveryAgent: blDeliveryAgent,
      hsLines,
      portNames,
      kinetic: klParam,
      // Scan Copy prints everything black and white, so it takes the
      // greyscale masthead; a colour logo on a mono page would be the one
      // thing that gave it away as not a photocopy.
      // Same derivation as the snapshot: Scan Copy only means anything on an
      // Original, so a Telex or Seaway BL keeps the colour masthead even if
      // Scan was left switched on from an earlier Original (spec F15).
      logoSrc: isMonochromeBl(bl?.bl_type, bl?.print_mode) ? (logoGreySrc ?? logoSrc) : logoSrc,
    })
  }, [booking, company, bl, logoSrc, logoGreySrc, blDeliveryAgent, hsLines, portNames, klParam])
  const blSnapshot = useMemo(
    () => issuedSnapshot ?? (blBase ? applyBlEdits(blBase, blEdits) : null),
    [issuedSnapshot, blBase, blEdits],
  )

  const opSnapshot = useMemo(() => {
    if (!open || open.type === 'bl' || !docCompany) return null
    return buildOpDocSnapshot({
      docType: open.type,
      booking,
      company: docCompany,
      equipmentGroup: open.group,
      printedBy: user?.name ?? '',
      masters,
    })
  }, [open, docCompany, booking, masters, user])

  const latestFor = (type: CardKey, group = '') =>
    versions.find((v) => v.doc_type === type && (v.equipment_group ?? '') === group)

  const renderOp = (snap: OpDocSnapshot) => {
    // Kinetic Line (17 Dec build): CRO, Onboard, CAN, DO and Off-loading letter on the RKS document look
    if (kinetic) return klOpDocElement(snap)
    switch (snap.docType) {
      case 'cro':
        return <CroDocument snapshot={snap} />
      case 'onboard':
        return <OnboardDocument snapshot={snap} />
      case 'can':
        return <CanDocument snapshot={snap} />
      case 'do':
        return <DeliveryOrderDocument snapshot={snap} />
      case 'offloading':
        return <OffLoadingDocument snapshot={snap} />
    }
  }

  const codeFor = (snap: OpDocSnapshot) =>
    snap.docType === 'cro'
      ? 'CRO_' + snap.equipmentGroup
      : snap.docType === 'do'
        ? 'DO'
        : snap.docType === 'can'
          ? 'CAN'
          : snap.docType === 'onboard'
            ? 'ONBOARD'
            : 'OFFLOADING'

  /** Allocates the permanent BL number and creates the Draft. */
  const handleGenerateBl = async (role: 'House' | 'Master' = 'House') => {
    if (!dbId) return
    setBusy(true)
    setError(null)
    let blNumber: string
    if (kinetic) {
      // Kinetic (Siddharth, 21 Dec): KL + POL + POD + 6 digits, e.g. KLSOHNSA000000. The ports come from the booking and
      // the Ports master; the database gives the running number (SQL 2450). A port without a code stops here: no guess.
      const lane = blLane(booking, ports)
      if ('problem' in lane) {
        setError(lane.problem)
        setBusy(false)
        return
      }
      const { data: no, error: noErr } = await supabase.rpc('next_kl_bl_number', { p_pol: lane.pol, p_pod: lane.pod })
      if (noErr || typeof no !== 'string') {
        setError(noErr?.message ?? 'Could not get a BL number.')
        setBusy(false)
        return
      }
      blNumber = no
    } else {
      const { data: seq, error: seqErr } = await supabase.rpc('next_document_number', {
        p_series: 'nvocc_bl',
      })
      if (seqErr) {
        setError(seqErr.message)
        setBusy(false)
        return
      }
      // The series comes from company settings, not from a constant. It used
      // to be the booking prefix, which made a BL number look exactly like a
      // booking reference -- see formatBlNumber for what that produced.
      const { data: series } = await supabase
        .from('company_settings')
        .select('bl_series')
        .maybeSingle()
      blNumber = formatBlNumber(
        series?.bl_series || FALLBACK_BL_SERIES,
        fyCodeFor(),
        seq as number,
      )
    }
    // A new BL is ADDED, never an update of "the" BL -- a booking can carry
    // several (migration 0088). Each takes its own number from the BL series.
    const { data: created, error: upErr } = await supabase
      .from('bls')
      .insert({
        booking_id: dbId,
        role,
        lifecycle: 'Draft',
        current_fields: {},
        bl_number: blNumber,
        bl_type: 'Draft',
        status: 'Draft',
        created_by: user?.name ?? null,
      })
      .select('id')
      .single()

    if (upErr) {
      // The database refuses a Master BL with no House to cover, so the
      // message it gives is the one worth showing.
      setError(upErr.message)
    } else if (role === 'House' && !booking.hblNo) {
      await supabase.from('bookings').update({ hbl_no: blNumber }).eq('id', dbId)
    }
    setBusy(false)
    await load()
    if (created) setSelectedBlId((created as { id: string }).id)
    setOpen({ type: 'bl', group: '' })
  }

  const patchBl = async (changes: Partial<BlRow>) => {
    if (!dbId || !selectedBlId) return
    setBusy(true)
    const { error: err } = await supabase.from('bls').update(changes).eq('id', selectedBlId)
    if (err) setError(err.message)
    setBusy(false)
    load()
  }

  const storeVersion = async (
    docType: string,
    group: string,
    snapshot: unknown,
    fileName: string,
    blob: Blob,
  ) => {
    const last = versions.find((v) => v.doc_type === docType && (v.equipment_group ?? '') === group)
    const version = (last?.version ?? 0) + 1
    const path = dbId + '/' + docType + '/' + version + '_' + fileName
    const { error: upErr } = await supabase.storage
      .from('generated-documents')
      .upload(path, blob, { contentType: 'application/pdf', upsert: false })
    if (upErr) throw new Error(upErr.message)

    const { data: auth } = await supabase.auth.getUser()
    const { error: insErr } = await supabase.from('document_versions').insert({
      booking_id: dbId,
      doc_type: docType,
      equipment_group: group,
      version,
      snapshot: snapshot as Record<string, unknown>,
      file_name: fileName,
      storage_path: path,
      generated_by: auth?.user?.id ?? null,
    })
    if (insErr) throw new Error(insErr.message)
    return version
  }

  const download = (blob: Blob, fileName: string) => {
    logExport('pdf', fileName)
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = fileName
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleGenerateOp = async () => {
    if (!opSnapshot || !dbId || !open) return
    setBusy(true)
    setError(null)
    try {
      const fileName = booking.bookingRef + '_' + codeFor(opSnapshot) + '.pdf'
      const blob = kinetic ? await klOpDocBlob(opSnapshot) : await pdf(renderOp(opSnapshot)!).toBlob()
      await storeVersion(opSnapshot.docType, open.group, opSnapshot, fileName, blob)
      download(blob, fileName)
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not generate')
    }
    setBusy(false)
  }

  /**
   * Re-issue after an approved amendment. The booking now carries the approved
   * POD agent and freight terms, but the page's copy of it may be older, so the
   * two amended values are read fresh from the database and the snapshot is
   * built from those. The BL keeps its number and original issue date; it gains
   * the next document version, and only then is the amendment marked Reissued.
   */
  const handleReissue = async (amendmentId: string) => {
    if (!company || !dbId || !bl) throw new Error('The BL is not ready to re-issue.')
    const { data: fresh } = await supabase
      .from('bookings')
      .select('pod_agent_id, freight_terms')
      .eq('id', dbId)
      .maybeSingle()
    if (!fresh) throw new Error('Could not read the booking.')
    const freshAgent = (fresh as { pod_agent_id: string | null }).pod_agent_id
    const freshTerms = (fresh as { freight_terms: string | null }).freight_terms
    const snapshot = buildBlSnapshot({
      booking: { ...booking, podAgentId: freshAgent, freightTerms: freshTerms } as typeof booking,
      company,
      blNumber: bl.bl_number ?? '',
      blType: bl.bl_type,
      printMode: bl.print_mode,
      useContainerSheet: bl.use_container_sheet,
      issuedAt: bl.issued_at,
      logoSrc: isMonochromeBl(bl.bl_type, bl.print_mode) ? (logoGreySrc ?? logoSrc) : logoSrc,
      deliveryAgent: freshAgent ? await agentBoxText(freshAgent) : kinetic && podInIndia ? KL_SELF_DELIVERY_AGENT : '',
      hsLines,
      portNames,
      kinetic: klParam,
      edits: kinetic ? readBlEdits(bl.current_fields) : null,
    })
    const fileName = (bl.bl_number ?? 'BL') + '_' + bl.bl_type.toUpperCase() + '_AMENDED.pdf'
    const blob = await pdf(<BlDocument snapshot={snapshot} backsideSrc={backsideSrc} />).toBlob()
    const version = await storeVersion('bl', bl.bl_number ?? '', snapshot, fileName, blob)
    const { error: err } = await supabase.rpc('record_bl_reissue', {
      p_amendment: amendmentId,
      p_version: version,
    })
    if (err) throw new Error(err.message)
    download(blob, fileName)
    await load()
    void useDataStore.getState().fetchBookings()
  }

  const handleIssueBl = async () => {
    if (!blSnapshot || !dbId || !bl || !company) return
    if (blMissing.length) {
      setError('Fill these first: ' + blMissing.join(', '))
      return
    }
    if (!confirmInCompany('This Bill of Lading')) return
    setBusy(true)
    setError(null)
    try {
      const gate = await bookingIssueProblem(dbId, 'BL')
      if (gate) throw new Error(gate)
      // The snapshot on screen is the DRAFT, built with no issue date, so its "Place and date of issue" is empty. Build the
      // issued copy again with the issue time, and stamp the BL with that same time, so the PDF, the stored snapshot and
      // the BL row all say the same thing.
      const issuedAt = new Date().toISOString()
      const snapshot = buildBlSnapshot({
        booking,
        company,
        blNumber: bl.bl_number ?? '',
        blType: bl.bl_type,
        printMode: bl.print_mode,
        useContainerSheet: bl.use_container_sheet,
        issuedAt,
        deliveryAgent: blDeliveryAgent,
        hsLines,
        portNames,
        kinetic: klParam,
        edits: blEdits,
        logoSrc: isMonochromeBl(bl.bl_type, bl.print_mode) ? (logoGreySrc ?? logoSrc) : logoSrc,
      })
      if (!snapshot.placeAndDateOfIssue.trim()) throw new Error('The place and date of issue came out empty. Nothing was issued.')
      const fileName = snapshot.blNumber + '_' + bl.bl_type.toUpperCase() + '.pdf'
      const blob = await pdf(<BlDocument snapshot={snapshot} backsideSrc={backsideSrc} />).toBlob()
      await storeVersion('bl', bl.bl_number ?? '', snapshot, fileName, blob)
      const { error: issueErr } = await supabase
        .from('bls')
        .update({ status: 'Issued', issued_at: issuedAt })
        .eq('id', bl.id)
      if (issueErr) throw new Error(issueErr.message)
      download(blob, fileName)
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not issue')
    }
    setBusy(false)
  }

  if (!dbId) {
    return (
      <Card className="p-4 text-sm text-muted">
        This booking is not saved to the database yet, so documents cannot be
        generated or versioned.
      </Card>
    )
  }

  /**
   * What blocks issuing a BL.
   *
   * On top of the BL's own required fields, v2 adds two that live on the
   * BOOKING: the POD Agent, which prints in the Overseas Agent box, and the
   * freight terms. A draft may print without them -- that is explicitly
   * allowed -- but a non-draft may not be issued, because those two are
   * exactly the blanks that would otherwise go out on a transport document.
   */
  const bookingMissing =
    bl && bl.bl_type !== 'Draft'
      ? [
          // Kinetic delivering in India is its own delivery agent, so it needs no POD agent.
          ...(booking.podAgentId || (kinetic && podInIndia) ? [] : ['POD agent (Parties tab)']),
          ...(booking.freightTerms ? [] : ['Freight terms, PREPAID or COLLECT (Product info tab)']),
        ]
      : []
  const blIssued = bl?.status === 'Issued'
  // Kinetic: the number must still carry the booking's lane, and a transhipped booking must name where it tranships.
  const laneProblem = kinetic && bl && !blIssued ? blNumberLaneProblem(bl.bl_number, booking, ports) : null
  const transhipMissing =
    bl && !blIssued && blSnapshot && isTranshipped(booking) && !blSnapshot.routeOrTransshipment.trim()
      ? ['Place of transhipment (add each vessel leg with its port in Shipment details)']
      : []
  // our signature (24 Dec): needed for these types until the BL is issued
  const signNeeded = kinetic && !!bl && bl.status === 'Draft' && BL_NEEDS_SIGN.includes(bl.bl_type)
  const sign = bl ? signs?.get(bl.id) : undefined
  const signAdmin = role === 'admin' && !previewAs
  const signOk = sign?.state === 'approved'
  const signHeld = signNeeded && !signOk && !signAdmin
  // what staff see and print before the approval is the draft, never something that looks like the final BL
  const shownSnapshot = blSnapshot && signHeld ? { ...blSnapshot, blType: 'Draft' as BlType } : blSnapshot
  const blMissing = [
    ...(blSnapshot ? missingBlFields(blSnapshot) : []),
    ...bookingMissing,
    ...transhipMissing,
    ...(laneProblem ? [laneProblem] : []),
    // A Seaway or Express BL is delivered to a named consignee, so it cannot be made out TO ORDER.
    ...(kinetic && (bl?.bl_type === 'Seaway' || bl?.bl_type === 'Express') && /^\s*TO\s+ORDER\b/i.test(blSnapshot?.consignee ?? '')
      ? ['A named consignee (a ' + bl.bl_type + ' BL cannot be made out TO ORDER)']
      : []),
  ]
  const opMissing = opSnapshot ? missingDocFields(opSnapshot) : []
  const houseCount = bls.filter((b) => b.role === 'House').length
  const masterCount = bls.filter((b) => b.role === 'Master').length
  const issuedCount = bls.filter(
    (b) => b.status === 'Issued' || b.status === 'Released' || b.status === 'Cancelled',
  ).length

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-display text-lg">Documents</h2>
        <p className="text-sm text-muted">
          Generated from this booking. Every value comes from the booking or
          its masters — to change what prints, change it on the booking.
        </p>
      </div>
      {kycBlocked && kyc && (
        <KycBlockedLine partyId={kyc.partyId} partyName={kyc.partyName} status={kyc.status} missing={kyc.missing} what="New BLs, issuing a BL and generated documents on this booking are" />
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {CARDS.filter((card) => !onlyOwnDirection || card.direction === 'Either' || card.direction === booking.direction).map((card) => {
          const mismatch = card.direction !== 'Either' && card.direction !== booking.direction

          if (card.key === 'bl') {
            return (
              <Card key="bl" className="space-y-2 p-3">
                <CardHead card={card} mismatch={false} />
                {/* A list, not one BL (spec v2). A booking can carry one BL,
                    several House BLs, or House BLs plus the Master that
                    covers them. Each row opens that BL in the editor below. */}
                {bls.length === 0 ? (
                  <p className="text-xs text-muted">
                    None yet. Adding one allocates a permanent number from the BL series.
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {bls.map((row) => (
                      <li key={row.id}>
                        <button
                          onClick={() => {
                            setSelectedBlId(row.id)
                            setOpen({ type: 'bl', group: '' })
                          }}
                          className={`flex w-full items-center justify-between gap-2 rounded-btn border px-2 py-1.5 text-left transition ${
                            row.id === selectedBlId
                              ? 'border-primary/50 bg-primary/5'
                              : 'border-line hover:bg-surface-2/60'
                          }`}
                        >
                          <span>
                            <span className="font-mono text-xs text-heading">
                              {row.bl_number ?? 'No number'}
                            </span>
                            <span className="ml-1.5 text-[10px] uppercase tracking-wide text-muted">
                              {row.role}
                            </span>
                          </span>
                          <span className="shrink-0 text-[10px] text-muted">
                            {BL_TYPE_LABEL[row.bl_type]} · {row.status}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="flex flex-wrap gap-1.5">
                  <Button
                    size="sm"
                    onClick={() => void handleGenerateBl('House')}
                    disabled={!canWrite || busy || kycBlocked}
                    why={kycWhy}
                  >
                    {busy ? 'Adding…' : bls.length === 0 ? 'Add BL' : 'Add House BL'}
                  </Button>
                  {/* The database refuses a Master with no House to cover, so
                      the button only appears once there is one. */}
                  {houseCount > 0 && masterCount === 0 && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleGenerateBl('Master')}
                      disabled={!canWrite || busy || kycBlocked}
                      why={kycWhy}
                    >
                      Add Master BL
                    </Button>
                  )}
                </div>

                {bls.length > 0 && (
                  <p className="text-[10px] text-muted">
                    {issuedCount} of {bls.length} issued. The booking cannot close until every BL
                    is issued, released or cancelled.
                  </p>
                )}
              </Card>
            )
          }

          const type = card.key as OpDocType
          const cardGroups = type === 'cro' && groups.length > 0 ? groups.map((g) => g.code) : ['']

          return cardGroups.map((group) => {
            const latest = latestFor(type, group)
            return (
              <Card key={type + group} className="space-y-2 p-3">
                <CardHead card={card} mismatch={mismatch} group={group} direction={booking.direction} />
                <p className="text-xs text-muted">
                  {type === 'cro' && croLine !== undefined
                    ? (croLine ?? 'No CRO issued yet. Issue it on Container info.')
                    : latest
                    ? 'v' + latest.version + ' · ' + new Date(latest.generated_at).toLocaleDateString('en-GB')
                    : 'Not generated yet'}
                </p>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setOpen({ type, group })}>
                    Open
                  </Button>
                  {latest && (
                    <span className="inline-flex items-center gap-1 text-xs text-muted">
                      <History size={12} />
                      {versions.filter((v) => v.doc_type === type && (v.equipment_group ?? '') === group).length}
                    </span>
                  )}
                </div>
              </Card>
            )
          })
        })}
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {open?.type === 'bl' && bl?.bl_number && blSnapshot && (
        <Card className="space-y-4 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-wide text-muted">MTD Number</p>
              <p className="font-mono text-base">{bl.bl_number}</p>
            </div>
            <div>
              <p className="font-mono text-[10px] uppercase tracking-wide text-muted">BL Type</p>
              <Select
                value={bl.bl_type}
                disabled={!canWrite || blIssued || busy}
                onChange={(e) => {
                  const next = e.target.value as BlType
                  // Leaving Original also leaves Scan Copy behind: the
                  // control disappears with the type, so a stored 'Scan'
                  // would keep printing black and white with nothing on
                  // screen to explain it.
                  patchBl(
                    next === 'Original'
                      ? { bl_type: next }
                      : { bl_type: next, print_mode: 'Original' },
                  )
                }}
              >
                {(kinetic ? KL_BL_TYPES : BL_TYPES).map((t) => (
                  <option key={t} value={t}>
                    {BL_TYPE_LABEL[t]}
                  </option>
                ))}
              </Select>
            </div>
            {bl.bl_type === 'Original' && (
              <div>
                <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Print mode</p>
                <Select
                  value={bl.print_mode}
                  disabled={!canWrite || busy}
                  onChange={(e) => patchBl({ print_mode: e.target.value as 'Original' | 'Scan' })}
                >
                  <option value="Original">Original (colour, 3 originals)</option>
                  <option value="Scan">Scan Copy (black and white)</option>
                </Select>
              </div>
            )}
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={bl.use_container_sheet}
                disabled={!canWrite || blIssued || busy}
                onChange={(e) => patchBl({ use_container_sheet: e.target.checked })}
              />
              Use container attach sheet
            </label>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setOpen(null)}>
              Close
            </Button>
          </div>

          <MissingList items={blMissing} blocking />

          {signNeeded && (signs === null
            ? <p role="alert" className="text-[13px] text-danger">Whether this BL is approved could not be read just now. Reload to try again.</p>
            : signs && <KlBlSignoff key={'sign-' + bl.id} blId={bl.id} blType={bl.bl_type} sign={sign} admin={signAdmin} me={user?.name ?? 'Admin'} canSend={canWrite} blocked={[...blMissing, ...(kycBlocked ? ['the customer\'s KYC'] : [])]} onDone={reloadSigns} />)}

          {releaseHeld && (
            <p className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-200" data-testid="kl-bl-payment-hold">
              <strong>Held for payment.</strong> {releaseHeld} The Release gate card above shows what is unpaid and lets you ask an Admin.
            </p>
          )}

          {kinetic && blBase && (
            <KlBlEditor
              key={'KlBlEditor-' + bl.id}
              defaults={blEditDefaults(blBase)}
              edits={blEdits}
              disabled={!canWrite || blIssued || bl.status === 'Released' || busy}
              onSave={saveBlEdits}
            />
          )}

          {printsBackside(bl.bl_type) && !backsideSrc && !kinetic && (
            <p className="rounded border border-line bg-surface-2 p-3 text-sm text-muted">
              No BL backside artwork uploaded, so this type cannot print a
              complete document. Add it under Master Data → Company settings.
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <Button
              variant="ghost"
              onClick={async () => {
                const blob = await pdf(<BlDocument snapshot={shownSnapshot!} backsideSrc={backsideSrc} />).toBlob()
                download(blob, bl.bl_number + '_' + shownSnapshot!.blType.toUpperCase() + '.pdf')
              }}
            >
              {signHeld ? 'Print draft' : 'Print BL'}
            </Button>
            {printsBackside(bl.bl_type) && !signHeld && (
              <Button
                variant="ghost"
                onClick={async () => {
                  const { Document } = await import('@react-pdf/renderer')
                  const blob = await pdf(
                    <Document title={bl.bl_number + ' backside'}>
                      <BlBackside
                        scan={isMonochromeBl(bl.bl_type, bl.print_mode)}
                        src={kinetic ? (isMonochromeBl(bl.bl_type, bl.print_mode) ? KL_BACKSIDE.grey : KL_BACKSIDE.colour) : backsideSrc}
                      />
                    </Document>,
                  ).toBlob()
                  download(blob, bl.bl_number + '_BACKSIDE.pdf')
                }}
              >
                Backside
              </Button>
            )}
            {blSnapshot.containers.length > 0 && (
              <Button
                variant="ghost"
                onClick={async () => {
                  const blob = await pdf(<ContainerAttachSheet snapshot={shownSnapshot!} />).toBlob()
                  download(blob, bl.bl_number + '_CONTAINER_SHEET.pdf')
                }}
              >
                Container attach sheet
              </Button>
            )}
            {!blIssued && (
              <Button
                onClick={handleIssueBl}
                disabled={!canWrite || signHeld || busy || blMissing.length > 0 || bl.bl_type === 'Draft' || kycBlocked || !!releaseHeld}
                why={kycWhy ?? (releaseHeld ? 'Held for payment: ' + releaseHeld : signHeld ? 'An Admin approves this BL first: it carries our signature' : undefined)}
                title={
                  bl.bl_type === 'Draft'
                    ? 'Choose a type other than Draft to issue'
                    : bookingMissing.length > 0
                      ? 'Set ' + bookingMissing.join(' and ') + ' on the booking first'
                      : undefined
                }
              >
                {signNeeded && signAdmin && !signOk ? 'Approve and issue BL' : 'Issue BL'}
              </Button>
            )}
          </div>

          <BlMasterLink
            key={'BlMasterLink-' + bl.id}
            bl={bl}
            all={bls}
            disabled={!canWrite || blIssued || bl.status === 'Released'}
            onChanged={load}
          />

          {(bl.status === 'Issued' || bl.status === 'Released') && (
            <BlAmendments
              key={'BlAmendments-' + bl.id}
              blId={bl.id}
              currentAgentId={booking.podAgentId}
              currentFreightTerms={booking.freightTerms}
              disabled={!canWrite || kycBlocked}
              onReissue={handleReissue}
            />
          )}

          <BlContainerSplit
            booking={booking}
            blId={bl.id}
            blRole={bl.role}
            disabled={!canWrite || blIssued}
          />

          <SigningPanel
            snapshot={blSnapshot}
            blNumber={bl.bl_number}
            blType={bl.bl_type}
            bookingId={dbId}
            isAdmin={role === 'admin'}
          />

          <VersionHistory rows={versions.filter((v) => v.doc_type === 'bl')} />

          <PDFViewer className="min-h-[70vh] w-full rounded border" showToolbar>
            <BlDocument snapshot={shownSnapshot!} backsideSrc={backsideSrc} />
          </PDFViewer>
        </Card>
      )}

      {open && open.type !== 'bl' && opSnapshot && (
        <Card className="space-y-3 p-4">
          <div className="flex items-center gap-3">
            <h3 className="font-display">
              {CARDS.find((c) => c.key === open.type)?.label}
              {open.group ? ' · ' + open.group : ''}
            </h3>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setOpen(null)}>
              Close
            </Button>
          </div>

          {doOpen && doHold && (
            <p className="rounded-btn border border-danger/40 bg-ers px-4 py-3 text-[13.5px] text-text" data-testid="kl-do-held"><b className="font-semibold text-er">DO held for payment.</b> {doHold} The Release gate above shows what is unpaid, and is where an Admin releases it.</p>
          )}

          <MissingList items={opMissing} />

          <div className="flex flex-wrap gap-2">
            <Button onClick={handleGenerateOp} disabled={!canWrite || busy || kycBlocked || (doOpen && doHold !== '')} why={kycWhy ?? (doOpen && doHold ? 'Held for payment' : undefined)}>
              {busy ? 'Generating…' : 'Generate & download'}
            </Button>
          </div>

          <VersionHistory
            rows={versions.filter(
              (v) => v.doc_type === open.type && (v.equipment_group ?? '') === open.group,
            )}
          />

          {/* a held DO is not drawn either: the viewer has its own print and download buttons */}
          {(!doOpen || doHold === '') && <PDFViewer className="min-h-[70vh] w-full rounded border" showToolbar>
            {renderOp(opSnapshot)!}
          </PDFViewer>}
        </Card>
      )}
    </div>
  )
}

function CardHead({
  card,
  mismatch,
  group,
  direction,
}: {
  card: { label: string; direction: string; goesTo: string }
  mismatch: boolean
  group?: string
  direction?: string
}) {
  return (
    <>
      <div className="flex items-start gap-2">
        <FileText size={16} className="mt-0.5 text-muted" />
        <div className="min-w-0 flex-1">
          <p className="font-medium">
            {card.label}
            {group ? ' · ' + group : ''}
          </p>
          <p className="text-xs text-muted">{card.goesTo}</p>
        </div>
        <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] uppercase text-muted">
          {card.direction}
        </span>
      </div>
      {mismatch && (
        <p className="flex items-start gap-1 text-xs text-amber-700 dark:text-amber-300">
          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
          Usually an {card.direction.toLowerCase()} document; this booking is{' '}
          {String(direction).toLowerCase()}.
        </p>
      )}
    </>
  )
}

/**
 * Missing values point at the booking section that owns them, because that
 * is where they are fixed — there is nowhere on the document to type them.
 */
function MissingList({ items, blocking = false }: { items: string[]; blocking?: boolean }) {
  if (items.length === 0) return null
  return (
    <div className="rounded border border-amber-300 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-500/10 p-3 text-sm">
      <p className="flex items-center gap-2 font-medium text-amber-900 dark:text-amber-200">
        <AlertTriangle size={15} />
        {blocking
          ? 'Missing before this BL can be issued'
          : 'Missing — these will print blank'}
      </p>
      <ul className="mt-1 list-inside list-disc text-amber-900 dark:text-amber-200">
        {items.map((m) => (
          <li key={m}>
            {m}
            {FIX_IN[m] ? <span className="text-amber-800 dark:text-amber-300"> — fill in on {FIX_IN[m]}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  )
}

function VersionHistory({ rows }: { rows: VersionRow[] }) {
  if (rows.length === 0) return null
  return (
    <div className="rounded border border-line">
      <p className="border-b border-line p-2 font-mono text-[10px] uppercase tracking-wide text-muted">
        Version history
      </p>
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center gap-2 p-2 text-sm">
            <span className="font-mono">v{r.version}</span>
            <span className="truncate text-muted">{r.file_name}</span>
            <span className="ml-auto text-xs text-muted">
              {new Date(r.generated_at).toLocaleString()}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
