import { useCurrentUser } from '../../store/useAuthStore'
import { useAuthStore } from '../../store/useAuthStore'
import { ContainerDateColumns } from './ContainerDateColumns'
import type { FfShipment } from '../../lib/types'

/** Container activities of an RKS booking. Since R5d they are the same container date columns as Container info (one place, typed once). */
export function FfContainerActivities({ shipment }: { shipment: FfShipment }) {
  const user = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const role = String(viewAsRole ?? user?.role)
  return <ContainerDateColumns shipment={shipment} canEdit={['admin', 'ops', 'sales', 'documentation'].includes(role)} />
}
