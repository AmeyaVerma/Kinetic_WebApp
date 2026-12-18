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

/**
 * What is missing or wrong in a printed party box. An empty list means the box carries every detail.
 * 18 Dec (Siddharth: "there is no missing details in the mbl and hbl, check clearly"): `whole` is the whole BL as read. A detail that
 * is not in the box as read but is printed elsewhere on the BL (the box ran on beside or below, or the reader cut it short) counts as
 * there. A detail is missing only when it is printed nowhere on the BL. A different value printed in the box itself is still wrong.
 */
export function ownDetailIssues(block: string | null | undefined, d: OwnDetails = RKS_DETAILS, whole?: string | null): DetailIssue[] {
  const text = `${String(block ?? '')}`
  const all = `${text}\n${String(whole ?? '')}`
  const T = tight(text)
  const TA = tight(all)
  const out: DetailIssue[] = []
  if (!T.includes(d.nameKey) && !(block == null && TA.includes(d.nameKey))) out.push({ part: 'Name', problem: 'wrong', found: text.split('\n')[0]?.trim() || undefined })
  // a one-letter slip in a long word ("CRESENT" for "CRESCENT" on the GNW HBL of RKSF2627000007) still finds the part
  const slips = (k: string) => (k.length < 10 ? [k] : [k, ...[...k].map((_, i) => k.slice(0, i) + k.slice(i + 1))])
  const lostParts = d.address.filter((a) => !a.keys.some((k) => slips(k).some((v) => TA.includes(v)))).map((a) => a.label)
  if (lostParts.length) out.push({ part: `Address (${lostParts.join(', ')})`, problem: 'missing' })
  // mobile: any 10-digit Indian mobile number (with or without +91, spaces or dashes)
  const mobilesIn = (v: string) => [...v.replace(/(?<=\d)[\s-](?=\d)/g, '').matchAll(/(?:\+?91)?([6-9]\d{9})(?!\d)/g)].map((m) => m[1])
  { const m = mobilesIn(text); if (!m.includes(d.mobile) && (m.length || !mobilesIn(all).includes(d.mobile))) out.push({ part: 'Mobile', problem: m.length ? 'wrong' : 'missing', found: m[0] }) }
  const mailsIn = (v: string) => [...v.matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)].map((m) => m[0].toLowerCase())
  { const m = mailsIn(text); if (!m.includes(d.mail.toLowerCase()) && (m.length || !mailsIn(all).includes(d.mail.toLowerCase()))) out.push({ part: 'Mail', problem: m.length ? 'wrong' : 'missing', found: m[0] }) }
  // GST and PAN also when the box ran them together with the label or the next word ("GSTNO:27AAOCR7670N1ZE", "PANAAOCR7670N")
  const gstsIn = (v: string) => [...v.toUpperCase().matchAll(/\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]/g)].map((m) => m[0])
  { const g = gstsIn(text); if (!g.includes(d.gst) && (g.length || !gstsIn(all).includes(d.gst))) out.push({ part: 'GST', problem: g.length ? 'wrong' : 'missing', found: g[0] }) }
  // the PAN must be printed on its own (it is also inside the GST number, which does not count)
  const pansIn = (v: string) => [...v.toUpperCase().replace(/\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]/g, ' ').matchAll(/([A-Z]{5}\d{4}[A-Z])(?![0-9])/g)].map((m) => m[1])
  { const ok = (v: string[]) => v.some((p) => p === d.pan || p.endsWith(d.pan)); const p = pansIn(text); if (!ok(p) && (p.length || !ok(pansIn(all)))) out.push({ part: 'PAN', problem: p.length ? 'wrong' : 'missing', found: p[0] }) }
  return out
}

/** One line for the screen: "GST missing; Mail wrong (ceo@…)". */
export const issueText = (i: DetailIssue) => `${i.part} ${i.problem === 'missing' ? 'missing' : `wrong${i.found ? ` (says ${i.found})` : ''}`}`

/**
 * 18 Dec: OCR of a picture reads "0" for "O", "1" for "I", "5" for "S" and the like. In a line read by OCR, a word that is our GST or
 * PAN except for such look-alike letters (or one other letter) is put back as our GST or PAN. Only OCR lines are fixed this way.
 */
export function fixOcrOwn(line: string, d: OwnDetails = RKS_DETAILS): string {
  const look = (c: string) => ({ '0': 'O', Q: 'O', D: 'O', '1': 'I', L: 'I', '5': 'S', '8': 'B', '2': 'Z', '6': 'G' } as Record<string, string>)[c] ?? c
  const same = (a: string, b: string) => {
    if (Math.abs(a.length - b.length) > 0) return false
    let off = 0
    for (let i = 0; i < a.length; i++) if (look(a[i]) !== look(b[i])) off++
    return off <= 1
  }
  return line.replace(/[A-Z0-9]{9,16}/gi, (w) => {
    const W = w.toUpperCase()
    for (const v of [d.gst, d.pan]) {
      if (same(W, v)) return v
      if (W.length > v.length && W.endsWith(v.slice(-4)) && same(W.slice(W.length - v.length), v)) return W.slice(0, W.length - v.length) + v
    }
    return w
  })
}
