import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { isFx } from '../components/finance/section/fxFinance'
import { useAuthStore } from '../store/useAuthStore'
import { useIsAdminView } from '../components/ui/AdminOnlyTag'
import type { BooksAccess } from '../components/finance/section/zohoBooksText'

/**
 * Zoho sales and purchases by booking (SQL 1950): who may see it is decided on the server (an Admin, or a person listed for the
 * company: Sudarshan Birwedkar on RKS). An Admin previewing someone else sees what that person would: nothing.
 * Returns null while loading, and { can_view: false } for everyone else (and when SQL 1950 is not in the database yet).
 */
export function useZohoBooksAccess(): { access: BooksAccess | null; show: boolean; reload: () => void } {
  const [access, setAccess] = useState<BooksAccess | null>(null)
  const company = useAuthStore((s) => s.activeCompanyId)
  const previewing = useAuthStore((s) => !!s.previewAs || !!s.viewAsRole)
  const adminView = useIsAdminView()
  const reload = useCallback(() => {
    if (isFx()) { setAccess({ can_view: false } as BooksAccess); return } // Fedrex's bills are linked on its own Bills page
    void supabase.rpc('zoho_books_access').then(({ data, error }) => setAccess(error ? { can_view: false } : (data as BooksAccess)))
  }, [])
  useEffect(() => { reload() }, [reload, company])
  const show = !!access?.can_view && (access.admin ? adminView : !!access.viewer && !previewing)
  return { access, show, reload }
}
