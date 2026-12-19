import { useEffect } from 'react'
import { useAccess } from '../../lib/access'
import { useCompanyKind } from '../../lib/company'
import { useCurrentUser } from '../../store/useAuthStore'

/**
 * 19 Dec (Siddharth: "the sync should be automatic"; Ameya: "it should always run automatically in 20 seconds"). Nothing on screen. At
 * RKS, for anyone who can use Check BL (not only an Admin): 20 seconds after RKS opens, and again 20 seconds after each run ends, every
 * booking whose HBL or MBL has no read by the current reader is read and the clean ones are filled (blSync.ts autoSyncStale). Only the
 * browser holding the turn (SQL 1620 bl_auto_claim) reads, one booking at a time; the others make one small call each time and stop.
 * Kinetic and Fedrex: nothing runs.
 */
const EVERY_MS = 20000
export function BlAutoSync() {
  const kind = useCompanyKind()
  const user = useCurrentUser()
  const access = useAccess()
  const allowed = kind === 'rks' && access.loaded && access.can('rb.documents.check_bl.use')
  useEffect(() => {
    if (!allowed || !user?.id) return
    let gone = false
    let t = 0
    const tick = async () => {
      if (gone) return
      try {
        // loaded on demand: the BL reader (pdf.js, OCR) is large and most pages never need it
        const { autoSyncStale } = await import('../../lib/blSync')
        if (!gone) await autoSyncStale(true)
      } catch { /* the next tick tries again */ }
      if (!gone) t = window.setTimeout(() => void tick(), EVERY_MS)
    }
    t = window.setTimeout(() => void tick(), EVERY_MS)
    return () => { gone = true; window.clearTimeout(t) }
  }, [allowed, user?.id])
  return null
}
