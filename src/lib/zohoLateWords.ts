/** The words after the count on Invoicing's to-do line: sales or purchase is always said, so it never seems to contradict "all sales invoices are in Zoho" above it. */
export function zohoLateWords(rows: { side: 'invoice' | 'purchase' }[]): string {
  const buy = rows.filter((r) => r.side === 'purchase').length, sell = rows.length - buy
  const s = (n: number) => (n === 1 ? '' : 's')
  if (!buy) return `sales invoice${s(sell)} not in Zoho`
  if (!sell) return `billed booking${s(buy)} with no vendor bill in Zoho`
  return `not in Zoho: ${sell} sales invoice${s(sell)}, ${buy} vendor bill${s(buy)}`
}
