import { useEffect, useState } from 'react'

/** After a decision the next document opens in the same place, under the same buttons. They wait this long, so that a second press meant for the last one does not decide the next one. */
export const SETTLE_MS = 1000
export function useSettled(): boolean {
  const [ok, setOk] = useState(false)
  useEffect(() => { const t = setTimeout(() => setOk(true), SETTLE_MS); return () => clearTimeout(t) }, [])
  return ok
}
