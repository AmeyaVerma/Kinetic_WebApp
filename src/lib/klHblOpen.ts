/** Which House BL the button at the top of an NVOCC booking opens. Pure, so the test and the screen agree. */
export interface HblFile { id: string; role: string; status: string }
/** An id; 'make' when there is none yet and a draft is asked for; 'list' when more than one could be meant, or when the booking carries a House BL number no BL has
 *  (`spare`): the row there asks which number to take, because a new one is used up for good. */
export function hblToOpen(bls: HblFile[], key: string, spare = false): string {
  const house = bls.filter((b) => b.role === 'House' && b.status !== 'Cancelled')
  if (!house.length) return key === 'hbl_make' && !spare ? 'make' : 'list'
  // to release is one that is issued; for everything else the one that is still a draft
  const those = house.length === 1 ? house : house.filter((b) => (key === 'hbl_release' ? b.status === 'Issued' : b.status !== 'Issued' && b.status !== 'Released'))
  return those.length === 1 ? those[0].id : 'list'
}
