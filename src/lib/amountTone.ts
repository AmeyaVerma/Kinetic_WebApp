/**
 * Money line colours (Siddharth, 17 Dec 2026): Sell is bold green wherever it shows beside other amounts, and every
 * other amount on that line is bold in its own colour. The classes live in index.css (light and dark mode).
 * Profit keeps profitTone (green above 0, red at 0 or below), which is bold too.
 */
export const AMT = {
  sell: 'amt-sell',
  buy: 'amt-buy',
  paid: 'amt-line',
  rebate: 'amt-rebate',
  incentive: 'amt-incentive',
} as const
