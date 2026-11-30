/** One password rule for every place a password is set: at least 10 characters, and not a very common password (Launch kit C, spec C7). */
export const MIN_PASSWORD = 10

/** Very common passwords that meet the length rule but are guessed first. Compared after lower-casing and dropping spaces. */
const COMMON = new Set([
  'password12', 'password123', 'password1234', 'password12345', 'passw0rd123', 'qwerty1234', 'qwertyuiop', 'qwerty12345', 'qwertyuiop1', '1234567890', '12345678910', '0123456789',
  'iloveyou12', 'iloveyou123', 'welcome123', 'welcome1234', 'welcome12345', 'letmein123', 'letmein1234', 'admin12345', 'admin123456', 'administrator', 'abcd123456', 'abc1234567', 'abcdefghij',
  'asdfghjkl1', 'asdfghjkl12', 'zxcvbnm123', 'changeme123', 'changeme12', 'trustno1234', 'monkey1234', 'dragon1234', 'football123', 'baseball123', 'superman123', 'princess123', 'sunshine123',
  'master12345', 'shadow12345', 'rksglobal12', 'rksglobal123', 'rks@123456', 'rks123456', 'rks1234567', 'kinetic123', 'kinetic1234', 'logistics123', 'logistics1234', 'india12345',
  'india123456', 'mumbai12345', 'mumbai123', 'test123456', 'testing1234', 'p@ssw0rd123', 'p@ssword123', 'password@123', 'password#123', 'pass@12345', 'pass123456', 'user123456',
  'login12345', 'secret12345', 'default1234', 'guest12345', 'hello12345', 'hello123456', 'summer2026', 'winter2026', 'welcome2026', 'password2026', 'company123', 'company1234',
  'office12345', 'qazwsxedc1', 'qazwsx1234', '1q2w3e4r5t', '1qaz2wsx3e', 'q1w2e3r4t5', 'zaq12wsx12', 'a1b2c3d4e5', 'abcde12345',
])
export const isCommonPassword = (pw: string): boolean => COMMON.has(pw.toLowerCase().replace(/\s+/g, '')) || /^(.)\1+$/.test(pw)

export const passwordProblem = (pw: string): string | null =>
  pw.length < MIN_PASSWORD
    ? `Use at least ${MIN_PASSWORD} characters.`
    : isCommonPassword(pw)
      ? 'That password is too common. Choose something less guessable.'
      : null

/** 0 to 4: length and variety. Only a guide for the meter; the rules are the minimum length and the common-password list. */
export function passwordScore(pw: string): { score: 0 | 1 | 2 | 3 | 4; label: string } {
  if (!pw) return { score: 0, label: '' }
  let s = 0
  if (pw.length >= MIN_PASSWORD) s++
  if (pw.length >= 14) s++
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) s++
  const weak = pw.length < MIN_PASSWORD || isCommonPassword(pw)
  const score = Math.max(weak ? 1 : s, 1) as 1 | 2 | 3 | 4
  const label = pw.length < MIN_PASSWORD ? 'Too short' : isCommonPassword(pw) ? 'Too common' : ['', 'Weak', 'Okay', 'Good', 'Strong'][score]
  return { score, label }
}
