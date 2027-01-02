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
import { knownPorts } from '../../lib/ports'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import type { Booking } from '../../lib/types'
import { BlDocument, BlBackside } from '../../lib/pdf/templates/BlFrontSheet'
import { ContainerAttachSheet } from '../../lib/pdf/templates/ContainerAttachSheet'
import { CroDocument } from '../../lib/pdf/templates/CroDocument'
import { klOpDocBlob, klOpDocElement } from '../../lib/pdf/kinetic/klOpDocs'
import { loadInvoiceFonts, type Fonts } from '../../lib/pdf/templates/InvoiceDocument'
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
  croGroup,
  croNoWithVersion,
  docNotes,
  equipmentGroups,
  missingDocFields,
  type DocCompany,
  type OpDocSnapshot,
  type OpDocType,
  type ResolvedMasters,
} from '../../lib/pdf/opDocSnapshot'
import { buildBlSnapshot, isTranshipped, type CompanySettingsLite } from '../../lib/pdf/buildBlSnapshot'
import { agentBoxText, downloadPdf as download, storeDocVersion } from '../../lib/pdf/docVersions'
import { blPdfBlob } from '../../lib/pdf/blPdf'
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
import { useAccess } from '../../lib/access'
import { useFeature } from '../../lib/features'
import { loadOpMasters } from '../../lib/klOpMasters'
import { istDay } from '../../lib/dates'
import { SendToCustomer } from '../kinetic/SendToCustomer'
import { NvFreightCert } from '../kinetic/NvFreightCert'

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
  'Valid upto date': 'Shipment details',
  'Valid till date': 'Container info (CRO)',
  ETA: 'Shipment details',
  'IGM number': 'Shipment details',
  'B/L date': 'Shipment details',
  'Return depot': 'Shipment details',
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
}

const BL_TYPES: BlType[] = ['Draft', 'Original', 'Surrender', 'Seaway', 'RFS']
export function DocumentMakerTab({ booking, onlyOwnDirection, croLine, only, onClose, onMade }: {
  booking: Booking
  /** Kinetic NVOCC (audit row 013): an export booking does not show the import-only cards (CAN, DO, Off loading letter), and the other way round */
  onlyOwnDirection?: boolean
  /** The one CRO record's line (number, version, state), so the CRO card says the same as Container info (K-F30) */
  croLine?: string | null
  /** On a step of the Lifecycle: this one document stands open, without the cards */
  only?: OpDocType
  onClose?: () => void
  /** it was made and kept, or sent to the customer */
  onMade?: () => void
}) {
  const kinetic = useCompanyKind() === 'kinetic'
  const user = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const role = viewAsRole ?? user?.role
  const canWrite = role === 'admin' || role === 'ops' || role === 'staff'
  const dbId = booking.dbId
  // Kinetic (SQL 3820): the arrival notice and the DO reach the customer only on this press
  const access = useAccess()
  const sends = useFeature('portal_rules') && kinetic && canWrite && booking.module === 'nvocc'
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
  // null until they are read: a paper is never made without them
  const [masters, setMasters] = useState<ResolvedMasters | null>(null)
  // Keyed by the BL it belongs to, so switching BLs never shows one BL's issued copy under another for a moment.
  const [issued, setIssued] = useState<{ blId: string; snap: BlSnapshot } | null>(null)
  const issuedSnapshot = issued && issued.blId === selectedBlId ? issued.snap : null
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
  // The Ports master: names by id for transhipment legs.
  const [ports, setPorts] = useState<{ id: string; name: string }[]>([])
  const legPorts = (booking.vesselLegs ?? []).map((l) => l.portId ?? '').filter(Boolean).join(',')
  useEffect(() => {
    let cancelled = false
    void knownPorts([], legPorts.split(',')).then(({ data }) => { if (!cancelled) setPorts(data) })
    return () => {
      cancelled = true
    }
  }, [legPorts])
  const portNames = useMemo(() => Object.fromEntries(ports.map((p) => [p.id, p.name])), [ports])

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
  const [open, setOpen] = useState<{ type: CardKey; group: string } | null>(only ? { type: only, group: only === 'cro' ? equipmentGroups(booking)[0]?.code ?? '' : '' } : null)
  // SQL 3180, 3521: the DO is not generated until the one release rule says it can go: invoices, the agent's confirmation, the House BL back and the line's DO, as on the DO desk.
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
    try { setMasters(await loadOpMasters(booking)) } catch (e) { setError(e instanceof Error ? e.message : 'The booking could not be read just now. Try again.') }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read again when what they point at changes, not on every keystroke
  }, [dbId, booking.depotId, booking.returnDepotId, booking.surveyorRefId, booking.chaId, JSON.stringify(booking.freeDays ?? null), booking.freeDaysCheckedAt])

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

  // one CRO for the booking: once it is out, the paper is that CRO, whatever the container list says
  const cro = masters?.cro ?? null
  const groups = useMemo(() => (cro && croGroup(cro) ? [{ code: croGroup(cro), size: cro.sizeGroup, count: cro.qty }] : equipmentGroups(booking)), [booking, cro])
  const openGroup = open?.type === 'cro' && groups.length && !groups.some((g) => g.code === open.group) ? groups[0].code : open?.group ?? ''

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
      deliveryAgent,
      hsLines,
      portNames,
      // Scan Copy prints everything black and white, so it takes the
      // greyscale masthead; a colour logo on a mono page would be the one
      // thing that gave it away as not a photocopy.
      // Same derivation as the snapshot: Scan Copy only means anything on an
      // Original, so a Telex or Seaway BL keeps the colour masthead even if
      // Scan was left switched on from an earlier Original (spec F15).
      logoSrc: isMonochromeBl(bl?.bl_type, bl?.print_mode) ? (logoGreySrc ?? logoSrc) : logoSrc,
    })
  }, [booking, company, bl, logoSrc, logoGreySrc, deliveryAgent, hsLines, portNames])
  const blSnapshot = useMemo(
    () => issuedSnapshot ?? blBase,
    [issuedSnapshot, blBase],
  )

  const opSnapshot = useMemo(() => {
    if (!open || open.type === 'bl' || !docCompany || !masters) return null
    return buildOpDocSnapshot({
      docType: open.type,
      booking,
      company: docCompany,
      equipmentGroup: openGroup,
      printedBy: user?.name ?? '',
      masters,
    })
  }, [open, openGroup, docCompany, booking, masters, user])

  const latestFor = (type: CardKey, group = '') =>
    versions.find((v) => v.doc_type === type && (v.equipment_group ?? '') === group)

  // the invoice's font on screen too; until it is here the paper shows in the built-in one
  const [paperFonts, setPaperFonts] = useState<Fonts>()
  useEffect(() => { let on = true; if (kinetic) void loadInvoiceFonts().then((x) => { if (on) setPaperFonts(x) }).catch(() => {}); return () => { on = false } }, [kinetic])

  const renderOp = (snap: OpDocSnapshot) => {
    // Kinetic Line: CRO, Onboard, CAN, DO and Off-loading letter, on the invoice's format
    if (kinetic) return klOpDocElement(snap, paperFonts)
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
      ? (snap.croNo ? croNoWithVersion(snap.croNo, snap.croVersion, '_V').replace(`${booking.bookingRef}_`, '') : 'CRO_' + snap.equipmentGroup).replace(/[^A-Za-z0-9_-]+/g, '-')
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
    const blNumber = formatBlNumber(
      series?.bl_series || FALLBACK_BL_SERIES,
      fyCodeFor(),
      seq as number,
    )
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
    return storeDocVersion({ bookingId: dbId!, docType, group, version, snapshot, fileName, blob })
  }

  const handleGenerateOp = async () => {
    if (!opSnapshot || !dbId || !open) return
    setBusy(true)
    setError(null)
    try {
      const fileName = booking.bookingRef + '_' + codeFor(opSnapshot) + '.pdf'
      const blob = kinetic ? await klOpDocBlob(opSnapshot) : await pdf(renderOp(opSnapshot)!).toBlob()
      await storeVersion(opSnapshot.docType, openGroup, opSnapshot, fileName, blob)
      download(blob, fileName)
      await load()
      onMade?.()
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
      deliveryAgent: await agentBoxText(freshAgent),
      hsLines,
      portNames,
    })
    const fileName = (bl.bl_number ?? 'BL') + '_' + bl.bl_type.toUpperCase() + '_AMENDED.pdf'
    const blob = await blPdfBlob(snapshot, backsideSrc)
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
        deliveryAgent,
        hsLines,
        portNames,
        logoSrc: isMonochromeBl(bl.bl_type, bl.print_mode) ? (logoGreySrc ?? logoSrc) : logoSrc,
      })
      if (!snapshot.placeAndDateOfIssue.trim()) throw new Error('The place and date of issue came out empty. Nothing was issued.')
      const fileName = snapshot.blNumber + '_' + bl.bl_type.toUpperCase() + '.pdf'
      const blob = await blPdfBlob(snapshot, backsideSrc)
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
          ...(booking.podAgentId ? [] : ['POD agent (Parties tab)']),
          ...(booking.freightTerms ? [] : ['Freight terms, PREPAID or COLLECT (Product info tab)']),
        ]
      : []
  const blIssued = bl?.status === 'Issued'
  const transhipMissing =
    bl && !blIssued && blSnapshot && isTranshipped(booking) && !blSnapshot.routeOrTransshipment.trim()
      ? ['Place of transhipment (add each vessel leg with its port in Shipment details)']
      : []
  const blMissing = [
    ...(blSnapshot ? missingBlFields(blSnapshot) : []),
    ...bookingMissing,
    ...transhipMissing,
  ]
  const opMissing = opSnapshot ? missingDocFields(opSnapshot) : []
  const opNotes = opSnapshot && masters && kinetic ? docNotes(opSnapshot, booking, masters, istDay(new Date())) : []
  const houseCount = bls.filter((b) => b.role === 'House').length
  const masterCount = bls.filter((b) => b.role === 'Master').length
  const issuedCount = bls.filter(
    (b) => b.status === 'Issued' || b.status === 'Released' || b.status === 'Cancelled',
  ).length

  return (
    <div className="space-y-4">
      {!only && <><div>
        {/* Kinetic: the page above is already called Documents, and its BLs have their own screen (BlMakerPage) */}
        {kinetic ? <h3 className="text-[15px] font-semibold text-text">Make a document</h3> : <h2 className="font-display text-lg">Documents</h2>}
        <p className="text-sm text-muted">
          {kinetic ? 'Made from what is on the booking. To change what prints, change it there.' : 'Generated from this booking. Every value comes from the booking or its masters — to change what prints, change it on the booking.'}
        </p>
      </div>
      {kycBlocked && kyc && (
        <KycBlockedLine partyId={kyc.partyId} partyName={kyc.partyName} status={kyc.status} missing={kyc.missing} what="New BLs, issuing a BL and generated documents on this booking are" />
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {CARDS.filter((card) => !(kinetic && card.key === 'bl')).filter((card) => !onlyOwnDirection || card.direction === 'Either' || card.direction === booking.direction).map((card) => {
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
        {kinetic && <NvFreightCert booking={booking} canMake={canWrite && !kycBlocked} why={kycWhy} />}
      </div></>}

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
                {BL_TYPES.map((t) => (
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

          {printsBackside(bl.bl_type) && !backsideSrc && (
            <p className="rounded border border-line bg-surface-2 p-3 text-sm text-muted">
              No BL backside artwork uploaded, so this type cannot print a
              complete document. Add it under Master Data → Company settings.
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <Button
              variant="ghost"
              onClick={async () => {
                try {
                  download(await blPdfBlob(blSnapshot, backsideSrc), bl.bl_number + '_' + bl.bl_type.toUpperCase() + '.pdf')
                } catch (e) {
                  setError(e instanceof Error ? e.message : 'Could not print the BL')
                }
              }}
            >
              Print BL
            </Button>
            {printsBackside(bl.bl_type) && (
              <Button
                variant="ghost"
                onClick={async () => {
                  const { Document } = await import('@react-pdf/renderer')
                  const blob = await pdf(
                    <Document title={bl.bl_number + ' backside'}>
                      <BlBackside
                        scan={isMonochromeBl(bl.bl_type, bl.print_mode)}
                        src={backsideSrc}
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
                  const blob = await pdf(<ContainerAttachSheet snapshot={blSnapshot} />).toBlob()
                  download(blob, bl.bl_number + '_CONTAINER_SHEET.pdf')
                }}
              >
                Container attach sheet
              </Button>
            )}
            {!blIssued && (
              <Button
                onClick={handleIssueBl}
                disabled={!canWrite || busy || blMissing.length > 0 || bl.bl_type === 'Draft' || kycBlocked}
                why={kycWhy}
                title={
                  bl.bl_type === 'Draft'
                    ? 'Choose a type other than Draft to issue'
                    : bookingMissing.length > 0
                      ? 'Set ' + bookingMissing.join(' and ') + ' on the booking first'
                      : undefined
                }
              >
                Issue BL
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
            <BlDocument snapshot={blSnapshot} backsideSrc={backsideSrc} />
          </PDFViewer>
        </Card>
      )}

      {open && open.type !== 'bl' && !opSnapshot && !error && <p className="p-3 text-[13px] text-text-muted">Opening the document…</p>}
      {open && open.type !== 'bl' && opSnapshot && (
        <Card className="space-y-3 p-4">
          <div className="flex items-center gap-3">
            <h3 className="font-display">
              {CARDS.find((c) => c.key === open.type)?.label}
              {openGroup ? ' · ' + openGroup : ''}
            </h3>
            {only === 'cro' && groups.length > 1 && groups.map((g) => <Button key={g.code} size="sm" variant={g.code === openGroup ? 'secondary' : 'ghost'} aria-pressed={g.code === openGroup} onClick={() => setOpen({ type: 'cro', group: g.code })}>{g.code}</Button>)}
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => (only ? onClose?.() : setOpen(null))}>
              Close
            </Button>
          </div>

          {doOpen && doHold && (
            <p className="rounded-btn border border-danger/40 bg-ers px-4 py-3 text-[13.5px] text-text" data-testid="kl-do-held"><b className="font-semibold text-er">DO held.</b> {doHold} The release card at the top of this tab shows each point and is where it is marked or passed.</p>
          )}

          <MissingList items={opMissing} />
          {opNotes.length > 0 && <ul data-testid="paper-notes" className="space-y-1 text-[13px] text-amber-800 dark:text-amber-200">{opNotes.map((t) => <li key={t}>{t}</li>)}</ul>}

          <div className="flex flex-wrap gap-2">
            <Button onClick={handleGenerateOp} disabled={!canWrite || busy || kycBlocked || (doOpen && doHold !== '')} why={kycWhy ?? (doOpen && doHold ? 'Held: see the release card at the top of this tab' : undefined)}>
              {busy ? 'Generating…' : 'Generate & download'}
            </Button>
            {sends && (open.type === 'can' || (open.type === 'do' && (role === 'admin' || access.can('kl.do_desk.use')))) && (
              <SendToCustomer key={open.type} bookingId={dbId} slot={open.type === 'can' ? 'CAN' : 'DO'} onSent={onMade} disabled={kycBlocked || (doOpen && doHold !== '')} why={kycWhy ?? 'Held: see the release card at the top of this tab'}
                make={async () => ({ blob: await klOpDocBlob(opSnapshot), name: `${booking.bookingRef}_${codeFor(opSnapshot)}.pdf` })} />
            )}
          </div>

          <VersionHistory
            rows={versions.filter(
              // every CRO paper of the booking: one made before a re-issue has another count in its group
              (v) => v.doc_type === open.type && (open.type === 'cro' && cro ? true : (v.equipment_group ?? '') === openGroup),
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
