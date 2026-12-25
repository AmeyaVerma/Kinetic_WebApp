import { useCallback, useRef, useState } from 'react'

/** Side by side on an approvals page (Siddharth, 23 Dec): the list folds away and the panel takes the whole width and the height of the window,
 *  for the invoice it was asked on; another invoice, or "Show list", brings the list back. */
export function useWideReview(id: string | undefined) {
  const [on, setOn] = useState<string | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const wide = !!id && on === id
  const onWide = useCallback((v: boolean) => {
    setOn(v && id ? id : null)
    if (v) requestAnimationFrame(() => panel.current?.scrollIntoView({ block: 'start' }))
  }, [id])
  return { wide, onWide, panel }
}
