# fr/014-money (Fedrex): places where money came out wrong

**Status: LIVE, 30 Dec 2026, approved by Siddharth ("yes, take fedrex 013 to 021 live").** Fedrex only; no RKS or Kinetic file is touched. Built on `fr/013-blocks`: 013 goes first. From the full test of 28 Dec 2026.

## What was wrong, and now
- **F6** A wrong Port in or CFS IN date could not be corrected. Now it can, or be taken back, with a reason; both dates stay in the history and a draft proforma asks to be drafted again. Taking CFS IN back is refused for a box that is out, on a NOC or on an invoice. "Port in" on a row takes two clicks.
- **F7** Tax invoice date: not in the future, not before the proforma date, not over a year back; a note over 31 days back. A number over 16 characters is said, no longer cut.
- **F8** Expected delivery date before CFS IN, or over a year ahead, is refused; a note over 60 days ahead.
- **F11** Free days typed on a handling line (dock destuff) were ignored. The box takes them at CFS IN, else the tariff's. "Edit rates" has a Free days column. A box with other free days than the tariff is named on the proforma.
- **F12** A box that is not General, charged at the General handling rate, is named on the proforma.
- **F14** "Add tariff" starts with nothing ticked.
- **F15** Cancelling a paid invoice: the window says how much money is on it, the money becomes an advance of the customer, TDS on it no longer counts, the job order is open for billing again.
- **F17** A purchase bill counts as cost, input GST and money owed only once approved. Finance says what waits.
- **F18** Sales register: proformas and deleted drafts are not in the total.
- **F19** The same vendor bill with its number written another way is refused; GST 0 to 40%; due date not before the bill date.
- **F20** Days are India's: NOC date, new tariffs, reports, lifecycle.
- **F21** An invoice rounded down can be credited in full.

## Going live, in order
1. `fr/013-blocks` first (SQL 3913).
2. SQL `3914_fedrex_money.sql`, then `supabase/proofs/3914_proof.sql`: every row true. One new empty column, no data is changed.
3. The website, straight after: the site before it cannot correct dates, everything else on it works.

No server function.

## Worth knowing
- Free days already saved on a box stay as they are. Only a new CFS IN takes the line's free days.
- Invoices cancelled before this keep their money where it was; there was none on the live site on 28 Dec.

## Tested
- `tests/cfs/cfs-db.sh`: forward, back, forward, and rules for each point, tried the wrong way and the right way.
- Unit tests for free days, handling note, bill numbers, bill totals.
- Click-through on a local copy with made-up data: F6, F7, F8, F11, F12, F14, F15, F17, F18. F19 and F21 in the database rules and unit tests only. F20: the default dates in the proof only; NOC paper and reports not clicked through in the evening hours.
- Quick release checks and tsc.
- Not tested: on live data, on a real phone.

## Undo
`3914_undo.sql` puts the nine functions back; then the website before it. Corrected dates and advances made meanwhile stay.
