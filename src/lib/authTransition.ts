/** Set when a sign-in just succeeded, so the company chooser can play the "sign-in fades out, cards rise in" animation once.
 *  A page reload never sets it, so someone who is already signed in goes straight in with no replay. */
let signedInAt = 0
export const markSignedIn = () => { signedInAt = Date.now() }
export const takeSignedIn = (): boolean => { const v = Date.now() - signedInAt < 15000; signedInAt = 0; return v }
