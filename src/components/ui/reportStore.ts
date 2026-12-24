import { create } from 'zustand'

/** The "Report a problem" box, opened from the menu or from inside an error message (F195). `ready` = the box is on this page, so a button may offer it. */
interface ReportState { open: boolean; note: string; ready: boolean; set: (v: boolean) => void; setReady: (v: boolean) => void }
export const useReport = create<ReportState>((set) => ({ open: false, note: '', ready: false, set: (open) => set({ open }), setReady: (ready) => set({ ready }) }))
export const openReportProblem = () => useReport.setState({ open: true, note: '' })
/** With the error already written in; the person adds what they were doing and presses Send. */
export const reportThisError = (text: string) => useReport.setState({ open: true, note: `Error shown: ${text.slice(0, 600)}\n\nWhat I was doing: ` })
