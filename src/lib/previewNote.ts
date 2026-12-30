import { toast } from '../components/ui/Toast'

/** Something was pressed in a "Preview as" and refused: said in words every time, also on a page that shows no message of its own. Once for one press. */
let last = 0
export function previewRefused(now = Date.now()) {
  if (navigator.userActivation && !navigator.userActivation.isActive) return // the page did it by itself, nobody pressed anything
  if (now - last < 3000) return
  last = now
  toast('Nothing was saved: you are previewing as another person. Exit the preview to make changes.')
}
