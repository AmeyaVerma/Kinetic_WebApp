/** Which export columns are margin or profit (kept in a file of its own so a unit test can load it without the database client). */
export const isMoneyHeader = (h: string): boolean => /(^|[^a-z])(gp|np)([^a-z]|$)|profit|margin/i.test(h)
export const hasMoneyColumn = (headers: string[]): boolean => headers.some(isMoneyHeader)
