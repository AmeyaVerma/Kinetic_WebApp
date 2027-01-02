# kr/179 ODeX HBL Excel: every detail the HBL prints

## What changed
RKS and Kinetic, import freight. The consignee's IEC, GST, PAN and mail and the notify party's PAN are taken from the HBL also where they stand outside the party's box: carried on with "*" beside the vessel, on the lines under the box, or in the other box when it is the same firm. A form without headings, and a box the reader mixed up, are read from the page again. The ICD, the port of loading and the HS code ("HTS:") are found in more places. An address too long for ODeX's three lines gives up the territory, PIN and town first, each of which has its own box.
ODeX's template is unchanged.

## Database
None.

## Rules
Nothing is guessed: what the HBL does not print stays empty and is named in the window. The delivery agent's numbers are never taken. When the HBL is made to order or to a bank, the consignee's IEC, GST, PAN and email are the importer's, from the notify party, and a note says so (siddharth, 2 Jan). An MBL date missing on the booking is taken from the uploaded MBL.

## Order
After kr/177. Website only.

## Tested
`tests/odex/hbl-sheet.test.mjs` (made-up firms), and a read-only run over the 24 import HBLs read so far.

## Undo
Revert the merge.
