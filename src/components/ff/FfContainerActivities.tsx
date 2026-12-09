import { ContainerDateColumns } from './ContainerDateColumns'
import type { FfShipment } from '../../lib/types'

/** Container activities of an RKS booking. Since R5d they are the same container date columns as Container info (one place, typed once). */
export function FfContainerActivities({ shipment }: { shipment: FfShipment }) {
  return <ContainerDateColumns shipment={shipment} canEdit />
}
