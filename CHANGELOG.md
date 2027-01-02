# Changelog

What went live, newest first. Kept by the Release & QA session.

## (waiting for approval) Ocean freight on an invoice is always the final sell, and that sell is locked (`kr/181`)
RKS and Kinetic, freight and NVOCC. Fedrex unchanged.
- **Tax Invoice:** it is made only while its ocean freight is the booking's final sell. The proforma was held to it already.
- **Lock:** once the Tax Invoice is issued, nobody can change that final sell, Admins included. The Rates card shows the lock and the Tax Invoice number. It opens again only when that Tax Invoice is credited in full.
- **Before the Tax Invoice:** when an Admin changes the sell, a waiting or approved proforma comes back to be saved and sent again.
- Splitting the same final sell between ocean freight and incentive stays possible. A missing sell can still be entered, and one that differs from its issued invoice can still be put right.
**Live steps:** run 4099_ocean_freight_is_the_sell.sql, then merge. **Roll back:** revert the merge, then 4099_undo.sql.

## 2 Jan 2027: Every port of the world in the sea port master (`claude/project-thread-q0iphj`)
Built in the ports task of the rks-erp channel. RKS and Kinetic. Fedrex unchanged.
- RKS and Kinetic each have every port of the official UN list (17,551 codes) with country and code. Ports that were there keep their names. "Also called" holds other spellings, and every port box searches them (Genoa finds Genova, JNPT finds Nhava Sheva). Big ports come first.
- No page reads the whole port list any more (`src/lib/ports.ts`), so BLs, sheets and lists do not miss a port.
**Live steps:** SQL 4120, the website, then the list is fetched and SQL 4121 (docs/release/claude-project-thread-q0iphj.md).
**Roll back:** 4121_undo.sql, revert the merge, then 4120_undo.sql.

## 2 Jan 2027: Clearer borders, solid sticky headers, no step numbers in Rates (`kr/184`)
RKS and Kinetic, light and dark. Fedrex unchanged.
- **Borders:** every box to type in, card, button and table line has a clearer edge, in pop-up panels too. The Rates panel opened from the Bookings list had lost its tint and the edges of Final sell, Buy and Payable to line.
- **Sticky headers:** table headers and the top bar are solid; rows no longer show through while scrolling.
- **Rates:** the "1" and "2" beside Sell and Buy are gone, in New booking too.
**Live steps:** the website only. **Roll back:** revert the merge.

## 2 Jan 2027: Kinetic NVOCC: saved local charges on every booking, put into the local or the freight + locals invoice (`kr/183`)
Every Kinetic NVOCC booking has its own list of local charges: the standard ones until saved, then its own. Ticked charges go into the local invoice, or into the freight invoice beside the freight, never twice. Admins set the rates; people who make invoices tick what applies.
**Live steps:** run 4098_saved_locals.sql, then merge. **Roll back:** revert the merge, then 4098_undo.sql (the saved lists are kept).

## 2 Jan 2027: Approving invoices on a small laptop, with the buy
Built in Kin/Rks Dev (`kr/182`). RKS and Kinetic: Invoice approvals, BL approvals and Capt. Khurana's Invoicing. Fedrex unchanged.
- **182** The invoice has its full height and the page scrolls, instead of a small scrolling box; Reject and Approve stay at the bottom of the screen. On a low screen the title is one line and the check against the booking is one line that names what to check and opens on a click. The booking's buy and the freight margin (final sell less buy less incentive) stand over the invoice while it waits, for Admins only.
**Live steps:** the website only.
**Roll back:** revert the merge.

## 2 Jan 2027: Rates: Sell first
Built in Kin/Rks Dev (`kr/180`). RKS, Kinetic freight and Kinetic NVOCC. Goes live after `kr/179`.
- **180** The Rates card has three parts in the order they are put in: 1 Sell (Ocean freight, Incentive, Final sell) in its own block with "Put this in first" until the ocean freight is in, 2 Buy, then Profit. New booking's rates show the same order. No figure or formula changes.
**Live steps:** the website only.
**Roll back:** revert the merge.

## 2 Jan 2027: ODeX HBL Excel: every detail from the HBL
Built in Kin/Rks Dev (`kr/179`). RKS and Kinetic, import freight.
- **179** IEC, GST, PAN and mail of the consignee and the PAN of the notify party are taken from the HBL wherever it prints them. ODeX's template is unchanged. What the HBL does not print stays empty and is named. On an HBL made out to a bank or to order, the consignee columns take the importer's numbers from the notify party. An MBL date missing on the booking comes from the uploaded MBL.
**Live steps:** the website only.
**Roll back:** revert the merge.

## 2 Jan 2027: A freight certificate is never given out unsigned
Built in Kin/Rks Dev (`kr/177`). January changes 43 and 44, RKS and Kinetic, freight and NVOCC. Goes live after `kr/176`.
- **177** When our sign and stamp do not go on, the certificate keeps its number but cannot be opened, downloaded or shown in the customer's portal until they are on. "Sign again" stands beside it. Certificates issued before this goes live stay as they are. The layout is unchanged.
**Live steps:** SQL 4097, then the website.
**Roll back:** revert the merge, then `4097_undo.sql`.

## 2 Jan 2027: Every report as PDF and Excel
Built in Kin/Rks Dev (`kr/176`). January change 21, every page with the two buttons. Goes live after `kr/175`.
- **176** The Excel and PDF of every report and summary now say what they show: the period, the tab, and the filters and search in use stand under the title.
**Live steps:** the website only.
**Roll back:** revert the merge.

## 2 Jan 2027: Back returns to the page you came from
Built in Kin/Rks Dev (`kr/175`). January change 13, every page and every user. Goes live after `kr/174`.
- **175** Back goes to the exact page you came from, with its filters, search and position, and the button names that page. From the full booking, the MD view goes back to the short booking page. A link in a table row no longer needs two presses of Back. Lists that forgot their filters keep them.
**Live steps:** the website only.
**Roll back:** revert the merge.

## 2 Jan 2027: A customer's local invoice starts from the last one
Built in Kin/Rks Dev (`kr/174`). January change 11. Goes live after `kr/173`.
- **174** RKS and Kinetic freight, for the customer siddharth named: a new Local invoice starts with the charge items and rates last invoiced to them for the same line, POL and final destination, with this booking's containers. Accounts change them before approval. With no such invoice nothing is filled in and the page says so. Their past local invoices are listed under the lines.

**Live steps:** SQL 4096, then the website.
**Roll back:** revert the merge, then `4096_undo.sql`.

## 2 Jan 2027: CFS only on Nhava Sheva bookings
Built in Kin/Rks Dev (`kr/173`). January change 12, RKS and Kinetic freight. Goes live after `kr/172`.
- **173** A CFS can be chosen only on a booking whose final port is Nhava Sheva, and only when the customer wants it. At other ports the box is gone and the database refuses one; a booking moved to another port loses its CFS. Taken off the two Hazira and six ICD Tumb bookings of RKS and the two ICD Tumb bookings of Kinetic.
**Live steps:** SQL 4095, then the website.
**Roll back:** revert the merge, then `4095_undo.sql` (puts the CFS back on the ten bookings).

## 2 Jan 2027: Freight certificate charges with the freight invoice
Built in Kin/Rks Dev (`kr/172`). January change 45, RKS. Goes live after `kr/171`.
- **172** Once a customer's freight invoice is out, that customer's Local invoice gets the line "FREIGHT CERTIFICATE" by itself, whether or not a certificate was made. The amount is typed. Without it the Local invoice cannot be sent for approval. Kinetic keeps the certificate as the trigger.
**Live steps:** SQL 4094, then the website.
**Roll back:** revert the merge, then `4094_undo.sql`.

## 2 Jan 2027: Month-end MD report
Built in Kin/Rks Dev (`kr/171`). January change 41, RKS and Kinetic, Admins only. Goes live after `kr/170`.
- **171** One PDF of the whole month, made by the ERP on the 1st and kept in Company report, MD report: summary against last month and last year, profit, customers, lines, lanes and agents, Outstanding and funds, and the alerts still open. Also as Excel. Earlier months are made when an Admin presses the button. Nothing is mailed.
**Live steps:** SQL 4093, then the website.
**Roll back:** revert the merge, then `4093_undo.sql` (the reports made are kept).

## 2 Jan 2027: Alerts
Built in Kin/Rks Dev (`kr/170`). January change 34, RKS and Kinetic, Admins only. Goes live after `kr/169`.
- **170** Alerts, opened from Home: open bookings below the margin floor an Admin sets, customers with no booking in 30 days, Outstanding over the credit limit, and line invoices above buy + rebate. Home says how many of each in one line.
**Live steps:** the website only.
**Roll back:** revert the merge.

## 2 Jan 2027: Targets and Concentration
Built in Kin/Rks Dev (`kr/169`). January changes 37 and 38, RKS and Kinetic, Admins only. Goes live after `kr/168`.
- **169** Targets, opened from Profit: how far TEUs, closed freight profit and invoices raised are against the target of the month, the quarter or the financial year, and a TEU target per customer. An Admin types them. Concentration: the share of each customer in TEUs and in closed freight profit, and of each line and agent in TEUs, with a sentence on top when one name carries more than half.
**Live steps:** SQL 4092, then the website.
**Roll back:** revert the merge, then `4092_undo.sql` (the targets typed are kept).

## 2 Jan 2027: Company report: lines, lanes, map, turnaround, free days
Built in Kin/Rks Dev (`kr/168`). January changes 26 to 31 and 36, RKS and Kinetic, freight and NVOCC, Admins only. Goes live after `kr/167`.
- **168** Five new tabs in the Company report. Lines: bookings, TEUs, transit time, roll-overs, delay, buy and margin of each shipping line. Lanes: the same per POL and final destination; a line or lane opens its bookings with their rates. Map: every port with its TEUs and every lane by thickness (TEUs) and colour (margin per TEU), a sketch. Turnaround: days from arrival to closing and to the first Tax Invoice, per customer and per booking, and Outstanding in 0 to 30, 31 to 60 and over 60 days. Free days: containers inside, near and past their free days, with the detention so far where the line's rates are entered. Each table as PDF and Excel. The tabs there were stay.
**Live steps:** SQL 4091, then the website.
**Roll back:** revert the merge, then `4091_undo.sql`.

## 2 Jan 2027: The timeline of a booking
Built in Kin/Rks Dev (`kr/167`). January change 9, RKS and Kinetic, freight and NVOCC. Goes live after `kr/166`.
- **167** Admins see a timeline on the booking: when the enquiry came, the customer confirmed, the booking went to the agent, the line gave it, every change of line, agent or line booking number and every delay with its reason, sailed, arrived, cancelled and why, closed. The ERP records changes and delays by itself as they are saved and never holds one up. Staff fill it from a new card on the Lifecycle, "Dates and changes": the date the customer confirmed, the reason of a change, an entry of their own. Changes already in the history are taken over, without a reason.
**Live steps:** SQL 4090, then the website.
**Roll back:** revert the merge, then `4090_undo.sql` (what was typed is kept in `_data_before_4090_undo_timeline`).

## 2 Jan 2027: The MD's booking page, and any two invoices compared
Built in Kin/Rks Dev (`kr/166`). January change 8, RKS and Kinetic, freight and NVOCC. Goes live after `kr/165`.
- **166** A booking in the MD view opens with the shipment first (line, shipper, consignee, containers, ports, vessel, agent, line booking no., BLs, dates), then the rates card (now on Kinetic NVOCC too; the buy stays locked), the local charges profit, and the sales and purchase invoices side by side. Any two are ticked and compared charge by charge, per container, with PDF and Excel. The cross-check of all invoices, Release DO, the containers and "Open full booking" stay. A quick booking says what is still to fill in.
**Live steps:** the website only.
**Roll back:** revert the merge.

## 2 Jan 2027: One menu for the new pages
Built in Kin/Rks Dev (`kr/165`). January changes 14 and 42, RKS and Kinetic. Goes live after `kr/164`.
- **165** The MD view's menu is Home, Bookings (NVOCC and Freight at Kinetic), Profit, Rates, Customers, Agents, Money, Invoicing, MNR (RKS), Local charges, SOA and Company report, on one row from a laptop of 1366 up. The full Admin menu has the same pages under a new menu, Figures. On a laptop the RKS search box of Admins is a magnifier until it is used. Staff menus are as they were.
**Live steps:** the website only.
**Roll back:** revert the merge.

## 2 Jan 2027: Money page, Funds with the agent SOA net, Outstanding ageing
Built in Kin/Rks Dev (`kr/164`). January changes 14 (Money), 31 and 39, RKS and Kinetic, Admins only. Goes live after `kr/163`.
- **164** Money (`/money`): Invoiced, Receipts, Outstanding and Payables billed for the period, each opening its list; Outstanding by customer; what waits for your approval; recent receipts, sales invoices and purchase invoices. Funds: payables and receivables of the next 30 days, funds to arrange, agent SOA net, week by week (the figures of the Company report's Funds tab). Outstanding ageing: 0 to 30, 31 to 60 and over 60 days per customer. The Company report's Funds tab shows the agent SOA net too.
**Live steps:** SQL 4089, then the website.
**Roll back:** revert the merge, then `4089_undo.sql`. Nothing is stored.

## 2 Jan 2027: Agents: confirmation time, rate history, ongoing rates and rebate credit

Built in Kin/Rks Dev (`kr/163`). RKS and Kinetic. Change 24 of the January 2027 document. Goes live after `kr/162`.

- **163** For Admins, Agents opens with every agent of a period: bookings, TEUs, the days from sending the booking to the line's confirmation, lines, average buy per TEU and rebate credit, and the ongoing rates of open bookings. An agent opens its ongoing rates, its whole rate history and its bookings, with buttons to its details and its SOA. Bookings whose dates cannot be right are named and left out of the average. The list of agents stays behind "All agents"; staff see what they saw.

**Live steps:** SQL 4088, then the website.

**Roll back:** revert the merge commit of `kr/163`, then `4088_undo.sql`.

## 2 Jan 2027: Lost enquiries, and staff record every enquiry with its result

Built in Kin/Rks Dev (`kr/162`). RKS and Kinetic, freight forwarding and NVOCC. Change 35 of the January 2027 document. Goes live after `kr/161`.

- **162** Staff who open the list of bookings now have Enquiries in the menu: they add each enquiry and mark it Won or Lost with the reason (two new ones: Transit time, No reply from us in time) and, when it was the rate, what it went for. Admins have a Lost enquiries page on Customers: why we lost, enquiry conversion, the average gap per TEU, TEUs lost, and every lost enquiry with our sell, the rate it went to, the reason and the agent, in PDF and Excel. Only an Admin deletes an enquiry.

**Live steps:** SQL 4087, then the website.

**Roll back:** revert the merge commit of `kr/162`, then `4087_undo.sql`.

## 2 Jan 2027: Customers: who is worth more effort, customer scorecard, credit limit and credit days

Built in Kin/Rks Dev (`kr/161`). RKS and Kinetic, freight forwarding and NVOCC. Changes 18, 19, 20, 22, 23, 32 and 40 of the January 2027 document. Goes live after `kr/160`.

- **161** For Admins, Customers opens with every customer for a period: TEUs and share, freight profit and share, profit and local per TEU, enquiries won, incentive, average payment days and the trend, with the customers whose TEUs are dropping named on top. A customer opens one screen for the call: TEUs by ETD month, lanes with last rates, incentive and incentive paid, Outstanding, and a button to the quote helper. A new page sets the credit limit and credit days of each customer and marks who is over the limit or pays late. PDF and Excel on every table. Staff keep the list of parties; Admins open it with "All parties".

**Live steps:** SQL 4086, then the website.

**Roll back:** revert the merge commit of `kr/161`, then `4086_undo.sql`.

## 2 Jan 2027: Quick booking: party, ports and sell make the booking

Built in Kin/Rks Dev (`kr/160`). RKS and Kinetic, freight forwarding and NVOCC. Changes 10 and 33 of the January 2027 document. Goes live after `kr/159`.

- **160** Admins make a booking with five fields: booking party, POL, POD, FPOD and sell (ocean freight and incentive, USD per TEU). It gets its number at once; staff get a notification and a "Quick bookings to fill in" card on Home that says what is missing. The sell goes into the rates when the containers are entered, a 40' as two TEUs. Opened from Home (black card in the MD view, button for Siddharth and Seema) and from every line of the quote helper, filled in.

**Live steps:** SQL 4085, then the website.

**Roll back:** revert the merge commit of `kr/160`, then `4085_undo.sql`.

## 2 Jan 2027: Rates page: what we did before, buy trend, missing rates, quote helper

Built in Kin/Rks Dev (`kr/159`). RKS and Kinetic, freight forwarding and NVOCC. Changes 7, 15, 17 and 33 of the January 2027 document. Goes live after `kr/158`.

- **159** New Rates page for Admins. Pick a POL, a POD and a customer to see every rate done before, per TEU, with booking, line, ETD and profit. A chart shows the buy over time from a POL, one line for each shipping line. All bookings without a sell or a buy stand in one table and are typed and saved there; a buy can be typed only while it is blank. The quote helper gives the last sell, the latest buy of each line and the sell at the target margin.

**Live steps:** SQL 4084, then the website.

**Roll back:** revert the merge commit of `kr/159`, then `4084_undo.sql`.

## 2 Jan 2027: Company summary, Profit page, and profit only from closed bookings

Built in Kin/Rks Dev (`kr/158`). RKS and Kinetic, freight forwarding and NVOCC. Changes 4, 5, 6, 16 and 25 of the January 2027 document. Goes live after `kr/157`.

- **158** Profit counts only closed bookings, in the month they were closed, on every screen and report. Home has a company summary for a month, quarter, financial year, calendar year or any dates: invoiced, receipts, bookings, TEUs, profit, each against the period before, and each opens its details. New Profit page for Admins: gross, net and after tax, split into ocean freight, local and ancillary, by customer, POL and line, with unrealised profit of open bookings kept apart. PDF and Excel on every table.

**Live steps:** SQL 4083, then the website.

**Roll back:** revert the merge commit of `kr/158`, then `4083_undo.sql`.

## 2 Jan 2027: Rates card: sell in two columns, payable to line worked out, buy locked

Built in Kin/Rks Dev (`kr/157`). RKS and Kinetic, freight forwarding and NVOCC. Changes 1, 2, 3 and 20 of the January 2027 document.

- **157** Sell has two columns, Ocean freight and Incentive; final sell is their sum and profit leaves the incentive out. Payable to line = buy + rebate, worked out. A buy is entered once and then locked for everyone. Admins are told when the line's invoices come to more than buy + rebate. Ancillary profit has its own box. "Incentive paid" can be marked after the booking is closed. Kinetic NVOCC has the same card.

**Live steps:** SQL 4082, then the website.

**Roll back:** revert the merge commit of `kr/157`, then `4082_undo.sql`.

## 2 Jan 2027: Kinetic: Invoicing reports follow the NVOCC amounts tick

Built in Kin/Rks Dev (`kr/152`).

- **152** Invoicing > Reports and what customers owe leave out NVOCC for people without the NVOCC amounts tick, as the invoice list does, and say so. Admins and Accounts see everything as before. RKS is the same as before.

**Live steps:** SQL 4080, then the website.

**Roll back:** revert the merge commit of `kr/152`, then `4080_undo.sql`.

## 2 Jan 2027: Shared sign-in settings are saved by an Admin of RKS or Kinetic

Built in Kin/Rks Dev (`kr/151`).

- **151** The sign-in settings are one set for the whole app, so an Admin of RKS or Kinetic saves them. A company keeps its own settings. No screen changes.

**Live steps:** SQL 4079, nothing on the website.

**Roll back:** run `4079_undo.sql`.

## 2 Jan 2027: Freight certificate: terms from the House BL only; RKS sign and stamp at the foot

Asked by siddharth, 1 Jan. Branch `siddharth/rks-freight-cert-hbl-terms`. RKS and Kinetic freight forwarding; Kinetic NVOCC is the same as before.

- The freight terms on a freight certificate are the booking's HBL freight terms, never the MBL's, also on a saved draft, a re-issue and a copy of an earlier certificate. The box is read only. Without HBL terms the certificate cannot be issued.
- RKS only: the sign and stamp stand at the bottom right, above "For RKS Global Logistics Private Limited". The lines "Issued by", "Authorised signatory" and "To verify" are not printed.

**Live steps:** the website only. No SQL, no edge function. Right after it is live, siddharth issues the certificate of RKSF2627000033 first, before any other RKS certificate.

**Roll back:** revert the merge commit of `siddharth/rks-freight-cert-hbl-terms`.

## 1 Jan 2027: Kinetic NVOCC: Tax Invoice before the papers on a booking an Admin names

Built in Kin/Rks Dev (`kr/156`). Kinetic NVOCC, KLNVO2627000062 only.

- **156** The Tax Invoice of this booking can be made before its HBL, IGM no. and arrival notice are in. The booking still shows them as missing and the DO still needs its papers. Approval, payment, KYC and TDS rules stay.

**Live steps:** SQL 4081, asked for by an Admin on 1 Jan. Nothing on the website.

**Roll back:** run `4081_undo.sql`.

## 1 Jan 2027: Fedrex: profit and loss only for two people

Built in Fedrex Dev (`fr/032`). Fedrex only; RKS and Kinetic keep their own rule.

- Profit, margin, other billing and sales beside purchases are shown only to the two people on the list in the database. Being an Admin is no longer enough, and staff with the Bills tick no longer see the margin on an invoice.

**Live steps:** SQL 3928, then the website.

**Roll back:** revert the merge commit of `fr/032`, then `3928_undo.sql`.

## 1 Jan 2027: Kinetic NVOCC: delete your own unsent draft, take an agent SOA back

Built in Kin/Rks Dev (`kr/150`). Kinetic NVOCC only.

- **150** The person who made a draft invoice on an NVOCC booking can delete it with a reason, as long as it was never sent for approval or to the customer and no payment is on it. Everybody else needs an Admin. A deleted draft can be brought back for 30 days.
- An Admin can take a sent agent SOA back with a reason, as long as the agent has answered no line, no note was raised on it and no later month was sent. It becomes a draft again and shows who took it back and why.

**Live steps:** SQL 4078, then the website.

**Roll back:** revert the merge commit of `kr/150`, then `4078_undo.sql`.

## 1 Jan 2027: Fedrex: free days on the proforma, and the invoice screen

Built in Fedrex Dev (`fr/030`, `fr/031`). Fedrex only.

- **030** Free days corrected on a container go onto its draft proforma at once when no money changes. When the paid days would change, or the proforma is approved or with the approvers, the page says so and the days are worked out again on editing.
- **031** An invoice opens on the invoice screen, as at RKS: a draft is ready to change, the rest is to read. The PDF is behind View and Download.

**Live steps:** SQL 3927, then the website.

**Roll back:** revert the merge commit of `fr/031`, then `3927_undo.sql`.

## 1 Jan 2027: RKS and Kinetic: no invoice of 0, no containers from a wrong BL, waiting proformas on Home

Built in Kin/Rks Dev (`kr/149`). RKS and Kinetic.

- **149** An invoice or note with a total of 0 cannot be sent for approval or created; the page says why and Save draft still works.
- A House BL whose shipper, consignee, vessel and voyage are all different from the booking gives nothing: not its fields, not its containers. The BL check says that it looks like another shipment and offers "Take the containers anyway". The automatic check on the server follows the same rule.
- When the line leaves our phone, mail, GST or PAN off the MBL, that is an amber note and the booking is filled. A wrong one, or one missing on our own House BL, still stops it.
- RKS: "My work today" of whoever does the accounts has two more lines, "Proformas not sent for approval" and "Approved proformas, not paid yet". Each opens the Invoicing list on exactly those; the list's Status has "Proforma to be paid" for the second.

**Live steps:** the website, then the edge function `bl-auto-check`. No database change.

**Roll back:** revert the merge commit of `kr/149`, then deploy `bl-auto-check` from the commit before it.

## 1 Jan 2027: RKS and Kinetic: who to call today

Built in Kin/Rks Dev (`kr/145`). RKS and Kinetic, My page and Sales. Admins only.

- **145** A card "Who to call today" under Sales and Master Tracker, and inside Sales. It learns from the bookings of the open company how often each customer ships, and lists the calls planned for today, who has gone quiet, who is due to book, and who shipped once or twice and has not come back for 45 days. Each row has the usual days, the last sailing, six months of sailings as dots, the lanes, the contact and the last remark.
- "Done or later" saves a call, a text or another day in the person's own Sales list; a customer who is in no list yet is added to one. Spoken to in the last 7 days, or planned for a later day, is not listed.
- It reads only. No rates or amounts.

**Live steps:** SQL 4077, then the website.

**Roll back:** revert the merge commit of `kr/145`, then `4077_undo.sql`.

## 1 Jan 2027: Fedrex: storage paid till, and the storage extension

Built in Fedrex Dev (`fr/029`). Fedrex only.

- **029** "Storage paid till" per container on the job order, the DSR and In CFS: it moves once the storage invoice is paid in full, and back when a payment is voided or the invoice cancelled. "Storage extension" on the job order bills only the storage days after the last billed day, and its papers print "Paid till". While a storage invoice is unpaid, a second one for the same container is refused: change the date on the unpaid one. No storage day can be on two invoices.
- A storage line taken off a proforma no longer loses its days. Picking the date on a second proforma fills its lines.

**Live steps:** SQL 3926, then the website.

**Roll back:** revert the merge commit of `fr/029`, then `3926_undo.sql`.

## 1 Jan 2027: RKS and Kinetic: a vessel date changes for one booking or for all

Built in Kin/Rks Dev (`kr/148`). RKS and Kinetic, freight and NVOCC.

- **148** Changing POL ETA, POL ETD or POD ETA on a booking asks one thing, and only when other bookings are on the same vessel and voyage: "Change for this booking" or "Change for all bookings with this vessel", with those bookings listed. The window that asked for the reason is gone. A booking alone on its vessel is saved straight away.
- A booking changed on its own keeps its own dates until someone changes the dates for all bookings, or the booking moves to another voyage. The same question comes from the booking's menu, Edit and Save, New booking and the arrival notice.
- "Saved" is no longer shown while a question is still open.

**Live steps:** SQL 4076, then the website.

**Roll back:** revert the merge commit of `kr/148`, then `4076_undo.sql`.

## 1 Jan 2027: Kinetic NVOCC: containers reused only after the empty return, CRO above the booking, remove a repair

Built in Kin/Rks Dev (`kr/147`). Kinetic NVOCC only.

- **147** A container on an open import cannot be moved to another import before it is back empty (allocating, picking up and typing its number on another booking were refused already), and its status cannot be set free by hand.
- A CRO for more boxes than booked is refused: change the number on the booking first. An Admin can still issue it with a reason, which is kept. All open CROs of the booking count together.
- "Remove this repair" for a repair entered on the wrong container, with a reason. A settled one only by an Admin, one that is on an invoice not at all. Removed repairs stay readable under Closed.

**Live steps:** SQL 4075, then the website.

**Roll back:** revert the merge commit of `kr/147`, then `4075_undo.sql`.

## 1 Jan 2027: Kinetic NVOCC: House BL corrections, USD 250

Built in Kin/Rks Dev (`kr/146`). Kinetic NVOCC only.

- **146** A House BL that the customer has confirmed, or that is issued, no longer changes. "Correct this BL" asks an Admin; approved, it opens again under the same number and USD 250 BL amendment charges have to be on an invoice, and paid, before it is issued again (an Admin can pass the payment with a reason, as before). The invoice offers the charge. A draft confirmed before its seals and weights are filled in is not locked yet.
- An Admin can cancel a House BL, or take back a release made by mistake, with a reason. All 3 originals have to be back for a correction or a cancellation. Every correction is listed under History.
- The shipped on board date and the date of issue are always the ETD at the port of loading; they are not typed on the BL any more.
- Two House BLs with the same containers cannot both be issued, unless the container is shared by weight.
- On the BL: GROSS WT instead of WT beside each container, and PER CONTAINER instead of PER TANK in the free days clause (tank containers keep PER TANK).

**Live steps:** SQL 4074, then the website.

**Roll back:** revert the merge commit of `kr/146`, then `4074_undo.sql`.

## 1 Jan 2027: RKS and Kinetic: every paper in the invoice's look

Built in Kin/Rks Dev (`kr/144`). RKS and Kinetic.

- **144** Arrival notice, CRO, booking confirmation, onboard confirmation, Delivery Order, DO request, job order, off-loading letter, TDR, HBL draft, agent SOA, statements, ledger, agent settlement and local charges are printed in the invoice's look: logo left, title right, boxes with plain lines, a blue table head. The figures and the terms stay as they were. Kinetic's papers use the invoice's font.
- Column headings come again on every page of a long statement; the ports on an agent statement are no longer joined by an apostrophe; the TDR names the vessel once. BLs, their back page, invoices and freight certificates are not touched.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/144`.

## 31 Dec 2026: MD view: the arrival sheet on a customer's page

Built in Kin/Rks Dev (`kr/143`). RKS and Kinetic.

- **143** In the MD view, a customer's Overview shows the arrival sheet under Bookings, with that customer's shipments only, its filters, and Excel and PDF. "List" brings back the plain list with the closed bookings. At Kinetic a customer with NVOCC imports gets the NVOCC arrival sheet too. The "Customer sheet" button on that page becomes "Arrival sheet" in the MD view and goes to it. The normal view is as before.
- The column headings of the arrival sheets are readable again (grey on navy before), in light, dark and on a phone.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/143`.

## 31 Dec 2026: Fedrex: GST address under the head office

Built in Fedrex Dev (`fr/028`). Fedrex only.

- **028** On the proforma and the tax invoice the GST registered address stands under the head office line, no longer in the terms.

**Live steps:** website only.

**Roll back:** revert the merge commit of `fr/028`.

## 31 Dec 2026: Fedrex: no invoice without the BL

Built in Fedrex Dev (`fr/027`). Fedrex only.

- **027** A proforma or tax invoice is made only when the BL file is on the job order: DPD, Non-DPD and En-Block. The screen says so and the database refuses it. The last BL stays while the job order has a proforma or tax invoice.

**Live steps:** SQL 3925, then the website.

**Roll back:** revert the merge commit, then `3925_undo.sql`.

## 31 Dec 2026: Fedrex: Finance like RKS, clean proforma and invoice

Built in Fedrex Dev (`fr/025`, `fr/026`). Fedrex only.

- **025** Fedrex Finance is laid out and works like RKS Finance: side menu, Overview, registers, payables, office expenses, Form 16A, no-dues certificates, reports, profit dashboard for an Admin. Everything the old page had is still there.
- **026** Proforma and tax invoice: Gate in, Storage upto, Free days and Paid days per container; no office notes, no Udyam, no registered office in the heading (the GST registered address is the last term); new head office line. A future "Storage upto" date can be chosen and the amounts follow it.
- **026** En-Block job orders always have 0 free days.

**Live steps:** SQL 3923, 3924, `supabase/data/3924_fedrex_address.sql`, then the website.

**Roll back:** revert the merge commit, then `3924_fedrex_address_undo.sql`, `3924_undo.sql`, `3923_undo.sql`.

## 31 Dec 2026: Smooth transitions between screens

Built in Kin/Rks Dev (`kr/142`). RKS, Kinetic and Fedrex.

- **142** Opening and switching a company: the logo and the ship stay from the moment they show until the page opens. They came and went at once when the company opens at its own address.
- **142** The liquid that is running off never jumps back to a full page. The still picture painted during the reload is sharp and the live one fades in over it, on phones too. The picked card fades into its colour, and the sign-in card does not move when it turns into "Signed in".
- **142** The company cards show only after the liquid has covered the sign-in page.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/142`.

## 31 Dec 2026: Fedrex: other billing

Built in Fedrex Dev (`fr/024`). Fedrex only.

- **024** An Admin puts our own cost on a job order (Invoicing, "Other billing"): per container or one amount. It comes off the profit on the job order, in Sales invoices > Margin and in Finance > Profit. Staff and customers never see it, and the database gives it to an Admin only.

**Live steps:** SQL 3922, then the website.

**Roll back:** revert the merge commit of `fr/024`, then `3922_undo.sql` (it stops while there are entries).

## 31 Dec 2026: New booking: containers and type on one line

Built in Kin/Rks Dev (`kr/141`, on top of `kr/133`). RKS and Kinetic.

- **141** How many containers and which type are on one line, in small boxes of the same height. A style that made every box full width had stretched the number over the whole card. The amount and currency of a charge in the Kinetic NVOCC form had the same fault and are on one line too.
- **141** On a phone the pile of containers appears under the button, not over the lines.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/141`.

## 31 Dec 2026: The 19 touch animations

Built in Kin/Rks Dev (`kr/133`). RKS, Kinetic and Fedrex.

- **133** Small animations where something really happened: a drop on the button when a save went through, a tick that bounces, a container number that turns green or shakes by its check digit, a paper that sinks into the drop box, the step that flows to the next one, a ripple when a booking is closed, a missed field that calls the eye, amounts that fly to the total, boxes that stack, dates that travel down the list, a card that fills when every paper is in, a seal that snaps shut, a copied number that lifts off, an undo that turns back, the paper ship on sending for approval, the lock on a released DO, hold to confirm a delete, and a calm sea when nothing is left to do. None plays when a page opens. With Reduce motion they are off and a delete is a plain Yes, as before.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/133`.

## 31 Dec 2026: Security deposits

Built in Kin/Rks Dev (`kr/140`, on top of `kr/139`). All three companies. SQL 4073.

- **140** A customer's security deposit for a booking. In Finance, Bank, a line of money in can be kept as "Security deposit" for a customer and booking; without a bank feed it is recorded with its UTR and the payment advice. It is not a payment and not income: no ledger, statement or outstanding counts it.
- **140** It shows in the customer's profile and under Invoicing on the booking. From there, or from Finance, it is used on an open invoice (which records the payment) or given back, by hand or on the bank line of money out. Every step can be voided with a reason.
- **140** Kinetic: no DO of an import, NVOCC or freight, without a security deposit on the booking. Nobody can pass it. DOs that are out already are not touched.
- **140** "Security deposits still with us": every deposit whose boxes are all back empty, longest first, on the Kinetic Home and in Finance.
- **140** Fedrex: a deposit names its job order, and the customer's ledger lists the deposits.

**Live steps:** SQL 4073 first, then the website.

**Roll back:** revert the merge commit of `kr/140`, then run `4073_undo.sql` (what was recorded is kept in `_data_before_4073_deposits`, `_moves` and `_fedrex`).

## 31 Dec 2026: Every list opens by POD ETA

Built in Kin/Rks Dev (`kr/139`, on top of `kr/138`). All three companies.

- **139** Bookings, DSR and arrival sheets, the MD view's lists, the customer and agent portals, and Fedrex job orders, DSR and vessels open with the next arrival first, then what has already arrived (latest first), and no ETA at the bottom. BL pending, delivery orders and MNR tracking list work that is still open after arrival, so there the earliest ETA stands first. Every other order can still be picked and is remembered for the person.
- An order kept in a saved view from before is honoured, except "Newest first", which was the old default and not a choice.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/139`.

## 31 Dec 2026: MD view: Bookings only, with a "Rates missing" filter

Built in Kin/Rks Dev (`kr/138`). RKS and Kinetic.

- **138** "Rates" is off the MD view's menu. The bookings list already shows every rate, what is missing and the Rates button. The Home card "Sell/buy not put in yet" still opens the bookings that miss one.
- **138** A "Rates missing" filter beside POD on the MD view's bookings, freight and NVOCC, with how many. It shows every booking that still needs a buy, a sell or a slot cost and works together with the other filters and the search.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/138`.

## 31 Dec 2026: One booking off the "Freight invoices not raised" list

Built in Kin/Rks Dev (`kr/137`). RKS.

- **137** RKSF2627000054 is no longer on the card "Freight invoices not raised" on Home and Invoicing. The booking is not changed.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/137`.

## 31 Dec 2026: Fedrex: DSR and Finance have their own tick, customers added from inside a job order

Built in Kin/Rks Dev (`kr/136`). Fedrex.

- **136** DSR and Finance are ticks of their own under Users and roles, so a person can have Job orders and Billing without them. Whoever has the two pages today keeps them, except Finance for the two new staff logins. A staff member can add a new customer from inside a job order, and a vendor from a purchase bill, without having the Masters page under Control.

**Live steps:** run `4072_fedrex_dsr_finance_ticks.sql`, then the website.

**Roll back:** revert the merge commit of `kr/136`, then run `4072_undo.sql`.

## 31 Dec 2026: Two old exports off the "HBL or MBL not received" list

Built in Kin/Rks Dev (`kr/135`). RKS.

- **135** RKSF2627000040 and RKSF2627000042 are no longer on the Home card "HBL or MBL not received" or in its list on Bookings. The bookings are not changed.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/135`.

## 31 Dec 2026: The liquid gradient without lines or grain, and lighter pages

Built in Kin/Rks Dev (`kr/134`). RKS, Kinetic and Fedrex.

- **134** On some graphics cards the liquid showed straight cuts and jagged edges, in the cards, the banners and between the screens. It was drawn from a grid of random numbers that such a card rounds differently from one square to the next, and at a small size that was then stretched. It is now made of soft waves, in which nothing can tear, and drawn point for point. Lighter as well: the flow is worked out on a small sheet and only the colours at full size; it waits while the page scrolls, rests after half a minute without a touch, and a computer that falls behind gets a smaller picture. Without a graphics card it is a still picture.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/134`.

## 31 Dec 2026: Liquid from the start-up to the company, and loading screens in the new look

Built in Kin/Rks Dev (`kr/132`). RKS, Kinetic and Fedrex.

- **132** One sheet of the same liquid carries each screen into the next. Start-up: a drop opens into ShippingDesk's colours, the mark shows, and the liquid runs into the sign-in card (once per browser tab; any key or click ends it). Signed in: the card's liquid spills over the page and parts into one pool per company card. Opening a company: the picked card pours that company's colours over the page, and they run into the banner once the page has drawn. Switching company from the top bar does the same, with the colours of the company being left ahead at the edge. The loading screens have the look of the app, each company its own: the opening screen is a white card on the liquid with a white ship (Fedrex: a trailer), a refresh shows one white card with the liquid in it, and a page on its way shows its cards. On iPhone and iPad the opening screen runs on under the browser's buttons. Under "Reduce motion", or where the browser cannot draw the liquid, the screens change plainly.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/132`.

## 31 Dec 2026: The new look with the liquid gradient on every page

Built in Kin/Rks Dev (`kr/130`). RKS, Kinetic and Fedrex, every user, light and dark, computer and phone. Needs `kr/129`.

- **130** The look of the new sign-in page is now the look of the whole app. The page is a breath off white (near black in dark mode), cards are pure white with a soft shadow in the company's colour, words are near black, the main button is near black, and the font is Geist, made for screens full of figures. The banner at the top of every page, a booking's own banner, "Where the money stands", Bank and the Sales and Master Tracker tiles carry the liquid gradient in the company's own colours: it flows slowly by itself and the cursor or finger pushes it. Under "Reduce motion" it is one still picture. The masters, rate cards, Tracker, My work and Mail, which had their title loose on the page, have it in the banner now, with Excel and PDF beside it. On a booking those two stand beside its own buttons, so the empty row above it is gone. Nothing about what the pages hold, who sees what, or the printed papers changes.

**Live steps:** website only, after `kr/129`.

**Roll back:** revert the merge commit of `kr/130`.

## 31 Dec 2026: No New Year decorations
No string of lights, fireworks or "Happy New Year" on Home, the MD view, sign-in, the company chooser and the loading screens, in all three companies (`kr/131`). Nothing else changes.
- Live steps: merge `kr/131-no-season`; no database change.
- Roll back: revert the merge; the decorations come back until the end of 1 Jan 2027.

## 31 Dec 2026: Company chooser and sign-in pages in white

Built in Kin/Rks Dev (`kr/129`). All three companies.

- **129** The company chooser and the sign-in pages are white, with a liquid gradient inside the cards that follows the cursor: ShippingDesk's blue and teal on the shared sign-in page, each company's own colours on its card in the chooser and on its own address. The colour is a real liquid: it flows slowly by itself, and the cursor pushes, bends and swirls it. New headline type (Inter's display cut), near-black text and buttons, one large figure per company and the other two as a list. Dark mode has the same layout on near-black. On a phone the colour flows by itself and follows the finger; under "Reduce motion" it stands still. The globe is gone from the sign-in page. Who may open which company is unchanged.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/129`.

## 31 Dec 2026: Ticks, choices and boxes that feel good to use

Built in Kin/Rks Dev (`kr/128`). All three companies.

- **128** A tick fills in the company's colour, draws itself and gives one small spring; a round choice pops in; "some rows ticked" shows a dash. A ticked row of a list is tinted. A box to type or choose in shows the company's colour when the cursor is on it, its ring settles onto it, and its name takes the colour while it is in use. Looks and movement only: what a tick or a box does is unchanged. Under "Reduce motion" nothing moves.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/128`.

## 31 Dec 2026: Light and dark flow out of the switch

Built in Kin/Rks Dev (`kr/127`). RKS, Kinetic and Fedrex.

- **127** Pressing the moon or the sun, or Light / Dark in Settings, spreads the new colours over the page in a growing circle that starts at the button, both ways, in about 0.6 seconds. With "Reduce motion", or in a browser that cannot do it, the page fades or changes at once as before.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/127`.

## 31 Dec 2026: One 12-column grid on Home, the MD view, Finance and a booking's Overview

Built in Kin/Rks Dev (`kr/126`). RKS, Kinetic and Fedrex, every user.

- **126** On these four pages every card now takes 3, 4, 6, 8 or 12 of 12 columns and every gap between cards is 16 px, so the edges line up from the top of the page to the bottom. On a phone it is one column, as before. Finance shows its Zoho, bank and year-end checks two beside each other instead of six rows, and "Bank lines to match" no longer stands alone. The cards at the top of a booking's Overview are equally tall, and on a Kinetic NVOCC booking What is left, Papers and Rates stand beside each other, as at RKS. At Fedrex the same goes for Home, Finance and a job order's Overview and Documents. No card, figure or button was added or taken away.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/126`.

## 31 Dec 2026: Fedrex: TDS declaration rules, per TEU, IGST outside Maharashtra

Built in Fedrex Dev (`fr/022`, `fr/023` on top). Fedrex only; Kinetic and RKS unchanged.

- **022** A TDS declaration is not needed for the payment or that invoice's own tax invoice. When it is not in within 3 days, the customer's next job order still gets its proforma, not its tax invoice. Each declaration is checked against the format and its invoice at upload; an Admin can let one through with a reason. Sales invoices shows how many are pending.
- **023** A tariff charge per TEU counts a 40 ft twice. Outside Maharashtra only IGST, by the state when there is no GSTIN; place of supply comes from the GSTIN when the customer has no state. The lifecycle step is called "Other billing".

**Live steps:** SQL 3920, then the website.

**Roll back:** revert the merge commit of `fr/023`, then `3920_undo.sql`.

## 30 Dec 2026: One change of a vessel's dates moves every booking on it

Built in Kin/Rks Dev (`kr/125`). RKS and Kinetic freight.

- **125** "Change sailing dates" on a booking whose vessel was typed, and is not in the vessel list, moved only that booking. It now names and moves every open freight booking on the same vessel and voyage, from and to the same ports; without a voyage number, the ones with the same ETD. A booking to another port, or a closed or cancelled one, is named and keeps its own dates. A voyage of the vessel list takes such bookings along too. The history of each booking says where the dates came from.

**Live steps:** SQL 4071, then the website.

**Roll back:** revert the merge commit of `kr/125`, then `4071_undo.sql`.

## 30 Dec 2026: Excel and PDF on every page

Built in Kin/Rks Dev (`kr/124`, on top of `kr/123`). RKS and Kinetic, MD view and normal view.

- **124** Every page has an Excel and a PDF button at the right of its title. The file holds what the page shows, with the search and filters in use, and every row of the list, not only the 25 or 50 on the screen. Where a list already had a fuller Excel, the button gives that one. The MD bookings pages give booking no., date, port and agent a column each, and say what is missing. Who may export is as before: the bookings or the accounts export tick; without the accounts tick no amount leaves, without the profit tick no profit, margin or rebate. A page that shows no buy to a person gives none in the file.
- Files of several lists print empty cells empty, and "to" in place of the arrow between two ports.

**Live steps:** website only, after `kr/123`.

**Roll back:** revert the merge commit of `kr/124`.

## 30 Dec 2026: Four profit cards: ocean freight, gross, net, after tax

Built in Kin/Rks Dev (`kr/123`). RKS and Kinetic, Admins only (in the database too).

- **123** Home, the MD view and Finance have four cards for this month, last month, this year or last year. Ocean freight profit is sell less buy. Gross profit is sales less purchase invoices, only of bookings with every invoice in. Net profit takes off every indirect expense (office expenses, renewals, salaries as one total). Profit after tax takes off the income tax at the rate an Admin enters for the year; every rate entered is kept with name and time. A card opens its details: the bookings behind it, what is not counted and why, and the calculation, with Excel and PDF. Without expenses the net profit reads "Not known yet" instead of repeating the gross profit. The Zoho figure on the profit dashboard is now called "Net profit in Zoho".

**Live steps:** SQL 4070, then the website.

**Roll back:** revert the merge commit of `kr/123`, then `4070_undo.sql`.

## 30 Dec 2026: Freight certificate: a right of its own, and a button on the Overview

Built in Kin/Rks Dev (`kr/122`). RKS and Kinetic, freight forwarding and NVOCC.

- **122** Making a freight certificate needed the rights to generate and issue every document. There is now one right for the freight certificate only, "Make the freight certificate, no other document", and Sudarshan has it at RKS and Kinetic. DO requests, HBL drafts, arrival notices and BLs stay as they were. The Overview of an import booking has "Make freight certificate" for whoever may make one.

**Live steps:** SQL 4069, then the website.

**Roll back:** revert the merge commit of `kr/122`, then `4069_undo.sql`.

## 30 Dec 2026: No DO of a Kinetic NVOCC import without the consignee's factory bond

Built in Kin/Rks Dev (`kr/120`, on top of `kr/119`). Kinetic NVOCC imports only.

- **120** A customer's profile, Documents, has a Factory bond box: one bond per year. The file is read (PDF, scan or photo) and must show the word bond, the year and the customer's name; otherwise it is refused, and only an Admin can keep it, with a reason. The DO of an NVOCC import asks for the consignee's bond of the year the DO goes out: on the DO desk, in Documents, on the Lifecycle step and in the customer portal. It is a paper, so nobody can pass it, not an Admin either. In December the bond of the next year counts too. A consignee "TO ORDER" is taken from the notify party.

**Live steps:** SQL 4067, then the website.

**Roll back:** revert the merge commit of `kr/120`, then `4067_undo.sql`.

## 30 Dec 2026: Debit notes to an agent in the booking's Invoicing

Built in Kin/Rks Dev (`kr/119`, on top of `kr/118`). RKS and Kinetic, freight forwarding and NVOCC. Website only.

- **119** The Invoicing list of a booking also shows the debit notes to an agent that name this booking: number, shipment as printed, date, agent, amount, On SOA or Cancelled, with Open PDF, Edit, Cancel it and SOA. They count in All and Debit Note. Admins only: nothing is asked for anybody else, and the database gives these notes to Admins only (SQL 4043, 4049).

**Live steps:** the website only.

**Roll back:** revert the merge commit of `kr/119`.

## 30 Dec 2026: Remove an uploaded TDS declaration; TDS certificates compared with the invoice

Built in Kin/Rks Dev (`kr/118`). RKS and Kinetic, freight forwarding and NVOCC.

- **118** Where a TDS declaration shows as in (Invoicing of the booking, and the payment window), each file has View and Remove. Accounts, an Admin, or the person who uploaded it can remove it, with a reason; on a closed booking only an Admin. The invoice then shows its declaration as not received again and the 3-day rule counts again; the file is kept, and a paid invoice stays paid. A TDS certificate (Form 16A) must now show the TDS or the net amount of an invoice of that booking, with readable dates; the declaration format was already compared with the invoice field by field.

**Live steps:** SQL 4066, then the website.

**Roll back:** revert the merge commit of `kr/118`, then `4066_undo.sql`.

## 30 Dec 2026: Kinetic NVOCC: the customer's SI fills the House BL

Built in Kin/Rks Dev (`kr/114`). Kinetic NVOCC only. Website only.

- **114** On a House BL that is still a draft the customer's SI (PDF, photo, Word, Excel) is dropped in the box on top. Once it is read a window shows every detail beside what the BL says now, all ticked: shipper, consignee, notify party, packages, goods, marks, HS code, weights, measurement, and the containers' weights, packages and empty seals. One press puts the ticked ones on the BL, Undo takes them back. Count of containers, SAID TO CONTAIN, free days, clauses, vessel, ports, BL type and freight terms stay as they are; what differs there, a different seal and a container that is not on the booking are named for a person to look at. An SI sent on the portal has the same button. The booking itself is not changed.

**Live steps:** the website only.

**Roll back:** revert the merge commit of `kr/114`.

## 30 Dec 2026: A freight certificate made has its charge on an invoice

Built in Kin/Rks Dev (`kr/116`, on top of `kr/115`). RKS and Kinetic, freight forwarding and NVOCC.

- **116** Once a freight certificate is on a booking, a new Local invoice gets the "Freight certificate" line by itself and any other invoice offers it with one press. There is no standard amount: it starts with what that customer paid last time, or empty, and is typed. A Local invoice is not sent for approval, and the booking does not close, while the charge is on no invoice. Documents shows under the certificate which invoice has it. Invoices made already are not touched. Kinetic's Invoice items get "Freight certificate" as RKS has it.

**Live steps:** `kr/115` first, SQL 4064, then the website.

**Roll back:** revert the merge commit of `kr/116`, then `4064_undo.sql`.

## 30 Dec 2026: Kinetic NVOCC: Documents and Lifecycle are two tabs

Built in Kin/Rks Dev (`kr/115`). Kinetic NVOCC. Website only.

- **115** Documents holds every paper: those made here (the BL first, then arrival notice, freight certificate, DO, off-loading letter and the others), those from the customer and others, the release of the House BL and the DO, and all files. Under each paper stands its Lifecycle step and whether it is done; making a paper that proves its step ticks it, the others have a tick button there. Lifecycle holds the steps and dates, with "Open in Documents" on the steps that have a paper. The freight certificate is a step of an import, needed only when the customer asks.

**Live steps:** the website only.

**Roll back:** revert the merge commit of `kr/115`.

## 30 Dec 2026: Freight certificates signed and stamped, and easy to find in RKS

Built in Kin/Rks Dev (`kr/117`). RKS and Kinetic, freight forwarding and NVOCC.

- **117** On an import booking the freight certificate stands first in the Documents checklist (it was folded under Other documents), and More has "Freight certificate", which opens its window. When a certificate is issued, the server puts the signature and stamp of its own company on it, above "Authorised signatory"; the picture never goes to a browser. If that fails the certificate stands, and the person is told why. Only freight certificates and BLs carry it. Certificates issued before stay as they are.

**Live steps:** SQL 4065, the signature picture of each company in Company settings, the function `sign-document`, then the website.

**Roll back:** revert the merge commit of `kr/117`, deploy `sign-document` again, then `4065_undo.sql`.

## 30 Dec 2026: Home of every user tidied, RKS and Kinetic; "Sell/buy not put in yet" near the top

Built in Kin/Rks Dev (`kr/107`). RKS and Kinetic. Website only.

- **107** The card "Buy, sell or freight terms missing" is called "Sell/buy not put in yet" and stands first under the to-do list for Admins (it was at the bottom). The other cards keep their figures and links, in blocks: Money, Due before sailing and arrival, Containers, Fix the data. Cards of one row are the same height, a booking takes two lines in every list, and the small container cards stand beside the empty offloading table. For Dhananjay both container cards stand beside the work list. No card is taken away and nobody sees a card they did not see before.

**Live steps:** the website only.

**Roll back:** revert the merge commit of `kr/107`.

## 30 Dec 2026: Year-end ledgers from every customer

Built in Kin/Rks Dev (`kr/110`, on top of `kr/109`). RKS, Kinetic and Fedrex.

- **110** In the last 30 days of the financial year (from 2 March) a pop-up lists every customer invoiced or paid that year. Each is asked for their ledger by mail, WhatsApp or phone; Accounts cannot close the pop-up until all are asked, and it comes back once a day until the last customer is closed. The ledger is uploaded (Excel, PDF; a scan with its closing balance typed) and compared line by line with the ERP, and with Zoho where Zoho is connected. A customer whose balance differs is closed only with the reason. Card "Year-end ledgers" on Finance.

**Live steps:** `kr/109` first with SQL 4060, then SQL 4061, then the website.

**Roll back:** revert the merge commit of `kr/110`, then `4061_undo.sql`.

## 30 Dec 2026: Finance: "Not closed in Zoho"

Built in Kin/Rks Dev (`kr/109`). RKS, Kinetic and Fedrex.

- **109** Card "Not closed in Zoho" on Finance, with its list: invoices and bills still open or a draft in Zoho, invoices and purchase bills not in Zoho, bank lines not matched. Each line says what to do; search, Excel and PDF. Where Zoho is not connected, "Entered in Zoho" takes a line off with the number it has there. Each person sees only the parts their Finance rights allow.

**Live steps:** SQL 4060, then the website.

**Roll back:** revert the merge commit of `kr/109`, then `4060_undo.sql`.

## 30 Dec 2026: Freight certificate for Kinetic NVOCC imports; on the invoice's format for RKS and Kinetic

Built in Kin/Rks Dev (`kr/111`). RKS and Kinetic.

- **111** NVOCC import bookings make a freight certificate in the window freight forwarding has: draft, PDF, Word, issue, re-issue with the older versions kept. It stands at the arrival notice step of Lifecycle and in the More menu. The freight is the Sell the Admins entered, on Kinetic's NVOCC and freight forwarding, and is not typed over; without a Sell in USD no certificate is issued. Both use one number series.
- The freight certificate of RKS and Kinetic is printed on the invoice's format. It gives the freight per container only: no quantity, no amount and no total, in the PDF, the Word file and the copied text. Certificates issued already stay as they are. Container sizes on it are written 20' GP.

**Live steps:** SQL 4062, then the website.

**Roll back:** revert the merge commit of `kr/111`, then `4062_undo.sql`.

## 30 Dec 2026: The port is called Hazira

Built in Kin/Rks Dev (`kr/113`). RKS and Kinetic.

- **113** "Hazira Port/Surat" becomes "Hazira" in the Port master, on every freight booking (POD and FPOD), on the voyages and on bookings still in draft. The port code stays INHZA. Papers already issued and the history keep the old name.

**Live steps:** SQL 4063 only; the website does not change.

**Roll back:** `4063_undo.sql` puts the old name back where 4063 changed it.

## 30 Dec 2026: New booking says when its form is out of date

Built in Kin/Rks Dev (`kr/112`). RKS and Kinetic.

- **112** A New booking window that was open during a release kept the old form: it was refused for the HBL freight terms without showing that box. The window now says that the form has been updated; "Save and refresh" keeps the draft, refreshes and opens the same draft in the new form. A draft without freight terms opens on the first step, where they are chosen. NVOCC bookings too.

**Live steps:** the website only.

**Roll back:** revert the merge commit of `kr/112`.

## 30 Dec 2026: ODeX's HBL Excel, filled from the HBL

Built in Kin/Rks Dev (`kr/108`). RKS and Kinetic freight forwarding, sea imports.

- **108** "HBL Excel for ODeX" on the lifecycle step "Filed on Odex" and in Documents. It opens what was read from the HBL, one row per container; what the HBL does not print is typed there and kept. The file is ODeX's own template with only its empty data cells filled: headings, columns, dropdowns and colours are not touched. Only the MBL number and date come from the booking. Tare weight on the HBL or MBL now also goes into Container info when it is empty. An HS code no longer runs into the number on the next line.

**Live steps:** SQL 4059, then the edge function `bl-auto-check` with its shared files, then the website.

**Roll back:** revert the merge commit of `kr/108`, deploy `bl-auto-check` again from it, then `4059_undo.sql` if the database part has to go too (it stops when a sheet was already saved).

## 30 Dec 2026: Master Tracker contacts and ports; customers without a name at the bottom

Built in Kin/Rks Dev (`kr/106`). My page, all three companies.

- **106** "Contacts and ports" in the Master Tracker: one card per line, operator or agent with every contact, the office each sits at, the ports they handle and their rates. Search, filter by port, office or sheet, add, edit, delete, Excel. It reads and writes the sheets themselves, which stay as they are. In every list of My page the customers without a name come last.

**Live steps:** website only, no SQL.

**Roll back:** revert the merge commit of `kr/106`.

## 30 Dec 2026: purchase invoices without a type are connected in one press

Built in Kin/Rks Dev (`kr/105`). RKS and Kinetic freight.

- **105** On a booking that is billed already, a purchase kept without its type asks "Freight or local?" and for its sales invoice, and one press connects it. Home and Invoicing list it as "to connect", not as a sales invoice still to be made. The type can also be set under Details.

**Live steps:** website only, no SQL.

**Roll back:** revert the merge commit of `kr/105`.

## 30 Dec 2026: the fixes from the full test of 28 Dec

Built in Kin/Rks Dev (`kr/099`). RKS and Kinetic.

- **099** The approved fixes of `kr/060` to `kr/077`, without the seven that were turned down, and the rules of 30 Dec: GST 18% or 5% in total, never more; a credit note needs an Admin's yes; NVOCC sell is per container; a booking without its purchase invoice, or with a box still on the ship, cannot be closed; sizes are written 1x40'. The list is in `docs/release/kr-099-approved-fixes.md`.

**Live steps:** SQL 4027 to 4032, 4035 to 4042 and 4054 in this order, then the website.

**Roll back:** revert the merge commit of `kr/099`, then `4054_undo.sql` if the database part has to go too (it stops when data was already typed).

## 30 Dec 2026: TDS declarations: three days, checked on upload, and a card for what is pending

Built in Kin/Rks Dev (`kr/102`). RKS and Kinetic.

- **102** A TDS declaration is not needed for the payment or that invoice's own Tax Invoice. When it is not in within 3 days, the customer's next booking still gets its proforma, not its Tax Invoice. Each declaration is checked against the format and its invoice when it is uploaded, and counts for that invoice only. The Invoicing page shows how many are pending.

**Live steps:** SQL 4056 first, then the website.

**Roll back:** revert the merge commit of `kr/102`, then `4056_undo.sql` if the database part has to go too (it stops when data was already typed).

## 30 Dec 2026: MD view for Admins who may have it, bookings with rates and invoices cross-checked

Built in Kin/Rks Dev (`kr/104`). RKS and Kinetic.

- **104** MD view in the name menu for Siddharth and Seema. In the MD view the bookings are a list with their rates; one tap opens overview, rates and the sales against the purchase invoices; a small button opens the whole booking.

**Live steps:** SQL 4058 first, then the website.

**Roll back:** revert the merge commit of `kr/104`, then `4058_undo.sql` if the database part has to go too (it stops when data was already typed).

## 30 Dec 2026: MBL and HBL freight terms are needed on a new booking

Built in Kin/Rks Dev (`kr/103`). RKS and Kinetic freight.

- **103** A new freight booking cannot be saved without the MBL and the HBL freight terms. The MBL decides whether the shipment is Prepaid or Collect.

**Live steps:** the website first, then SQL 4057.

**Roll back:** revert the merge commit of `kr/103`, then `4057_undo.sql` if the database part has to go too (it stops when data was already typed).

## 30 Dec 2026: Prepaid or Collect on the MBL and HBL is compared with the booking

Built in Kin/Rks Dev (`kr/101`). RKS and Kinetic freight.

- **101** The MBL and the HBL are read for Prepaid or Collect and compared with the booking; a difference is shown on the booking and in the lists at once.

**Live steps:** SQL 4055 first, then the website.

**Roll back:** revert the merge commit of `kr/101`, then `4055_undo.sql` if the database part has to go too (it stops when data was already typed).

## 30 Dec 2026: lists shared with Capt. Khurana, several contacts per customer, Master Tracker

Built in Kin/Rks Dev (`kr/100`). RKS, Kinetic and Fedrex.

- **100** My page: a person's lists can be shared with a colleague; both see and change the same customers and sheets, the colleague reads the remarks but not when somebody was last called or texted. A customer takes several people (name, designation, phone, mail, office) and several office addresses, and a remark can be saved without a call. An Excel is split on import: customer sheets into Sales, other sheets into Master Tracker. Both stand side by side on the full width.

**Live steps:** SQL 4053 first, then the website.

**Roll back:** revert the merge commit of `kr/100`, then `4053_undo.sql` if the database part has to go too (it stops when data was already typed).

## 30 Dec 2026: Fedrex 013 to 021

Built in Fedrex Dev (`fr/013` to `fr/021`). Fedrex only.

- **013 to 016** The 40 fixes of the full test of 28 Dec: work that was blocked, money and dates, checks against human error, lists and exports.
- **017** A proforma goes to two approvers; the first yes or no counts.
- **018** Purchase bills and sales invoices are linked, with the margin on the sale. A job order closes only with its purchase bill.
- **019** Every paper is clean like the invoice.
- **020** GST is 5% or 18%, never more than 18%. A credit note is approved by an Admin only. Sizes are written 20' and 40'.
- **021** Port in opens with today's date. Customs and delivery papers are updated in the job order. CFS OUT lists every box in the CFS. A purchase invoice is uploaded or typed from the job order.

**Live steps:** SQL 3913, 3914, 3915, 3916, 3917, 3918, 3919 in this order, then the website straight after.

**Roll back:** revert the merge commits from the last one back, then the `_undo.sql` files from 3919 back.

## 29 Dec 2026: ocean freight on an invoice is the booking's sell

Built in Kin/Rks Dev (`kr/098`). RKS and Kinetic.

- **098** A freight invoice is filled with the sell of the booking: containers, currency and rate. They cannot be changed on the invoice, and there is no discount; the database refuses another figure when it is saved or sent for approval. When the sell is not entered, the invoice says so and an Admin enters it on the Rates card first. On Kinetic NVOCC fewer containers can be billed, for one customer's part. Invoices sent, approved or made already stay as they are.

**Live steps:** SQL 4052 first, then the website.

**Roll back:** revert the merge commit of `kr/098`, then `4052_undo.sql` if the database part has to go too (it stops when data was already typed).

## 29 Dec 2026: a debit note to an agent can be edited

Built in Kin/Rks Dev (`kr/097`). RKS and Kinetic.

- **097** Admins can change the shipments, the lines and the amounts of a debit note to an agent, from the Invoices list or from the SOA. The line on the SOA changes with it. Its number, date, agent and month stay. Only while that SOA is open.

**Live steps:** SQL 4051 first, then the website.

**Roll back:** revert the merge commit of `kr/097`, then `4051_undo.sql` if the database part has to go too (it stops when data was already typed).

## 29 Dec 2026: a booking on an agent's debit note is not offered again

Built in Kin/Rks Dev (`kr/096`). RKS and Kinetic.

- **096** When a debit note to an agent is made, shipments that are on a standing debit note to that agent are left out of the list, and one line says how many and on which notes. The database refuses them too. Cancelling the note frees them. Counted per House BL.

**Live steps:** SQL 4050 first, then the website.

**Roll back:** revert the merge commit of `kr/096`, then `4050_undo.sql` if the database part has to go too (it stops when data was already typed).

## 29 Dec 2026: Rates card on Kinetic NVOCC bookings

Built in Kin/Rks Dev (`kr/095`). Kinetic NVOCC.

- **095** The Overview has a Rates card for Admins: total sell, slot cost, other buy and margin, typed in the card itself. The same lines as Costing on the Invoicing tab.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/095`. No database part.

## 29 Dec 2026: debit notes to agents in the Invoices list

Built in Kin/Rks Dev (`kr/094`). RKS and Kinetic.

- **094** Admins see the debit notes to agents in the Invoices list, with the PDF, the bookings and the SOA. They are not counted in the totals. Nobody else sees them.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/094`. No database part.

## 29 Dec 2026: debit notes to an agent are for Admins only

Built in Kin/Rks Dev (`kr/093`). RKS and Kinetic.

- **093** Only an Admin can make or see a debit note to an agent. The Agent Debit Note was so already; now an ordinary Debit Note without a tax invoice, addressed to an agent, is too. Debit notes against a tax invoice and to customers are as before.

**Live steps:** SQL 4049, database only.

**Roll back:** revert the merge commit of `kr/093`, then `4049_undo.sql` if the database part has to go too (it stops when data was already typed).

## 29 Dec 2026: the debit note to an agent looks like the invoice

Built in Kin/Rks Dev (`kr/092`). RKS and Kinetic.

- **092** A debit note to an agent, and the rebate note of an SOA, print on the tax invoice format: same header, boxes, charge table, amount in words, bank box and terms. USD, no GST, so no SAC and no tax columns. The shipments stand in one box as Bkg no.-HBL no.-3x20.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/092`. No database part.

## 29 Dec 2026: no LUT number on a debit note to an agent

Built in Kin/Rks Dev (`kr/091`). RKS and Kinetic freight.

- **091** A debit note to an agent, and the rebate note from the SOA, are made without a LUT number, and the daily check stops listing it. A LUT number that is filled still prints. Export tax invoices keep their own check.

**Live steps:** SQL 4048 first, then the website.

**Roll back:** revert the merge commit of `kr/091`, then `4048_undo.sql` if the database part has to go too (it stops when data was already typed).

## 29 Dec 2026: Payable to line and Rebate on every Rates card

Built in Kin/Rks Dev (`kr/090`). RKS and Kinetic freight.

- **090** The Rates card on a booking's Overview shows Payable to line and Rebate on every booking; they were hidden when the MBL is Prepaid. On a prepaid booking they are kept but, as before, do not go on the SOA. Admins only, as the rest of the card.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/091` (released together). No database part.

## 29 Dec 2026: own lists on My page

Built in Kin/Rks Dev (`kr/084`). RKS, Kinetic and Fedrex.

- **084** My page has a person's own lists, the same at every company and seen by nobody else: Sales (customers with contact, lanes, last and next call, history) and Tracker (sheets of an Excel, each cell can be changed). Notes, deadlines, own table and mail lists are gone from the page; what was typed stays in the database.

**Live steps:** SQL 4045 first, then the website.

**Roll back:** revert the merge commit of `kr/084`, then `4045_undo.sql` if the database part has to go too (it stops when data was already typed).

## 29 Dec 2026: agent debit note: choose the shipments by HBL number

Built in Kin/Rks Dev (`kr/089`). RKS and Kinetic.

- **089** The agent debit note lists that agent's own shipments with a search; tick one or more. The PDF and the SOA line name each shipment as booking no.-HBL no.-3x20 (the line's booking no. on freight); what is not there yet says pending. Another agent's shipment is refused.

**Live steps:** SQL 4046 and 4047 first, then the website.

**Roll back:** revert the merge commit of `kr/089`, then `4047_undo.sql` and `4046_undo.sql` if the database part has to go too (it stops when data was already typed).

## 29 Dec 2026: more contrast in light mode

Built in Kin/Rks Dev (`kr/088`). RKS and Kinetic.

- **088** Labels, hints, box edges, cards and table lines are darker in light mode; locked boxes show their words at full strength. Company colours and the dark look are as they were.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/088`. No database part.

## 29 Dec 2026: number boxes without arrows, and every Rates box can be clicked

Built in Kin/Rks Dev (`kr/087`). RKS, Kinetic and Fedrex.

- **087** No up and down arrows in number boxes, and the mouse wheel scrolls the page instead of changing the number. On the Rates card (RKS and Kinetic freight) Edit brings all boxes and Save into sight.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/087`. No database part.

## 29 Dec 2026: total profit on the Rates card

Built in Kin/Rks Dev (`kr/086`). RKS and Kinetic freight.

- **086** The Rates card on a booking's Overview also shows Total profit: blue for a profit, red for a loss. Admins only, as the rest of the card.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/086`. No database part.

## 29 Dec 2026: sales invoices yet to be made under Due before arrival

Built in Kin/Rks Dev (`kr/085`). RKS and Kinetic.

- **085** The card stands in the Due before arrival section of Home instead of on its own at the top. Long customer names wrap.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/085`. No database part.

## 29 Dec 2026: agent debit note without a tax invoice

Built in Kin/Rks Dev (`kr/082`). RKS and Kinetic.

- **082** Invoicing, + New, Agent Debit Note (Admins): a debit note to an agent with its own number, set off in that agent's SOA of the month. PDF and Cancel stand on the SOA. Not sent to Zoho.

**Live steps:** SQL 4043 first, then the website.

**Roll back:** revert the merge commit of `kr/082`, then `4043_undo.sql` if the database part has to go too (it stops when data was already typed).

## 29 Dec 2026: Siddharth can approve for Seema and Capt. Khurana

Built in Kin/Rks Dev (`kr/083`). RKS and Kinetic.

- **083** On an invoice waiting for approval Siddharth picks whose approval it is inside the Approve button: Siddharth (default), Seema or Capt. Khurana. The own approval counts only as the own one, the order of the approvers stays, and the record says for whom and by whom. Nobody else has the list.

**Live steps:** SQL 4044 first, then the website.

**Roll back:** revert the merge commit of `kr/083`, then `4044_undo.sql` if the database part has to go too (it stops when data was already typed).

## 29 Dec 2026: amounts in the RKS blue and red

Built in Kin/Rks Dev (`kr/081`). RKS and Kinetic.

- **081** Sell, Rebate and Profit are blue; Buy, Payable to line, Incentive and a loss are red, on every page that shows them.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/081`. No database part.

## 29 Dec 2026: Rates card with totals, edited in place

Built in Kin/Rks Dev (`kr/078`). RKS and Kinetic freight.

- **078** The Rates card on a booking's Overview shows total sell, buy, payable to line, rebate and incentive. Enter rates or Edit turns the same card into the figures per unit; Save brings the totals back. Admins only, as before.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/078`. No database part.

## 29 Dec 2026: no rebate From/To box

Built in Kin/Rks Dev (`kr/079`). RKS and Kinetic freight.

- **079** The box to choose From or To and a party for the rebate is gone from the rates form and New booking. A rebate is received from the booking's agent.

**Live steps:** website only.

**Roll back:** it went live inside `kr/078`; revert that merge, or only the commit of `kr/079`. No database part.

## 28 Dec 2026: more room in the RKS top menu

Built in Kin/Rks Dev (`kr/059`). RKS.

- **059** The tabs of the top menu have the same room between them as at Kinetic, a little less on a middle screen. Below 1400 wide it stays as it was.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/059`. No database part.

## 28 Dec 2026: Tariff and purchase rate pages in the RKS and Kinetic look

Built in Fedrex Dev (`fr/012`). Fedrex.

- **012** One tab, "Tariffs and rates", with a card each for Our tariff, CFS rates, Missing rates and Charge list. A customer list beside one sheet, 20' and 40' side by side, old versions behind History.

**Live steps:** website only.

## 28 Dec 2026: Purchase rates of DRT

Built in Fedrex Dev (`fr/011`). Fedrex.

- **011** DRT has its own purchase rate sheet: handling by kind of job order, rail freight by weight, rail scanning, seal cutting and reworking. Its bills are checked against it. "Ceiling charges" is now "Sling charges".

**Live steps:** SQL 3912, then the website, then DRT's rates.

## 28 Dec 2026: one Lifecycle tab

Built in Kin/Rks Dev (`kr/058`). Kinetic.

- **058** NVOCC bookings: Documents and Lifecycle are one tab, Lifecycle, with each paper on its own step. Old links still open it.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/058`. No database part.

## 28 Dec 2026: Rates stand inside Invoicing

Built in Kin/Rks Dev (`kr/057`). Kinetic.

- **057** NVOCC bookings have no Rates tab any more; costing stands in Invoicing. Staff who may see amounts see the sell lines only; slot cost, buy and margin are for Admins.

**Live steps:** 4025 first, then the website.

**Roll back:** revert the merge commit of `kr/057`, then `4025_undo.sql` if the database part has to go too (it stops when data was already typed).

## 28 Dec 2026: local charges: our tariff, terminal tariff, lines

Built in Kin/Rks Dev (`kr/056`). Kinetic.

- **056** NVOCC > Local charges opens with two cards: Our tariff (by POL, POD and agent) and Terminal tariff (Admins and Accounts only). Freight forwarding has its own Local charges: what the lines charge us.

**Live steps:** 4024 first, then the website. The tariff figures are loaded separately, not from this repository.

**Roll back:** revert the merge commit of `kr/056`, then `4024_undo.sql` if the database part has to go too (it stops when data was already typed).

## 28 Dec 2026: IGM to be filed

Built in Kin/Rks Dev (`kr/055`). Kinetic.

- **055** Home has a card with the NVOCC imports that arrive in 4 days or less, or have arrived, and have no IGM number. Typing the IGM number ticks the lifecycle step and takes the booking off the card.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/055`. No database part.

## 28 Dec 2026: no Company report button on Home

Built in Kin/Rks Dev (`kr/054`). Kinetic.

- **054** The Company report button is gone from Home. The page stands under Control.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/054`. No database part.

## 28 Dec 2026: even spacing in the top menu

Built in Kin/Rks Dev (`kr/053`). Kinetic.

- **053** The gap between the six tabs of the top menu is the same everywhere.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/053`. No database part.

## 28 Dec 2026: Bill to always shows the booking party

Built in Kin/Rks Dev (`kr/052`). RKS and Kinetic.

- **052** A new sales invoice shows the booking party as Bill to also when that name is not in the parties list; a small form under the box adds it. It can be changed.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/052`. No database part.

## 28 Dec 2026: Customer check shows the right KYC word

Built in Kin/Rks Dev (`kr/051`). RKS and Kinetic.

- **051** On New booking the Customer check panel reads KYC by the same rule as the KYC block; it could say Complete for a blocked customer.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/051`. No database part.

## 28 Dec 2026: containers on the invoice PDF

Built in Kin/Rks Dev (`kr/050`). Kinetic.

- **050** The invoice PDF of an NVOCC booking prints the containers with their type (13 × 20HD); the line was blank on the newest bookings.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/050`. No database part.

## 28 Dec 2026: Clear booking for reuse

Built in Kin/Rks Dev (`kr/049`). RKS.

- **049** A new choice in the booking's More menu: it empties a booking that is not going ahead, keeps the number free for a later shipment, and keeps the old details under Previous use.

**Live steps:** 4023 first, then the website.

**Roll back:** revert the merge commit of `kr/049`, then `4023_undo.sql` if the database part has to go too (it stops when data was already typed).

## 28 Dec 2026: Fedrex storage by kind of job order

Built in Fedrex Dev (`fr/010`). Fedrex only.

- **010** A storage table can be made for every DPD, Non-DPD or En-Block job order. It is used when the customer's own tariff has no storage rate.
- Storage multiples for ODC, FR and OT, and for Reefer, HAZ and Tank now count on the invoice, and can be changed on the tariff form.

**Live steps:** SQL 3911 first, then the website.

**Roll back:** revert the merge commit of `fr/010`, then `3911_undo.sql`.

## 28 Dec 2026: New Kinetic menu

Built in Kin/Rks Dev (`kr/041`). Kinetic.

- **041** Three menus in the top bar: NVOCC (bookings, Documents, BL approvals, Local charges, Enquiries), Freight forwarding (Bookings, MNR, Delivery orders) and MNR (Repairs, Tracking, Seals, Free days, Fleet).

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/041`. No database part.

## 28 Dec 2026: An Admin allows 10 days past the KYC block

Built in Kin/Rks Dev (`kr/048`). RKS and Kinetic.

- **048** An Admin lets a customer without full KYC through for 10 days (it was 30) with a short reason; Fedrex keeps 30.

**Live steps:** 4022 first, then the website.

**Roll back:** revert the merge commit of `kr/048`, then `4022_undo.sql` if the database part has to go too (it stops when data was already typed).

## 28 Dec 2026: Terminal is taken out

Built in Kin/Rks Dev (`kr/047`). RKS and Kinetic.

- **047** No Terminal box on bookings and voyages any more, and Reuse booking works again (it refused fields of its own form).

**Live steps:** 4021 first, then the website.

**Roll back:** revert the merge commit of `kr/047`, then `4021_undo.sql` if the database part has to go too (it stops when data was already typed).

## 28 Dec 2026: Bill to is filled in

Built in Kin/Rks Dev (`kr/046`). RKS and Kinetic.

- **046** A new sales invoice on a booking starts with the booking party as Bill to; it can be changed.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/046`. No database part.

## 28 Dec 2026: see the PDF before sending for approval

Built in Kin/Rks Dev (`kr/045`). RKS and Kinetic.

- **045** A proforma can be opened as a PDF before it is approved, marked NOT APPROVED on every page. The clean PDF still comes after approval.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/045`. No database part.

## 28 Dec 2026: no pop-up before sending for approval

Built in Kin/Rks Dev (`kr/044`). RKS and Kinetic.

- **044** "Check before you send" and its written reason are gone. The approvers still see what differs from the booking.

**Live steps:** SQL 4020, then the website.

**Roll back:** revert the merge commit of `kr/044`, then `4020_undo.sql` if the database part has to go too (it stops when data was already typed).

## 28 Dec 2026: Kinetic invoice items

Built in Kin/Rks Dev (`kr/043`). Kinetic.

- **043** The Invoice items list is filled from Kinetic's Zoho export: 337 items on, 31 duplicates and 105 office items off.

**Live steps:** SQL 4019 only.

**Roll back:** revert the merge commit of `kr/043`, then `4019_undo.sql` if the database part has to go too (it stops when data was already typed).

## 28 Dec 2026: rate total box removed

Built in Kin/Rks Dev (`kr/042`). Kinetic.

- **042** The box "Rate total (USD eq.)" is gone from the Invoicing tab of an NVOCC booking.

**Live steps:** Website only.

**Roll back:** revert the merge commit of `kr/042`. No database part.

## 28 Dec 2026: HBL or MBL not received

Built in Kin/Rks Dev (`kr/040`). RKS and Kinetic.

- **040** Home has a card, and Bookings has a list under View, of the sea bookings that sail in 3 days or less or have sailed and whose HBL or MBL has not been received. Freight bookings only.

**Live steps:** Website only.

**Roll back:** revert the merge commit of `kr/040`. No database part.

## 28 Dec 2026: the logo sits above the ship on the opening screen

Built in Kin/Rks Dev (`kr/039`). RKS, Kinetic and Fedrex.

- **039** The logo pane no longer covers the ship (or the Fedrex truck) on the opening screen, on any window size. Three dots run while it opens.

**Live steps:** Website only.

**Roll back:** revert the merge commit of `kr/039`. No database part.

## 28 Dec 2026: Chitra and Dhananjay can remove a container

Built in Kin/Rks Dev (`kr/038`). RKS and Kinetic.

- **038** Chitra and Dhananjay can remove a container from a freight booking with a reason, and put it back, as Admins do. It is a new tick; others cannot.

**Live steps:** SQL 4018 first, then the website.

**Roll back:** revert the merge commit of `kr/038`, then `4018_undo.sql` if the database part has to go too (it stops when data was already typed).

## 28 Dec 2026: job orders only for Nhava Sheva

Built in Kin/Rks Dev (`kr/037`). RKS and Kinetic.

- **037** A job order is asked for only where the FPOD is Nhava Sheva (the POD when no FPOD is filled). Hazira, Mundra and ICD bookings do not have the step.

**Live steps:** SQL 4017 first, then the website.

**Roll back:** revert the merge commit of `kr/037`, then `4017_undo.sql` if the database part has to go too (it stops when data was already typed).

## 28 Dec 2026: the DO goes once the main freight and local invoices are paid

Built in Kin/Rks Dev (`kr/036`). RKS and Kinetic.

- **036** An unpaid additional local invoice no longer holds the DO. It stays owed and Delivery orders names it. A second local invoice on a booking starts as Additional local.

**Live steps:** SQL 4016 first, then the website.

**Roll back:** revert the merge commit of `kr/036`, then `4016_undo.sql` if the database part has to go too (it stops when data was already typed).

## 28 Dec 2026: Empty offloading status shows every booking

Built in Kin/Rks Dev (`kr/035`). RKS and Kinetic.

- **035** The list no longer leaves out bookings whose DO is not released. A new column, DO status, says Released or Not released; also in the Excel.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/035`. No database part.

## 28 Dec 2026: a morning summary for each person, no warning triangle

Built in Kin/Rks Dev (`kr/034`). RKS and Kinetic.

- **034** The red triangle is gone from the top bar. What it listed is in the morning summary, and each person gets their own: containers and sailing and arriving for Dhananjay, documents for Chitra, accounts for Sudarshan, everything for Siddharth and Ameya.

**Live steps:** SQL 4015 first, then the website.

**Roll back:** revert the merge commit of `kr/034`, then `4015_undo.sql` if the database part has to go too (it stops when data was already typed).

## 28 Dec 2026: Everything is part of the Company report

Built in Kin/Rks Dev (`kr/033`). RKS and Kinetic.

- **033** The separate "Everything" page is out of the menu; its links stand at the end of the Company report's Overview. The old address opens the Company report.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/033`. No database part.

## 28 Dec 2026: TDS declaration on our format, and a scanner

Built in Kin/Rks Dev (`kr/032`). RKS and Kinetic.

- **032** The TDS declaration has our own format: a Word file with the invoice already on it, for staff and in the customer portal. An upload is read first and taken only on that format, filled in, on the customer's letterhead, signed and stamped, or when it is Form 16A. Anything else is refused with the reason. An Admin can let one file through with a reason, which is kept.

**Live steps:** the website first, then SQL 4014 straight after.

**Roll back:** revert the merge commit of `kr/032`, then `4014_undo.sql` if the database part has to go too (it stops when data was already typed).

## 28 Dec 2026: Fedrex staff terms and data requests

Built in Fedrex Dev (`fr/008`). Fedrex only; Kinetic and RKS unchanged.

- **008** Staff and Admins tick the terms at their next sign-in, each tick is kept; Settings has the list of who accepted and the requests to see, correct or delete personal data, with a reminder; papers are taken off with the shared delete button; privacy page (draft) with cookies and requests.

**Live steps:** SQL 3910, then the website.

**Roll back:** revert the merge commit of `fr/008`. `3910_undo.sql` only while nobody has accepted.

## 28 Dec 2026: Kinetic freight the same as RKS

Built in Kin/Rks Dev (`kr/031`). Kinetic freight only; NVOCC, RKS and Fedrex unchanged.

- **031** MNR in the Freight menu with dates, last days and repairs; the RKS lifecycle steps; finished bookings close by themselves; Tax Invoice asks only for the payment, the advice and the UTR; an Admin can delete an invoice; BLs are checked by themselves; MNR, roll-over and transit time reports; What lines charge us; the same freight access for staff. The KYC block stays off.

**Live steps:** SQL 4013, server function bl-auto-check, then the website.

**Roll back:** revert the merge commit of `kr/031`, redeploy bl-auto-check from the commit before, then `4013_undo.sql`.

## 28 Dec 2026: seals per depot

Built in Kin/Rks Dev (`kr/030`). Kinetic only.

- **030** Free days & M&R, Seals: how many seals of ours each depot has. M&R types the number once and adds what is sent; every container released takes one off. No seals: no CRO on that depot. At 10 or fewer Admins and M&R are told at every release and every morning.

**Live steps:** SQL 4012 first, then the website.

**Roll back:** revert the merge commit of `kr/030`, then `4012_undo.sql` if the database part has to go too (it stops when data was already typed).

## 28 Dec 2026: local charges per agent

Built in Kin/Rks Dev (`kr/029`). Kinetic only.

- **029** Local charges per agent, export and import, per container type. On an invoice: the customer's own rate, else the booking's agent's, else the standard.

**Live steps:** SQL 4011 first, then the website.

**Roll back:** revert the merge commit of `kr/029`, then `4011_undo.sql` if the database part has to go too (it stops when data was already typed).

## 28 Dec 2026: staff terms

Built in Kin/Rks Dev (`kr/028`). RKS and Kinetic.

- **028** Everyone ticks the staff terms at the next sign-in, and again after a change. Each tick is kept. Settings, Staff terms (Admin): who has and who has not.

**Live steps:** SQL 4010 first, then the website.

**Roll back:** revert the merge commit of `kr/028`, then `4010_undo.sql` if the database part has to go too (it stops when data was already typed).

## 28 Dec 2026: the website is checked after every release

Built in Kin/Rks Dev (`kr/027`). All companies.

- **027** After every push to main the live website is checked. With the Vercel settings in GitHub (`docs/GOING_BACK.md`) it goes back by itself to the last good release; without them it only looks.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/027`. No database part.

## 28 Dec 2026: System health

Built in Kin/Rks Dev (`kr/026`). RKS and Kinetic.

- **026** Settings, System health (Admin): every timed job and server function, what fails and the failures of the last 24 hours. Mail about trouble goes once the mail settings are in (`docs/DOWN_ALERT.md`).

**Live steps:** SQL 4009 first, then the website, then the server functions.

**Roll back:** revert the merge commit of `kr/026`, then `4009_undo.sql` if the database part has to go too (it stops when data was already typed).

## 28 Dec 2026: time limits

Built in Kin/Rks Dev (`kr/025`). All companies.

- **025** A list that does not come says "This is taking too long" with Retry; a save says to look before trying again. Calls to Zoho and the mail service have limits too.

**Live steps:** the website, then the server functions that are in use.

**Roll back:** revert the merge commit of `kr/025`. No database part.

## 28 Dec 2026: privacy page, still a draft

Built in Kin/Rks Dev (`kr/024`). RKS and Kinetic.

- **024** Cookies, the robot check and how to ask about data are added to the privacy pages. They stay marked Draft until the date, addresses, years kept and contact are filled in.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/024`. No database part.

## 28 Dec 2026: ask to correct or delete my data

Built in Kin/Rks Dev (`kr/023`). RKS and Kinetic.

- **023** Customers and agents can ask on their portal profile to correct or delete their data. Admins see it in Portal logins with 30 days to answer. Nothing is deleted by itself.

**Live steps:** SQL 4008 first, then the website.

**Roll back:** revert the merge commit of `kr/023`, then `4008_undo.sql` if the database part has to go too (it stops when data was already typed).

## 28 Dec 2026: Zoho pushes one at a time, and wait when Zoho is down

Built in Kin/Rks Dev (`kr/022`). RKS and Kinetic.

- **022** A double click never makes two invoices in Zoho. When Zoho does not answer, pushes wait and go by themselves later.

**Live steps:** SQL 4007 first, then the website, then the server function `zoho-invoice`.

**Roll back:** revert the merge commit of `kr/022`, then `4007_undo.sql` if the database part has to go too (it stops when data was already typed).

## 28 Dec 2026: sign-in limit

Built in Kin/Rks Dev (`kr/021`). All companies.

- **021** Ready: a password sign-in works only through our login page, where five wrong tries lock it, and a robot check. Both are off until they are switched on by hand (`docs/LOGIN_PROTECTION.md`).

**Live steps:** SQL 4006 first, then the website.

**Roll back:** switch the hook off first if it is on, revert the merge commit of `kr/021`, then `4006_undo.sql`.

## 28 Dec 2026: delete asks first

Built in Kin/Rks Dev (`kr/020`). RKS and Kinetic.

- **020** Every button that deletes saved data asks first and says when nothing was deleted. Weak text colours are fixed, light and dark.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/020`. No database part.

## 28 Dec 2026: a refused save says so

Built in Kin/Rks Dev (`kr/019`). RKS and Kinetic.

- **019** A background save that is refused goes back on screen and names the field and the reason. A colleague's change to the same field is not written over.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/019`. No database part.

## 28 Dec 2026: loading rows instead of an empty page

Built in Kin/Rks Dev (`kr/018`). RKS and Kinetic.

- **018** Pages show loading rows while access is read, and "Could not load your access, Retry" instead of a false "no access".

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/018`. No database part.

## 28 Dec 2026: faster after a save

Built in Kin/Rks Dev (`kr/017`). RKS and Kinetic.

- **017** After a save on a booking only that booking is read again, not the whole list.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/017`. No database part.

## 28 Dec 2026: lighter logos

Built in Kin/Rks Dev (`kr/016`). Kinetic.

- **016** The logos on screen load faster; the picture is the same. PDFs and Excel keep theirs.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/016`. No database part.

## 28 Dec 2026: licences of what we use

Built in Kin/Rks Dev (`kr/015`). All companies.

- **015** Every package's licence is checked before a release, and the licence texts are on the website as `/third-party-licenses.txt`.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/015`. No database part.

## 28 Dec 2026: lists read past 1,000 rows

Built in Kin/Rks Dev (`kr/014`). RKS and Kinetic.

- **014** The shared bookings list, the customer list, the Safety export and Kinetic's agent names are read page by page, so nothing past the first 1,000 rows is missing.

**Live steps:** website only.

**Roll back:** revert the merge commit of `kr/014`. No database part.

## 28 Dec 2026: suspend a staff login at Fedrex

Built in Fedrex Dev (`fr/007`). Fedrex only.

- **007** On Users and roles an Admin suspends a staff login, or opens it again, with a reason. Who, when and why are kept.

**Live steps:** SQL 3909 first, then the website.

**Roll back:** the website of before (`f80e76b0`), then `3909_undo.sql` (logins and the record stay).

## 28 Dec 2026: wrong dates, keyboard and readable colours at Fedrex

Built in Fedrex Dev (`fr/006`). Fedrex only.

- **006** A mistyped date says so and stops the save. Windows, tabs and table rows work by keyboard. A blocked page says "You don't have access to this". Small words on the red band are readable. A privacy page for Fedrex, marked "Draft".

**Live steps:** website only.

**Roll back:** the website of before (`98ded681`).

## 28 Dec 2026: the payment advice of an advance is uploaded once

Built in Kin/Rks Dev (`kr/013`). RKS and Kinetic.

- **013** A customer's advance is recorded with its payment advice, and that advice goes along to every invoice the advance is used on. Before, using an advance on an invoice was always refused. A payment kept as credit when its invoice is deleted keeps its advice or bank line. No payment without an advice or a bank line, as before.

**Live steps:** SQL 4005 first, then the website.

**Roll back:** the website of before (`03d6305a`), then `4005_undo.sql` (the new columns and the uploaded advices stay).

## 28 Dec 2026: what a customer owes and the credit they have

Built in Kin/Rks Dev (`kr/012`). RKS and Kinetic.

- **012** On top of a customer's ledger: what they owe us, the credit free to use (advances not used yet, money paid extra), and the net. Drafts and proformas are not counted. For a party linked to Zoho, Zoho's own figures.

**Live steps:** website only.

**Roll back:** the website of before (`5db09eee`). No database part.

## 27 Dec 2026: Fedrex, customer ledger

Built in Fedrex Dev (`fr/005`). Fedrex Terminals only.

- **005** The customer master has a Ledger: what the customer owes, the credit free to use, the net, and every invoice, note, payment, advance and refund with a running balance. Excel, PDF and a statement of account.

**Live steps:** website only.

**Roll back:** revert the merge commit.

## 27 Dec 2026: Fedrex, customer advances and deposits

Built in Fedrex Dev (`fr/004`). Fedrex Terminals only.

- **004** Money a customer pays before there is an invoice is recorded as an advance or deposit, from its bank line or with a payment advice, with its own number and receipt. It pays that customer's invoices from the Paid panel, and what is not used can be given back with a voucher.

**Live steps:** SQL 3908, then the website.

**Roll back:** the website of before (Kin/Rks 011), then `3908_undo.sql`, which stops while an advance is recorded.

## 27 Dec 2026: what the lines charge RKS, per POL and POD

Built in Kin/Rks Dev (`kr/011`). RKS only.

- **011** Local charges in RKS opens on what each shipping line charges per POL and POD, read from the line invoices uploaded on the bookings. The totals add only what came on every booking; on-carriage, toll, storage and the like stand apart. Routes without a line invoice are listed. The rates to customers are under "What we charge".

**Live steps:** SQL 4004, then the website.

**Roll back:** the website of before (Kin/Rks 010), then `4004_undo.sql`. Nothing is saved by it.

## 27 Dec 2026: a search that says what is going on

Built in Kin/Rks Dev (`kr/010`). RKS and Kinetic.

- **010** The search finds a booking by any words in any order, small typing mistakes too. When no booking has all the words, the closest ones are shown and it says so. The first match opens with its stage and what is left to do. Each company finds only its own bookings.

**Live steps:** SQL 4003, then the website.

**Roll back:** the website of before (Kin/Rks 009), then `4003_undo.sql`. Nothing is saved by it.

## 27 Dec 2026: 40' reefer charges on the Local charges page

Built in Kin/Rks Dev (`kr/009`). Kinetic only.

- **009** The 40' reefer export charges (Nhava Sheva) are also on Local charges. They are the same rates as in Invoicing: a change in one place shows in the other, and it still asks "Are you sure?".

**Live steps:** website only.

**Roll back:** the website of before (`50e61184`). No database part.

## 27 Dec 2026: Fedrex, the answers of Sandesh sir

Built in Fedrex Dev (`fr/003`). Fedrex only.

- **Tariffs**: storage by day slabs, 20 and 40 ft apart, "Edit rates" and "New version". Standard rates for examination, scanning and weighment when the tariff has none. No charge is mandatory.
- **Proforma**: storage up to the expected delivery date, approved before it goes to the customer. A later delivery gets a second invoice for the extra days, and CFS OUT waits for it.
- **CFS IN** with port out date, trailer number and condition. Notices at 30, 60 and 90 days to the importer and the line.
- **DSR** with the line and a sheet per line. Job steps in the office's order. Own number series per CFS.

**Live steps:** SQL 3907, the standard rates, website.

## 27 Dec 2026: Fedrex, MSWC purchase rates and the NOC to DRT

Built in Fedrex Dev (`fr/002`). Fedrex only.

- **CFS purchase rates** in Masters: what MSWC charges Fedrex, with versions. Every MSWC purchase invoice is checked against them, and can be filled from them.
- **NOC to DRT** is the letter to CONCOR the office uses, with NOC validity and gate pass date.

**Live steps:** SQL 3906, the MSWC rates, website.

## 27 Dec 2026: why a file cannot be removed

Built in Kin/Rks Dev (`kr/008`). RKS, and Kinetic freight.

- **008** Documents tab: when a file cannot be removed or moved, the reason stands in red beside the file. On a closed booking it is said at once. The rule is unchanged: only an Admin changes a closed booking.

**Live steps:** website only.

**Roll back:** the website of before (`08790ac6`). No database part.

## 27 Dec 2026: Doc Drop as a small button

Built in Kin/Rks Dev (`kr/007`). RKS and Kinetic.

- **007** Doc Drop on Home is a small button beside New booking, in place of the wide card. Click it or drop files on it and the panel opens in the page; "-" makes it small again and keeps the list. A red number shows how many files wait for an answer. How files are read and filed is unchanged.
- **006** went before it: the server's copy of the BL rules made the same as the website's. No change in behaviour.

**Live steps:** website only.

**Roll back:** the website of before (`1b51ecce`). No database part.

## 27 Dec 2026: Ctrl+K actions, filters that stay, My Views, Doc Drop, reefer locals

Built in Kin/Rks Dev, five branches merged one by one (`kr/001` to `kr/005`, notes in `docs/release`). RKS and Kinetic; the reefer locals are Kinetic only.

- **001** Ctrl+K opens any page and starts a booking, an invoice or a DSR.
- **002** Filters, tab and search stay on a list after opening a record and going Back.
- **003** My Views: a person's own saved filters with counts. Seen by its maker only.
- **004** Doc Drop on Home: a dropped file is read, matched to its booking and filed, or asks when it is not sure. It makes no invoice. Undo for 2 minutes.
- **005** Local charges of a 40' reefer export from Nhava Sheva in Invoicing: standard, or changed for one booking, always with "Are you sure?". They fill no invoice.

**Live steps:** website 001 and 002; SQL 4000, website 003; SQL 4001, website 004; SQL 4002, website 005.

**Roll back:** newest first: the website of before that item, then its undo file (`4002_undo.sql`, `4001_undo.sql`, `4000_undo.sql`). The rows are kept in tables ending `_kept_4002`, `_kept_4001` and `_kept_4000`. 001 and 002 have no database part.

## 27 Dec 2026: agent portal of Kinetic

Built by the agent portal session, finished in Kin/Rks Dev (`claude/merged-agent-portal`, commit `5e1af798`).

- Overseas agents see their own bookings, containers, papers and SOA, and nothing of our buy or of other agents.
- They report gate moves, send booking requests and freight collected, and get the TDR. Staff accept or refuse; an accepted gate move moves the container in Fleet.
- The bank record on an agent's papers is for Admins only.

**Live steps:** SQL 3840 to 3844; functions portal-login-create and portal-download; website; 3850, the switch.

**Roll back:** close the agent logins on the agent's page, then `3850_undo.sql`. Everything: 3850, 3844 down to 3840 (`_undo.sql`) with the website of before, then both functions from `57070699`.

## 27 Dec 2026: customer portals of RKS and Kinetic

Built by the portal sessions (`claude/rks-portal-new-ui` and Kinetic's), finished in Kin/Rks Dev (`claude/merged-portals`, commit `57070699`).

- RKS and Kinetic customers get the new portal: bookings, SI, papers, House BL draft to approve or correct, invoices, requests and messages.
- A House BL goes out only after the customer approved the draft on the portal or staff ticked "Customer confirmed on mail".
- Staff add and close customer logins on the customer's page. A new login gets a temporary password.
- The account statement of RKS stays hidden.

**Live steps:** SQL 3800 to 3804, 3810 to 3812 and 3820 to 3824; function portal-login-create; website; 3830, the switch for Kinetic.

**Roll back:** Kinetic alone: `3830_undo.sql`, and keep the website. Everything: 3830_undo, the website of before, then the undo files 3824 down to 3800, then portal-login-create from `c6d2fb81`.

## 27 Dec 2026: the big build for RKS and Kinetic

Built by ERP Functionalities (`claude/compassionate-darwin-roc6f3`), finished in Kin/Rks Dev (`claude/merged-release`, commit `94ac91c2`). Fedrex changes only where the note says so.

**Kinetic**
- BL maker with an Admin's approval, on a screen of its own like Invoice approvals. The approved House BL carries our signature by itself and is given out once it is issued.
- The customer's SI beside the BL, with the differences listed.
- Release rules for BL and DO, stages and free days of every container, port invoices, agent agreements, the monthly SOA.
- One figure of what customers owe, one list of what is still to invoice, profit per booking for Admins, credit and debit notes, payment checks.
- A gate-in or pick-up date typed on a booking moves the container in Fleet, and correcting or erasing it moves it back.
- New Home, My work, booking lists, enquiries, Delivery orders, Documents, Customer summary, MD view, weekly check, morning summary.

**RKS and Kinetic**
- Office expenses, MIS in the Company report, local charges with rate warnings, cash limit, customs hold, salaries by month.
- Lines are taken off with a reason and can be put back. Vendor bills and payments keep a full history.
- Dates can be typed without slashes. Lists and pop-ups work by keyboard.
- RKS: the account statement is hidden from customers until decided.

**Fixed before release**
- A person who works in two companies could not upload a file in the company that is not their first one.
- "No number yet" in place of an empty number on the RKS portal.

**Security**
- Several doors that stood open to a signed-in person or an outside login are closed (3735, 3752, 3760, 3761).
- A BL is signed with the signature of its own company only.

**Live steps:** functions sign-document and bl-auto-check; SQL 3500 to 3764 in the order of `docs/release/2026-12-27-sql-order.txt` (lines 0 to 137); function portal-download; website; the eight switch files last.

**Roll back:** website first, back to commit `c6d2fb81`. Then the undo files, newest first: 3764 down to 3500 (3637, 3659, 3693, 3699, 3710, 3721, 3749 and 3758 before the others). Then the three functions from `c6d2fb81`, keeping their JWT settings (bl-auto-check off, the others on). See `docs/release/claude-compassionate-darwin-roc6f3.md`, Undo.

## 26 Dec 2026: health check fixes

Built by Code health and Security (`claude/security-health-checkup`, commit `2b1d73a0`). For RKS, Kinetic and Fedrex.

**Fixed**
- Settings: Year close and Monthly export open their own page again; Emails too.
- The "Saved" tick on a button can no longer break the tab.
- A save that fails now says so.
- Salary: changing the month while a line is saving no longer shows the old month's lines.
- Kinetic rates: adding and removing a line. Monthly export: rows of the last day of the month.
- Master Data, Vendors, CFS: Add works. Purchase PDFs open in the simple view.
- Fedrex: tariffs (new, New version, copy) and the Masters lists.
- Booking history and the audit export show the names of colleagues from another company.

**Security**
- Signing PIN: every try is counted before the PIN is checked, so the lock after 5 tries cannot be passed.
- SOA approval: the second Admin is counted by the Admins of that company.
- A signed BL's record keeps a fingerprint of the file before and after signing.
- Invite links lead only to our own site. New response headers. Updated packages.

**Live steps:** SQL 3450 and 3451; functions sign-document (v8), invite-member (v7), report-mail (v3), push-send (v7); website.

**Not deployed:** `bl-auto-check`. Its only change is a safer comparison of its key; it goes out with the next release of that function.

**Roll back:** website first, back to deployment `dpl_3qCfQnMNMfEsoRAnpVcStMvjLFsX` (commit `6ac4c3c4`) in Vercel, and revert the merge on `main`. Then deploy the four functions from
`6ac4c3c4`, keeping their JWT settings (push-send off, the others on). Only after sign-document is back: `3451_undo.sql`, then `3450_undo.sql`.
