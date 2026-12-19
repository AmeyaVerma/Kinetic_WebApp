/**
 * Pay now on the RKS customer portal (features 19 Dec 2026, section 4: "invoices with Pay now (feature 1)").
 *
 * Online invoice payment (feature 1, Razorpay) is built in its own task at the same time. Until its entry point is on
 * main this is null, and the portal shows a greyed Pay now that says online payment opens soon. Wiring it is one line:
 * point payNowEntry at the payment build's function that opens the secure payment page for one invoice.
 */
export type PayNowEntry = (invoiceId: string) => Promise<void>

export const payNowEntry: PayNowEntry | null = null
