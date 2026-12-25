/**
 * N2: the Help section. This is the shell only: the list of tutorials and the layout of a tutorial page.
 * The words and pictures for each step come later; a step with no text yet shows "Being written".
 * To add content, fill in `body` (plain text, one paragraph per line) and, when ready, `image` (a path under /public/help).
 */
export interface HelpStep { title: string; body?: string; image?: string }
export interface HelpTopic {
  slug: string; title: string; summary: string; group: string; steps: HelpStep[]
  /** Shown only at these companies (by company kind). Left out means every company. */
  only?: string[]
}

export const HELP_GROUPS = ['Getting started', 'Bookings', 'NVOCC (Kinetic)', 'Invoicing and money', 'Your account'] as const

export const HELP_TOPICS: HelpTopic[] = [
  // Bug list 13 Dec #7: every tutorial said "being written". First text for each step (no pictures yet); Siddharth to check the wording.
  { slug: 'find-your-way', group: 'Getting started', title: 'Find your way around', summary: 'The side menu, the search box, warnings and notifications.',
    steps: [
      { title: 'The side menu', body: 'The menu on the left lists the parts of the app you can use: Home, Bookings, Tracker, Customers, Invoicing and the rest.\nYou only see the parts an Admin has given you. On a phone, open the menu with the button at the top left.' },
      { title: 'Search for anything', body: 'Type a booking number, container number, BL number or a customer name in the search box at the top.\nPick a result to open it.' },
      { title: 'Warnings and to-do', body: 'The triangle at the top right lists what needs fixing, grouped by type, with the most urgent first.\nA warning goes away only when the problem is fixed. To-do items can be put off to tomorrow or marked done. Fix opens the exact place to change.' },
      { title: 'Notifications', body: 'The bell at the top right shows approvals waiting for you, reminders and notifications.\nOpen one to go to the booking or record it is about.' },
    ] },
  { slug: 'my-page', group: 'Getting started', title: 'Use My page', summary: 'Your tasks, saved views, notes and mail lists in one place.',
    steps: [
      { title: 'My tasks by deadline', body: 'Open My page from the menu under your name.\nWork given to you is listed by due date, with late work first. Mark a task done when it is finished.' },
      { title: 'Saved views', body: 'When you save a filter on a list, it shows here so you can open it again with one click.' },
      { title: 'Notes, links and your own table', body: 'Keep your own notes and links here. You and an Admin can see them.' },
    ] },
  { slug: 'new-booking', group: 'Bookings', title: 'Make a new booking', summary: 'From the customer and route to the first documents.',
    steps: [
      { title: 'Start a booking', body: 'Open Bookings and press New booking. Choose Import or Export and the mode (sea, air or road).' },
      { title: 'Customer, route and containers', body: 'Pick the customer from the list, then the port of loading and the port of discharge, and the number and type of containers.\nIf the customer has no GSTIN or IEC yet, the booking tells you before it is confirmed.' },
      { title: 'Save and check the booking number', body: 'Confirm the booking. The booking number is given by the system once it is saved and is shown at the top of the booking.\nThe lifecycle starts with the first step ticked.' },
    ] },
  { slug: 'booking-documents', group: 'Bookings', title: 'Add documents to a booking', summary: 'Upload, approve and share the paperwork of a booking.',
    steps: [
      { title: 'Open the Documents tab', body: 'Open the booking and choose the Documents tab. It lists the documents this kind of booking needs, as Missing, Uploaded or Approved.' },
      { title: 'Upload a file', body: 'Press Upload next to the document and choose the file: PDF, JPG, PNG, Word or Excel, up to 15 MB.' },
      { title: 'Approve and share', body: 'Documentation or an Admin marks a document Approved, and can tick that the customer may see it on the portal.' },
    ] },
  // 18 Dec tidy-up: Kinetic has no Tracker page (/tracker opens the Bookings list), so this topic is hidden at Kinetic.
  // RKS keeps it unchanged (RKS is reference only)
  { slug: 'tracker', group: 'Bookings', only: ['rks', 'fedrex'], title: 'Follow shipments on the Tracker', summary: 'See what is moving, what is late and what needs a step.',
    steps: [
      { title: 'Views and filters', body: 'Open Tracker. The tabs split bookings by where they are; the filters narrow by customer, port, line and more.' },
      { title: 'Mark a step done', body: 'Open a booking from the Tracker and tick the next lifecycle step. The date is saved with your name.' },
      { title: 'Save a filter', body: 'Set the filters you use often and save them with a name, to open them again from the list of saved filters.' },
    ] },
  // 18 Dec tidy-up: Kinetic NVOCC topics (Kinetic only)
  { slug: 'nvocc-bookings', group: 'NVOCC (Kinetic)', only: ['kinetic'], title: 'NVOCC bookings', summary: 'Make a booking on Kinetic boxes and follow it to the end.',
    steps: [
      { title: 'Make the booking', body: 'Open NVOCC bookings and press New booking. Pick the customer, Export or Import, the ports, and the number and type of boxes.\nThe booking number (KLNVO) is given when it is saved.' },
      { title: 'Release the boxes', body: 'On an export, give the CRO from the Container info tab. Pick the boxes from the fleet, so each box is tied to the booking.' },
      { title: 'Follow the lifecycle', body: 'The Lifecycle tab lists each step with its planned date. Tick a step when it is done; the date is saved with your name.\nA late step shows in red and in the warnings.' },
      { title: 'Close the booking', body: 'When the papers are complete and every box is back, the booking can be closed. A closed booking moves out of the open lists.' },
    ] },
  { slug: 'fleet-moves', group: 'NVOCC (Kinetic)', only: ['kinetic'], title: 'Fleet and box moves', summary: 'Where each Kinetic box is and how its moves are recorded.',
    steps: [
      { title: 'See the fleet', body: 'Open Fleet. Every Kinetic box is listed with its type, where it is now and what it is doing: available, out with a customer, on board, in M&R and so on.' },
      { title: 'Record a move', body: 'A box moves when a date is set on a booking: gate out, loaded, discharged, empty returned. Set the dates on the booking\'s Lifecycle or on MNR tracking, for one box or many at once.\nMoves with no booking (a box sent to a depot, for example) are recorded on the box\'s own page in Fleet.' },
      { title: 'Open one box', body: 'Click a box number to see its history: every booking it went on and every move, with the date and who recorded it.' },
    ] },
  { slug: 'free-days', group: 'NVOCC (Kinetic)', only: ['kinetic'], title: 'Free days and detention', summary: 'How free days run out and detention is charged.',
    steps: [
      { title: 'Where to look', body: 'Open Free days & M&R and choose the Free days & D&D tab. Each box shows its free days left or the days it is over.' },
      { title: 'How the days are counted', body: 'Days come from the box moves recorded on the booking, never typed. With 14 free days, the first detention slab starts on day 15.' },
      { title: 'Charge or waive', body: 'Detention is billed from the booking. A waiver needs an Admin yes in Approvals.' },
    ] },
  { slug: 'mnr-repairs', group: 'NVOCC (Kinetic)', only: ['kinetic'], title: 'MNR tracking and M&R repairs', summary: 'MNR follows the boxes on a booking; M&R is repairs.',
    steps: [
      { title: 'MNR tracking', body: 'MNR tracking lists the open bookings with their boxes and dates. Set gate out, gate in and the other dates here, one box or many at once.' },
      { title: 'M&R repairs', body: 'M&R is maintenance and repair. A depot sends an estimate for a damaged box; an Admin approves it in Approvals.\nDamage is charged to whoever caused it, through a debit note from the booking.' },
    ] },
  { slug: 'bl-do', group: 'NVOCC (Kinetic)', only: ['kinetic'], title: 'BL and DO documents', summary: 'Issue house BLs, handle agent changes and release DOs.',
    steps: [
      { title: 'Issue the HBL', body: 'Every HBL is issued from Mumbai on the booking\'s Documents tab. Open Documents, then BL & manifest, to see every HBL and where it stands.' },
      { title: 'Changes from agents', body: 'An agent asks for a change from the portal. The change becomes a new version only when Kinetic approves it; the old version stays in history.' },
      { title: 'Release the DO', body: 'On an import, the DO desk lists delivery orders. A DO is issued only when the invoice is paid or an Admin approves it.' },
    ] },
  { slug: 'raise-invoice', group: 'Invoicing and money', title: 'Raise an invoice', summary: 'Make, check and send an invoice for a booking.',
    steps: [
      { title: 'Start from the booking', body: 'Open the booking and choose the Invoicing tab, then start a new invoice. The customer and booking details are filled in for you.' },
      { title: 'Add the charges', body: 'Add each charge with its amount and currency. Totals and tax are worked out as you go.' },
      { title: 'Check and send', body: 'Check the preview, save it, and send it to the customer or download the PDF.' },
    ] },
  { slug: 'statements', group: 'Invoicing and money', title: 'Send a statement of account', summary: 'What a customer owes, ready to send.',
    steps: [
      { title: 'Choose the customer and month', body: 'Open SOA, then choose the customer or agent and the month.' },
      { title: 'Check the lines', body: 'Each booking is one line. Fix any line marked as not matched or with no rate before you finalise.' },
      { title: 'Send or download', body: 'Download the statement as PDF or Excel and send it to the customer or agent.' },
    ] },
  { slug: 'profile-settings', group: 'Your account', title: 'Your profile and settings', summary: 'Your name, phone, theme and two-step sign-in.',
    steps: [
      { title: 'Profile', body: 'Open the menu under your name to see your profile and change your phone number.' },
      { title: 'Theme', body: 'Switch between the light and dark look from the same menu.' },
      { title: 'Two-step sign-in', body: 'Turn on two-step sign-in with an authenticator app on your phone. Admins should have it on before go-live.' },
    ] },
]

/** The topics a company sees (a topic with `only` shows only at those companies). */
export const helpTopicsFor = (kind: string | null | undefined): HelpTopic[] => HELP_TOPICS.filter((t) => !t.only || (!!kind && t.only.includes(kind)))
export const helpTopic = (slug: string | undefined, kind?: string | null) => helpTopicsFor(kind).find((t) => t.slug === slug) ?? null
export const isWritten = (t: HelpTopic) => t.steps.some((s) => !!s.body)
