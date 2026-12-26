import { useEffect } from 'react'
import { useAccess } from '../../lib/access'
import { useCompanyKind } from '../../lib/company'
import { useFeature } from '../../lib/features'
import { useCurrentUser } from '../../store/useAuthStore'

/**
 * 19 Dec (Siddharth: "the sync should be automatic"). Nothing on screen: about 20 seconds after an Admin opens RKS, once a session (and
 * again when the reader improves), every booking whose HBL or MBL has no read by the current reader is read again and the clean ones are
 * filled (blSync.ts autoSyncStale). The work runs in this browser, one booking at a time, and stops when the tab is closed.
 * 19 Dec (Ameya: "run automatically every 20 seconds"): the server now checks every 20 seconds with no browser open (edge function
 * bl-auto-check, SQL 1640/1641). It reads digital PDFs only, so this browser run stays for BLs that need OCR (scans, photos).
 */
export function BlAutoSync() {
  const rks = useCompanyKind() === 'rks', on = useFeature('bl_check') // SQL 3677: Kinetic freight too
  const user = useCurrentUser()
  const access = useAccess()
  const admin = String(user?.role) === 'admin'
  const allowed = on && admin && access.loaded && access.can('rb.documents.check_bl.use')
  useEffect(() => {
    if (!allowed || !user?.id) return
    let gone = false
    const t = window.setTimeout(() => {
      // loaded on demand: the BL reader (pdf.js, OCR) is large and most pages never need it
      void Promise.all([import('../../lib/blSync'), import('../../lib/blParse')]).then(([{ autoSyncStale }, { READER_VERSION }]) => {
        if (gone) return
        const key = `bl.autoSync.session.${user.id}.${READER_VERSION}`
        try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, new Date().toISOString()) } catch { /* private mode */ }
        return autoSyncStale(rks)
      }).catch(() => undefined)
    }, 20000)
    return () => { gone = true; window.clearTimeout(t) }
  }, [allowed, rks, user?.id])
  return null
}
