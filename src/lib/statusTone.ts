import type { BadgeTone } from '../components/ui/Badge'

/**
 * REQ-042: one badge set per entity, defined once.
 *
 * Every status badge in the app takes its colour from here. The same word wears the
 * same colour on every screen (Pending/Submitted is always orange, Approved always
 * green, Paid always the "finished" green, Rejected/Cancelled always red), and each
 * entity lists only the words it really uses. A screen must not define its own map.
 *
 * Meaning of the tones lives in components/ui/Badge.tsx.
 */

/** Shared meanings, so the entity maps below cannot drift apart. */
const WAITING: BadgeTone = 'attention' // Pending, Submitted, Awaiting approval, On hold
const GOOD: BadgeTone = 'success' // Approved, Active, Accepted, Matched, Sent
const FINISHED: BadgeTone = 'done' // Paid, Closed, Converted, Ready to download
const MOVING: BadgeTone = 'info' // In progress, Under review, Emailed
const WORKING: BadgeTone = 'warn' // partly done, needs a look soon
const STOPPED: BadgeTone = 'danger' // Rejected, Cancelled, Terminated
const LATE: BadgeTone = 'critical' // Overdue, Back to Town, Lost
const IDLE: BadgeTone = 'neutral' // Draft, Inactive, not started

type Map = Record<string, BadgeTone>

/** Booking (NVOCC) manual workflow status. */
export const BOOKING_TONE: Map = {
  Booked: GOOD,
  'In Progress': MOVING,
  Cancelled: STOPPED,
  'Back to Town': LATE,
  Hold: WAITING,
}

/** Freight (RKS) shipment workflow status. */
export const FF_SHIPMENT_TONE: Map = {
  Booked: GOOD,
  'In Progress': MOVING,
  'On Hold': WAITING,
  Returned: LATE,
  Cancelled: STOPPED,
}

/** Freight lifecycle stage shown on the shipments list. */
export const FF_STAGE_TONE: Map = {
  Booking: IDLE,
  'Carrier & Pickup': GOOD,
  Documentation: WORKING,
  'Export & Transit': MOVING,
  'Arrival & Delivery': GOOD,
  'Financial Close': WORKING,
  Closed: FINISHED,
}

/** Container (fleet) status. */
export const CONTAINER_TONE: Map = {
  Available: GOOD,
  'On Hire': MOVING,
  'Under Repair': WORKING,
  'Off Hire': IDLE,
  Hold: WAITING,
  Scrapped: STOPPED,
  Lost: LATE,
}

/** MNR repair job stage. */
export const REPAIR_JOB_TONE: Map = {
  'Initial Inspection': WAITING,
  'Damage Survey': WORKING,
  Estimate: IDLE,
  Approval: WAITING,
  'Repair Execution': MOVING,
  'Quality Control': WORKING,
  'Finance Posting': WORKING,
  Closed: FINISHED,
}

/** Employee status. */
export const EMPLOYEE_TONE: Map = {
  Onboarding: IDLE,
  Probation: WORKING,
  Active: GOOD,
  'On Notice': WAITING,
  Exited: STOPPED,
}

/** Leave request status. */
export const LEAVE_TONE: Map = { Pending: WAITING, Approved: GOOD, Rejected: STOPPED, Cancelled: IDLE }

/** Login user status. */
export const USER_TONE: Map = { Active: GOOD, Pending: WAITING, Invited: MOVING, Suspended: STOPPED }

/** Customer status. */
export const CUSTOMER_TONE: Map = { Prospect: IDLE, Active: GOOD, 'On Hold': WAITING, Inactive: IDLE, Blacklisted: STOPPED }

/** Agent status. */
export const AGENT_TONE: Map = { Prospect: IDLE, Active: GOOD, Suspended: WAITING, Terminated: STOPPED }

/** Portal request (document release and booking request) status. */
export const PORTAL_REQUEST_TONE: Map = {
  Submitted: WAITING,
  'Under review': MOVING,
  Approved: GOOD,
  'Invoice sent': MOVING,
  Paid: FINISHED,
  'Ready to download': FINISHED,
  Rejected: STOPPED,
  Pending: WAITING,
  Accepted: GOOD,
  Cancelled: STOPPED,
}

/** Invoice (booking invoicing and invoice records). */
export const INVOICE_TONE: Map = {
  Draft: IDLE,
  'Pending approval': WAITING,
  Approved: GOOD,
  'Zoho synced': MOVING,
  Emailed: MOVING,
  'Partially paid': WORKING,
  Unpaid: WORKING,
  'Payment awaiting approval': WAITING,
  Paid: FINISHED,
  Overdue: LATE,
  'Credit note': GOOD,
  Cancelled: STOPPED,
}

/** Quotation status. */
export const QUOTATION_TONE: Map = {
  Draft: IDLE,
  'Awaiting approval': WAITING,
  Sent: MOVING,
  Accepted: GOOD,
  Expired: IDLE,
  Converted: FINISHED,
  Rejected: STOPPED,
  Lost: STOPPED,
}

/** Vendor bill status. */
export const VENDOR_BILL_TONE: Map = { Entered: IDLE, Matched: GOOD, Variance: WAITING, Rejected: STOPPED, Paid: FINISHED }

/** Approval queue status, and every approval-shaped request (amendment, change, upload, HS code). */
export const APPROVAL_TONE: Map = {
  Pending: WAITING,
  Submitted: WAITING,
  Approved: GOOD,
  Accepted: GOOD,
  Rejected: STOPPED,
  Reissued: GOOD,
  Cancelled: STOPPED,
}

/** Outbox (email queue) status. */
export const OUTBOX_TONE: Map = { Queued: WAITING, Sending: MOVING, Sent: GOOD, Failed: STOPPED, Skipped: IDLE, Expired: IDLE }

/** Look a status up; an unknown word is neutral rather than an error. */
export const toneOf = (map: Map, status: string | null | undefined): BadgeTone => map[status ?? ''] ?? 'neutral'
