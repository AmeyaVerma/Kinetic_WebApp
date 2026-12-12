/**
 * N2: the Help section. This is the shell only: the list of tutorials and the layout of a tutorial page.
 * The words and pictures for each step come later; a step with no text yet shows "Being written".
 * To add content, fill in `body` (plain text, one paragraph per line) and, when ready, `image` (a path under /public/help).
 */
export interface HelpStep { title: string; body?: string; image?: string }
export interface HelpTopic { slug: string; title: string; summary: string; group: string; steps: HelpStep[] }

export const HELP_GROUPS = ['Getting started', 'Bookings', 'Invoicing and money', 'Your account'] as const

export const HELP_TOPICS: HelpTopic[] = [
  { slug: 'find-your-way', group: 'Getting started', title: 'Find your way around', summary: 'The side menu, the search box, warnings and notifications.',
    steps: [{ title: 'The side menu' }, { title: 'Search for anything' }, { title: 'Warnings and to-do' }, { title: 'Notifications' }] },
  { slug: 'my-page', group: 'Getting started', title: 'Use My page', summary: 'Your tasks, saved views, notes and mail lists in one place.',
    steps: [{ title: 'My tasks by deadline' }, { title: 'Saved views' }, { title: 'Notes, links and your own table' }] },
  { slug: 'new-booking', group: 'Bookings', title: 'Make a new booking', summary: 'From the customer and route to the first documents.',
    steps: [{ title: 'Start a booking' }, { title: 'Customer, route and containers' }, { title: 'Save and check the booking number' }] },
  { slug: 'booking-documents', group: 'Bookings', title: 'Add documents to a booking', summary: 'Upload, approve and share the paperwork of a booking.',
    steps: [{ title: 'Open the Documents tab' }, { title: 'Upload a file' }, { title: 'Approve and share' }] },
  { slug: 'tracker', group: 'Bookings', title: 'Follow shipments on the Tracker', summary: 'See what is moving, what is late and what needs a step.',
    steps: [{ title: 'Views and filters' }, { title: 'Mark a step done' }, { title: 'Save a filter' }] },
  { slug: 'raise-invoice', group: 'Invoicing and money', title: 'Raise an invoice', summary: 'Make, check and send an invoice for a booking.',
    steps: [{ title: 'Start from the booking' }, { title: 'Add the charges' }, { title: 'Check and send' }] },
  { slug: 'statements', group: 'Invoicing and money', title: 'Send a statement of account', summary: 'What a customer owes, ready to send.',
    steps: [{ title: 'Choose the customer and month' }, { title: 'Check the lines' }, { title: 'Send or download' }] },
  { slug: 'profile-settings', group: 'Your account', title: 'Your profile and settings', summary: 'Your name, phone, theme and two-step sign-in.',
    steps: [{ title: 'Profile' }, { title: 'Theme' }, { title: 'Two-step sign-in' }] },
]

export const helpTopic = (slug: string | undefined) => HELP_TOPICS.find((t) => t.slug === slug) ?? null
export const isWritten = (t: HelpTopic) => t.steps.some((s) => !!s.body)
