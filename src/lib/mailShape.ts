/** Is this one mail address? On its own, so that small checks do not load the document reader with it. */
export const emailProblem = (v: string): string | null => (!v || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? null : 'Enter an email like name@company.com.')
