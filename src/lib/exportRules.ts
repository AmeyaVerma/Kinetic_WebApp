/** Which export columns are margin or profit (kept in a file of its own so a unit test can load it without the database client). */
// 1240: rebate and loss count as profit too (Admin only)
export const isMoneyHeader = (h: string): boolean => /(^|[^a-z])(gp|np|loss)([^a-z]|$)|profit|margin|rebate|gain_loss/i.test(h)
export const hasMoneyColumn = (headers: string[]): boolean => headers.some(isMoneyHeader)

/** I8: columns that hold money (amounts, balances, rates, tax). A list with any of these is a "money list": only Admin and Accounts may export it. */
export const isAmountHeader = (h: string): boolean => /amount|balance|outstanding|paid|payable|receivable|revenue|cost|price|\brate\b|total|\btax\b|gst|tds|\bfees?\b|charges?|\bvalue\b|\b(usd|inr|eur)\b|sell|buy|invoice value|ageing/i.test(h)
export const hasAmountColumn = (headers: string[]): boolean => headers.some(isAmountHeader)

/** W4b: the columns an export cut removes for staff. An explicit money list matched on whole words, never on "total" alone, so
 *  "Total containers", "Total weight", "Total packages", "Total CBM" and counts stay. Margin and profit headers are isMoneyHeader above. */
const MONEY_COLUMN_WORDS = new Set(['sell', 'buy', 'rate', 'rates', 'rebate', 'cost', 'costs', 'profit', 'margin', 'amount', 'amounts', 'commission', 'tax', 'gst', 'tds', 'price', 'prices', 'fee', 'fees', 'charge', 'charges', 'balance', 'payable', 'receivable', 'revenue', 'outstanding', 'tariff', 'usd', 'inr', 'eur', 'aed', 'gbp', 'sgd'])
export const isMoneyColumn = (h: string): boolean => {
  const t = h.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/).filter(Boolean)
  return isMoneyHeader(h) || t.some((w) => MONEY_COLUMN_WORDS.has(w)) || /invoice value/i.test(h)
}
