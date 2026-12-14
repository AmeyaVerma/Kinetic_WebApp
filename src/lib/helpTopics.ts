/**
 * N2: the Help section. This is the shell only: the list of tutorials and the layout of a tutorial page.
 * The words and pictures for each step come later; a step with no text yet shows "Being written".
 * To add content, fill in `body` (plain text, one paragraph per line) and, when ready, `image` (a path under /public/help).
 */
export interface HelpStep { title: string; body?: string; image?: string }
export interface HelpTopic { slug: string; title: string; summary: string; group: string; steps: HelpStep[] }

export const HELP_GROUPS = ['Getting started', 'Bookings', 'Invoicing and money', 'Your account'] as const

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
      { title: 'Notes, links and your own table', body: 'Keep your own notes and links here. Only you can see them.' },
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
  { slug: 'tracker', group: 'Bookings', title: 'Follow shipments on the Tracker', summary: 'See what is moving, what is late and what needs a step.',
    steps: [
      { title: 'Views and filters', body: 'Open Tracker. The tabs split bookings by where they are; the filters narrow by customer, port, line and more.' },
      { title: 'Mark a step done', body: 'Open a booking from the Tracker and tick the next lifecycle step. The date is saved with your name.' },
      { title: 'Save a filter', body: 'Set the filters you use often and save them with a name, to open them again from the list of saved filters.' },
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

export const helpTopic = (slug: string | undefined) => HELP_TOPICS.find((t) => t.slug === slug) ?? null
export const isWritten = (t: HelpTopic) => t.steps.some((s) => !!s.body)
