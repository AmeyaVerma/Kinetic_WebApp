import { useMemo } from 'react'
import { useDataStore } from '../store/useDataStore'
import { useAuthStore, useCurrentUser, useIsApprover } from '../store/useAuthStore'
import { useCompanyKind, rksLook } from './company'
import { waitingForMe } from './approvalBlocks'
import { useBlApprovalsOn } from './blApprovals'
import type { Approval } from './types'

/**
 * K8: the approvals waiting for this person. Kinetic: pending requests this person may decide (one rule, shared by every place that shows
 * a count). RKS: unchanged, every pending request.
 */
export function useApprovalsForMe(): Approval[] {
  const approvals = useDataStore((s) => s.approvals)
  const kind = useCompanyKind()
  const user = useCurrentUser()
  const canDecide = useIsApprover()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const realAdmin = (viewAs ?? user?.role) === 'admin'
  return useMemo(
    () => (rksLook(kind) ? approvals.filter((a) => a.status === 'Pending') : waitingForMe(approvals, { name: user?.name ?? '', canDecide, realAdmin })),
    [approvals, kind, user?.name, canDecide, realAdmin],
  )
}
/** The number of the Approvals page. A BL is counted once: under BL approvals where Kinetic has that screen (lib/blApprovals.ts), else here. */
export function useApprovalCount(): number {
  const mine = useApprovalsForMe(), bls = useBlApprovalsOn()
  return bls ? mine.filter((a) => a.entityType !== 'bl_draft_to_real').length : mine.length
}
