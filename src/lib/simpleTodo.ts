import { FREIGHT_LEAD_DAYS } from './freightDue'

/**
 * Home > "Needs you today" on the simple view (Siddharth, 22 Dec: "capt khurana should only get invoicing approvals on needs you today, also if
 * a freight invoice is not made and sent in time(11days before)"). Two rows at most, and nothing else:
 *  1. invoices waiting for this person's approval (SQL 2660);
 *  2. freight invoices not sent in time, by the rule of the "Freight invoices not raised" card (lib/freightDue.ts): due 15 days before the ETA
 *     at POD, and done only when its Lifecycle step says the invoice went to the customer. Same bookings, same number as that card.
 */
export interface SimpleTodo { key: string; title: string; sub: string; count: number; tone: 'danger' | 'warn' | 'accent'; to: string; button: string }

export function simpleTodo(approvals: number, freight: { late: number }[]): SimpleTodo[] {
  const over = freight.filter((r) => r.late > 0).length, dueNow = freight.length - over
  return [
    ...(approvals > 0 ? [{ key: 'invapproval', title: 'Invoices to approve', sub: 'Waiting for your approval', count: approvals, tone: 'accent' as const, to: '/invoice-approvals', button: 'Open' }] : []),
    ...(freight.length ? [{
      key: 'freightdue', title: 'Freight invoices not sent', count: freight.length, tone: (over ? 'danger' : 'warn') as 'danger' | 'warn', to: '/freight?view=freightdue', button: 'Open',
      sub: `Due ${FREIGHT_LEAD_DAYS} days before ETA at POD${over ? ` · ${over} overdue` : ''}${dueNow ? ` · ${dueNow} due today` : ''}`,
    }] : []),
  ]
}
