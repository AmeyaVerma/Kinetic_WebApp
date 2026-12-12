# Duet 1977 notes: booking and lifecycle clean-up (screen side)

Siddharth's manual-test items, numbers are his. Branch claude/project-thread-ljlrkg. SQL range 0900-0909 (files only, never run here).
Questions are written here with the choice made, so nobody has to wait.

## Block C: booking form

### 44 POL = POD and POL vs Origin
- New booking already refused POD = POL (message under POD, Next and Confirm stay off) and sets the origin to the POL, so it always matches.
- Booking page (Edit, Shipment tab): the POD box now says "POD cannot be the same as POL." while editing, and Save refuses it.
- Choice: "POL must match Origin" is read as the port of receipt (origin) and the POL must be the same port. An Admin who changes the
  POL moves the origin with it when the two were the same. Picking an origin that is not the POL shows a message under both boxes and
  Save refuses it. Old bookings whose origin already differs (inland receipt) are left alone until someone changes the origin.
- Question: a non-Admin's POL change waits for Admin approval and the approval function cannot change the origin (it is not in its
  allowed list). So after approval the origin can differ from the new POL. Left as is; DEV may add origin to the approval's columns.

### 57 + 135 Discard draft, number only on final save, Settings preview
- New booking has a Discard draft button (asks once, deletes the draft row, closes). Drafts already had no number; the form now says
  the number is given only on Confirm. The booking page opens on Confirm with the database's number.
- Settings > Booking numbers reads the live counter (document_sequences, series ff_shipment, this financial year) and shows the next
  number. No SQL needed: staff and Admins can already read their company's counters. If the read fails it says so and shows the format.

### 153 Trim spaces on save
- Booking page Edit / Save trims every text value it saves (only spaces = empty). New booking trims every name, number and note on Confirm.
  The hazardous and customs boxes trim too; the remark cells already did. Old rows are DEV's clean-up.

### 41 / 73 / 80 Container size and type required
- New booking, Sea FCL: Next and Confirm stay off until there is at least one container and every container has a size and type;
  a line above the list says so. Quick add already refused an Add without a type; the booking page's container editor already
  required a type. LCL and Air need no containers.
- Choice: the older reuse form (Reuse booking) is left as it is; DEV 26 owns the clean Reuse.
