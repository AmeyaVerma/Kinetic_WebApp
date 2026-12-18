/**
 * 18 Dec tidy-up (Kinetic): one case style for port names on screen. Names typed in capitals ("JEBEL ALI", "NHAVA SHEVA (INNSA)") show in
 * title case ("Jebel Ali", "Nhava Sheva (INNSA)"); port codes (INNSA, AEJEA) and short forms (ICD, JNPT, CFS) stay in capitals. Display
 * only: the stored value is never changed. A name already in mixed case is left as typed. Pure, so it runs in tests.
 */
const KEEP = new Set(['ICD', 'CFS', 'JNPT', 'NSA', 'NSICT', 'NSIGT', 'BMCT', 'GTI', 'UAE', 'USA', 'UK', 'KSA', 'PSA', 'DP', 'LLP', 'PVT', 'LTD', 'II', 'III'])
const COUNTRY = /^(IN|AE|SA|TR|CN|SG|US|GB|DE|NL|BE|OM|QA|KW|BH|LK|BD|PK|MY|TH|VN|HK|JP|KR|EG|KE|ZA|IT|ES|FR|ID|PH|TW|IR|IQ|JO|DJ|TZ|MZ|NG|GH|BR|MX|CA|AU|NZ)[A-Z0-9]{3}$/
const isCode = (w: string) => /\d/.test(w) || COUNTRY.test(w) || KEEP.has(w)

export function portShown(v: string | null | undefined): string {
  const s = String(v ?? '').trim().replace(/\s+/g, ' ')
  if (!s || s !== s.toUpperCase()) return s
  // a bare code on its own stays as it is
  if (/^[A-Z0-9]{5}$/.test(s) && isCode(s)) return s
  // inside a name only short forms and words with digits stay in capitals ("INDIA" is a word there, not a code); a code in brackets stays
  return s.split(/(\([^)]*\))/).map((part) => part.startsWith('(') ? part
    : part.replace(/[A-Z0-9]+/g, (w) => (/\d/.test(w) || KEEP.has(w) ? w : w.charAt(0) + w.slice(1).toLowerCase()))).join('')
}
