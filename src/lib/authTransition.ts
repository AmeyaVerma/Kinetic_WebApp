/** Set when a sign-in just succeeded, so the company chooser can play the "sign-in flies away, cards rise in" move once.
 *  A page reload never sets it, so someone who is already signed in goes straight in with no replay. */
let signedInAt = 0
export const markSignedIn = () => { signedInAt = Date.now() }
/** Siddharth 20 Dec, "i cant see it": true for a short while after a sign-in, without using it up. App shows the sign-in screen (button
 *  reading "Signed in") instead of a loading screen while the profile and companies load, so the move starts from what he was looking at. */
export const justSignedIn = (): boolean => Date.now() - signedInAt < 15000
export const takeSignedIn = (): boolean => { const v = justSignedIn(); signedInAt = 0; return v }
export const clearSignedIn = () => { signedInAt = 0 }
