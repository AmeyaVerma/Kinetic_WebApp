import { create } from 'zustand'

/**
 * The in-app replacement for window.prompt (which some browsers block and which looks poor on a phone).
 * `await askText('Reason for the change')` resolves to the trimmed text, or null when the person cancels. Empty is not accepted unless allowEmpty; confirmOnly asks yes or no, with no box to type in.
 * <AskTextHost /> is mounted once in the layout.
 */
export interface AskOptions { title: string; label?: string; initial?: string; allowEmpty?: boolean; confirmOnly?: boolean; okLabel?: string }
interface AskState { req: (AskOptions & { resolve: (v: string | null) => void }) | null; open: (o: AskOptions) => Promise<string | null>; close: (v: string | null) => void }
export const useAsk = create<AskState>((set, get) => ({
  req: null,
  open: (o) => new Promise<string | null>((resolve) => {
    get().req?.resolve(null)
    set({ req: { ...o, resolve } })
  }),
  close: (v) => { const r = get().req; if (r) { set({ req: null }); r.resolve(v) } },
}))
export const askText = (title: string, opts: Omit<AskOptions, 'title'> = {}) => useAsk.getState().open({ title, ...opts })
