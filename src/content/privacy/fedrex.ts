import type { PrivacyText } from './types'

/** The words of the Fedrex Terminals privacy page. DRAFT until the owner has read them: then set draft to false and fill date and contact. */
export const FEDREX_PRIVACY: PrivacyText = {
  draft: true,
  date: '',
  contact: { name: 'Sandesh Dapolkar', email: '', phone: '', address: '' },
  intro: 'This page says in plain words what Fedrex Terminals keeps about the people and companies it works with, why, and who can see it.',
  sections: [
    { title: 'What we keep', points: [
      'Names, work email addresses, phone numbers and office addresses of the people we deal with at importers, exporters, customs house agents, shipping lines and vendors.',
      'Company papers given to us to open an account: GST, IEC and PAN details, and the papers uploaded with them.',
      'Job order papers and details: bills of lading, bills of entry, customs out of charge, delivery orders, no objection letters, gate passes, container and seal numbers, and what was seen when a container was received, examined or handed over.',
      'Vehicle and trailer numbers of the trucks that bring or take a container.',
      'Tariffs, invoices, advances, deposits and payments, with the payment advice and bank reference sent to us.',
      'Sign-in records: the username, the time of each sign-in, and changes made in the system with the name of the person who made them.',
    ] },
    { title: 'Why we keep it', points: [
      'To receive, store, examine and deliver containers and cargo, and to hand them to the right party.',
      'To bill, collect and pay, and to keep the books and tax records.',
      'To answer Customs, the port and other authorities when they ask about a container.',
      'To keep the system safe and to find out what happened when something goes wrong.',
    ] },
    { title: 'Who can see it', points: [
      'Our own staff, each only the parts their work needs.',
      'Others who need it to move or release the container: the container freight station where it lies, shipping lines, transporters, customs house agents, surveyors and Customs.',
      'The accounts program in which our invoices are entered, and the hosting companies whose servers run this system for us.',
      'We do not sell the details of any person or company.',
    ] },
    { title: 'How long we keep it', points: [
      'Job order, invoice and account records stay in the system. It does not erase them by itself.',
      'When a sign-in is closed, that person can no longer open anything. The record of what they did stays.',
      'The number of years for each kind of record: to be filled.',
    ] },
    { title: 'Cookies and what stays in your browser', points: [
      'One cookie keeps you signed in. It is needed, and it goes when you log out.',
      'Your browser also remembers small choices, such as light or dark, a filter or the last page. They stay on your device.',
      'The sign-in page may check that you are a person and not a robot. That check is run by Cloudflare, which sees your internet address and browser for it.',
      'There is no advertising and nothing that follows you to other websites.',
    ] },
    { title: 'What you can ask', points: [
      'You can ask what we keep about you, and ask us to correct it or delete it.',
      'Write to the person below. Say your name, your company and what it is about.',
      'We answer within 30 days. Invoices, payments and job order papers are kept as long as GST, income tax and Customs law asks, also when you ask to delete them.',
      'If our answer does not help, you can complain to the Data Protection Board of India.',
    ] },
  ],
}
