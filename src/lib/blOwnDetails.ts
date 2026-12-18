/**
 * 18 Dec (Siddharth): on an import, the MBL consignee and the HBL delivery agent must be RKS Global Logistics Pvt Ltd with these
 * details, exactly as he gave them. Pure (no imports), so it runs in tests.
 *
 *   RKS Global Logistics Pvt Ltd
 *   Crescent Business Square, 1009, 10th Floor, Kherani Road, Saki Naka, Andheri East, Mumbai, MH, India 400072
 *   MOB: 8655944515 · MAIL: pricing@rks-global.com · GST: 27AAOCR7670N1ZE · PAN: AAOCR7670N
 *
 * Each part is looked for in the party box as printed (BlRead.consignee_block / delivery_agent_block). A part that is not there is
 * "missing"; a part where another value of the same kind is printed (another GST, another mail) is "wrong" with the value found.
 */
export interface OwnDetails { name: string; nameKey: string; address: { label: string; keys: string[] }[]; mobile: string; mail: string; gst: string; pan: string }

export const RKS_DETAILS: OwnDetails = {
  name: 'RKS Global Logistics Pvt Ltd',
  nameKey: 'RKSGLOBALLOGISTICS',
  // the address is checked by its parts, so line breaks, commas and "10TH FLR" vs "10th Floor" do not matter
  address: [
    { label: 'Crescent Business Square', keys: ['CRESCENTBUSINESSSQUARE', 'CRESCENTBUSINESSSQ'] },
    { label: '1009, 10th Floor', keys: ['1009'] },
    { label: 'Kherani Road', keys: ['KHERANI'] },
    { label: 'Saki Naka', keys: ['SAKINAKA', 'SAKINAKKA'] },
    { label: 'Andheri East', keys: ['ANDHERIEAST', 'ANDHERIE', 'ANDHERI'] },
    { label: 'Mumbai 400072', keys: ['400072'] },
  ],
  mobile: '8655944515',
  mail: 'pricing@rks-global.com',
  gst: '27AAOCR7670N1ZE',
  pan: 'AAOCR7670N',
}

export interface DetailIssue { part: string; problem: 'missing' | 'wrong'; found?: string }

const tight = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '')

/** What is missing or wrong in a printed party box. An empty list means the box carries every detail. */
export function ownDetailIssues(block: string | null | undefined, d: OwnDetails = RKS_DETAILS): DetailIssue[] {
  const text = String(block ?? '')
  const U = text.toUpperCase()
  const T = tight(text)
  const out: DetailIssue[] = []
  if (!T.includes(d.nameKey)) out.push({ part: 'Name', problem: 'wrong', found: text.split('\n')[0]?.trim() || undefined })
  const lostParts = d.address.filter((a) => !a.keys.some((k) => T.includes(k))).map((a) => a.label)
  if (lostParts.length) out.push({ part: `Address (${lostParts.join(', ')})`, problem: 'missing' })
  // mobile: any 10-digit Indian mobile number in the box (with or without +91, spaces or dashes)
  const digits = text.replace(/(?<=\d)[\s-](?=\d)/g, '')
  const mobiles = [...digits.matchAll(/(?:\+?91)?([6-9]\d{9})(?!\d)/g)].map((m) => m[1])
  if (!mobiles.includes(d.mobile)) out.push({ part: 'Mobile', problem: mobiles.length ? 'wrong' : 'missing', found: mobiles[0] })
  const mails = [...text.matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)].map((m) => m[0].toLowerCase())
  if (!mails.includes(d.mail.toLowerCase())) out.push({ part: 'Mail', problem: mails.length ? 'wrong' : 'missing', found: mails[0] })
  const gsts = [...U.matchAll(/\b\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]\b/g)].map((m) => m[0])
  if (!gsts.includes(d.gst)) out.push({ part: 'GST', problem: gsts.length ? 'wrong' : 'missing', found: gsts[0] })
  // the PAN must be printed on its own (it is also inside the GST number, which does not count)
  const pans = [...U.matchAll(/(?:^|[^A-Z0-9])([A-Z]{5}\d{4}[A-Z])(?![A-Z0-9])/g)].map((m) => m[1])
  if (!pans.includes(d.pan)) out.push({ part: 'PAN', problem: pans.length ? 'wrong' : 'missing', found: pans[0] })
  return out
}

/** One line for the screen: "GST missing; Mail wrong (ceo@…)". */
export const issueText = (i: DetailIssue) => `${i.part} ${i.problem === 'missing' ? 'missing' : `wrong${i.found ? ` (says ${i.found})` : ''}`}`
