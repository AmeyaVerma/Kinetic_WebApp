import { decideRelease } from '../pages/kinetic/klRelease'

/**
 * An Admin approves a Kinetic BL from a list (the Approvals page, the bell). The approval is recorded first, so a refusal is said at once; then our
 * signature goes on the BL (SQL 3720). `say` gets every step in plain words. Answers whether the approval was recorded.
 */
export async function approveBl(approvalId: string, blId: string, by: string, say: (text: string, bad?: boolean) => void, seen?: string): Promise<boolean> {
  const e = await decideRelease(approvalId, true, by, undefined, seen)
  if (e) { say(`Not recorded: ${e}`, true); return false }
  say('Approved. Our signature is being put on the BL…')
  const not = (why: string) => say(`Approved. Our signature is not on the BL yet: ${why} Open the BL and press Put our signature on.`)
  void import('../components/kinetic/bl/blSignature').then((m) => m.putSignature(blId))
    .then((r) => (r.state === 'on' ? say('Approved. Our signature is on the BL.') : r.state === 'off' ? say('Approved.') : not(r.why)), () => not('The server could not be reached.'))
  return true
}
