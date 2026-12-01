/** Which export columns are margin or profit (kept in a file of its own so a unit test can load it without the database client). */
export const isMoneyHeader = (h: string): boolean => /(^|[^a-z])(gp|np)([^a-z]|$)|profit|margin/i.test(h)
export const hasMoneyColumn = (headers: string[]): boolean => headers.some(isMoneyHeader)

/** I8: columns that hold money (amounts, balances, rates, tax). A list with any of these is a "money list": only Admin and Accounts may export it. */
export const isAmountHeader = (h: string): boolean => /amount|balance|outstanding|paid|payable|receivable|revenue|cost|price|\brate\b|total|\btax\b|gst|tds|\bfees?\b|charges?|\bvalue\b|\b(usd|inr|eur)\b|sell|buy|invoice value|ageing/i.test(h)
export const hasAmountColumn = (headers: string[]): boolean => headers.some(isAmountHeader)
