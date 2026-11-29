/** One password rule for every place a password is set: at least 10 characters (Launch kit C). */
export const MIN_PASSWORD = 10
export const passwordProblem = (pw: string): string | null => (pw.length < MIN_PASSWORD ? `Use at least ${MIN_PASSWORD} characters.` : null)

/** 0 to 4: length and variety. Only a guide for the meter; the rule is the minimum length. */
export function passwordScore(pw: string): { score: 0 | 1 | 2 | 3 | 4; label: string } {
  if (!pw) return { score: 0, label: '' }
  let s = 0
  if (pw.length >= MIN_PASSWORD) s++
  if (pw.length >= 14) s++
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) s++
  if (pw.length < MIN_PASSWORD) s = Math.min(s, 1)
  const score = Math.max(pw.length < MIN_PASSWORD ? 1 : s, 1) as 1 | 2 | 3 | 4
  return { score, label: ['', 'Too short or weak', 'Okay', 'Good', 'Strong'][score] }
}
