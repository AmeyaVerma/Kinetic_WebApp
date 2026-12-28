// GENERATED from src/lib/blOwnDetails.ts by scripts/bl-shared.mjs. Do not edit here.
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

/** Kinetic's freight imports: name, GST and PAN as on its invoices. No address, mobile or mail is given for BLs yet, so an empty part is not looked for. */
export const KINETIC_DETAILS: OwnDetails = { name: 'Kinetic International Logistics Pvt Ltd', nameKey: 'KINETICINTERNATIONALLOGISTICS', address: [], mobile: '', mail: '', gst: '27AAJCK5409R1ZT', pan: 'AAJCK5409R' }
/** The details of a company by its portal code; null for one whose BLs are not checked. */
export const ownDetailsOf = (code: string | null | undefined): OwnDetails | null => (code === 'rks' ? RKS_DETAILS : code === 'kinetic' ? KINETIC_DETAILS : null)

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
  if (d.mobile) { const m = mobilesIn(text); if (!m.includes(d.mobile) && (m.length || !mobilesIn(all).includes(d.mobile))) out.push({ part: 'Mobile', problem: m.length ? 'wrong' : 'missing', found: m[0] }) }
  const mailsIn = (v: string) => [...v.matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)].map((m) => m[0].toLowerCase())
  if (d.mail) { const m = mailsIn(text); if (!m.includes(d.mail.toLowerCase()) && (m.length || !mailsIn(all).includes(d.mail.toLowerCase()))) out.push({ part: 'Mail', problem: m.length ? 'wrong' : 'missing', found: m[0] }) }
  // GST and PAN also when the box ran them together with the label or the next word ("GSTNO:27AAOCR7670N1ZE", "PANAAOCR7670N")
  const gstsIn = (v: string) => [...v.toUpperCase().matchAll(/\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]/g)].map((m) => m[0])
  // 18 Dec: our GST split by spaces or line breaks ("27AAOCR 7670N1ZE") is still our GST
  { const g = gstsIn(text); if (!g.includes(d.gst) && !T.includes(d.gst) && (g.length || (!gstsIn(all).includes(d.gst) && !TA.includes(d.gst)))) out.push({ part: 'GST', problem: g.length ? 'wrong' : 'missing', found: g[0] }) }
  // the PAN must be printed on its own (it is also inside the GST number, which does not count)
  const pansIn = (v: string) => [...v.toUpperCase().replace(/\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]/g, ' ').matchAll(/([A-Z]{5}\d{4}[A-Z])(?![0-9])/g)].map((m) => m[1])
  const panTight = (v: string) => v.split(d.gst).join(' ').includes(d.pan)
  { const ok = (v: string[]) => v.some((p) => p === d.pan || p.endsWith(d.pan)); const p = pansIn(text); if (!ok(p) && !panTight(T) && (p.length || (!ok(pansIn(all)) && !panTight(TA)))) out.push({ part: 'PAN', problem: p.length ? 'wrong' : 'missing', found: p[0] }) }
  return out
}

/** One line for the screen: "GST missing; Mail wrong (ceo@…)". */
export const issueText = (i: DetailIssue) => `${i.part} ${i.problem === 'missing' ? 'missing' : `wrong${i.found ? ` (says ${i.found})` : ''}`}`

/**
 * 18 Dec: OCR of a picture reads "0" for "O", "1" for "I", "5" for "S" and the like. In a line read by OCR, a word that is our GST or
 * PAN except for such look-alike letters (or one other letter) is put back as our GST or PAN. Only OCR lines are fixed this way.
 */
export function fixOcrOwn(line: string, d: OwnDetails = RKS_DETAILS): string {
  const look = (c: string) => ({ '0': 'O', Q: 'O', D: 'O', '1': 'I', L: 'I', '|': 'I', '!': 'I', '5': 'S', '8': 'B', '2': 'Z', '6': 'G', '7': 'T' } as Record<string, string>)[c] ?? c
  // edits between two words, look-alike letters counting as the same: a letter misread, added ("27AAOCRT7670N1ZE") or dropped
  const dist = (a: string, b: string) => {
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
    for (let i = 1; i <= a.length; i++) {
      const cur = [i]
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (look(a[i - 1]) === look(b[j - 1]) ? 0 : 1))
      prev = cur
    }
    return prev[b.length]
  }
  // OCR also splits a number at a space ("27AAOCR 7670N1ZE"): words are joined back while they still fit
  const words = line.split(/(\s+)/)
  for (let i = 0; i < words.length; i += 2) {
    for (const [v, max] of [[d.gst, 2], [d.pan, 1]] as const) {
      let joined = ''; let k = i
      for (; k < words.length && k <= i + 6; k += 2) {
        joined += words[k].toUpperCase().replace(/[^A-Z0-9|!]/g, '')
        if (joined.length >= v.length - max) break
      }
      if (joined.length < v.length - max || joined.length > v.length + max) continue
      // the PAN inside our GST is the GST, not a PAN
      if (v === d.pan && dist(joined, d.gst) <= 2) continue
      // ours only if it is closer to ours than any other shape could be: our state code 27 and our PAN letters must be there
      if (dist(joined, v) <= max && (v === d.pan || /^2[7T]/.test(joined))) {
        words.splice(i, k - i + 1, v)
        break
      }
    }
  }
  return words.join('')
}
