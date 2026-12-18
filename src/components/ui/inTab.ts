import { createContext, useContext } from 'react'

/**
 * True inside a tab of a merged page (Kinetic: Free days & M&R, Documents, Approvals, People and Permissions, Master data).
 * The merged page shows the page title once; a page shown in one of its tabs then leaves out its own big title and keeps its
 * description line and buttons. Outside a merged page this is false and nothing changes.
 */
export const InTabContext = createContext(false)
export const useInTab = (): boolean => useContext(InTabContext)
