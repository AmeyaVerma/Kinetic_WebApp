import { useFeature } from './features'
import { useMdView, useSimpleView } from './simpleView'

/** The MD view on a Kinetic booking: the person has the MD view, and for NVOCC the switch nv_glance is on. Which people have it is the switch md_view with their simple view. */
export function useKlMdView(): boolean {
  const md = useMdView(), simple = useSimpleView(), on = useFeature('md_view')
  return md || (simple && on)
}
export function useNvGlance(): boolean {
  const md = useKlMdView(), on = useFeature('nv_glance')
  return md && on
}
