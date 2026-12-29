# Kin/Rks 077: small screen and wording points

Branch `kr/077-small-screen-points`. Website only. Status: built, waiting for approval.

## What changed

**More of the list on a 1366x768 laptop (RKS and Kinetic)**
- The counter card over Invoicing, MNR, Bookings and NVOCC folds to one line. All counts stay and open the same lists. It starts folded only where the screen is 768 high or less; a small arrow opens or folds it, and the choice is remembered on that computer. Bigger screens start as before.
- Invoicing: "+ New" stands in the page header beside Save view, not on a row of its own. Exchange rates shows one page title, not two.
- Wide lists keep the column that matters at the right edge while the rest slides: Next step on both bookings lists, the last columns of the statements and of the invoice status table.
- Rates boxes on a freight booking (owners): the whole figure and "USD" can be read; the up and down arrows inside the boxes are gone.
- Phones: a tab row slides to the open tab; the MNR search has a full line.
- Dark mode: the Kinetic and RKS list cards stay readable.

**Fewer steps**
- Kinetic portal requests: "File it on <booking>" beside a paper the customer sent. It is read, asked about and filed the way Doc Drop does it, with the same checks and Undo. Only people who have Doc Drop see it.
- Kinetic NVOCC, Invoicing, costing (owners): Prepaid or Collect can be chosen there, beside sell and slot cost.
- RKS booking page of the owners: a Containers card (number, type, where it is) and the customer's phone and mail.
- Home, Containers at destination (RKS): "Inside free days" and "Empty returned" open MNR with those containers only.
- "My work today": what is more than a week late stands oldest first.
- Typing 20 or 40 in a container type box lists 20GP, 40GP and 40HC first. The invoice items list shows 50 at a time.

**Words, dates and amounts**
- Invoicing says whether sales invoices or vendor bills are missing in Zoho, so it does not seem to contradict itself.
- Dates day first on the MNR daily list and in the finance registers; rupees with lakh commas in the invoice editor; the minus stands before the rupee sign.
- A customer's booking request is shown in booking words (Port of loading, Hazardous: No), not in the words of the form.
- Help and Settings speak of the menu that is there. Buttons that make a CSV file say CSV. No "Terms" heading on an invoice without terms.
- Kinetic Box balance and forecast: one 40' RF, however its type was typed. Payment terms: a clear line when the days are below 0.
- File names carry the Indian date, also after midnight.
- RKS Reports: a number kept "free to reuse" is no longer counted as a booking.

## What did not change
Rights, amounts, taxes, number series, menu entries, existing records, animations, the festive header. No column, field or button was taken away. Staff still see no buy amounts. Fedrex screens keep their own layout.

## Database changes and order
None.

## Functions to deploy
None.

@@TESTED@@

## Undo
Revert the merge commit and release the website. Nothing is stored except each person's own fold choice in the browser.
