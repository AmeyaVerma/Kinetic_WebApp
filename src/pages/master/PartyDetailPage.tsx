import { DepositsBox } from '../../components/deposits/Deposits'
import { useBackState } from '../../lib/backState'
import { HeroTitle } from '../../components/ui/HeroTitle'
import { useCompanyKind, useRksLook } from '../../lib/company'
import { MasterDeleteButton } from '../../components/masters/MasterDeleteButton'
import { useEffect, useState } from 'react'
import { useParams, useNavigate, useSearchParams } from 'react-router-dom'
import { KycBadge } from '../../components/kyc/KycBadge'
import { ArrowLeft } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { FieldPill } from '../../components/ui/Field'
import { SaveScope } from '../../components/ui/SaveScope'
import { StagedInput, StagedTextarea } from '../../components/ui/Staged'
import { EditableTextPill } from '../../components/ui/EditableTextPill'
import { EditableSelectPill } from '../../components/ui/EditableSelectPill'
import { CountryPill, StatePill } from '../../components/ui/GeoPicker'
import { EditableDateOnlyPill } from '../../components/ui/EditableDatePill'
import { Tabs } from '../../components/ui/Tabs'
import { PartyBranchesSection } from '../../components/master/PartyBranchesSection'
import { PartyAuthorizedPersonsSection } from '../../components/master/PartyAuthorizedPersonsSection'
import { PartyDocumentsSection } from '../../components/master/PartyDocumentsSection'
import { useDataStore } from '../../store/useDataStore'
import { IdentityChangeRequest } from '../../components/master/IdentityChangeRequest'
import { PartyMerge } from '../../components/master/PartyMerge'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import type { Party } from '../../lib/types'
import { ZohoContactLink } from '../../components/master/ZohoContactLink'
import { Loading } from '../../components/ui/Loading'
import { CustomerStatement } from '../../components/customers/CustomerStatement'
import { PartyFinanceCard } from '../../components/parties/PartyFinanceCard'
import { PartyNoDuesCard } from '../../components/parties/PartyNoDuesCard'
import { PartyLedger } from '../../components/parties/PartyLedger'
import { RecordHistory } from '../../components/admin/RecordHistory'
import { PartyShipmentsTab } from '../../components/master/PartyShipmentsTab'
import { PartyEnquiriesTab } from '../../components/enquiries/PartyEnquiriesTab'
import { autoPartyType, nameHasAddress, partyTypeFor, partyTypeReason } from '../../lib/partyType'
import { gstinProblem } from '../../lib/gstin'
import { Hint } from '../../components/ui/Hint'
import { gstinOffline } from '../../lib/gstinAutofill'
import { gstinNote, mailNote, panNote, phoneNote, stateNote } from '../../lib/typedChecks'
import { PartyIdClashHint } from '../../components/masters/PartyIdClashHint'
import { BackLink } from '../../components/ui/BackLink'

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'branches', label: 'HO/Branches' },
  { key: 'persons', label: 'Authorized Persons' },
  { key: 'documents', label: 'Documents' },
  { key: 'shipments', label: 'Shipments' },
]

const PARTY_TYPES = ['Local', 'Overseas', 'Control'] as const
const STATUSES = ['Active', 'Inactive'] as const
const EXPORTER_IMPORTER_CLASS = ['Exporter', 'Importer', 'Both']
const TYPE_OF_FIRM = ['Proprietorship', 'Partnership', 'LLP', 'Private Limited', 'Public Limited', 'Trust', 'HUF', 'Other']
const MSME_TYPE = ['Micro', 'Small', 'Medium']

export function PartyDetailPage() {
  const navigate = useNavigate()
  const companyKind = useCompanyKind()
  const selfLabel = companyKind === 'rks' ? 'Group company' : 'Kinetic (self)'
  const { code } = useParams<{ code: string }>()
  const user = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const isAdmin = (viewAsRole ?? user?.role) === 'admin'
  const access = useAccess()
  const canEditParty = isAdmin || access.can('master.parties.use') || access.can('cust.profile.use')
  // 17 Dec: the party ledger (customer and vendor, for finance): Admin, or staff with the Customer statement tick
  const canLedger = isAdmin || access.can('cust.statement.view')
  const { parties, fetchParties, fetchPartyChildren, partyBranches, partyAuthorizedPersons, partyDocuments } =
    useDataStore()
  // 1500: the KYC badge links here with ?tab=documents, and by the party's id (the badge does not know the code)
  const [search] = useSearchParams()
  const [tab, setTab] = useBackState('party-detail-page.tab', () => (TABS.some((t) => t.key === search.get('tab')) ? String(search.get('tab')) : 'overview'))

  const party = parties.find((p) => p.code === code) ?? parties.find((p) => p.id === code)
  // RKS change 6 (19 Dec): the Enquiries tab, Admin only, at RKS; at Kinetic too since 19 Dec (change 6 at Kinetic, Enquiries on the Kinetic rail)
  const enquiriesTab = isAdmin && (companyKind === 'rks' || companyKind === 'kinetic')
  useEffect(() => { if (enquiriesTab && search.get('tab') === 'enquiries') setTab('enquiries') }, [enquiriesTab, search])

  useEffect(() => {
    if (parties.length === 0) fetchParties()
  }, [parties.length, fetchParties])

  useEffect(() => {
    if (party) fetchPartyChildren(party.id)
  }, [party, fetchPartyChildren])

  if (!party) {
    return (
      <div className="space-y-5">
        <BackLink to="/master/parties" className="inline-flex items-center gap-1.5 text-xs font-medium text-link hover:underline">
          <ArrowLeft size={13} /> Parties
        </BackLink>
        <Card className="flex h-40 items-center justify-center">
          <div className="text-sm text-muted">{parties.length === 0 ? <Loading rows={2} /> : 'Party not found.'}</div>
        </Card>
      </div>
    )
  }

  const branchCount = partyBranches.filter((b) => b.partyId === party.id).length
  const personCount = partyAuthorizedPersons.filter((p) => p.partyId === party.id).length
  const docCount = partyDocuments.filter((d) => d.partyId === party.id).length

  return (
    <SaveScope className="space-y-5">
      <HeroTitle><div>
        <BackLink to="/master/parties" className="inline-flex items-center gap-1.5 text-xs font-medium text-link hover:underline">
          <ArrowLeft size={13} /> Parties
        </BackLink>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold">{party.legalName}</h1>
          {party.isSelf && (
            <span className="rounded-badge bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">{selfLabel}</span>
          )}
          <span
            className={`rounded-badge px-2 py-0.5 text-[10px] font-semibold ${
              party.status === 'Active' ? 'bg-oks text-[#059669]' : 'bg-surface-2 text-muted'
            }`}
          >
            {party.status}
          </span>
          <KycBadge partyId={party.id} />
        </div>
        <p className="mt-1 font-mono text-xs text-muted">
          {party.code} · {party.partyType}
          {party.roles.length > 0 && ` · ${party.roles.join(', ')}`}
        </p>
        <div className="mt-2"><MasterDeleteButton table="parties" id={party.id} name={party.legalName} onDone={() => navigate('/master/parties')} /></div>
        {!isAdmin && !canEditParty && (
          <p className="mt-1 text-xs text-muted">Fields are read-only here. Ask an Admin to tick Parties for you to edit party details.</p>
        )}
        {!isAdmin && canEditParty && (
          <p className="mt-1 text-xs text-muted">Change a box and press Save at the bottom. A filled-in name, GSTIN, PAN or IEC changes only through "Request a change" below, with a document.</p>
        )}
      </div></HeroTitle>

      <Card className="p-5">
        <Tabs
          tabs={[...TABS, ...(['admin', 'finance'].includes(String(viewAsRole ?? user?.role)) || (String(viewAsRole ?? user?.role) === 'staff' && access.can('acc.invoices.view')) ? [{ key: 'statement', label: 'Statement' }] : []), ...(canLedger ? [{ key: 'ledger', label: 'Ledger' }] : []), ...(enquiriesTab ? [{ key: 'enquiries', label: 'Enquiries' }] : []), ...(isAdmin ? [{ key: 'history', label: 'History' }] : [])].map((t) => ({
            ...t,
            badge: t.key === 'branches' ? branchCount : t.key === 'persons' ? personCount : t.key === 'documents' ? docCount : undefined,
          }))}
          active={tab}
          onChange={setTab}
        />
        {/* Dec 17: the Overview stays mounted (hidden) on other tabs, so changes waiting for Save are not lost by switching tab */}
        <div className={tab === 'overview' ? 'mt-4' : 'hidden'}>
          {tab === 'overview' && companyKind !== 'fedrex' && <div className="mb-5"><DepositsBox party={{ id: party.id, name: party.displayName || party.legalName }} /></div>}
          <OverviewTab party={party} isAdmin={canEditParty} canIdentity={isAdmin || access.can('master.identity.change.use')} actor={user?.name ?? 'Admin'} canMoney={canLedger} />
        </div>
      </Card>

      {tab === 'branches' && <PartyBranchesSection party={party} />}
      {tab === 'persons' && <PartyAuthorizedPersonsSection party={party} />}
      {tab === 'documents' && <PartyDocumentsSection party={party} actor={user?.name ?? 'Ops'} canEdit={canEditParty} />}
      {tab === 'shipments' && <Card className="p-5"><PartyShipmentsTab party={party} /></Card>}
      {tab === 'statement' && <Card className="p-5"><CustomerStatement partyId={party.id} partyName={party.legalName || party.displayName} /></Card>}
      {tab === 'ledger' && canLedger && <Card className="p-5"><PartyLedger partyId={party.id} /></Card>}
      {tab === 'enquiries' && enquiriesTab && <Card className="p-5"><PartyEnquiriesTab party={party} /></Card>}
      {tab === 'history' && isAdmin && <Card className="p-5"><RecordHistory table="parties" recordId={party.id} /></Card>}
    </SaveScope>
  )
}

function OverviewTab({ party: p, isAdmin, canIdentity, actor, canMoney }: { party: Party; isAdmin: boolean; canIdentity: boolean; actor: string; canMoney: boolean }) {
  const me = useCurrentUser()
  const asRole = useAuthStore((s) => s.viewAsRole)
  const access = useAccess()
  const { updateParty } = useDataStore()

  const rks = useRksLook()
  // Dec 17: each change waits for the Save bar; a refused check or save comes back as an error the bar shows.
  const set = (field: keyof Party) => async (v: string) => {
    // 173: the GSTIN format is checked before saving, and a name that carries the address is refused, with a plain message
    if (rks && field === 'gstin') {
      const problem = gstinProblem(v, p.pan)
      if (problem) throw new Error(problem)
      v = v.trim().toUpperCase()
    }
    if (rks && field === 'legalName') {
      const problem = nameHasAddress(v)
      if (problem) throw new Error(problem)
    }
    const r = await updateParty(p.id, field, v, actor)
    if (r.error) throw new Error(r.error)
    // a GSTIN carries its state: an empty State box takes it. Read fresh: a state picked in the same Save was stored just before and is kept
    const of = field === 'gstin' ? gstinOffline(v)?.state : null
    if (of && !(useDataStore.getState().parties.find((x) => x.id === p.id)?.state ?? '').trim()) { const r3 = await updateParty(p.id, 'state', of, actor); if (r3.error) throw new Error(`state: ${r3.error}`) }
    // 172: at RKS a change of country or GSTIN also moves the party between Local and Overseas (a Control account stays)
    if (rks && (field === 'country' || field === 'gstin')) {
      const next = partyTypeFor(p.partyType, field === 'country' ? v : p.country, field === 'gstin' ? v : p.gstin)
      if (next !== p.partyType) {
        const r2 = await updateParty(p.id, 'partyType', next, actor)
        if (r2.error) throw new Error(`party type: ${r2.error}`)
      }
    }
  }

  // Name, GSTIN, PAN and IEC: empty saves directly; a filled one changes only through "Request a change" unless the person may change it directly.
  const IDENTITY = new Set<keyof Party>(['legalName', 'gstin', 'pan', 'iec'])
  const CHECK: Partial<Record<keyof Party, (v: string) => string | null>> = { gstin: (v) => gstinNote(v), email: mailNote, phone: phoneNote, pan: (v) => panNote(v, p.country) }
  const [typedGstin, setTypedGstin] = useState(p.gstin ?? '') // as it stands in the box, so the State box is compared before saving too
  const text = (label: string, field: keyof Party, value: string | null) =>
    isAdmin && (canIdentity || !IDENTITY.has(field) || !(value ?? '').trim()) ? (
      <EditableTextPill label={label} value={value ?? ''} onChange={set(field)} check={CHECK[field]} onDraft={field === 'gstin' ? setTypedGstin : undefined} />
    ) : isAdmin ? (
      <div><FieldPill label={label} value={`${value ?? ''}  (change: Request a change below)`} /><Hint text={CHECK[field]?.(value ?? '')} /></div>
    ) : (
      <FieldPill label={label} value={value ?? ''} />
    )

  const select = (label: string, field: keyof Party, value: string | null, options: readonly string[]) =>
    isAdmin ? (
      <EditableSelectPill label={label} value={value ?? ''} options={options} onChange={set(field)} />
    ) : (
      <FieldPill label={label} value={value ?? ''} />
    )

  const date = (label: string, field: keyof Party, value: string | null) =>
    isAdmin ? (
      <EditableDateOnlyPill label={label} value={value ?? ''} onChange={set(field)} />
    ) : (
      <FieldPill label={label} value={value ?? ''} />
    )

  return (
    <div className="space-y-5">
      <section>
        <p className="mb-2 font-mono text-[10px] uppercase tracking-wide text-muted">Basic Info</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {text('Party Name', 'legalName', p.legalName)}
          {rks
            ? (isAdmin
              ? <div><EditableSelectPill label="Party Type (set from country and GSTIN)" value={p.partyType === 'Control' ? 'Control' : autoPartyType(p.country, p.gstin)} options={[autoPartyType(p.country, p.gstin), 'Control']} onChange={(v) => { const next = v === 'Control' ? 'Control' : autoPartyType(p.country, p.gstin); return next !== p.partyType ? updateParty(p.id, 'partyType', next, actor) : undefined }} />{p.partyType !== 'Control' && <p className="mt-0.5 text-[10px] text-muted">{partyTypeReason(p.country, p.gstin)}</p>}</div>
              : <FieldPill label="Party Type" value={p.partyType === 'Control' ? 'Control' : autoPartyType(p.country, p.gstin)} />)
            : select('Party Type', 'partyType', p.partyType, PARTY_TYPES)}
          {select('Status', 'status', p.status, STATUSES)}
          {text('Roles (comma-separated)', 'roles', p.roles.join(', '))}
          {text('Party Prefix', 'partyPrefix', p.partyPrefix)}
          {text('Accounting Code', 'accountingCode', p.accountingCode)}
          {text('Legacy Party Code', 'partyCodeLegacy', p.partyCodeLegacy)}
          {text('Sales Person', 'salesPerson', p.salesPerson)}
          {text('Client Co-ordinator', 'clientCoordinator', p.clientCoordinator)}
        </div>
      </section>

      <section>
        <p className="mb-2 font-mono text-[10px] uppercase tracking-wide text-muted">Primary Address</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {text('City', 'city', p.city)}
          {isAdmin ? <StatePill country={p.country} fallbackCountry="India" value={p.state} onChange={set('state')} check={(v) => stateNote(canIdentity || !p.gstin ? typedGstin : p.gstin, v)} /> : <FieldPill label="State" value={p.state ?? ''} />}
          {isAdmin ? <CountryPill value={p.country} onChange={set('country')} /> : <FieldPill label="Country" value={p.country ?? ''} />}
          {text('Postal Code', 'postalCode', p.postalCode)}
          {text('GSTIN', 'gstin', p.gstin)}
          {text('Email', 'email', p.email)}
          {text('Phone', 'phone', p.phone)}
        </div>
        {rks && <div className="mt-2"><PartyIdClashHint gstin={p.gstin ?? ''} iec={p.iec ?? ''} excludeId={p.id} /></div>}
        {isAdmin ? (
          <div className="mt-3">
            <label className="block rounded-btn border border-line bg-surface-2/60 px-3 py-2 focus-within:border-primary">
              <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Address (as imported)</p>
              <StagedInput
                label="Address (as imported)"
                value={p.addressRaw ?? ''}
                onSave={(v) => updateParty(p.id, 'addressRaw', v, actor)}
                className="mt-0.5 w-full !rounded-none !border-0 !bg-transparent !p-0 text-[13px] text-heading focus:!ring-0"
              />
            </label>
          </div>
        ) : (
          p.addressRaw && (
            <div className="mt-3 rounded-btn border border-line bg-surface-2/60 px-3 py-2">
              <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Address (as imported)</p>
              <p className="mt-1 text-[13px] text-body">{p.addressRaw}</p>
            </div>
          )
        )}
      </section>

      <section>
        <p className="mb-2 font-mono text-[10px] uppercase tracking-wide text-muted">KYC (Know Your Customer)</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {select('Exporter / Importer Class', 'exporterImporterClass', p.exporterImporterClass, EXPORTER_IMPORTER_CLASS)}
          {text('Exporter / Importer Type', 'exporterImporterType', p.exporterImporterType)}
          {text('IEC', 'iec', p.iec)}
          {select('Type of Firm', 'typeOfFirm', p.typeOfFirm, TYPE_OF_FIRM)}
          {text('Industry', 'industry', p.industry ?? null)}
          {select('MSME Type', 'msmeType', p.msmeType, MSME_TYPE)}
          {text('MSME No', 'msmeNo', p.msmeNo)}
          {text('PAN', 'pan', p.pan)}
          {text('BIN', 'bin', p.bin)}
          {text('CIN', 'cin', p.cin)}
          {text('TIN', 'tin', p.tin)}
          {date('DOB / Incorporation Date', 'dobOrIncorporationDate', p.dobOrIncorporationDate)}
        </div>
        {isAdmin ? (
          <div className="mt-3">
            <p className="mb-1.5 text-xs font-medium text-body">Remarks</p>
            <StagedTextarea label="Remarks" value={p.remarks ?? ''} onSave={(v) => updateParty(p.id, 'remarks', v, actor)} />
          </div>
        ) : (
          p.remarks && (
            <div className="mt-3 rounded-btn border border-line bg-surface-2/60 px-3 py-2">
              <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Remarks</p>
              <p className="mt-1 text-[13px] text-body">{p.remarks}</p>
            </div>
          )
        )}
      </section>
      <section>
        <h3 className="mb-2 text-sm font-semibold text-heading">Finance and GST</h3>
        <PartyFinanceCard partyId={p.id} canEdit={isAdmin} canMoney={canMoney} />
      </section>
      {/* change 3 (19 Dec): no-dues certificate status per financial year (shows only to Admin and the No-dues see box) */}
      <PartyNoDuesCard partyId={p.id} />
      {(['admin', 'finance'].includes(String(asRole ?? me?.role)) || (String(asRole ?? me?.role) === 'staff' && access.can('master.parties.zoho_link.use'))) && <ZohoContactLink partyId={p.id} partyName={p.legalName || p.displayName} gstin={(p as { gstin?: string | null }).gstin ?? null} />}
      <IdentityChangeRequest subject="party" id={p.id} />
      {isAdmin && <PartyMerge survivorId={p.id} survivorName={p.displayName || p.legalName} />}
    </div>
  )
}
