import type { PrivacyText } from './types'

/** The words of Kinetic's privacy page. DRAFT until the owner has read them: then set draft to false and fill date and contact. */
export const KINETIC_PRIVACY: PrivacyText = {
  draft: true,
  date: '',
  contact: { name: '', email: '', phone: '', address: '' },
  intro: 'This page says in plain words what Kinetic keeps about the people and companies it works with, why, and who can see it.',
  sections: [
    { title: 'What we keep', points: [
      'Names, work email addresses, phone numbers and office addresses of the people we deal with at our customers, agents and vendors.',
      'Company papers given to us to open an account: GST, IEC and PAN details, and the papers uploaded with them.',
      'Shipment papers and details: bookings, bills of lading, delivery orders, container movements, invoices and payments, and the messages and files sent to us about them.',
      'Sign-in records: the username, the time of each sign-in, and changes made in the system with the name of the person who made them.',
      'For people who work here: the details and papers needed to employ and pay them.',
    ] },
    { title: 'Why we keep it', points: [
      'To carry the containers, issue the bill of lading and the delivery order, and release cargo to the right party.',
      'To bill, collect and pay, and to keep the books and tax records.',
      'To answer Customs, the port and other authorities when they ask for a shipment.',
      'To keep the system safe and to find out what happened when something goes wrong.',
    ] },
    { title: 'Who can see it', points: [
      'Our own staff, each only the parts their work needs.',
      'A customer signs in to see only their own shipments, invoices and papers. An agent sees only the shipments given to that office.',
      'Others who need it to move the shipment: our agents, slot partners, ports, container yards, surveyors, Customs brokers and Customs.',
      'The hosting companies whose servers run this system for us.',
      'We do not sell the details of any person or company.',
    ] },
    { title: 'How long we keep it', points: [
      'Shipment, invoice and account records stay in the system. It does not erase them by itself.',
      'When a sign-in is closed, that person can no longer open anything. The record of what they did stays.',
      'The number of years for each kind of record: to be filled.',
    ] },
    { title: 'What you can ask', points: [
      'You can ask what we keep about you, and ask us to correct what is wrong.',
      'Customers and agents can do this in the portal under Requests, or write to the person below.',
    ] },
  ],
}
