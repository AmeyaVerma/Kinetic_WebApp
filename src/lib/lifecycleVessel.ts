import type { FfShipment } from './types'

export type LifecycleVesselStatus = 'normal' | 'hold' | 'cancelled' | 'overdue'

const istDay = (v: string | number | Date) =>
  new Date(v).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

/** Whole IST days since the last lifecycle tick (or booking creation if none ticked yet). */
export function lifecycleOverdueDays(
  lastDateOrAt: string | null | undefined,
  createdAt: string | null | undefined,
  closed?: boolean,
): number {
  if (closed) return 0
  const since = lastDateOrAt ? istDay(lastDateOrAt) : createdAt ? istDay(createdAt) : null
  if (!since) return 0
  const today = istDay(Date.now())
  return Math.max(0, Math.round((new Date(today).getTime() - new Date(since).getTime()) / 86_400_000))
}

/** Map an RKS shipment to the four visual vessel states (normal | hold | cancelled | overdue). */
export function deriveVesselStatus(
  shipment: Pick<FfShipment, 'workflowStatus' | 'onHold' | 'lcClosed' | 'lcLastDate' | 'createdAt'>,
): { status: LifecycleVesselStatus; overdueDays: number } {
  const overdueDays = lifecycleOverdueDays(shipment.lcLastDate, shipment.createdAt, shipment.lcClosed)
  if (shipment.workflowStatus === 'Cancelled') return { status: 'cancelled', overdueDays }
  if (shipment.onHold) return { status: 'hold', overdueDays }
  if (!shipment.lcClosed && overdueDays >= 7) return { status: 'overdue', overdueDays }
  return { status: 'normal', overdueDays }
}
