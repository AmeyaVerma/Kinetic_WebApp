/**
 * Where a toolbar dropdown (PopoverPanel) goes on desktop, in window pixels.
 *
 * Bug 15 Dec (Chitra, RKS): the Customer filter's list opened past the left edge of the bookings card and was cut off, because the
 * panel lined up with the button's right edge and the card clips anything outside it. The panel is now placed against the window
 * itself: line up with the button's right edge if it fits, else its left edge, else slide it until it fits; open under the button
 * if there is room, else above it, and never taller than the room it has.
 */
export interface Rect { left: number; top: number; right: number; bottom: number }
export interface Placement { left: number; top: number; maxHeight: number; maxWidth: number }

export const POPOVER_GAP = 8 // between the button and the panel
export const POPOVER_MARGIN = 8 // kept clear at each edge of the window

export function placePopover(anchor: Rect, size: { width: number; height: number }, view: { width: number; height: number }): Placement {
  const minX = POPOVER_MARGIN
  const maxX = view.width - POPOVER_MARGIN
  const maxWidth = Math.max(0, maxX - minX)
  const w = Math.min(size.width, maxWidth)

  let left = anchor.right - w // lined up with the button's right edge
  if (left < minX) left = anchor.left // else with its left edge
  if (left + w > maxX) left = maxX - w // else slid back inside the window
  if (left < minX) left = minX

  const below = view.height - POPOVER_MARGIN - (anchor.bottom + POPOVER_GAP)
  const above = anchor.top - POPOVER_GAP - POPOVER_MARGIN
  if (size.height <= below || below >= above) {
    return { left, top: anchor.bottom + POPOVER_GAP, maxHeight: Math.max(0, below), maxWidth }
  }
  const h = Math.min(size.height, above)
  return { left, top: anchor.top - POPOVER_GAP - h, maxHeight: Math.max(0, above), maxWidth }
}
