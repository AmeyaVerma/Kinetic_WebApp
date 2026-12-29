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
  { slug: 'find-your-way', group: 'Getting started', title: 'Find your way around', summary: 'The menu, the search box, warnings and notifications.',
    steps: [
      { title: 'The menu', body: 'The menu at the top lists the parts of the app you can use. A name with a small arrow opens more pages.\nYou only see the parts an Admin has given you. On a phone, slide the menu sideways to see the rest.' },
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
  { slug: 'tracker', group: 'Bookings', only: ['fedrex'], title: 'Follow shipments on the Tracker', summary: 'See what is moving, what is late and what needs a step.',
    steps: [
      { title: 'Views and filters', body: 'Open Tracker. The tabs split bookings by where they are; the filters narrow by customer, port, line and more.' },
      { title: 'Mark a step done', body: 'Open a booking from the Tracker and tick the next lifecycle step. The date is saved with your name.' },
      { title: 'Save a filter', body: 'Set the filters you use often and save them with a name, to open them again from the list of saved filters.' },
    ] },
  // RKS has no Tracker on its menu either (its bookings list does this work), so its topic says where it really is
  { slug: 'follow-bookings', group: 'Bookings', only: ['rks'], title: 'Follow shipments on Bookings', summary: 'See what is moving, what is late and what needs a step.',
    steps: [
      { title: 'Views and filters', body: 'Open Bookings. The counts at the top narrow the list to what needs work; the filters narrow by customer, port, line and more.' },
      { title: 'Mark a step done', body: 'Open the booking, choose the Lifecycle tab and tick the next step. The date is saved with your name.' },
      { title: 'Save a view', body: 'Set the filters you use often and press Save view, to open them again with one click.' },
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
      { title: 'Where to look', body: 'Open MNR in the menu and choose Free days. Each box shows its free days left or the days it is over.' },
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
      { title: 'Release the DO', body: 'On an import, the DO desk lists delivery orders. A DO is issued only when the freight and local invoices are paid or an Admin approves it. An additional local invoice can be paid later.' },
    ] },
  // 26 Dec (S33): the NVOCC work of round one and two, in the words of the screens
  { slug: 'kl-my-work', group: 'NVOCC (Kinetic)', only: ['kinetic'], title: 'My work today', summary: 'Your own list for the day, most urgent first.',
    steps: [
      { title: 'Where it is', body: 'Home opens on your own work. Freight and NVOCC stand in one list, the most urgent first.' },
      { title: 'Do a line', body: 'Each line says what is waiting and has a button that opens the exact place. A line goes away by itself once the work is done; there is nothing to tick off.' },
      { title: 'Who sees what', body: 'You see the work of your job: documents, accounts or containers. An Admin can change who does which job.' },
    ] },
  { slug: 'kl-cro', group: 'NVOCC (Kinetic)', only: ['kinetic'], title: 'Issue a CRO', summary: 'The Container Release Order that lets the customer pick up our empty boxes.',
    steps: [
      { title: 'Open Container info', body: 'Open the booking and choose Container info. The CRO number is made from the booking number when it is issued.' },
      { title: 'Issue CRO', body: 'Check the depot, the surveyor, the number and type of containers, the free days and the CRO validity date, then press Issue CRO.\nIf the customer is blocked for missing KYC papers, the button is grey and says why. You can ask an Admin from there.' },
      { title: 'Something changed', body: 'Press Re-issue CRO. The next version is made and the old one no longer counts. There is one CRO for a booking.' },
      { title: 'Send it', body: 'Use Send on the booking and pick CRO. The mail opens filled in; check it, attach the PDF and send it yourself.' },
    ] },
  { slug: 'kl-bl-maker', group: 'NVOCC (Kinetic)', only: ['kinetic'], title: 'Make a House BL', summary: 'Four steps on the left, the BL as it will print on the right.',
    steps: [
      { title: 'Open the BL', body: 'Open the booking, then Documents, and open the BL. What you type is kept on this BL by itself. The booking is not changed by it.' },
      { title: 'Fill the four steps', body: 'Parties, Ship and route, Cargo and containers, and Check and issue. The BL on the right follows what you type.\nPrint draft gives a draft to send to the customer for checking.' },
      { title: 'Check and issue', body: 'Step 4 lists what is still needed before issue. Press a line to go to the box that needs it. Choose Original, Surrender, Seaway or Express.' },
      { title: 'An Admin approves it first', body: 'Send the BL for approval. After an Admin says yes, press Issue. The BL then takes the next BL number, and that number is never used again.\nIf somebody changes the BL after the yes, it has to be approved again.' },
      { title: 'A change after issue', body: 'An issued BL no longer changes. Use Amendments, under More. Every issued copy is kept there under Issued copies.\nThe backside is always the same page and cannot be changed.' },
    ] },
  { slug: 'kl-release-rule', group: 'NVOCC (Kinetic)', only: ['kinetic'], title: 'When a House BL or a DO may go', summary: 'What has to be in order first, and what an Admin can pass.',
    steps: [
      { title: 'What is looked at', body: 'The House BL goes once every invoice of the booking is made and paid. The DO goes once the freight and local invoices are paid (an additional local invoice can be paid later), the House BL is back or surrendered, and the DO of the line is here where one is needed.\nThe booking says in one line what is still missing.' },
      { title: 'Freight paid at the other end', body: 'Where our agent collects the money, the agent has to confirm it first. See Agent has collected.' },
      { title: 'Release before payment', body: 'Press Ask Admin and write the reason. An Admin can pass unpaid or missing invoices and the agent\'s confirmation. No amount goes with the request.\nWhat was missing at that moment is passed. Another invoice made later is asked for again.' },
    ] },
  { slug: 'kl-do-desk', group: 'NVOCC (Kinetic)', only: ['kinetic'], title: 'The DO desk', summary: 'Every import delivery order in one list.',
    steps: [
      { title: 'Read the list', body: 'Open Documents, then DO desk. Each import booking shows what its DO still waits for. When nothing is missing the button Issue DO can be pressed.' },
      { title: 'Issue DO', body: 'Fill Deliver to and Valid till, then issue it. It prints on the Kinetic letterhead. A re-issue gets the next number.' },
      { title: 'Cancel a DO', body: 'Cancel DO asks for a reason. The cancelled one stays in the list with its reason.' },
    ] },
  { slug: 'kl-customs-hold', group: 'NVOCC (Kinetic)', only: ['kinetic'], title: 'A container held by Customs', summary: 'Take the days Customs held a container off the detention.',
    steps: [
      { title: 'Mark the hold', body: 'Open the booking and go to its containers. Mark the container as held by Customs and give the day it was held. When it is let go, give that day too.' },
      { title: 'An Admin decides', body: 'The days are taken off the free days count only after an Admin says yes. Until then the line reads Customs: waits for an Admin.' },
      { title: 'Refused', body: 'If an Admin says no, the reason stands on the container and the days count as before.' },
    ] },
  { slug: 'kl-agent-collected', group: 'NVOCC (Kinetic)', only: ['kinetic'], title: 'Agent has collected', summary: 'For freight that our agent collects at the other end.',
    steps: [
      { title: 'When it is needed', body: 'On a booking where the freight is paid at the other end, the release waits until our agent says the money is in.' },
      { title: 'Mark it', body: 'On the booking press Agent has collected, give the day the agent confirmed it, and a short note such as how the agent told us. Documents, Accounts or an Admin marks it.' },
      { title: 'Marked by mistake', body: 'Press Take back and write why. The release then waits for the agent again.' },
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
/** RKS and Kinetic have no warning triangle (4015): the morning summary took its place. Fedrex keeps the step as written. */
const MORNING_STEP: HelpStep = { title: 'Morning summary', body: 'Open My to-do at the top right and press Morning summary. It lists what needs you today, by department, made at 8:00 AM Monday to Saturday.\nPress a line to open the exact place. A line goes when the work is done; Refresh checks again. This is fine takes a line off your list only.' }
const noTriangle = (t: HelpTopic): HelpTopic => ({ ...t, summary: t.summary.replace('warnings', 'the morning summary'), steps: t.steps.map((s) => (s.title === 'Warnings and to-do' ? MORNING_STEP : s)) })
export const helpTopicsFor = (kind: string | null | undefined): HelpTopic[] => HELP_TOPICS.filter((t) => !t.only || (!!kind && t.only.includes(kind)))
  .map((t) => (t.slug === 'find-your-way' && (kind === 'rks' || kind === 'kinetic') ? noTriangle(t) : t))
export const helpTopic = (slug: string | undefined, kind?: string | null) => helpTopicsFor(kind).find((t) => t.slug === slug) ?? null
export const isWritten = (t: HelpTopic) => t.steps.some((s) => !!s.body)
