# kr/075: checks on master data and rates

Built from the full test of 28 Dec 2026. Built, waiting for approval. Nothing is live.

## What changed
RKS and Kinetic
- Exchange rate: a rate more than 5% from the last one is pointed out beside the box, and saved on a second press ("Yes, save 9.55"). In the $ card and in Invoicing, Exchange rates.
- Party forms (new party, new customer or agent, the party page): a line under GSTIN (last character), State (against the GSTIN), PAN, phone and mail when they look wrong. Nothing is stopped by it. A typed GSTIN fills an empty State; on the new party form also the PAN.
- Local charges, our tariff: rates more than 3 times above or below the old one, and first rates from 5,00,000, are listed old and new, and saved on a second press. The Excel import marks them. GST of a new charge is chosen from 0, 5, 12, 18, 28.
- A port, depot or vessel that is already there: said in plain words, with the name of the entry for ports, depots and ICDs. The delete question of a master entry says that it cannot be undone.
- Send job order (RKS): a wrong mail address keeps "Open in Outlook" off and is named.

Kinetic
- Send box: the same mail check; the saved addresses of the booking's parties can be pressed; an address that is not saved for one of them is pointed out.
- Agent SOA: "Send to agent" asks once, with the balance, the bookings left out, and whether the agent has a portal login. The message after it no longer says he sees it on the portal when he cannot.
- Agreement: "Make active" without the signed copy takes a second press; the list says "No signed copy yet".
- Agents and Parties lists and the agent's page count NVOCC bookings too. The last booking on the Agents list is the booking date, as on the agent's page.

Fedrex
- The GSTIN line on masters and Settings, and the mail line on Settings.

## What did not change
Who may do what. GST sums. The database's own refusals. Records already saved.

## Database changes and order
4041: one new function, kl_nvocc_master_counts (counts only; Kinetic only). Nothing existing is redefined. Before or after the website: without it the lists count freight only, as today.

## Functions to deploy
None.

## Tested
Test copy as Admin and staff at RKS, Kinetic and Fedrex, by the builder and again by a second person: both exchange rate boxes, new and existing party, new customer form, Send box, job order window, tariff at both companies, Excel upload with a changed file (shown, not saved), SOA with and without a portal login, agreement, Agents and Parties lists, a port that exists, Fedrex Settings and new customer. 4041 applied, refused a second time, undone, applied again; portal logins get nothing from it. Type check, build, the check list's test files (three need a login to a real database and were not run).

## Not tested
A real mail in Outlook. Phones. Saving an Excel upload. The duplicate message in terminals, air ports, ICDs, depots and vessels.

## Undo
Website back to the release before; 4041_undo.sql.
