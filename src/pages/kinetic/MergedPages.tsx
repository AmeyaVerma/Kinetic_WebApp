import { SealsPage } from './SealsPage'
import { lazy } from 'react'
import { useBackState } from '../../lib/backState'
import { useSearchParams } from 'react-router-dom'
import { MergedTabs } from '../../components/layout/MergedTabs'
import { Guard } from '../../components/layout/RouteGuard'
import { useAdminNow, useModuleOpen } from '../../components/layout/routeAccess'
import { useAgentPortalOn } from '../../lib/klAgentPortal'
import { useSimpleView } from '../../lib/simpleView'
import { KL_MERGED } from './klMergedTabs'

/**
 * Kinetic merged pages (audit rows 003b and 004, Ameya 17 Dec). Each is a thin page of tabs; every tab shows the page it replaces,
 * unchanged, under that page's own access check. The old addresses open the matching tab (see App.tsx).
 */
const KlNvoccMnr = lazy(() => import('../../components/kinetic/KlNvoccMnr').then((m) => ({ default: m.KlNvoccMnr })))
const DndPage = lazy(() => import('./DndPage').then((m) => ({ default: m.DndPage })))
const MnrTrackingPage = lazy(() => import('../MnrTrackingPage').then((m) => ({ default: m.MnrTrackingPage })))
const MnrPage = lazy(() => import('./MnrPage').then((m) => ({ default: m.MnrPage })))
const BlManifestPage = lazy(() => import('./BlManifestPage').then((m) => ({ default: m.BlManifestPage })))
const TdrPage = lazy(() => import('./TdrPage').then((m) => ({ default: m.TdrPage })))
const DoDeskPage = lazy(() => import('./DoDeskPage').then((m) => ({ default: m.DoDeskPage })))
const ApprovalsPage = lazy(() => import('../ApprovalsPage').then((m) => ({ default: m.ApprovalsPage })))
const RequestsPage = lazy(() => import('../RequestsPage').then((m) => ({ default: m.RequestsPage })))
const UsersRolesPage = lazy(() => import('../admin/UsersRolesPage').then((m) => ({ default: m.UsersRolesPage })))
const HrPage = lazy(() => import('../HrPage').then((m) => ({ default: m.HrPage })))
const MasterDataPage = lazy(() => import('../MasterDataPage').then((m) => ({ default: m.MasterDataPage })))
const AgentsPage = lazy(() => import('../AgentsPage').then((m) => ({ default: m.AgentsPage })))

export function FreeDaysMrPage() {
  const open = useModuleOpen()
  const t = KL_MERGED.freeDays.tabs, simple = useSimpleView() // the MD's bar has no MNR menu, so the tabs stay there
  return (
    <MergedTabs title={KL_MERGED.freeDays.title} inMenu={!simple}
      // MNR tracking's own Import / Export / All choice also travels as ?tab=, so those words open the MNR tracking tab
      alias={(raw) => (['Import', 'Export', 'All'].includes(raw) ? 'tracking' : null)}
      tabs={[
        // Siddharth 18 Dec: MNR tracking first, M&R repairs, and Free days & D&D last
        { key: 'tracking', label: t.tracking, show: open('nvocc') || open('freight'), render: () => <KlMnrTracking nvocc={open('nvocc')} freight={open('freight')} /> },
        { key: 'repairs', label: t.repairs, show: open('mnr'), render: () => <Guard module="mnr"><MnrPage /></Guard> },
        // 28 Dec: the seals each depot has; NVOCC staff read it, M&R changes it
        { key: 'seals', label: t.seals, show: open('mnr') || open('nvocc'), render: () => <SealsPage /> },
        { key: 'dnd', label: t.dnd, show: open('dnd'), render: () => <Guard module="dnd"><DndPage /></Guard> },
      ]} />
  )
}

/** MNR tracking at Kinetic (Siddharth 18 Dec): NVOCC bookings (box dates from the booking's Lifecycle) and freight jobs (the RKS MNR list). */
function KlMnrTracking({ nvocc, freight }: { nvocc: boolean; freight: boolean }) {
  // sweep item 3: the freight Home cards open this list on Freight jobs (?which=freight) with their filter (?f=soon or ?f=over)
  const [params] = useSearchParams()
  const [which, setWhich] = useBackState<'nvocc' | 'freight'>('mnr-tracking.which', nvocc && !(freight && params.get('which') === 'freight') ? 'nvocc' : 'freight')
  return (
    <div className="space-y-3">
      {nvocc && freight && (
        <div className="flex gap-2" role="tablist" aria-label="Which bookings">
          <button type="button" role="tab" aria-selected={which === 'nvocc'} className={`rounded-btn border px-3 py-1.5 text-[12px] font-semibold ${which === 'nvocc' ? 'border-primary bg-primary text-white' : 'border-line bg-surface text-body'}`} onClick={() => setWhich('nvocc')}>NVOCC bookings</button>
          <button type="button" role="tab" aria-selected={which === 'freight'} className={`rounded-btn border px-3 py-1.5 text-[12px] font-semibold ${which === 'freight' ? 'border-primary bg-primary text-white' : 'border-line bg-surface text-body'}`} onClick={() => setWhich('freight')}>Freight jobs</button>
        </div>
      )}
      {which === 'nvocc' && nvocc ? <Guard module="nvocc"><KlNvoccMnr /></Guard> : <Guard module="freight"><MnrTrackingPage /></Guard>}
    </div>
  )
}

export function DocumentsPage() {
  const open = useModuleOpen()
  const t = KL_MERGED.documents.tabs, tdr = useAgentPortalOn()
  return (
    <MergedTabs title={KL_MERGED.documents.title} tabs={[
      { key: 'bl', label: t.bl, show: open('bl_manifest'), render: () => <Guard module="bl_manifest"><BlManifestPage /></Guard> },
      // the TDR per vessel for the agent at the POD (SQL 3842)
      ...(tdr ? [{ key: 'tdr', label: t.tdr, show: open('bl_manifest'), render: () => <Guard module="bl_manifest"><TdrPage /></Guard> }] : []),
      { key: 'do', label: t.do, show: open('do_desk'), render: () => <Guard module="do_desk"><DoDeskPage /></Guard> },
    ]} />
  )
}

export function KlApprovalsPage() {
  const open = useModuleOpen()
  const t = KL_MERGED.approvals.tabs
  return (
    <MergedTabs title={KL_MERGED.approvals.title} tabs={[
      { key: 'approvals', label: t.approvals, show: open('approvals'), render: () => <Guard module="approvals"><ApprovalsPage /></Guard> },
      { key: 'requests', label: t.requests, show: open('approvals'), render: () => <Guard module="approvals"><RequestsPage /></Guard> },
    ]} />
  )
}

/** Row 003c: People and Permissions and its HR tab are Admin only at Kinetic. */
export function KlPeoplePage() {
  const admin = useAdminNow()
  const t = KL_MERGED.people.tabs
  return (
    <MergedTabs title={KL_MERGED.people.title} tabs={[
      { key: 'people', label: t.people, show: admin, render: () => <Guard module="users"><UsersRolesPage /></Guard> },
      { key: 'hr', label: t.hr, show: admin, render: () => <Guard module="hr"><HrPage /></Guard> },
    ]} />
  )
}

/** Row 004: Agent logins sit inside Master data. Agency agreements moved to an Agreement tab on each agent's page (Siddharth 18 Dec, Q7). */
export function KlMasterDataPage() {
  const open = useModuleOpen()
  const t = KL_MERGED.master.tabs
  return (
    <MergedTabs title={KL_MERGED.master.title} tabs={[
      { key: 'lists', label: t.lists, show: open('master'), render: () => <Guard module="master"><MasterDataPage /></Guard> },
      { key: 'agent-logins', label: t['agent-logins'], show: open('agents'), render: () => <Guard module="agents"><AgentsPage /></Guard> },
    ]} />
  )
}
