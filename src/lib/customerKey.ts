/** Bookings and invoices without a customer have a key of their own on the Customer summary: an empty key means All customers. */
export const NO_CUSTOMER = '(none)'
export const customerKeyOf = (k: string) => k || NO_CUSTOMER
export const chosenCustomer = <T extends { key: string }>(l: T[], key: string): T | undefined => (key ? l.find((c) => c.key === key) : undefined)
