# Bold coloured amounts on rate lines (Dec 17)

Siddharth's ask: Sell bold and green everywhere it shows; the other amounts on the same line bold too, each in its own colour.

Colours (light / dark), defined once in src/index.css as --amt-* and used through src/lib/amountTone.ts:
- Sell: green #067647 / #6CE9A6 (class amt-sell)
- Buy, cost, vendor bills, paid to agent: amber #B54708 / #FDB45C (amt-buy)
- Payable to line: blue #1D4ED8 / #8AB4FF (amt-line)
- Rebate and debit note: purple #7C3AED / #C9B2FF (amt-rebate)
- Profit keeps green/red from profitTone and is now bold everywhere (amt-profit)

Pages: booking agent rates (inputs, rows, total), booking money card, new booking totals and lane history, Finance rates tab, rate lines and costing sheet (FF), lane memory, FF child HBLs, Kinetic freight list, Reports (tiles and tables), Kinetic reports, actual profit, agent reports, SOA bookings tab and month table, SOA month tiles, statements (rows, subtotals, summary), quotation lines and totals, rate cards.

Nothing changes in who sees which amount: only colour and weight were added to amounts already on screen. Staff still never see profit.
PUSHED: 7015ad2 on claude/project-thread-d9a4du, merged to main 2026-12-17
